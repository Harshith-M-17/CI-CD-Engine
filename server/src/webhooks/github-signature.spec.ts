import { createHmac } from 'crypto';
import { normalizeRepoUrl, verifyGithubSignature } from './github-signature';

const secret = 'test-secret';
const body = Buffer.from('{"ref":"refs/heads/main"}');
const sign = (key: string, payload: Buffer) =>
  `sha256=${createHmac('sha256', key).update(payload).digest('hex')}`;

describe('verifyGithubSignature', () => {
  it('accepts the signature GitHub would send', () => {
    expect(verifyGithubSignature(secret, body, sign(secret, body))).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifyGithubSignature(secret, body, sign('other-secret', body))).toBe(false);
  });

  it('rejects a body that was changed after signing (even by one byte)', () => {
    const tampered = Buffer.from('{"ref":"refs/heads/mainx"}');
    expect(verifyGithubSignature(secret, tampered, sign(secret, body))).toBe(false);
  });

  it('rejects missing or malformed headers', () => {
    expect(verifyGithubSignature(secret, body, undefined)).toBe(false);
    expect(verifyGithubSignature(secret, body, 'sha1=abc')).toBe(false);
    expect(verifyGithubSignature(secret, body, 'sha256=short')).toBe(false);
    expect(verifyGithubSignature(secret, undefined, sign(secret, body))).toBe(false);
  });
});

describe('normalizeRepoUrl', () => {
  it('ignores case, a .git suffix and trailing slashes', () => {
    expect(normalizeRepoUrl('https://github.com/Owner/Repo.git/')).toBe(
      'https://github.com/owner/repo',
    );
    expect(normalizeRepoUrl('https://github.com/owner/repo')).toBe('https://github.com/owner/repo');
  });
});
