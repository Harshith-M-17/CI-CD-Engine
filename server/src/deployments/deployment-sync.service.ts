import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Build } from '../builds/schemas/build.schema';
import { DeploymentState, TRANSITIONAL_STATES } from '../common/enums/deployment-state.enum';
import { DockerService } from '../common/services/docker.service';
import { EventsPublisher } from '../events/events.publisher';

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
  /** How long a new container must stay up before it counts as started */
  private readonly startupGraceMs: number;

  constructor(
    private readonly dockerService: DockerService,
    config: ConfigService,
    private readonly events: EventsPublisher,
  ) {
    const configured = Number(config.get('DEPLOY_STARTUP_GRACE_MS'));
    this.startupGraceMs = Number.isNaN(configured) || configured < 0 ? 3000 : configured;
  }

  /**
   * Liveness check: an app that exits right after starting is a failure, not a
   * success. ("Running" is not "ready": HTTP health checks come in Phase 9.)
   */
  async checkStillRunning(containerId: string): Promise<ActionOutcome> {
    await new Promise((resolve) => setTimeout(resolve, this.startupGraceMs));
    const state = await this.dockerService.getContainerState(containerId);
    if (state?.status === 'running') {
      return { state: DeploymentState.RUNNING, status: 'running', error: null };
    }
    const logs = await this.dockerService.getContainerLogs(containerId);
    return {
      state: DeploymentState.FAILED,
      status: state?.status ?? 'missing',
      error:
        `The app stopped right after starting (container ${state?.status ?? 'missing'}, ` +
        `exit code ${state?.exitCode ?? 'unknown'}). Last log lines:\n${logs.trim()}`,
    };
  }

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
    }
  }
}
