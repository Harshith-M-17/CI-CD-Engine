import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { HealthCheckService } from './health-check.service';

/** A real HTTP server standing in for the deployed app */
function startApp(
  handler: (path: string) => number,
  delayStartMs = 0,
): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      res.statusCode = handler(req.url ?? '/');
      res.end('ok');
    });
    setTimeout(
      () =>
        server.listen(0, '127.0.0.1', () =>
          resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
        ),
      delayStartMs,
    );
  });
}

describe('HealthCheckService', () => {
  const docker = { getContainerState: jest.fn() };
  const health = new HealthCheckService(docker as never);
  let app: { server: Server; url: string } | undefined;

  beforeEach(() => docker.getContainerState.mockResolvedValue({ status: 'running', exitCode: 0 }));
  afterEach(() => app?.server.close());

  const check = (path: string | null, timeoutMs = 3000) =>
    health.waitUntilHealthy({
      containerId: 'c1',
      baseUrl: app.url,
      path,
      timeoutMs,
      intervalMs: 100,
    });

  it('is healthy when the configured endpoint answers 2xx', async () => {
    app = await startApp((path) => (path === '/health' ? 200 : 404));
    expect(await check('/health')).toMatchObject({
      healthy: true,
      path: '/health',
      httpStatus: 200,
    });
  });

  it('treats a 404 on "/" as healthy by default (the server is answering)', async () => {
    app = await startApp(() => 404);
    expect(await check(null)).toMatchObject({ healthy: true, path: '/', httpStatus: 404 });
  });

  it('requires 2xx/3xx from a configured endpoint, and gives up at the timeout', async () => {
    app = await startApp(() => 404);
    const result = await check('/health', 700);
    expect(result).toMatchObject({ healthy: false, httpStatus: 404, exited: false });
    expect(result.error).toMatch(/not healthy within 1s \(last: GET \/health returned HTTP 404\)/);
  });

  it('treats 5xx as unhealthy even on the default path', async () => {
    app = await startApp(() => 503);
    expect((await check(null, 500)).healthy).toBe(false);
  });

  it('keeps retrying while the app is still starting up (connection refused at first)', async () => {
    // Reserve a free port, then start checking before anything listens on it
    const probe = await startApp(() => 200);
    const port = (probe.server.address() as AddressInfo).port;
    await new Promise((resolve) => probe.server.close(resolve));
    const url = `http://127.0.0.1:${port}`;

    const pending = health.waitUntilHealthy({
      containerId: 'c1',
      baseUrl: url,
      path: null,
      timeoutMs: 5000,
      intervalMs: 100,
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    app = { server: createServer((_req, res) => res.end('up')).listen(port, '127.0.0.1'), url };

    const result = await pending;
    expect(result).toMatchObject({ healthy: true, httpStatus: 200 });
    expect(result.attempts).toBeGreaterThan(3); // refused several times, then healthy
  });

  it('fails fast when the container exits', async () => {
    app = await startApp(() => 200);
    docker.getContainerState.mockResolvedValue({ status: 'exited', exitCode: 1 });
    const started = Date.now();
    const result = await check(null, 10_000);
    expect(result).toMatchObject({ healthy: false, exited: true });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
