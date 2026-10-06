import * as fs from 'fs';
import {
  appRunArgs,
  buildImageArgs,
  ROLE_LABEL,
  testRunArgs,
  writeEnvFile,
} from './docker.service';

const limits = { memory: '1g', cpus: '1', pidsLimit: 512 };
const IMAGE_ID = 'sha256:abc';

/** Value following `flag` in an argument list */
const valueOf = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe('buildImageArgs', () => {
  it('passes the Dockerfile, tag, labels and context as separate arguments', () => {
    const args = buildImageArgs({
      contextDir: '/tmp/My Repo; rm -rf /',
      dockerfile: 'Dockerfile.deployforge',
      imageRef: 'deployforge/o/r:abc-123',
      labels: { 'org.opencontainers.image.source': 'https://github.com/o/r' },
    });
    expect(args.slice(0, 2)).toEqual(['build', '--progress=plain']);
    expect(valueOf(args, '--file')).toBe('/tmp/My Repo; rm -rf /Dockerfile.deployforge');
    expect(valueOf(args, '--tag')).toBe('deployforge/o/r:abc-123');
    expect(valueOf(args, '--label')).toBe('org.opencontainers.image.source=https://github.com/o/r');
    // A path with shell metacharacters is a single argument, never parsed by a shell
    expect(args[args.length - 1]).toBe('/tmp/My Repo; rm -rf /');
  });
});

describe('testRunArgs', () => {
  const args = testRunArgs({
    image: IMAGE_ID,
    testCommand: 'npm test',
    containerName: 'deployforge-test-1',
    buildId: '1',
    limits,
  });

  it('runs the local image only, with a name and role label for cleanup', () => {
    expect(args).toContain('--pull=never');
    expect(valueOf(args, '--name')).toBe('deployforge-test-1');
    expect(args).toContain(`${ROLE_LABEL}=test`);
  });

  it('applies resource limits and CI environment', () => {
    expect(valueOf(args, '--memory')).toBe('1g');
    expect(valueOf(args, '--pids-limit')).toBe('512');
    expect(args).toContain('CI=true');
  });

  it('runs the command through sh -c inside the container, after the image', () => {
    expect(valueOf(args, '--entrypoint')).toBe('sh');
    expect(args.slice(-3)).toEqual([IMAGE_ID, '-c', 'npm test']);
  });
});

describe('appRunArgs', () => {
  const args = appRunArgs({
    image: IMAGE_ID,
    containerName: 'platform-1',
    hostPort: 50000,
    containerPort: 8080,
    buildId: '1',
    limits,
    envFile: '/tmp/deployforge-env-x/env',
  });

  it('runs detached with an init process and no image pulls', () => {
    expect(args).toEqual(expect.arrayContaining(['--detach', '--init', '--pull=never']));
  });

  it('passes the environment as a file, never as KEY=value arguments', () => {
    expect(valueOf(args, '--env-file')).toBe('/tmp/deployforge-env-x/env');
    expect(args).not.toContain('--env');
    expect(valueOf(args, '--publish')).toBe('127.0.0.1:50000:8080');
  });

  it('applies resource limits and ends with the image', () => {
    expect(valueOf(args, '--cpus')).toBe('1');
    expect(args).toContain(`${ROLE_LABEL}=app`);
    expect(args[args.length - 1]).toBe(IMAGE_ID);
  });
});

describe('writeEnvFile', () => {
  it('writes KEY=value lines readable only by the owner, and removes them', async () => {
    const file = await writeEnvFile({ PORT: '3000', DATABASE_URL: 'postgres://u:p@db/x?a=b' });
    expect(fs.readFileSync(file.path, 'utf8')).toBe(
      'PORT=3000\nDATABASE_URL=postgres://u:p@db/x?a=b\n',
    );
    expect(fs.statSync(file.path).mode & 0o777).toBe(0o600);
    await file.remove();
    expect(fs.existsSync(file.path)).toBe(false);
  });

  it('refuses values that would inject extra lines', async () => {
    await expect(writeEnvFile({ A: 'x\nEVIL=1' })).rejects.toThrow(
      /Invalid environment variable A/,
    );
  });
});
