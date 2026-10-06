/**
 * Lifecycle of a deployment (a container running a build's artifact):
 *
 *   created → starting → running ⇄ stopping → stopped
 *                  ↘ failed          any settled state → deleted
 *
 * `created`, `starting` and `stopping` are transitional: while a deployment is in
 * one of them, other lifecycle actions are refused (409) instead of racing.
 */
export enum DeploymentState {
  CREATED = 'created',
  STARTING = 'starting',
  RUNNING = 'running',
  STOPPING = 'stopping',
  STOPPED = 'stopped',
  FAILED = 'failed',
  DELETED = 'deleted',
}

export const TRANSITIONAL_STATES = [
  DeploymentState.CREATED,
  DeploymentState.STARTING,
  DeploymentState.STOPPING,
];
