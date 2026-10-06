import { createHmac, timingSafeEqual } from 'crypto';

/**
 * GitHub signs each delivery: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(secret, body).
 * The HMAC must be computed over the exact raw bytes received (re-serialised JSON
 * would differ), and compared in constant time so response timing does not leak
 * how much of a forged signature was right.
 */
export function verifyGithubSignature(
  secret: string | undefined,
  rawBody: Buffer | undefined,
  header: string | undefined,
): boolean {
  if (!secret || !rawBody || typeof header !== 'string' || !header.startsWith('sha256=')) {
    return false;
  }
  const expected = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('hex'));
  const received = Buffer.from(header.slice('sha256='.length));
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/** https://github.com/Owner/Repo.git/ → https://github.com/owner/repo (for comparisons) */
export function normalizeRepoUrl(url: string | undefined | null): string | null {
  if (!url) {
    return null;
  }
  return url
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}
