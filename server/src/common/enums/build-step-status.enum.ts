/**
 * Lifecycle of a single pipeline step:
 *
 *   pending (not started) ──► running ──► success | failure | skipped
 *
 * A step that never ran (e.g. because an earlier step failed) stays `pending`.
 */
export enum BuildStepStatus {
  PENDING = 'pending',
  RUNNING = 'running',
  SUCCESS = 'success',
  FAILURE = 'failure',
  SKIPPED = 'skipped',
}
