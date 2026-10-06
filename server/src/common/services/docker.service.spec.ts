import { detectNpmScripts, formatLabelArgs } from './docker.service';

describe('formatLabelArgs', () => {
  it('formats OCI labels with URL values', () => {
    expect(
      formatLabelArgs({
        'org.opencontainers.image.source': 'https://github.com/owner/repo',
        'dev.deployforge.build-id': '6ac48e22dda317540b5ba49e',
      }),
    ).toBe(
      '--label org.opencontainers.image.source=https://github.com/owner/repo ' +
        '--label dev.deployforge.build-id=6ac48e22dda317540b5ba49e',
    );
  });

  it('refuses values containing shell metacharacters', () => {
    expect(() => formatLabelArgs({ key: 'value; rm -rf /' })).toThrow(/unsafe label value/);
    expect(() => formatLabelArgs({ 'key=x $(whoami)': 'v' })).toThrow(/unsafe label key/);
  });
});

describe('detectNpmScripts', () => {
  it('returns no commands when there are no scripts', () => {
    expect(detectNpmScripts({})).toEqual({ startCommand: null, testCommand: null });
    expect(detectNpmScripts(undefined)).toEqual({ startCommand: null, testCommand: null });
  });

  it('detects start and test scripts', () => {
    expect(detectNpmScripts({ start: 'node index.js', test: 'jest' })).toEqual({
      startCommand: 'npm run start',
      testCommand: 'npm test',
    });
  });

  it('prefers `test` over test:unit and test:e2e', () => {
    const scripts = { test: 'jest', 'test:unit': 'jest unit', 'test:e2e': 'jest e2e' };
    expect(detectNpmScripts(scripts).testCommand).toBe('npm test');
  });

  it('falls back to test:unit, then test:e2e', () => {
    expect(detectNpmScripts({ 'test:unit': 'jest', 'test:e2e': 'jest e2e' }).testCommand).toBe(
      'npm run test:unit',
    );
    expect(detectNpmScripts({ 'test:e2e': 'jest e2e' }).testCommand).toBe('npm run test:e2e');
  });

  it("ignores npm init's placeholder test script", () => {
    const scripts = { test: 'echo "Error: no test specified" && exit 1' };
    expect(detectNpmScripts(scripts).testCommand).toBeNull();
  });
});
