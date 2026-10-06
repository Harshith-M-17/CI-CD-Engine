/** queued (waiting for a worker) → in-progress → success | failed */
export enum BuildStatus {
  QUEUED = 'queued',
  IN_PROGRESS = 'in-progress',
  SUCCESS = 'success',
  FAILED = 'failed',
}
