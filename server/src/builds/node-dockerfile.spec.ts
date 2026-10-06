import { generateNodeDockerfile } from './node-dockerfile';
import { RepoFacts, ResolvedBuildConfig } from './build-config';

const facts: RepoFacts = {
  hasDockerfile: false,
  hasPackageJson: true,
  scripts: {},
  npmLockfile: 'package-lock.json',
  hasServerJs: false,
};

const config: ResolvedBuildConfig = {
  runtime: 'node',
  nodeVersion: '24',
  installCommand: 'npm ci',
  buildCommand: 'npm run build',
  testCommand: 'npm test',
  startCommand: 'npm start',
  containerPort: 8080,
};

describe('generateNodeDockerfile', () => {
  const dockerfile = generateNodeDockerfile(config, facts);

  it('builds in the full image and runs in the slim image as a non-root user', () => {
    expect(dockerfile).toContain('FROM node:24 AS build');
    expect(dockerfile).toContain('FROM node:24-slim');
    expect(dockerfile).toContain('COPY --from=build --chown=node:node /app /app');
    expect(dockerfile).toContain('USER node');
  });

  it('copies manifests before the source so the install layer is cached', () => {
    const copyManifests = dockerfile.indexOf('COPY package.json package-lock.json ./');
    const install = dockerfile.indexOf('RUN ["sh","-c","npm ci"]');
    const copySource = dockerfile.indexOf('COPY . .');
    expect(copyManifests).toBeGreaterThan(-1);
    expect(copyManifests).toBeLessThan(install);
    expect(install).toBeLessThan(copySource);
  });

  it('sets the port and execs the start command', () => {
    expect(dockerfile).toContain('ENV PORT=8080');
    expect(dockerfile).toContain('EXPOSE 8080');
    expect(dockerfile).toContain('CMD ["sh","-c","exec npm start"]');
  });

  it('omits skipped steps', () => {
    const minimal = generateNodeDockerfile(
      { ...config, buildCommand: '', startCommand: '' },
      { ...facts, npmLockfile: null },
    );
    expect(minimal).not.toContain('npm run build');
    expect(minimal).toContain('COPY package.json ./');
    expect(minimal).toContain('No start command configured');
  });

  it('keeps a hostile command inside one JSON instruction', () => {
    const hostile = generateNodeDockerfile(
      { ...config, buildCommand: 'echo "x"\nUSER root' },
      facts,
    );
    expect(hostile).toContain('RUN ["sh","-c","echo \\"x\\"\\nUSER root"]');
    expect(hostile.split('\n').filter((line) => line === 'USER root')).toHaveLength(0);
  });
});
