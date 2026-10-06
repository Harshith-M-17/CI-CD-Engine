import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { CommandError, runCommand } from '../utils/run-command';

/** Label marking containers DeployForge created, so leftovers can be found later */
export const ROLE_LABEL = 'dev.deployforge.role';

export interface ImageInfo {
  /** Content-addressed image ID, e.g. sha256:4f3c... */
  id: string;
  sizeBytes: number;
}

export interface ContainerInfo {
  containerId: string;
  hostPort: string;
  url: string;
  portMappings: string;
}

export interface ContainerState {
  status: string; // running | exited | created | restarting | paused | dead
  exitCode: number;
}

interface PortInspectInfo {
  hostPort: string | null;
  url: string | null;
  portMappings: string;
}

/** Per-container caps, so one app or test suite cannot starve the host */
export interface ResourceLimits {
  memory: string;
  cpus: string;
  pidsLimit: number;
}

// Deployed apps are reachable from this machine only (a reverse proxy comes in Phase 14)
const BIND_ADDRESS = '127.0.0.1';

const limitArgs = ({ memory, cpus, pidsLimit }: ResourceLimits) => [
  '--memory',
  memory,
  '--cpus',
  cpus,
  '--pids-limit',
  String(pidsLimit),
];

const labelArgs = (labels: Record<string, string>) =>
  Object.entries(labels).flatMap(([key, value]) => ['--label', `${key}=${value}`]);

export function buildImageArgs(options: {
  contextDir: string;
  dockerfile: string;
  imageRef: string;
  labels: Record<string, string>;
}): string[] {
  return [
    'build',
    // Plain line-by-line logs instead of BuildKit's TTY animation
    '--progress=plain',
    '--file',
    // Absolute: a relative --file is resolved against the CLI's cwd, not the context
    path.join(options.contextDir, options.dockerfile),
    '--tag',
    options.imageRef,
    ...labelArgs(options.labels),
    options.contextDir,
  ];
}

export function testRunArgs(options: {
  image: string;
  testCommand: string;
  containerName: string;
  buildId: string;
  limits: ResourceLimits;
}): string[] {
  return [
    'run',
    '--rm',
    '--pull=never', // only ever run the local artifact, never fetch a same-named image
    '--name',
    options.containerName, // named, so it can be removed if the test run times out
    ...labelArgs({ [ROLE_LABEL]: 'test', 'dev.deployforge.build-id': options.buildId }),
    ...limitArgs(options.limits),
    // CI=true makes tools like react-scripts run once instead of in watch mode
    '--env',
    'CI=true',
    '--env',
    'NODE_ENV=test',
    // Run the command with sh regardless of the image's own ENTRYPOINT
    '--entrypoint',
    'sh',
    options.image,
    '-c',
    options.testCommand,
  ];
}

export function appRunArgs(options: {
  image: string;
  containerName: string;
  hostPort: number;
  containerPort: number;
  buildId: string;
  limits: ResourceLimits;
  /** File holding the container's environment (values never appear in argv) */
  envFile: string;
}): string[] {
  return [
    'run',
    '--detach',
    '--pull=never',
    '--init', // tiny init as PID 1: forwards signals, reaps zombie processes
    '--name',
    options.containerName,
    ...labelArgs({ [ROLE_LABEL]: 'app', 'dev.deployforge.build-id': options.buildId }),
    ...limitArgs(options.limits),
    // PORT, NODE_ENV and the project's variables. A file, not `--env KEY=value`:
    // command-line arguments are visible to every user on the host via `ps`.
    '--env-file',
    options.envFile,
    '--publish',
    `${BIND_ADDRESS}:${options.hostPort}:${options.containerPort}`,
    options.image,
  ];
}

/**
 * Write `KEY=value` lines to a private temp file (directory 0700, file 0600) for
 * `docker run --env-file`. Values must be single-line (validated on input too).
 */
export async function writeEnvFile(env: Record<string, string>) {
  for (const [key, value] of Object.entries(env)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || /[\r\n\0]/.test(value)) {
      throw new Error(`Invalid environment variable ${key}`);
    }
  }
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'deployforge-env-'));
  const file = path.join(dir, 'env');
  const content = Object.entries(env)
    .map(([key, value]) => `${key}=${value}\n`)
    .join('');
  await fs.promises.writeFile(file, content, { mode: 0o600 });
  return { path: file, remove: () => fs.promises.rm(dir, { recursive: true, force: true }) };
}

/** Error with the tail of the command output, so build/test logs show the real reason */
function failure(prefix: string, error: CommandError): Error {
  const output = (error.output ?? '').trim();
  const tail = output.length > 8000 ? `...${output.slice(-8000)}` : output;
  return new Error(`${prefix}: ${error.message}${tail ? `\n\n${tail}` : ''}`);
}

@Injectable()
export class DockerService {
  private readonly logger = new Logger(DockerService.name);
  private readonly limits: ResourceLimits;

  constructor(config: ConfigService) {
    this.limits = {
      memory: config.get<string>('CONTAINER_MEMORY') || '1g',
      cpus: config.get<string>('CONTAINER_CPUS') || '1',
      pidsLimit: 512,
    };
  }

  /**
   * Check that the Docker daemon (not just the CLI) is reachable
   */
  async isDockerAvailable(): Promise<boolean> {
    try {
      await runCommand('docker', ['version', '--format', '{{.Server.Version}}'], {
        timeoutMs: 15000,
      });
      return true;
    } catch (error) {
      this.logger.error('❌ Docker daemon is not available:', error.message);
      return false;
    }
  }

  /**
   * Build an image from `contextDir` using `dockerfile`, tagged `imageRef` and
   * stamped with `labels`. BuildKit stops the build if this client is killed.
   * @returns build logs
   */
  async buildImage(options: {
    contextDir: string;
    dockerfile: string;
    imageRef: string;
    labels: Record<string, string>;
    timeoutMs: number;
    onOutput?: (chunk: string) => void;
  }): Promise<string> {
    this.logger.log(`🐳 Building Docker image: ${options.imageRef}`);
    try {
      const { output } = await runCommand('docker', buildImageArgs(options), {
        timeoutMs: options.timeoutMs,
        onOutput: options.onOutput,
        // BuildKit keeps no intermediate images, so failed builds leave no dangling ones
        env: { ...process.env, DOCKER_BUILDKIT: '1' },
      });
      this.logger.log(`✅ Docker image built successfully`);
      return output;
    } catch (error) {
      this.logger.error(`❌ Error building Docker image:`, error.message);
      throw failure('Docker build failed', error);
    }
  }

  /**
   * Content-addressed ID and size of an image, or null if it does not exist locally
   */
  async inspectImage(imageRef: string): Promise<ImageInfo | null> {
    try {
      const { stdout } = await runCommand(
        'docker',
        ['image', 'inspect', '--format', '{{.Id}} {{.Size}}', imageRef],
        { timeoutMs: 30000 },
      );
      const [id, size] = stdout.trim().split(' ');
      return { id, sizeBytes: Number(size) };
    } catch (error) {
      if (/No such image/i.test(error.output ?? '')) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Remove an image tag WITHOUT --force: Docker refuses while any container
   * (running or stopped) still uses the image, which is the safety we want
   * when pruning old artifacts.
   */
  async removeImage(imageRef: string): Promise<'removed' | 'missing' | 'in-use'> {
    try {
      await runCommand('docker', ['rmi', imageRef], { timeoutMs: 60000 });
      return 'removed';
    } catch (error) {
      const output = error.output ?? '';
      if (/No such image/i.test(output)) {
        return 'missing';
      }
      if (/conflict|being used/i.test(output)) {
        return 'in-use';
      }
      throw error;
    }
  }

  /**
   * Force-remove an image (used for failed or interrupted builds)
   */
  async cleanupDockerImage(imageRef: string): Promise<void> {
    try {
      this.logger.log(`🧹 Cleaning up Docker image: ${imageRef}`);
      await runCommand('docker', ['rmi', '--force', imageRef], { timeoutMs: 60000 });
      this.logger.log(`✅ Docker image removed`);
    } catch (error) {
      // A failed build may never have produced the image; nothing to clean up then
      if (!/No such image/i.test(error.output ?? '')) {
        this.logger.error(`⚠️ Error cleaning up Docker image:`, error.message);
      }
    }
  }

  /**
   * Run `testCommand` inside `image` (an image ID, so the tested image is exactly
   * the deployed one). On timeout, killing the docker client does NOT stop the
   * container, so the named container is removed explicitly.
   * @returns test output
   */
  async runTests(options: {
    image: string;
    testCommand: string;
    buildId: string;
    timeoutMs: number;
    onOutput?: (chunk: string) => void;
  }): Promise<string> {
    const containerName = `deployforge-test-${options.buildId}`;
    this.logger.log(`🧪 Running tests in ${containerName}: ${options.testCommand}`);
    try {
      const { output } = await runCommand(
        'docker',
        testRunArgs({ ...options, containerName, limits: this.limits }),
        { timeoutMs: options.timeoutMs, onOutput: options.onOutput },
      );
      this.logger.log(`✅ Tests completed successfully`);
      return output;
    } catch (error) {
      this.logger.error(`❌ Tests failed:`, error.message);
      if (error.timedOut) {
        await this.removeContainerIfExists(containerName);
      }
      throw failure('Tests failed', error);
    }
  }

  /**
   * Start a container from `image` on a free host port (bound to 127.0.0.1).
   * Any container with the same name (a previous deploy) is replaced.
   */
  async runContainer(options: {
    image: string;
    containerName: string;
    containerPort: number;
    buildId: string;
    /** Extra environment (project variables); PORT is always set by the platform */
    env?: Record<string, string>;
  }): Promise<ContainerInfo> {
    const { image, containerName, containerPort } = options;
    this.logger.log(
      `▶️ Running container ${containerName} from image ${image} (container port ${containerPort})`,
    );

    // Container names are unique, so a previous deploy of the same build would
    // make `docker run --name` fail. Replace it to keep deploys idempotent.
    await this.removeContainerIfExists(containerName);

    const hostPort = await this.getFreePort();
    // The app is told which port to listen on, so it always matches the published port
    const env = { NODE_ENV: 'production', ...options.env, PORT: String(containerPort) };
    const envFile = await writeEnvFile(env);
    let containerId: string;
    try {
      const { stdout } = await runCommand(
        'docker',
        appRunArgs({ ...options, hostPort, limits: this.limits, envFile: envFile.path }),
        { timeoutMs: 60000 },
      );
      containerId = stdout.trim();
    } catch (error) {
      throw failure('Failed to start container', error);
    } finally {
      await envFile.remove(); // Docker has copied the values into the container's config
    }

    const { portMappings } = await this.inspectContainerPorts(containerId);
    const url = `http://localhost:${hostPort}`;
    this.logger.log(`✅ Container started: ${containerId} -> ${url}`);
    return { containerId, hostPort: String(hostPort), url, portMappings };
  }

  /**
   * Current state of a container, or null if it does not exist
   */
  async getContainerState(containerId: string): Promise<ContainerState | null> {
    try {
      const { stdout } = await runCommand(
        'docker',
        ['container', 'inspect', '--format', '{{.State.Status}} {{.State.ExitCode}}', containerId],
        { timeoutMs: 15000 },
      );
      const [status, exitCode] = stdout.trim().split(' ');
      return { status, exitCode: Number(exitCode) };
    } catch (error) {
      if (/No such container/i.test(error.output ?? '')) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Stop a container: SIGTERM, then SIGKILL after `graceSeconds` (docker stop -t)
   */
  async stopContainer(containerId: string, graceSeconds = 10): Promise<void> {
    await this.lifecycle('stop', ['stop', '-t', String(graceSeconds), containerId]);
  }

  /**
   * Start an existing (stopped) container with its original settings and port
   */
  async startContainer(containerId: string): Promise<void> {
    await this.lifecycle('start', ['start', containerId]);
  }

  /**
   * Restart a container (stop with grace period, then start)
   */
  async restartContainer(containerId: string, graceSeconds = 10): Promise<void> {
    await this.lifecycle('restart', ['restart', '-t', String(graceSeconds), containerId]);
  }

  private async lifecycle(action: string, args: string[]) {
    this.logger.log(`🔁 docker ${args.join(' ')}`);
    try {
      await runCommand('docker', args, { timeoutMs: 60000 });
    } catch (error) {
      throw failure(`Failed to ${action} container`, error);
    }
  }

  /**
   * Last `tail` lines of a container's stdout/stderr
   */
  async getContainerLogs(containerId: string, tail = 50): Promise<string> {
    try {
      const { output } = await runCommand('docker', ['logs', '--tail', String(tail), containerId], {
        timeoutMs: 15000,
      });
      return output;
    } catch (error) {
      return `(could not read container logs: ${error.message})`;
    }
  }

  /**
   * Find a free host port by asking the OS to allocate an ephemeral port.
   */
  private getFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.listen(0, () => {
        const port = (srv.address() as net.AddressInfo).port;
        srv.close(() => resolve(port));
      });
      srv.on('error', reject);
    });
  }

  /**
   * Force-remove a container if it exists; a missing container is not an error
   */
  async removeContainerIfExists(containerName: string): Promise<void> {
    try {
      // Recent Docker exits 0 for a missing container; it only prints the name when it removed one
      const { stdout } = await runCommand('docker', ['rm', '--force', containerName], {
        timeoutMs: 60000,
      });
      if (stdout.trim()) {
        this.logger.log(`♻️ Removed container: ${containerName}`);
      }
    } catch (error) {
      // Older Docker versions exit 1 for a missing container
      if (!/No such container/i.test(error.output ?? '')) {
        throw error;
      }
    }
  }

  /**
   * Force-remove every container carrying `label` (e.g. leftover test containers)
   * @returns number of containers removed
   */
  async removeContainersByLabel(label: string): Promise<number> {
    const { stdout } = await runCommand(
      'docker',
      ['ps', '--all', '--quiet', '--filter', `label=${label}`],
      { timeoutMs: 15000 },
    );
    const ids = stdout.split('\n').filter(Boolean);
    if (ids.length > 0) {
      await runCommand('docker', ['rm', '--force', ...ids], { timeoutMs: 60000 });
    }
    return ids.length;
  }

  /**
   * Inspect a running container and return published port mappings
   */
  async inspectContainerPorts(
    containerIdOrName: string,
    containerPort: number | string = null,
  ): Promise<PortInspectInfo> {
    try {
      const args = ['port', containerIdOrName, ...(containerPort ? [`${containerPort}/tcp`] : [])];
      const { stdout } = await runCommand('docker', args, { timeoutMs: 15000 });
      const portMappings = stdout.trim();

      // Lines look like "3000/tcp -> 127.0.0.1:60264"; take the first host port
      const match = portMappings.match(/->\s*\S*:(\d+)/);
      const hostPort = match ? match[1] : null;
      const url = hostPort ? `http://localhost:${hostPort}` : null;
      return { hostPort, url, portMappings };
    } catch {
      // Container may not have published ports or may not exist
      return { hostPort: null, url: null, portMappings: '' };
    }
  }
}
