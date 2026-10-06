import { Injectable, Logger } from '@nestjs/common';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as net from 'net';

const execPromise = promisify(exec);

interface BuildResult {
  logs: string;
  /** Command to run the repo's tests inside the image, or null if it has none */
  testCommand: string | null;
}

export interface NpmScripts {
  startCommand: string | null;
  testCommand: string | null;
}

// `npm init` writes this placeholder test script, which always exits 1
const NPM_PLACEHOLDER_TEST = /no test specified/i;

/**
 * Pick the start/test commands from a package.json `scripts` object.
 * `test` is preferred because it is the npm convention; `test:unit` and
 * `test:e2e` are fallbacks (e2e suites often need services a build container lacks).
 */
export function detectNpmScripts(scripts: Record<string, string> = {}): NpmScripts {
  const isRealScript = (name: string) =>
    typeof scripts[name] === 'string' && !NPM_PLACEHOLDER_TEST.test(scripts[name]);

  const testScript = ['test', 'test:unit', 'test:e2e'].find(isRealScript);

  return {
    startCommand: scripts.start ? 'npm run start' : null,
    testCommand: testScript ? (testScript === 'test' ? 'npm test' : `npm run ${testScript}`) : null,
  };
}

interface ContainerInfo {
  containerId: string;
  hostPort: string;
  url: string;
  portMappings?: string;
}

interface PortInspectInfo {
  hostPort: string;
  url: string;
  portMappings: string;
}

export interface ImageInfo {
  /** Content-addressed image ID, e.g. sha256:4f3c... */
  id: string;
  sizeBytes: number;
}

// Values interpolated into shell commands must not contain shell metacharacters.
// (Phase 3 replaces exec() strings with argument arrays, removing the shell entirely.)
const SHELL_SAFE = /^[A-Za-z0-9._:/@-]+$/;

function assertShellSafe(value: string, what: string): string {
  if (!SHELL_SAFE.test(value)) {
    throw new Error(`Refusing unsafe ${what} in docker command: ${JSON.stringify(value)}`);
  }
  return value;
}

/** `--label key=value ...` for docker build; key and value are each validated */
export function formatLabelArgs(labels: Record<string, string>): string {
  return Object.entries(labels)
    .map(
      ([key, value]) =>
        `--label ${assertShellSafe(key, 'label key')}=${assertShellSafe(value, 'label value')}`,
    )
    .join(' ');
}

@Injectable()
export class DockerService {
  private readonly logger = new Logger(DockerService.name);

  /**
   * Check if Docker is available
   */
  async isDockerAvailable(): Promise<boolean> {
    try {
      await execPromise('docker --version');
      return true;
    } catch (error) {
      this.logger.error('❌ Docker is not available:', error.message);
      return false;
    }
  }

  /**
   * Build Docker image from repository, tagged `imageRef` and stamped with `labels`
   * (OCI metadata such as the source commit, readable later with `docker inspect`)
   */
  async buildDockerImage(
    tempDir: string,
    imageRef: string,
    labels: Record<string, string> = {},
  ): Promise<BuildResult> {
    try {
      this.logger.log(`🐳 Building Docker image: ${imageRef}`);

      const { startCommand, testCommand } = detectNpmScripts(this.readPackageScripts(tempDir));

      // Check if Dockerfile exists
      const dockerfilePath = path.join(tempDir, 'Dockerfile');
      if (!fs.existsSync(dockerfilePath)) {
        // Choose CMD: prefer startCommand for deployed runtime, fallback to a simple echo if none
        const cmdForDockerfile = startCommand
          ? startCommand.split(' ')
          : ['sh', '-c', 'echo "No start script; container will exit"'];

        // Auto-generate a simple Dockerfile for Node.js projects
        const dockerfileContent = `FROM node:18
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
EXPOSE 3000
CMD ${JSON.stringify(cmdForDockerfile)}
`;
        await fs.promises.writeFile(dockerfilePath, dockerfileContent, 'utf8');
        this.logger.log(`⚡ Dockerfile not found. Auto-generated Dockerfile at: ${dockerfilePath}`);
      }

      const tag = assertShellSafe(imageRef, 'image reference');
      // --progress=plain: readable line-by-line logs instead of BuildKit's TTY animation
      const buildCommand = `docker build --progress=plain -t ${tag} ${formatLabelArgs(labels)} "${tempDir}"`;
      const { stdout, stderr } = await execPromise(buildCommand, {
        maxBuffer: 1024 * 1024 * 10, // 10MB buffer
        // BuildKit (Docker's default builder) keeps no intermediate images, so failed
        // builds leave no dangling <none> images behind, unlike the legacy builder
        env: { ...process.env, DOCKER_BUILDKIT: '1' },
      });

      const logs = `${stdout}\n${stderr}`;
      this.logger.log(`✅ Docker image built successfully`);
      return { logs, testCommand };
    } catch (error) {
      this.logger.error(`❌ Error building Docker image:`, error.message);
      throw new Error(`Docker build failed: ${error.message}`);
    }
  }

  /**
   * Read `scripts` from the repo's package.json ({} if there is no package.json)
   */
  private readPackageScripts(tempDir: string): Record<string, string> {
    const packageJsonPath = path.join(tempDir, 'package.json');
    if (!fs.existsSync(packageJsonPath)) {
      return {};
    }
    try {
      return JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')).scripts || {};
    } catch (error) {
      throw new Error(`package.json is not valid JSON: ${error.message}`);
    }
  }

  /**
   * Content-addressed ID and size of an image, or null if it does not exist locally
   */
  async inspectImage(imageRef: string): Promise<ImageInfo | null> {
    try {
      const { stdout } = await execPromise(
        `docker image inspect --format '{{.Id}} {{.Size}}' ${assertShellSafe(imageRef, 'image reference')}`,
      );
      const [id, size] = stdout.trim().split(' ');
      return { id, sizeBytes: Number(size) };
    } catch (error) {
      if (/No such image/i.test(error.message)) {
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
      await execPromise(`docker rmi ${assertShellSafe(imageRef, 'image reference')}`);
      return 'removed';
    } catch (error) {
      if (/No such image/i.test(error.message)) {
        return 'missing';
      }
      if (/conflict|being used/i.test(error.message)) {
        return 'in-use';
      }
      throw error;
    }
  }

  /**
   * Run tests in Docker container by overriding the image CMD with `testCommand`
   * (one of the fixed commands produced by detectNpmScripts).
   * `image` should be the image ID, so the tested image is exactly the deployed one.
   */
  async runDockerTests(image: string, testCommand: string): Promise<string> {
    try {
      this.logger.log(`🧪 Running tests in Docker container: ${testCommand}`);

      // --pull=never: only ever run the local artifact, never fetch a same-named image
      const runCommand = `docker run --rm --pull=never ${assertShellSafe(image, 'image')} ${testCommand}`;

      const { stdout, stderr } = await execPromise(runCommand, {
        maxBuffer: 1024 * 1024 * 10, // 10MB buffer
        timeout: 300000, // 5 minutes timeout
      });

      const logs = `${stdout}\n${stderr}`;
      this.logger.log(`✅ Tests completed successfully`);
      return logs;
    } catch (error) {
      this.logger.error(`❌ Tests failed:`, error.message);
      throw new Error(`Tests failed: ${error.message}`);
    }
  }

  /**
   * Clean up Docker image
   */
  async cleanupDockerImage(imageName: string): Promise<void> {
    try {
      this.logger.log(`🧹 Cleaning up Docker image: ${imageName}`);
      await execPromise(`docker rmi -f ${imageName}`);
      this.logger.log(`✅ Docker image removed`);
    } catch (error) {
      // A failed build may never have produced the image; nothing to clean up then
      if (!/No such image/i.test(error.message)) {
        this.logger.error(`⚠️ Error cleaning up Docker image:`, error.message);
      }
    }
  }

  /**
   * Run a Docker container from an image and return the public URL (published port)
   */
  async runDockerContainer(
    imageName: string,
    containerName: string,
    containerPort = 3000,
  ): Promise<ContainerInfo> {
    return this.runDockerContainerWithPort(imageName, containerName, containerPort);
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
   * Run container mapping a specific container port to a free host port
   */
  private async runDockerContainerWithPort(
    imageName: string,
    containerName: string,
    containerPort: number | string = 3000,
  ): Promise<ContainerInfo> {
    try {
      this.logger.log(
        `▶️ Running container ${containerName} from image ${imageName} mapping container port ${containerPort}`,
      );

      const hostPort = await this.getFreePort();

      // Container names are unique, so a previous deploy of the same build would
      // make `docker run --name` fail. Replace it to keep deploys idempotent.
      await this.removeContainerIfExists(containerName);

      // Run detached and publish a specific host port to container port.
      // --pull=never: only ever run the local artifact, never fetch a same-named image
      const runCmd =
        `docker run -d --pull=never --name ${assertShellSafe(containerName, 'container name')} ` +
        `-p ${hostPort}:${containerPort} ${assertShellSafe(imageName, 'image')}`;
      const { stdout: runOut } = await execPromise(runCmd);
      const containerId = runOut.trim();

      // Give Docker a moment to initialize
      await new Promise((r) => setTimeout(r, 500));

      // Get published port mappings for informational purposes
      let portMappings = '';
      try {
        const { stdout: portOut } = await execPromise(`docker port ${containerId}`);
        portMappings = portOut.trim();
      } catch (err) {
        // ignore
      }

      const url = `http://localhost:${hostPort}`;
      this.logger.log(`✅ Container started: ${containerId} -> ${url}`);
      return { containerId, hostPort: String(hostPort), url, portMappings };
    } catch (error) {
      this.logger.error('❌ Failed to run Docker container with port mapping:', error.message);
      throw new Error(`Failed to run Docker container: ${error.message}`);
    }
  }

  /**
   * Stop and remove a running container
   */
  async stopAndRemoveContainer(containerNameOrId: string): Promise<void> {
    try {
      this.logger.log(`🛑 Stopping and removing container: ${containerNameOrId}`);
      await execPromise(`docker rm -f ${containerNameOrId}`);
      this.logger.log(`✅ Container removed: ${containerNameOrId}`);
    } catch (error) {
      this.logger.error(`⚠️ Error removing container ${containerNameOrId}:`, error.message);
    }
  }

  /**
   * Force-remove a container if it exists; a missing container is not an error
   */
  private async removeContainerIfExists(containerName: string): Promise<void> {
    try {
      // Recent Docker exits 0 for a missing container; it only prints the name when it removed one
      const { stdout } = await execPromise(`docker rm -f ${containerName}`);
      if (stdout.trim()) {
        this.logger.log(`♻️ Removed previous container: ${containerName}`);
      }
    } catch (error) {
      // Older Docker versions exit 1 for a missing container
      if (!/No such container/i.test(error.message)) {
        throw error;
      }
    }
  }

  /**
   * Inspect a running container and return published port mappings
   */
  async inspectContainerPorts(
    containerIdOrName: string,
    containerPort: number | string = null,
  ): Promise<PortInspectInfo> {
    try {
      const cmd = containerPort
        ? `docker port ${containerIdOrName} ${containerPort}/tcp`
        : `docker port ${containerIdOrName}`;
      const { stdout } = await execPromise(cmd);
      const portMappings = stdout.trim();

      // Try to find first host port in the output
      const m = portMappings.match(/0.0.0.0:(\d+)/);
      const hostPort = m ? m[1] : null;
      const url = hostPort ? `http://localhost:${hostPort}` : null;
      return { hostPort: hostPort ? String(hostPort) : null, url, portMappings };
    } catch (error) {
      // Container may not have published ports or may not exist
      return { hostPort: null, url: null, portMappings: '' };
    }
  }
}
