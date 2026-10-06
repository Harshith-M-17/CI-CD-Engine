/**
 * Lifecycle of a build artifact (Docker image):
 *
 *   pending ──► available ──► deleted   (pruned by retention, or missing from Docker)
 *      └──────► failed                  (build or tests failed; image removed)
 *
 * Only `available` artifacts can be deployed.
 */
export enum ArtifactStatus {
  PENDING = 'pending',
  AVAILABLE = 'available',
  FAILED = 'failed',
  DELETED = 'deleted',
}
