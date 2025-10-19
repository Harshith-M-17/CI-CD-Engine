const { exec } = require('child_process');
const util = require('util');
const fs = require('fs');
const path = require('path');

const execPromise = util.promisify(exec);

/**
 * Check if Docker is available
 * @returns {Promise<boolean>}
 */
async function isDockerAvailable() {
  try {
    await execPromise('docker --version');
    return true;
  } catch (error) {
    console.error('❌ Docker is not available:', error.message);
    return false;
  }
}

/**
 * Build Docker image from repository
 * @param {string} tempDir - Path to the cloned repository
 * @param {string} imageName - Name for the Docker image
 * @returns {Promise<Object>} - Build logs and test command info
 */
async function buildDockerImage(tempDir, imageName) {
  try {
    console.log(`🐳 Building Docker image: ${imageName}`);
    
    let hasTestScript = true;

    // Check if Dockerfile exists
    const dockerfilePath = path.join(tempDir, 'Dockerfile');
    if (!fs.existsSync(dockerfilePath)) {
      // Check if it's a NestJS project
      const packageJsonPath = path.join(tempDir, 'package.json');
      let testCommand = 'npm test';
      
      if (fs.existsSync(packageJsonPath)) {
        const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
        // Check for common test scripts
        if (packageJson.scripts) {
          if (packageJson.scripts['test:e2e']) {
            testCommand = 'npm run test:e2e';
          } else if (packageJson.scripts['test:unit']) {
            testCommand = 'npm run test:unit';
          } else if (packageJson.scripts['test']) {
            testCommand = 'npm test';
          } else {
            // No test script found, just echo success
            testCommand = 'echo "No test script found - build successful"';
            hasTestScript = false;
          }
        }
      }
      
      // Auto-generate a simple Dockerfile for Node.js projects
      const dockerfileContent = `FROM node:18
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
CMD ${JSON.stringify(testCommand.split(' '))}
`;
      await fs.promises.writeFile(dockerfilePath, dockerfileContent, 'utf8');
      console.log(`⚡ Dockerfile not found. Auto-generated Dockerfile at: ${dockerfilePath}`);
    }

    const buildCommand = `docker build -t ${imageName} "${tempDir}"`;
    const { stdout, stderr } = await execPromise(buildCommand, {
      maxBuffer: 1024 * 1024 * 10, // 10MB buffer
      env: { ...process.env, DOCKER_BUILDKIT: '0' }, // Disable buildkit to use legacy builder
    });

    const logs = `${stdout}\n${stderr}`;
    console.log(`✅ Docker image built successfully`);
    return { logs, hasTestScript };
  } catch (error) {
    console.error(`❌ Error building Docker image:`, error.message);
    throw new Error(`Docker build failed: ${error.message}`);
  }
}

/**
 * Run tests in Docker container
 * @param {string} imageName - Name of the Docker image
 * @param {boolean} hasTestScript - Whether the project has a test script
 * @returns {Promise<string>} - Test logs
 */
async function runDockerTests(imageName, hasTestScript = true) {
  try {
    console.log(`🧪 Running tests in Docker container`);
    
    // If no test script, just run the container with the default CMD (echo message)
    const runCommand = hasTestScript 
      ? `docker run --rm ${imageName}`
      : `docker run --rm ${imageName}`;
    
    const { stdout, stderr } = await execPromise(runCommand, {
      maxBuffer: 1024 * 1024 * 10, // 10MB buffer
      timeout: 300000, // 5 minutes timeout
    });

    const logs = `${stdout}\n${stderr}`;
    console.log(`✅ Tests completed successfully`);
    return logs;
  } catch (error) {
    console.error(`❌ Tests failed:`, error.message);
    throw new Error(`Tests failed: ${error.message}`);
  }
}

/**
 * Clean up Docker image
 * @param {string} imageName - Name of the Docker image to remove
 */
async function cleanupDockerImage(imageName) {
  try {
    console.log(`🧹 Cleaning up Docker image: ${imageName}`);
    await execPromise(`docker rmi -f ${imageName}`);
    console.log(`✅ Docker image removed`);
  } catch (error) {
    console.error(`⚠️ Error cleaning up Docker image:`, error.message);
  }
}

/**
 * Run complete build and test process
 * @param {string} tempDir - Path to the cloned repository
 * @param {string} buildId - Unique build ID
 * @returns {Promise<Object>} - Build result with logs and status
 */
async function runBuildAndTest(tempDir, buildId) {
  const imageName = `temp-build-${buildId}`;
  let buildLogs = '';
  let testLogs = '';
  let status = 'success';
  let hasTestScript = true;

  try {
    // Check if Docker is available
    const dockerAvailable = await isDockerAvailable();
    if (!dockerAvailable) {
      throw new Error('Docker is not available. Please install Docker and ensure it is running.');
    }

    // Build Docker image
    const buildResult = await buildDockerImage(tempDir, imageName);
    buildLogs = buildResult.logs;
    hasTestScript = buildResult.hasTestScript;

    // Run tests (or just execute the container CMD)
    testLogs = await runDockerTests(imageName, hasTestScript);

    status = 'success';
  } catch (error) {
    console.error('❌ Build/Test process failed:', error.message);
    status = 'failed';
    testLogs += `\n\nERROR: ${error.message}`;
  } finally {
    // Clean up Docker image
    await cleanupDockerImage(imageName);
  }

  const allLogs = `=== BUILD LOGS ===\n${buildLogs}\n\n=== TEST LOGS ===\n${testLogs}`;
  
  return {
    status,
    logs: allLogs,
  };
}

module.exports = {
  isDockerAvailable,
  buildDockerImage,
  runDockerTests,
  cleanupDockerImage,
  runBuildAndTest,
};
