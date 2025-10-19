const express = require('express');
const router = express.Router();
const axios = require('axios');
const Build = require('../models/Build');
const { cloneRepository, cleanupTempDir } = require('../utils/gitClone');
const { runBuildAndTest } = require('../utils/dockerRunner');

/**
 * POST /api/start-build
 * Start a new build process
 */
router.post('/start-build', async (req, res) => {
  const { repoUrl } = req.body;

  if (!repoUrl) {
    return res.status(400).json({ error: 'Repository URL is required' });
  }

  // Validate GitHub URL format
  const githubUrlPattern = /^https:\/\/github\.com\/[\w-]+\/[\w-]+/;
  if (!githubUrlPattern.test(repoUrl)) {
    return res.status(400).json({ error: 'Invalid GitHub repository URL' });
  }

  let build;
  let tempDir;

  try {
    // Create a new build record in database
    build = new Build({
      repoUrl,
      status: 'in-progress',
      logs: 'Build started...\n',
    });
    await build.save();

    console.log(`🚀 Starting build for: ${repoUrl} (Build ID: ${build._id})`);

    // Send immediate response with build ID
    res.status(202).json({
      message: 'Build started',
      buildId: build._id,
      status: 'in-progress',
    });

    // Continue build process asynchronously
    processBuildinBackground(build._id, repoUrl);
  } catch (error) {
    console.error('❌ Error starting build:', error.message);
    res.status(500).json({ error: 'Failed to start build', message: error.message });
  }
});

/**
 * Background process for building and testing
 */
async function processBuildinBackground(buildId, repoUrl) {
  let tempDir;
  const timeoutDuration = 600000; // 10 minutes timeout
  
  try {
    const build = await Build.findById(buildId);
    if (!build) {
      throw new Error('Build not found');
    }

    // Clone repository with timeout
    build.logs += 'Cloning repository...\n';
    await build.save();
    
    const clonePromise = cloneRepository(repoUrl, buildId.toString());
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Clone operation timed out after 10 minutes')), timeoutDuration)
    );
    
    tempDir = await Promise.race([clonePromise, timeoutPromise]);
    
    build.logs += `Repository cloned to: ${tempDir}\n`;
    await build.save();

    // Run build and test with timeout
    build.logs += 'Running Docker build and tests...\n';
    await build.save();

    const buildPromise = runBuildAndTest(tempDir, buildId.toString());
    const buildTimeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Build/test operation timed out after 10 minutes')), timeoutDuration)
    );
    
    const result = await Promise.race([buildPromise, buildTimeoutPromise]);

    // Update build with results
    build.status = result.status;
    build.logs += result.logs;
    await build.save();

    console.log(`✅ Build completed: ${buildId} - Status: ${result.status}`);

    // If build succeeded, optionally trigger deploy
    if (result.status === 'success') {
      console.log('🎉 Build succeeded! Ready for deployment.');
    }
  } catch (error) {
    console.error(`❌ Build failed: ${buildId}`, error.message);
    
    try {
      const build = await Build.findById(buildId);
      if (build) {
        build.status = 'failed';
        build.logs += `\n\nERROR: ${error.message}`;
        await build.save();
      }
    } catch (updateError) {
      console.error('Failed to update build status:', updateError.message);
    }
  } finally {
    // Clean up temporary directory
    if (tempDir) {
      cleanupTempDir(tempDir);
    }
  }
}

/**
 * GET /api/builds
 * Get all builds (sorted by most recent first)
 */
router.get('/builds', async (req, res) => {
  try {
    const builds = await Build.find()
      .sort({ createdAt: -1 })
      .select('repoUrl status createdAt updatedAt')
      .limit(50); // Limit to last 50 builds

    res.json({
      success: true,
      count: builds.length,
      builds,
    });
  } catch (error) {
    console.error('❌ Error fetching builds:', error.message);
    res.status(500).json({ error: 'Failed to fetch builds', message: error.message });
  }
});

/**
 * GET /api/builds/:id
 * Get detailed information about a specific build
 */
router.get('/builds/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const build = await Build.findById(id);

    if (!build) {
      return res.status(404).json({ error: 'Build not found' });
    }

    res.json({
      success: true,
      build,
    });
  } catch (error) {
    console.error('❌ Error fetching build:', error.message);
    res.status(500).json({ error: 'Failed to fetch build', message: error.message });
  }
});

/**
 * POST /api/deploy
 * Trigger Render deploy hook
 */
router.post('/deploy', async (req, res) => {
  const { buildId } = req.body;

  if (!buildId) {
    return res.status(400).json({ error: 'Build ID is required' });
  }

  try {
    // Verify build exists and was successful
    const build = await Build.findById(buildId);

    if (!build) {
      return res.status(404).json({ error: 'Build not found' });
    }

    if (build.status !== 'success') {
      return res.status(400).json({ 
        error: 'Cannot deploy failed build',
        status: build.status 
      });
    }

    // Trigger Render deploy hook
    const deployHookUrl = process.env.RENDER_DEPLOY_HOOK_URL;

    if (!deployHookUrl || deployHookUrl.includes('your-deploy-hook-url')) {
      return res.status(400).json({ 
        error: 'Render deploy hook URL is not configured',
        message: 'Please set RENDER_DEPLOY_HOOK_URL in .env file'
      });
    }

    console.log('🚀 Triggering Render deployment...');
    const response = await axios.post(deployHookUrl);

    console.log('✅ Deployment triggered successfully');
    res.json({
      success: true,
      message: 'Deployment triggered successfully',
      deployResponse: response.data,
    });
  } catch (error) {
    console.error('❌ Error triggering deployment:', error.message);
    res.status(500).json({ 
      error: 'Failed to trigger deployment', 
      message: error.message 
    });
  }
});

module.exports = router;
