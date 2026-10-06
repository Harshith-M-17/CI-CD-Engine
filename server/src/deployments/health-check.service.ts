import { Injectable } from '@nestjs/common';
import { DockerService } from '../common/services/docker.service';

export const DEFAULT_STARTUP_TIMEOUT_SECONDS = 60;

export interface HealthCheckOptions {
  containerId: string;
  /** e.g. http://127.0.0.1:50123 */
  baseUrl: string;
  /** Configured endpoint, or null for the default "/" */
  path: string | null;
  timeoutMs: number;
  intervalMs?: number;
}

export interface HealthResult {
  healthy: boolean;
  path: string;
  httpStatus: number | null;
  latencyMs: number | null;
  attempts: number;
  /** Why it is unhealthy */
  error: string | null;
  /** The container stopped while we waited (vs. never answering) */
  exited: boolean;
}

/**
 * HTTP health check after a container starts. A running process is not the same
 * as a working app (it may still be connecting to its database, or listening on
 * the wrong port); only an HTTP answer proves it serves requests.
 *
 * - configured path (e.g. /health): the app must answer 2xx/3xx;
 * - default "/": any answer below 500 counts (many apps have no route at "/").
 */
@Injectable()
export class HealthCheckService {
  constructor(private readonly docker: DockerService) {}

  async waitUntilHealthy(options: HealthCheckOptions): Promise<HealthResult> {
    const { containerId, baseUrl, timeoutMs, intervalMs = 1000 } = options;
    const path = options.path || '/';
    const strict = Boolean(options.path);
    const deadline = Date.now() + timeoutMs;
    let attempts = 0;
    let lastError = 'no response yet';
    let lastStatus: number | null = null;

    while (Date.now() < deadline) {
      attempts++;
      // A crashed app will never become healthy: fail fast instead of waiting it out
      const state = await this.docker.getContainerState(containerId);
      if (state?.status !== 'running') {
        return {
          healthy: false,
          path,
          httpStatus: null,
          latencyMs: null,
          attempts,
          exited: true,
          error: `the container ${state?.status ?? 'disappeared'} (exit code ${state?.exitCode ?? 'unknown'}) before it became healthy`,
        };
      }

      const started = Date.now();
      try {
        const response = await fetch(baseUrl + path, {
          redirect: 'manual', // a redirect is an answer; do not follow it elsewhere
          signal: AbortSignal.timeout(2000),
        });
        await response.body?.cancel();
        lastStatus = response.status;
        const ok = strict ? response.status < 400 : response.status < 500;
        if (ok) {
          return {
            healthy: true,
            path,
            httpStatus: response.status,
            latencyMs: Date.now() - started,
            attempts,
            exited: false,
            error: null,
          };
        }
        lastError = `GET ${path} returned HTTP ${response.status}`;
      } catch (error) {
        // ECONNREFUSED while the app is still starting, or a 2 s timeout
        lastError = `GET ${path} failed: ${error.cause?.code ?? error.name ?? error.message}`;
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }

    return {
      healthy: false,
      path,
      httpStatus: lastStatus,
      latencyMs: null,
      attempts,
      exited: false,
      error: `not healthy within ${Math.round(timeoutMs / 1000)}s (last: ${lastError})`,
    };
  }
}
