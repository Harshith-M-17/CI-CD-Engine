const simpleGit = require('simple-git');
const fs = require('fs');
const path = require('path');

/**
 * Clone a GitHub repository to a temporary directory
 * @param {string} repoUrl - The GitHub repository URL
 * @param {string} buildId - Unique build ID to create a unique temp folder
 * @returns {Promise<string>} - Path to the cloned repository
 */
async function cloneRepository(repoUrl, buildId) {
  const tempDir = path.join(__dirname, '..', 'temp-builds', buildId);

  try {
    console.log(`📂 Creating temp directory: ${tempDir}`);
    
    // Create temp directory if it doesn't exist
    if (!fs.existsSync(path.dirname(tempDir))) {
      fs.mkdirSync(path.dirname(tempDir), { recursive: true });
    }

    console.log(`📥 Cloning repository: ${repoUrl}`);
    const git = simpleGit();
    
    // Clone with timeout and depth limit for faster cloning
    await git.clone(repoUrl, tempDir, ['--depth', '1', '--single-branch']);
    
    console.log(`✅ Repository cloned successfully to ${tempDir}`);
    return tempDir;
  } catch (error) {
    console.error(`❌ Error cloning repository:`, error.message);
    throw new Error(`Failed to clone repository: ${error.message}`);
  }
}

/**
 * Clean up temporary directory after build
 * @param {string} tempDir - Path to the temporary directory
 */
function cleanupTempDir(tempDir) {
  try {
    if (fs.existsSync(tempDir)) {
      console.log(`🧹 Cleaning up temp directory: ${tempDir}`);
      fs.rmSync(tempDir, { recursive: true, force: true });
      console.log(`✅ Temp directory cleaned up`);
    }
  } catch (error) {
    console.error(`⚠️ Error cleaning up temp directory:`, error.message);
  }
}

module.exports = {
  cloneRepository,
  cleanupTempDir,
};
