import { Injectable, Logger } from '@nestjs/common';
import simpleGit from 'simple-git';
import * as fs from 'fs';
import * as path from 'path';

@Injectable()
export class GitService {
  private readonly logger = new Logger(GitService.name);

  /**
   * Root folder for cloned repositories. Resolved from the working directory
   * rather than __dirname, which points inside dist/ (wiped by every `nest build`).
   */
  private readonly workspaceRoot = path.resolve(
    process.env.BUILD_WORKSPACE_DIR || path.join(process.cwd(), 'temp-builds'),
  );

  /**
   * Clone a GitHub repository to a temporary directory
   * @param repoUrl - The GitHub repository URL
   * @param buildId - Unique build ID to create a unique temp folder
   * @returns Path to the cloned repository
   */
  async cloneRepository(repoUrl: string, buildId: string): Promise<string> {
    const tempDir = path.join(this.workspaceRoot, buildId);

    try {
      this.logger.log(`📂 Creating temp directory: ${tempDir}`);

      fs.mkdirSync(this.workspaceRoot, { recursive: true });

      // A crashed earlier run can leave this folder behind; git refuses to clone into it
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }

      this.logger.log(`📥 Cloning repository: ${repoUrl}`);
      const git = simpleGit();

      // Clone with timeout and depth limit for faster cloning
      await git.clone(repoUrl, tempDir, ['--depth', '1', '--single-branch']);

      this.logger.log(`✅ Repository cloned successfully to ${tempDir}`);
      return tempDir;
    } catch (error) {
      this.logger.error(`❌ Error cloning repository:`, error.message);
      throw new Error(`Failed to clone repository: ${error.message}`);
    }
  }

  /**
   * The commit and branch that were actually cloned. A branch name is a moving
   * pointer; the SHA identifies exactly which code the artifact was built from.
   * Returns nulls rather than failing the build if git cannot report them.
   */
  async getHeadCommit(repoDir: string): Promise<{ sha: string | null; branch: string | null }> {
    try {
      const git = simpleGit(repoDir);
      const sha = (await git.revparse(['HEAD'])).trim();
      const branch = (await git.revparse(['--abbrev-ref', 'HEAD'])).trim();
      return { sha, branch: branch === 'HEAD' ? null : branch };
    } catch (error) {
      this.logger.warn(`Could not read HEAD commit in ${repoDir}: ${error.message}`);
      return { sha: null, branch: null };
    }
  }

  /**
   * Clean up temporary directory after build
   * @param tempDir - Path to the temporary directory
   */
  cleanupTempDir(tempDir: string): void {
    try {
      if (fs.existsSync(tempDir)) {
        this.logger.log(`🧹 Cleaning up temp directory: ${tempDir}`);
        fs.rmSync(tempDir, { recursive: true, force: true });
        this.logger.log(`✅ Temp directory cleaned up`);
      }
    } catch (error) {
      this.logger.error(`⚠️ Error cleaning up temp directory:`, error.message);
    }
  }
}
