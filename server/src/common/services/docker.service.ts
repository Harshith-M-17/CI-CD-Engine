import { Injectable, Logger } from '@nestjs/common';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as net from 'net';

const execPromise = promisify(exec);

interface BuildResult {
  logs: string;
  hasTestScript: boolean;
  testCommand?: string;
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
   * Build Docker image from repository
   */
  async buildDockerImage(tempDir: string, imageName: string): Promise<BuildResult> {
    try {
      this.logger.log(`🐳 Building Docker image: ${imageName}`);

      let hasTestScript = false;
      let testCommand = 'npm test';
      let startCommand = null;

      // Check if Dockerfile exists
      const dockerfilePath = path.join(tempDir, 'Dockerfile');
      if (!fs.existsSync(dockerfilePath)) {
        const packageJsonPath = path.join(tempDir, 'package.json');
        if (fs.existsSync(packageJsonPath)) {
          const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
          if (packageJson.scripts) {
            // prefer a start script for runtime
            if (packageJson.scripts['start']) {
              startCommand = 'npm run start';
            }

            // detect test script
            if (packageJson.scripts['test:e2e']) {
              testCommand = 'npm run test:e2e';
              hasTestScript = true;
            } else if (packageJson.scripts['test:unit']) {
              testCommand = 'npm run test:unit';
              hasTestScript = true;
            } else if (packageJson.scripts['test']) {
              testCommand = 'npm test';
              hasTestScript = true;
            }
          }
        }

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
      } else {
        // If Dockerfile exists, still try to infer start/test commands from package.json
        const packageJsonPath = path.join(tempDir, 'package.json');
        if (fs.existsSync(packageJsonPath)) {
          const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
          if (packageJson.scripts) {
            if (packageJson.scripts['start']) startCommand = 'npm run start';
            if (packageJson.scripts['test']) {
              testCommand = 'npm test';
              hasTestScript = true;
            }
          }
        }
      }

      const buildCommand = `docker build -t ${imageName} "${tempDir}"`;
      const { stdout, stderr } = await execPromise(buildCommand, {
        maxBuffer: 1024 * 1024 * 10, // 10MB buffer
        env: { ...process.env, DOCKER_BUILDKIT: '0' }, // Disable buildkit to use legacy builder
      });

      const logs = `${stdout}\n${stderr}`;
      this.logger.log(`✅ Docker image built successfully`);
      return { logs, hasTestScript, testCommand };
    } catch (error) {
      this.logger.error(`❌ Error building Docker image:`, error.message);
      throw new Error(`Docker build failed: ${error.message}`);
    }
  }

  /**
   * Run tests in Docker container
   */
  async runDockerTests(
    imageName: string,
    hasTestScript = true,
    testCommand = 'npm test',
  ): Promise<string> {
    try {
      this.logger.log(`🧪 Running tests in Docker container`);

      // If no test script, just run the container with the default CMD (echo message)
      // Run tests by overriding the container CMD to execute the test command
      const runCommand = hasTestScript
        ? `docker run --rm ${imageName} ${testCommand}`
        : `docker run --rm ${imageName}`;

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
      this.logger.error(`⚠️ Error cleaning up Docker image:`, error.message);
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

      // Run detached and publish a specific host port to container port
      const runCmd = `docker run -d --name ${containerName} -p ${hostPort}:${containerPort} ${imageName}`;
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
