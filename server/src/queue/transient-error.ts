/**
 * A failure worth retrying (network hiccup, Docker daemon briefly unavailable).
 * Everything else — failing tests, a broken Dockerfile — fails the job at once,
 * because running it again would fail the same way.
 */
export class TransientError extends Error {}
