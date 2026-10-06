import { imageNameForRepo, imageTagForBuild } from './image-naming';

describe('imageNameForRepo', () => {
  it('lowercases owner and repo under the deployforge namespace', () => {
    expect(imageNameForRepo('https://github.com/Harshith-M-17/Auth-Backend-nestjs')).toBe(
      'deployforge/harshith-m-17/auth-backend-nestjs',
    );
  });

  it('strips a .git suffix and trailing slash', () => {
    expect(imageNameForRepo('https://github.com/owner/repo.git')).toBe('deployforge/owner/repo');
    expect(imageNameForRepo('https://github.com/owner/repo/')).toBe('deployforge/owner/repo');
  });

  it('replaces characters Docker does not allow in repository names', () => {
    expect(imageNameForRepo('https://github.com/owner/My..Repo_Name')).toBe(
      'deployforge/owner/my-repo-name',
    );
  });
});

describe('imageTagForBuild', () => {
  const buildId = '6ac48e22dda317540b5ba49e';

  it('prefixes the short commit SHA', () => {
    expect(imageTagForBuild(buildId, 'f3a9c1d2e4b5a6978877665544332211aabbccdd')).toBe(
      `f3a9c1d-${buildId}`,
    );
  });

  it('falls back to the build id when the SHA is unknown', () => {
    expect(imageTagForBuild(buildId, null)).toBe(buildId);
  });

  it('produces a valid Docker tag', () => {
    expect(imageTagForBuild(buildId, 'abcdef1234567')).toMatch(/^[\w][\w.-]{0,127}$/);
  });
});
