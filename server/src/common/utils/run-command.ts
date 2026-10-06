import { spawn } from 'child_process';

/**
 * Run an external program WITHOUT a shell and with a real timeout.
 *
 * - `spawn(file, args)` passes each argument straight to the program, so shell
 *   metacharacters (; | $() `) in arguments are just text, never code.
 * - On timeout the child gets SIGTERM, then SIGKILL if it ignores that, and the
 *   promise rejects. Timers are always cleared when the process exits.
 * - Output is capped, keeping the END (where errors usually are).
 *
 * Note: killing a client such as `docker run` does not stop the container the
 * daemon is running; callers clean those up by name.
 */

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Kill the process after this many ms (default: no timeout) */
  timeoutMs?: number;
  /** Time between SIGTERM and SIGKILL (default 5s) */
  killGraceMs?: number;
  /** Keep at most this many bytes of combined output (default 2 MB) */
  maxOutputBytes?: number;
  /** Called with each output chunk as it arrives (for live log streaming) */
  onOutput?: (chunk: string) => void;
}

export interface RunResult {
  stdout: string;
  /** stdout + stderr interleaved in arrival order (for logs) */
  output: string;
}

export class CommandError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly timedOut: boolean,
    readonly output: string,
  ) {
    super(message);
    this.name = 'CommandError';
  }
}

/** Collects chunks, dropping the oldest data once over `limit` bytes */
class TailBuffer {
  private chunks: Buffer[] = [];
  private size = 0;
  truncated = false;

  constructor(private readonly limit: number) {}

  push(chunk: Buffer) {
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.size > this.limit && this.chunks.length > 0) {
      const excess = this.size - this.limit;
      const first = this.chunks[0];
      if (first.length <= excess) {
        this.chunks.shift();
        this.size -= first.length;
      } else {
        this.chunks[0] = first.subarray(excess);
        this.size -= excess;
      }
      this.truncated = true;
    }
  }

  toString() {
    const text = Buffer.concat(this.chunks).toString('utf8');
    return this.truncated ? `[... earlier output truncated ...]\n${text}` : text;
  }
}

export function runCommand(file: string, args: string[], options: RunOptions = {}) {
  const {
    cwd,
    env,
    timeoutMs,
    killGraceMs = 5000,
    maxOutputBytes = 2 * 1024 * 1024,
    onOutput,
  } = options;

  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout = new TailBuffer(maxOutputBytes);
    const output = new TailBuffer(maxOutputBytes);
    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;

    const timeoutTimer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGTERM');
          // Escalate if the process ignores SIGTERM
          killTimer = setTimeout(() => child.kill('SIGKILL'), killGraceMs);
        }, timeoutMs)
      : undefined;

    child.stdout.on('data', (chunk: Buffer) => {
      stdout.push(chunk);
      output.push(chunk);
      onOutput?.(chunk.toString('utf8'));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output.push(chunk);
      onOutput?.(chunk.toString('utf8'));
    });

    const finish = () => {
      clearTimeout(timeoutTimer);
      clearTimeout(killTimer);
    };

    child.on('error', (error) => {
      // e.g. ENOENT: the program is not installed
      finish();
      reject(new CommandError(`${file}: ${error.message}`, null, false, output.toString()));
    });

    child.on('close', (exitCode, signal) => {
      finish();
      const text = output.toString();
      if (timedOut) {
        reject(
          new CommandError(
            `${file} timed out after ${Math.round(timeoutMs / 1000)}s and was killed`,
            exitCode,
            true,
            text,
          ),
        );
      } else if (exitCode !== 0) {
        const reason = signal ? `was killed by ${signal}` : `exited with code ${exitCode}`;
        reject(new CommandError(`${file} ${args[0] ?? ''} ${reason}`, exitCode, false, text));
      } else {
        resolve({ stdout: stdout.toString(), output: text });
      }
    });
  });
}
