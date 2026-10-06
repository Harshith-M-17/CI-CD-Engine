/**
 * Naming for build artifacts (Docker images).
 *
 *   deployforge/<owner>/<repo>:<sha7>-<buildId>
 *
 * - The repository part groups every build of one GitHub repo (used for retention).
 * - The tag is unique per build (buildId), and the short commit SHA makes it readable.
 * Tags are mutable labels; the image ID (sha256:...) recorded after the build is what
 * tests and deploys actually use.
 */

/** Docker repository path components must be lowercase [a-z0-9] joined by separators */
function toPathComponent(value: string): string {
  const component = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return component || 'unknown';
}

/** https://github.com/Owner/My.Repo.git → deployforge/owner/my-repo */
export function imageNameForRepo(repoUrl: string): string {
  const [owner = '', repo = ''] = new URL(repoUrl).pathname.split('/').filter(Boolean);
  return `deployforge/${toPathComponent(owner)}/${toPathComponent(repo.replace(/\.git$/, ''))}`;
}

/** <sha7>-<buildId>, or just <buildId> when the commit SHA is unknown */
export function imageTagForBuild(buildId: string, commitSha?: string | null): string {
  return commitSha ? `${commitSha.slice(0, 7)}-${buildId}` : buildId;
}
