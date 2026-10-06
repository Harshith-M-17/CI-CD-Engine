import { randomBytes } from 'crypto';
import { decrypt, encrypt, maskSecrets, parseKey } from './secret-box';

const key = randomBytes(32);

describe('secret box (AES-256-GCM)', () => {
  it('round-trips, and never stores the plaintext', () => {
    const stored = encrypt(key, 'postgres://user:pa55@db/app', 'p1:DATABASE_URL');
    expect(stored.startsWith('v1:')).toBe(true);
    expect(stored).not.toContain('pa55');
    expect(decrypt(key, stored, 'p1:DATABASE_URL')).toBe('postgres://user:pa55@db/app');
  });

  it('uses a fresh IV: the same value encrypts differently each time', () => {
    expect(encrypt(key, 'same', 'c')).not.toBe(encrypt(key, 'same', 'c'));
  });

  it('detects tampering with the stored bytes', () => {
    const stored = encrypt(key, 'secret-value', 'c');
    const raw = Buffer.from(stored.slice(3), 'base64');
    raw[raw.length - 1] ^= 1; // flip one bit of the ciphertext
    expect(() => decrypt(key, `v1:${raw.toString('base64')}`, 'c')).toThrow();
  });

  it('refuses a ciphertext moved to another project or variable', () => {
    const stored = encrypt(key, 'secret-value', 'p1:API_KEY');
    expect(() => decrypt(key, stored, 'p2:API_KEY')).toThrow();
    expect(() => decrypt(key, stored, 'p1:OTHER')).toThrow();
  });

  it('refuses the wrong key', () => {
    expect(() => decrypt(randomBytes(32), encrypt(key, 'x', 'c'), 'c')).toThrow();
  });

  it('requires a 32-byte key', () => {
    expect(() => parseKey(randomBytes(16).toString('base64'))).toThrow(/32 random bytes/);
    expect(parseKey(key.toString('base64'))).toHaveLength(32);
  });
});

describe('maskSecrets', () => {
  it('replaces every occurrence of each secret', () => {
    const text = 'connect mongodb://u:hunter22@x failed; retry mongodb://u:hunter22@x';
    expect(maskSecrets(text, ['hunter22'])).toBe(
      'connect mongodb://u:[secret]@x failed; retry mongodb://u:[secret]@x',
    );
  });

  it('masks the longest secret first and ignores very short values', () => {
    expect(maskSecrets('token=abcdef123', ['abc', 'abcdef123'])).toBe('token=[secret]');
  });
});
