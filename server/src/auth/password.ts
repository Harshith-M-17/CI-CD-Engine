import { randomBytes, scrypt, timingSafeEqual } from 'crypto';

/**
 * Password hashing with scrypt (built into Node, memory-hard so GPU cracking is
 * expensive). Stored format: scrypt$N$r$p$<salt>$<hash>, so parameters can be
 * raised later without breaking existing hashes.
 */
const N = 2 ** 15;
const r = 8;
const p = 1;
const KEY_LENGTH = 64;
// scrypt needs 128 * N * r bytes (32 MB here); Node's default limit is exactly 32 MB
const MAX_MEMORY = 64 * 1024 * 1024;

function derive(password: string, salt: Buffer, n: number, rr: number, pp: number) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, KEY_LENGTH, { N: n, r: rr, p: pp, maxmem: MAX_MEMORY }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16); // unique per password: identical passwords get different hashes
  const key = await derive(password, salt, N, r, p);
  return ['scrypt', N, r, p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, rr, pp, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !hash) {
    return false;
  }
  const expected = Buffer.from(hash, 'base64');
  const actual = await derive(password, Buffer.from(salt, 'base64'), +n, +rr, +pp);
  // Constant-time comparison: response time does not reveal how many bytes matched
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
