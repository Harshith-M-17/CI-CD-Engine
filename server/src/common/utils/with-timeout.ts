/**
 * Rejects if `promise` does not settle within `ms`, and always clears the timer.
 *
 * Note: this only stops *waiting*. The underlying git/docker process keeps
 * running until it exits on its own (real process termination is Phase 3).
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
