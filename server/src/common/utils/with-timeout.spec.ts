import { withTimeout } from './with-timeout';

describe('withTimeout', () => {
  afterEach(() => jest.useRealTimers());

  it('resolves with the value when the promise settles in time', async () => {
    await expect(withTimeout(Promise.resolve('done'), 1000, 'timed out')).resolves.toBe('done');
  });

  it('rejects with the timeout message when the promise is too slow', async () => {
    jest.useFakeTimers();
    const never = new Promise<string>(() => undefined);
    const result = withTimeout(never, 1000, 'timed out');
    jest.advanceTimersByTime(1000);
    await expect(result).rejects.toThrow('timed out');
  });

  it('clears its timer once the promise settles', async () => {
    jest.useFakeTimers();
    await withTimeout(Promise.resolve('done'), 1000, 'timed out');
    expect(jest.getTimerCount()).toBe(0);
  });
});
