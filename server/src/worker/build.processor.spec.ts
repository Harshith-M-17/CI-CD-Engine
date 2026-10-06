import { UnrecoverableError } from 'bullmq';
import { BuildProcessor } from './build.processor';
import { TransientError } from '../queue/transient-error';

const events = {
  publishBuild: jest.fn(),
  logStream: () => ({ write: () => undefined, flush: async () => undefined }),
};

const BUILD_ID = '6ac48e22dda317540b5ba49e';

const buildDoc = () => ({
  id: BUILD_ID,
  status: 'queued',
  logs: '',
  steps: {
    clone: { status: 'pending', logs: '' },
    build: { status: 'pending', logs: '' },
    test: { status: 'pending', logs: '' },
  },
  artifact: { status: 'pending' },
  save: jest.fn().mockResolvedValue(undefined),
});

const job = (attemptsMade: number) =>
  ({
    id: BUILD_ID,
    attemptsMade,
    opts: { attempts: 3 },
    data: { buildId: BUILD_ID, repoUrl: 'https://github.com/o/r', config: {} },
  }) as never;

describe('BuildProcessor retry policy', () => {
  let build: ReturnType<typeof buildDoc>;
  const buildModel = { findById: jest.fn() };
  const git = { cloneRepository: jest.fn(), cleanupTempDir: jest.fn() };
  const docker = { cleanupDockerImage: jest.fn() };
  let processor: BuildProcessor;

  beforeEach(() => {
    jest.resetAllMocks();
    build = buildDoc();
    buildModel.findById.mockResolvedValue(build);
    processor = new BuildProcessor(
      buildModel as never,
      {} as never, // project model (unused: these builds have no project)
      git as never,
      docker as never,
      { get: () => undefined } as never,
      {} as never, // deployments service
      events as never,
    );
  });

  it('retries a network failure: build goes back to queued and the error is rethrown', async () => {
    git.cloneRepository.mockRejectedValue(new Error('Could not resolve host: github.com'));

    const error = await processor.process(job(0)).catch((e) => e);

    expect(error).toBeInstanceOf(TransientError); // BullMQ will retry after the backoff
    expect(build.status).toBe('queued');
    expect(build.logs).toMatch(/Attempt 1\/3 failed.*\n.*Retrying in 10s/);
  });

  it('gives up after the last attempt', async () => {
    git.cloneRepository.mockRejectedValue(new Error('Could not resolve host: github.com'));

    const error = await processor.process(job(2)).catch((e) => e);

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(build.status).toBe('failed');
    expect(build.steps.clone.status).toBe('failure');
  });

  it('does not retry a failure that would repeat (repository not found)', async () => {
    git.cloneRepository.mockRejectedValue(new Error('remote: Repository not found.'));

    const error = await processor.process(job(0)).catch((e) => e);

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(build.status).toBe('failed');
  });

  it('starts every attempt from a clean slate', async () => {
    build.steps.clone = { status: 'failure', logs: 'old error' };
    git.cloneRepository.mockRejectedValue(new Error('remote: Repository not found.'));

    await processor.process(job(1)).catch(() => undefined);

    expect(build.logs).toContain('Attempt 2/3');
  });
});
