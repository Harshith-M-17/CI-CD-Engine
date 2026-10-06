import { Build } from '../builds/schemas/build.schema';

/** Redis Pub/Sub channel carrying build/deployment events from any process to the API */
export const EVENTS_CHANNEL = 'deployforge:events';

/** Compact state of a build (no logs: those stream separately or come from REST) */
export interface BuildSnapshot {
  buildId: string;
  ownerId: string;
  projectId: string | null;
  status: string;
  steps: Record<'clone' | 'build' | 'test' | 'deploy', { status: string }>;
  artifact: { status: string; imageRef: string | null };
  deployInfo: {
    state: string | null;
    status: string | null;
    url: string | null;
    error: string | null;
    containerPort: number | null;
    hostPort: string | null;
  };
  commitSha: string | null;
  branch: string | null;
  trigger: { source: string };
  updatedAt: Date;
}

export type DeployForgeEvent =
  | { type: 'build'; build: BuildSnapshot }
  | { type: 'log'; buildId: string; ownerId: string; chunk: string };

export function buildSnapshot(build: Build): BuildSnapshot {
  const step = (name: 'clone' | 'build' | 'test' | 'deploy') => ({
    status: build.steps?.[name]?.status ?? 'pending',
  });
  const info = build.deployInfo;
  return {
    buildId: build.id,
    ownerId: String(build.owner),
    projectId: build.project ? String(build.project) : null,
    status: build.status,
    steps: {
      clone: step('clone'),
      build: step('build'),
      test: step('test'),
      deploy: step('deploy'),
    },
    artifact: { status: build.artifact?.status, imageRef: build.artifact?.imageRef ?? null },
    deployInfo: {
      state: info?.state ?? null,
      status: info?.status ?? null,
      url: info?.url ?? null,
      error: info?.error ?? null,
      containerPort: info?.containerPort ?? null,
      hostPort: info?.hostPort ?? null,
    },
    commitSha: build.commitSha ?? null,
    branch: build.branch ?? null,
    trigger: { source: build.trigger?.source ?? 'manual' },
    updatedAt: build.updatedAt,
  };
}
