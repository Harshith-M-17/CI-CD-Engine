import { Injectable } from '@nestjs/common';
import { Build } from '../builds/schemas/build.schema';
import { DeploymentState, TRANSITIONAL_STATES } from '../common/enums/deployment-state.enum';
import { DockerService } from '../common/services/docker.service';
import { EventsPublisher } from '../events/events.publisher';
import { DeploymentHistoryService } from './deployment-history.service';

export interface ActionOutcome {
  state: DeploymentState;
  status: string;
  error: string | null;
}

/**
 * Compares stored deployment state with what Docker reports. Used by the API
 * (drift detection when listing) and by the worker (after running an action).
 */
@Injectable()
export class DeploymentSyncService {
  constructor(
    private readonly dockerService: DockerService,
    private readonly events: EventsPublisher,
    private readonly history: DeploymentHistoryService,
  ) {}

  /**
   * Drift detection: make the stored state match what Docker reports, e.g. a
   * container that crashed or was removed outside DeployForge. Transitional
   * states are left alone (an action is in flight) unless `force` is set.
   */
  async syncState(build: Build, force = false): Promise<void> {
    const info = build.deployInfo;
    if (!info?.containerId || info.state === DeploymentState.DELETED) {
      return;
    }
    if (!force && TRANSITIONAL_STATES.includes(info.state)) {
      return;
    }

    const actual = await this.dockerService.getContainerState(info.containerId);
    let state: DeploymentState;
    let error = info.error ?? null;

    if (!actual) {
      state = DeploymentState.FAILED;
      error = 'The container no longer exists (it was removed outside DeployForge)';
    } else if (actual.status === 'running') {
      state = DeploymentState.RUNNING;
    } else if (actual.status === 'restarting') {
      state = DeploymentState.STARTING;
    } else if (
      info.state === DeploymentState.STOPPED ||
      info.state === DeploymentState.STOPPING ||
      (info.state === null && actual.exitCode === 0)
    ) {
      state = DeploymentState.STOPPED; // stopped on purpose
    } else {
      state = DeploymentState.FAILED;
      if (info.state !== DeploymentState.FAILED) {
        error = `The container ${actual.status} unexpectedly (exit code ${actual.exitCode})`;
      }
    }

    const status = actual?.status ?? 'missing';
    if (state !== info.state || status !== info.status || error !== info.error) {
      if (state !== info.state) {
        info.stateChangedAt = new Date();
      }
      Object.assign(info, { state, status, error });
      if (!actual) {
        info.url = null;
      }
      await build.save();
      await this.events.publishBuild(build); // drift shows up live, too
      await this.history.syncFromBuild(build);
    }
  }
}
