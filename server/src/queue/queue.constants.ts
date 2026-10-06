import { ConfigService } from '@nestjs/config';
import { JobsOptions } from 'bullmq';
import { BuildConfigDto } from '../builds/dto/build-config.dto';

export const BUILD_QUEUE = 'builds';
export const DEPLOYMENT_QUEUE = 'deployments';

export interface BuildJobData {
  buildId: string;
  repoUrl: string;
  config: BuildConfigDto;
  /** Branch to build (default branch when unset) */
  branch?: string | null;
  /** Exact commit to build (webhook pushes); takes precedence over the branch tip */
  commitSha?: string | null;
}

export type DeploymentAction = 'deploy' | 'start' | 'restart' | 'stop' | 'delete';

export interface DeploymentJobData {
  buildId: string;
  action: DeploymentAction;
}

/** Keep finished jobs around for inspection, but bounded */
const retention: JobsOptions = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

/**
 * Builds retry transient failures (network, Docker daemon) with exponential
 * backoff: 10s, 20s. Deterministic failures throw UnrecoverableError instead.
 */
export const BUILD_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 10_000 },
  ...retention,
};

/** Deploy actions are user-triggered side effects: never retried automatically */
export const DEPLOYMENT_JOB_OPTIONS: JobsOptions = { attempts: 1, ...retention };

/**
 * BullMQ connection from REDIS_URL (redis://[:password@]host:port[/db]).
 * `failFast` (API side): when Redis is down, adding a job errors immediately
 * instead of hanging the HTTP request until Redis comes back.
 */
export function redisConnection(config: ConfigService, failFast: boolean) {
  const url = new URL(config.get<string>('REDIS_URL') || 'redis://localhost:6379');
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: Number(url.pathname.slice(1) || 0),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    ...(failFast ? { enableOfflineQueue: false } : {}),
  };
}

/**
 * queue.add() waits for the Redis connection to be ready, and the client keeps
 * reconnecting forever, so without a cap an HTTP request would hang while Redis
 * is down. After `timeoutMs` the caller answers 503 instead. (The pending add may
 * still land later; processors ignore jobs whose build was already finalised.)
 */
export async function addJob<T>(
  queue: { add: (name: string, data: T, opts: JobsOptions) => Promise<unknown> },
  name: string,
  data: T,
  opts: JobsOptions,
  timeoutMs = 5000,
): Promise<void> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Redis did not accept the job within ${timeoutMs}ms`)),
      timeoutMs,
    );
  });
  try {
    await Promise.race([queue.add(name, data, opts), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
