import { execSync } from 'child_process';
import { CommandError, runCommand } from './run-command';

const node = process.execPath;

/** True if a process with this pid still exists */
function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('runCommand', () => {
  it('returns stdout and interleaved output on success', async () => {
    const result = await runCommand(node, [
      '-e',
      'console.log("out"); console.error("err"); console.log("out2")',
    ]);
    expect(result.stdout).toBe('out\nout2\n');
    expect(result.output).toContain('err');
  });

  it('passes arguments literally, never through a shell', async () => {
    const tricky = 'a; echo INJECTED $(whoami) `id`';
    const result = await runCommand(node, ['-e', 'console.log(process.argv[1])', tricky]);
    expect(result.stdout.trim()).toBe(tricky);
  });

  it('rejects with the exit code and output on failure', async () => {
    const error = await runCommand(node, ['-e', 'console.error("boom"); process.exit(3)']).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(CommandError);
    expect(error.exitCode).toBe(3);
    expect(error.timedOut).toBe(false);
    expect(error.output).toContain('boom');
  });

  it('kills a process that runs past its timeout', async () => {
    const started = Date.now();
    const error = await runCommand(
      node,
      ['-e', 'console.log(process.pid); setInterval(() => {}, 1000)'],
      {
        timeoutMs: 300,
      },
    ).catch((e) => e);

    expect(error.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(isAlive(Number(error.output.trim()))).toBe(false);
  });

  it('escalates to SIGKILL when the process ignores SIGTERM', async () => {
    const script =
      'process.on("SIGTERM", () => {}); console.log(process.pid); setInterval(() => {}, 1000)';
    const error = await runCommand(node, ['-e', script], {
      timeoutMs: 300,
      killGraceMs: 300,
    }).catch((e) => e);

    expect(error.timedOut).toBe(true);
    expect(isAlive(Number(error.output.trim()))).toBe(false);
  });

  it('keeps only the tail of very large output', async () => {
    const result = await runCommand(
      node,
      ['-e', 'process.stdout.write("x".repeat(5000)); process.stdout.write("THE-END")'],
      { maxOutputBytes: 100 },
    );
    expect(result.output).toContain('truncated');
    expect(result.output.endsWith('THE-END')).toBe(true);
  });

  it('reports a missing program clearly', async () => {
    const error = await runCommand('definitely-not-a-real-program-df', []).catch((e) => e);
    expect(error).toBeInstanceOf(CommandError);
    expect(error.message).toMatch(/ENOENT/);
  });

  it('leaves no stray child processes behind after a timeout', async () => {
    const marker = `df-marker-${Date.now()}`;
    await runCommand(node, ['-e', 'setInterval(() => {}, 1000)', marker], { timeoutMs: 200 }).catch(
      () => undefined,
    );
    const ps = execSync('ps -A -o command').toString();
    expect(ps).not.toContain(marker);
  });
});

describe('runCommand streaming', () => {
  it('delivers output chunks while the process is still running', async () => {
    const seen: { text: string; at: number }[] = [];
    const started = Date.now();
    await runCommand(
      process.execPath,
      ['-e', 'console.log("first"); setTimeout(() => console.log("second"), 300)'],
      { onOutput: (text) => seen.push({ text, at: Date.now() - started }) },
    );
    const first = seen.find((c) => c.text.includes('first'));
    const second = seen.find((c) => c.text.includes('second'));
    expect(first.at).toBeLessThan(second.at - 200); // "first" arrived well before the exit
  });
});
