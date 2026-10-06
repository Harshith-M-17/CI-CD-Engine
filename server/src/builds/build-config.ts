import * as fs from 'fs';
import * as path from 'path';
import { BuildConfigDto, NodeVersion } from './dto/build-config.dto';

export const DEFAULT_NODE_VERSION: NodeVersion = '24';
export const DEFAULT_CONTAINER_PORT = 3000;

/** What a cloned repository contains, as far as building it is concerned */
export interface RepoFacts {
  hasDockerfile: boolean;
  hasPackageJson: boolean;
  scripts: Record<string, string>;
  /** npm lockfile that makes `npm ci` possible, if any */
  npmLockfile: 'package-lock.json' | 'npm-shrinkwrap.json' | null;
  hasServerJs: boolean;
}

/** The settings a build actually used ('' = step skipped, null = not applicable) */
export interface ResolvedBuildConfig {
  runtime: 'node' | 'dockerfile';
  nodeVersion: NodeVersion | null;
  installCommand: string | null;
  buildCommand: string | null;
  testCommand: string;
  startCommand: string | null;
  containerPort: number;
}

export type ConfigSource = 'configured' | 'detected' | 'default' | 'n/a';
export type ConfigSources = Record<keyof ResolvedBuildConfig, ConfigSource>;

export class BuildConfigError extends Error {}

// `npm init` writes this placeholder test script, which always exits 1
const NPM_PLACEHOLDER_TEST = /no test specified/i;

export function inspectRepo(dir: string): RepoFacts {
  const exists = (file: string) => fs.existsSync(path.join(dir, file));
  let scripts: Record<string, string> = {};

  if (exists('package.json')) {
    try {
      scripts = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts || {};
    } catch (error) {
      throw new BuildConfigError(`package.json is not valid JSON: ${error.message}`);
    }
  }

  return {
    hasDockerfile: exists('Dockerfile'),
    hasPackageJson: exists('package.json'),
    scripts,
    npmLockfile: exists('package-lock.json')
      ? 'package-lock.json'
      : exists('npm-shrinkwrap.json')
        ? 'npm-shrinkwrap.json'
        : null,
    hasServerJs: exists('server.js'),
  };
}

/**
 * `test` is preferred because it is the npm convention; `test:unit` and
 * `test:e2e` are fallbacks (e2e suites often need services a build container lacks).
 */
export function detectTestCommand(scripts: Record<string, string> = {}): string | null {
  const isReal = (name: string) =>
    typeof scripts[name] === 'string' && !NPM_PLACEHOLDER_TEST.test(scripts[name]);
  const script = ['test', 'test:unit', 'test:e2e'].find(isReal);
  if (!script) {
    return null;
  }
  return script === 'test' ? 'npm test' : `npm run ${script}`;
}

/**
 * Merge requested settings with what the repository contains.
 * Precedence for every field: configured > detected > default.
 */
export function resolveBuildConfig(
  requested: BuildConfigDto = {},
  facts: RepoFacts,
): { config: ResolvedBuildConfig; sources: ConfigSources } {
  const sources = {} as ConfigSources;
  const pick = <K extends keyof ResolvedBuildConfig>(
    key: K,
    configured: ResolvedBuildConfig[K] | undefined,
    detected: ResolvedBuildConfig[K] | null | undefined,
    fallback: ResolvedBuildConfig[K],
  ): ResolvedBuildConfig[K] => {
    if (configured !== undefined) {
      sources[key] = 'configured';
      return configured;
    }
    if (detected !== null && detected !== undefined) {
      sources[key] = 'detected';
      return detected;
    }
    sources[key] = 'default';
    return fallback;
  };

  // Runtime: repo Dockerfile, or a Dockerfile we generate for Node.js
  const wantsRuntime =
    requested.runtime && requested.runtime !== 'auto' ? requested.runtime : undefined;
  const runtime = pick(
    'runtime',
    wantsRuntime,
    facts.hasDockerfile ? 'dockerfile' : 'node',
    'node',
  );

  if (runtime === 'dockerfile' && !facts.hasDockerfile) {
    throw new BuildConfigError(
      'Runtime "dockerfile" was selected but the repository has no Dockerfile',
    );
  }
  if (runtime === 'node' && !facts.hasPackageJson) {
    throw new BuildConfigError(
      'No package.json found. DeployForge can build Node.js apps, or any repository with a Dockerfile.',
    );
  }

  const testCommand = pick(
    'testCommand',
    requested.testCommand,
    detectTestCommand(facts.scripts),
    '',
  );
  const containerPort = pick(
    'containerPort',
    requested.containerPort,
    null,
    DEFAULT_CONTAINER_PORT,
  );

  // With a repo Dockerfile, the Dockerfile defines install/build/start itself
  if (runtime === 'dockerfile') {
    for (const key of ['nodeVersion', 'installCommand', 'buildCommand', 'startCommand'] as const) {
      sources[key] = 'n/a';
    }
    return {
      config: {
        runtime,
        nodeVersion: null,
        installCommand: null,
        buildCommand: null,
        testCommand,
        startCommand: null,
        containerPort,
      },
      sources,
    };
  }

  const config: ResolvedBuildConfig = {
    runtime,
    nodeVersion: pick('nodeVersion', requested.nodeVersion, null, DEFAULT_NODE_VERSION),
    // `npm ci` installs exactly what the lockfile says (reproducible); fails if it is out of date
    installCommand: pick(
      'installCommand',
      requested.installCommand,
      facts.npmLockfile ? 'npm ci' : null,
      'npm install',
    ),
    buildCommand: pick(
      'buildCommand',
      requested.buildCommand,
      facts.scripts.build ? 'npm run build' : null,
      '',
    ),
    testCommand,
    startCommand: pick(
      'startCommand',
      requested.startCommand,
      facts.scripts.start ? 'npm start' : facts.hasServerJs ? 'node server.js' : null,
      '',
    ),
    containerPort,
  };
  return { config, sources };
}

/** Human-readable summary for the build log */
export function describeConfig(
  config: ResolvedBuildConfig,
  sources: ConfigSources,
  requested: BuildConfigDto = {},
): string {
  const lines = (Object.keys(config) as (keyof ResolvedBuildConfig)[])
    .filter((key) => sources[key] !== 'n/a')
    .map((key) => {
      const value = config[key] === '' ? '(skip)' : String(config[key]);
      return `  ${key}: ${value}  [${sources[key]}]`;
    });

  const ignored = (
    ['installCommand', 'buildCommand', 'startCommand', 'nodeVersion'] as const
  ).filter((key) => sources[key] === 'n/a' && requested[key] !== undefined);
  if (ignored.length > 0) {
    lines.push(`  note: ${ignored.join(', ')} ignored because the repository Dockerfile is used`);
  }
  return `Build settings:\n${lines.join('\n')}`;
}
