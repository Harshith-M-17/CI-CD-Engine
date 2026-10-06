/**
 * Lifecycle of a deployment (a container running a build's artifact):
 *
 *   created → starting → health-checking → running ⇄ stopping → stopped
 *                  ↘ failed          any settled state → deleted
 *
 * `created`, `starting`, `health-checking` and `stopping` are transitional: while a deployment is in
 * one of them, other lifecycle actions are refused (409) instead of racing.
 */
export enum DeploymentState {
  CREATED = 'created',
  STARTING = 'starting',
  /** Container is up; waiting for an HTTP answer before it counts as running */
  HEALTH_CHECKING = 'health-checking',
  RUNNING = 'running',
  STOPPING = 'stopping',
  STOPPED = 'stopped',
  FAILED = 'failed',
  DELETED = 'deleted',
}

export const TRANSITIONAL_STATES = [
  DeploymentState.CREATED,
  DeploymentState.STARTING,
  DeploymentState.HEALTH_CHECKING,
  DeploymentState.STOPPING,
];
