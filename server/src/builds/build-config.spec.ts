import {
  BuildConfigError,
  describeConfig,
  detectTestCommand,
  RepoFacts,
  resolveBuildConfig,
} from './build-config';

const nodeRepo = (overrides: Partial<RepoFacts> = {}): RepoFacts => ({
  hasDockerfile: false,
  hasPackageJson: true,
  scripts: { start: 'node index.js', test: 'jest', build: 'tsc' },
  npmLockfile: 'package-lock.json',
  hasServerJs: false,
  ...overrides,
});

describe('detectTestCommand', () => {
  it('returns null when there are no test scripts', () => {
    expect(detectTestCommand({})).toBeNull();
    expect(detectTestCommand(undefined)).toBeNull();
  });

  it('prefers `test` over test:unit and test:e2e', () => {
    expect(detectTestCommand({ test: 'jest', 'test:unit': 'x', 'test:e2e': 'y' })).toBe('npm test');
  });

  it('falls back to test:unit, then test:e2e', () => {
    expect(detectTestCommand({ 'test:unit': 'x', 'test:e2e': 'y' })).toBe('npm run test:unit');
    expect(detectTestCommand({ 'test:e2e': 'y' })).toBe('npm run test:e2e');
  });

  it("ignores npm init's placeholder test script", () => {
    expect(detectTestCommand({ test: 'echo "Error: no test specified" && exit 1' })).toBeNull();
  });
});

describe('resolveBuildConfig', () => {
  it('auto-detects everything for a Node.js repo', () => {
    const { config, sources } = resolveBuildConfig({}, nodeRepo());
    expect(config).toEqual({
      runtime: 'node',
      nodeVersion: '24',
      installCommand: 'npm ci',
      buildCommand: 'npm run build',
      testCommand: 'npm test',
      startCommand: 'npm start',
      containerPort: 3000,
    });
    expect(sources).toMatchObject({
      runtime: 'detected',
      nodeVersion: 'default',
      installCommand: 'detected',
      containerPort: 'default',
    });
  });

  it('uses npm install without a lockfile, and skips missing build/test steps', () => {
    const { config } = resolveBuildConfig(
      {},
      nodeRepo({ npmLockfile: null, scripts: {}, hasServerJs: true }),
    );
    expect(config).toMatchObject({
      installCommand: 'npm install',
      buildCommand: '',
      testCommand: '',
      startCommand: 'node server.js',
    });
  });

  it('lets configured values win, including "" to skip a step', () => {
    const { config, sources } = resolveBuildConfig(
      { nodeVersion: '22', testCommand: '', containerPort: 8080, installCommand: 'npm install' },
      nodeRepo(),
    );
    expect(config).toMatchObject({
      nodeVersion: '22',
      testCommand: '',
      containerPort: 8080,
      installCommand: 'npm install',
    });
    expect(sources.testCommand).toBe('configured');
  });

  it('uses the repo Dockerfile when present; install/build/start do not apply', () => {
    const { config, sources } = resolveBuildConfig({}, nodeRepo({ hasDockerfile: true }));
    expect(config).toMatchObject({
      runtime: 'dockerfile',
      installCommand: null,
      startCommand: null,
      testCommand: 'npm test',
    });
    expect(sources.installCommand).toBe('n/a');
  });

  it('can force a generated Dockerfile even when the repo has one', () => {
    const { config } = resolveBuildConfig({ runtime: 'node' }, nodeRepo({ hasDockerfile: true }));
    expect(config.runtime).toBe('node');
  });

  it('rejects impossible combinations with a clear error', () => {
    expect(() => resolveBuildConfig({ runtime: 'dockerfile' }, nodeRepo())).toThrow(
      BuildConfigError,
    );
    expect(() => resolveBuildConfig({}, nodeRepo({ hasPackageJson: false }))).toThrow(
      /No package.json found/,
    );
  });
});

describe('describeConfig', () => {
  it('lists each setting with where it came from', () => {
    const { config, sources } = resolveBuildConfig({ testCommand: '' }, nodeRepo());
    const text = describeConfig(config, sources);
    expect(text).toContain('installCommand: npm ci  [detected]');
    expect(text).toContain('testCommand: (skip)  [configured]');
  });

  it('notes settings ignored because the repo Dockerfile is used', () => {
    const requested = { startCommand: 'node x.js' };
    const { config, sources } = resolveBuildConfig(requested, nodeRepo({ hasDockerfile: true }));
    expect(describeConfig(config, sources, requested)).toContain('startCommand ignored');
  });
});
