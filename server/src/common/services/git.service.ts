import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { runCommand } from '../utils/run-command';

/** Folder names this service creates: <buildId> or deploy-<buildId> (legacy) */
const WORKSPACE_ENTRY = /^(deploy-)?[a-f\d]{24}$/;

/**
 * Environment for every git command. Builds must not borrow the host user's git
 * setup: no global/system config (url rewrites, credential helpers such as the
 * macOS keychain) and no interactive prompts that would hang a build.
 */
const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GCM_INTERACTIVE: 'never',
};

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
   * Shallow-clone a public repository into the workspace. The git process is
   * killed if it runs longer than `timeoutMs`.
   * @returns Path to the cloned repository
   */
  async cloneRepository(
    repoUrl: string,
    buildId: string,
    timeoutMs: number,
    ref: { branch?: string | null; commitSha?: string | null } = {},
    onOutput?: (chunk: string) => void,
  ): Promise<string> {
    const tempDir = path.join(this.workspaceRoot, buildId);

    try {
      this.logger.log(`📂 Creating temp directory: ${tempDir}`);
      fs.mkdirSync(this.workspaceRoot, { recursive: true });

      // A crashed earlier run can leave this folder behind; git refuses to clone into it
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }

      this.logger.log(`📥 Cloning ${repoUrl} (${ref.commitSha ?? ref.branch ?? 'default branch'})`);
      const git = (args: string[], cwd?: string) =>
        runCommand(
          'git',
          ['-c', 'credential.helper=', '-c', 'advice.detachedHead=false', ...args],
          {
            env: GIT_ENV,
            timeoutMs,
            cwd,
            onOutput,
          },
        );

      if (ref.commitSha) {
        // Exactly the pushed commit, even if the branch has moved on since the push
        fs.mkdirSync(tempDir);
        await git(['init', '--quiet'], tempDir);
        await git(['remote', 'add', 'origin', repoUrl], tempDir);
        await git(['fetch', '--depth', '1', '--no-tags', 'origin', ref.commitSha], tempDir);
        await git(['checkout', '--quiet', '--detach', 'FETCH_HEAD'], tempDir);
      } else {
        await git([
          'clone',
          '--depth',
          '1',
          '--single-branch',
          '--no-tags',
          ...(ref.branch ? ['--branch', ref.branch] : []),
          '--', // everything after this is a positional argument, never an option
          repoUrl,
          tempDir,
        ]);
      }

      this.logger.log(`✅ Repository cloned successfully to ${tempDir}`);
      return tempDir;
    } catch (error) {
      this.logger.error(`❌ Error cloning repository:`, error.message);
      // git prints the real reason (e.g. "repository not found") on stderr
      const detail = error.output?.trim() ? `\n${error.output.trim()}` : '';
      this.cleanupTempDir(tempDir);
      throw new Error(`Failed to clone repository: ${error.message}${detail}`);
    }
  }

  /**
   * The commit and branch that were actually cloned. A branch name is a moving
   * pointer; the SHA identifies exactly which code the artifact was built from.
   * Returns nulls rather than failing the build if git cannot report them.
   */
  async getHeadCommit(repoDir: string): Promise<{ sha: string | null; branch: string | null }> {
    try {
      const git = (...args: string[]) =>
        runCommand('git', ['-C', repoDir, ...args], { env: GIT_ENV, timeoutMs: 15000 });
      const sha = (await git('rev-parse', 'HEAD')).stdout.trim();
      const branch = (await git('rev-parse', '--abbrev-ref', 'HEAD')).stdout.trim();
      return { sha, branch: branch === 'HEAD' ? null : branch };
    } catch (error) {
      this.logger.warn(`Could not read HEAD commit in ${repoDir}: ${error.message}`);
      return { sha: null, branch: null };
    }
  }

  /**
   * Remove clone folders left behind by builds that were killed (e.g. by a
   * restart). Only folder names this service creates are touched, so pointing
   * BUILD_WORKSPACE_DIR at a shared directory cannot delete unrelated files.
   */
  sweepWorkspace(): number {
    if (!fs.existsSync(this.workspaceRoot)) {
      return 0;
    }
    const stale = fs.readdirSync(this.workspaceRoot).filter((name) => WORKSPACE_ENTRY.test(name));
    for (const name of stale) {
      fs.rmSync(path.join(this.workspaceRoot, name), { recursive: true, force: true });
    }
    return stale.length;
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
