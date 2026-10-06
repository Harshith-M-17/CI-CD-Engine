import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/**
 * AES-256-GCM "secret box" for values stored in MongoDB (env vars, webhook secrets).
 *
 * Format: v1:<base64(iv | authTag | ciphertext)>
 * - a fresh random 96-bit IV per value: equal plaintexts give different ciphertexts;
 * - GCM's auth tag detects any change to the stored bytes;
 * - `context` (e.g. "<projectId>:DATABASE_URL") is bound as associated data, so a
 *   ciphertext copied into another project or variable fails to decrypt.
 * The "v1" prefix leaves room for key rotation later.
 */
const VERSION = 'v1:';

export function parseKey(base64Key: string | undefined): Buffer {
  const key = Buffer.from(base64Key ?? '', 'base64');
  if (key.length !== 32) {
    throw new Error('DATA_ENCRYPTION_KEY must be 32 random bytes, base64-encoded');
  }
  return key;
}

export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(VERSION);
}

export function encrypt(key: Buffer, plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return VERSION + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function decrypt(key: Buffer, stored: string, context: string): string {
  if (!isEncrypted(stored)) {
    throw new Error('Value is not encrypted');
  }
  const raw = Buffer.from(stored.slice(VERSION.length), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

/** Replace every occurrence of a secret value in text (e.g. an app's crash output) */
export function maskSecrets(text: string, secrets: string[]): string {
  return secrets
    .filter((secret) => secret && secret.length >= 4) // tiny values would mask random text
    .sort((a, b) => b.length - a.length) // longest first: overlapping secrets mask fully
    .reduce((masked, secret) => masked.split(secret).join('[secret]'), text);
}
