# DeployForge — API (NestJS)

Backend for DeployForge, a self-hosted CI/CD and application deployment platform.
It clones a public GitHub repository, builds a Docker image **once**, runs the repo's
tests inside that exact image, keeps it as the build's **artifact**, and deploys that
same image as a local container — deploys never rebuild.

## Architecture

```
src/
├── main.ts                     # Bootstrap + Swagger (/api/docs)
├── app.setup.ts                # CORS + global ValidationPipe (shared with e2e tests)
├── app.module.ts               # Root module: config, MongoDB, feature modules
├── app.controller.ts           # GET / health check
├── builds/                     # CI: clone → docker build → test
│   ├── builds.controller.ts
│   ├── builds.service.ts       # Pipeline runner + startup reconciliation
│   ├── dto/start-build.dto.ts
│   └── schemas/build.schema.ts # Build document (steps, logs, deployInfo)
├── deployments/                # CD: run a successful build as a container
│   ├── deployments.controller.ts
│   ├── deployments.service.ts
│   └── dto/
└── common/                     # Global module shared by builds + deployments
    ├── enums/                  # BuildStatus, BuildStepStatus, ArtifactStatus
    ├── pipes/                  # ParseObjectIdPipe (400 for malformed ids)
    ├── utils/                  # withTimeout, image naming
    └── services/
        ├── git.service.ts      # simple-git shallow clone into temp-builds/
        └── docker.service.ts   # Docker CLI: build, test, run, cleanup
```

Pipeline step states: `pending` (not started) → `running` → `success` | `failure` | `skipped`.

## Artifacts (build once, deploy many)

```
build:  clone → record commit SHA → docker build deployforge/<owner>/<repo>:<sha7>-<buildId>
        → read image ID (sha256:…) → run tests in that image ID → artifact "available"
deploy: artifact available? image ID still present? → docker run --pull=never <image ID>
```

- **Tag** (`imageRef`) is for humans; the content-addressed **image ID** is what tests and
  deploys use, so the deployed bits are provably the tested bits.
- Images carry OCI labels: `org.opencontainers.image.source`, `org.opencontainers.image.revision`
  (commit SHA) and `dev.deployforge.build-id` — see them with `docker image inspect`.
- Artifact states: `pending` → `available` | `failed`; `available` → `deleted` when pruned or
  missing. Only `available` artifacts deploy; anything else returns **409** ("start a new build").
- **Retention:** the newest `ARTIFACT_RETENTION` (default 5) available artifacts per repository
  are kept; older ones are removed with `docker rmi` (no `--force`), which Docker refuses while a
  container still uses the image. The retention window is the future rollback window.

Deployment states: `created → starting → running ⇄ stopping → stopped`, plus `failed` and
`deleted`. Every action atomically claims a transitional state, and the stored state is
reconciled with Docker on each list/action, so crashed or manually removed containers show up.

## Processes: API + worker (BullMQ on Redis)

```
React → API (main.ts) ── save build {queued} / claim deploy state ──► MongoDB
            └── queue.add(job) ──► Redis (BullMQ) ──► worker (worker.ts)
                ← 202 Accepted                         ├ builds:      clone → build → test → artifact
                                                       └ deployments: deploy/start/restart/stop/delete
```

- The API never runs git or docker builds; it validates, records, enqueues and answers 202.
- Build job ID = build ID (a build cannot be queued twice). Builds retry transient failures
  (network, Docker daemon) up to 3 times with exponential backoff; failing tests or a broken
  Dockerfile fail at once (`UnrecoverableError`). Deploy actions are never retried.
- If the worker dies mid-job, BullMQ re-queues the stalled job once its lock expires, and the
  pipeline starts it again from a clean slate (jobs are delivered at least once).
- On startup the worker fails only builds/deployments whose job no longer exists in Redis,
  sweeps leftover clone folders and test containers, then starts consuming.
- If Redis is down the API answers 503 within 5 s instead of hanging.

## Deployment versions and rollback

- `Build.deployInfo` is the live state of a build's container; the `deployments` collection is the
  append-only history: one record per deploy request with a per-project version (v1, v2, … from an
  atomic `$inc` counter), image ref + immutable image ID, commit, trigger (manual / auto /
  rollback), health, container, URL, timestamps and duration.
- Record status: `pending → running | failed`, later `superseded` (newer deploy), `rolled-back`
  (replaced by a rollback), `stopped`, `deleted`. Final statuses are never overwritten.
- `GET /api/projects/:id/deployments` lists versions; `POST /api/projects/:id/rollback {deploymentId}`
  redeploys that version's existing image through the normal claim → queue → health check path
  (a new version "rollback of vN"). It never rebuilds: if the image was pruned by the retention
  policy (newest `ARTIFACT_RETENTION` per repo), the rollback is refused with 409. The current
  version is only replaced once the restored one is healthy.

## Environment variables and health checks

- Project variables: `PUT /api/projects/:id/env/:KEY {value, secret}` / `DELETE`. Values are
  AES-256-GCM encrypted at rest (key `DATA_ENCRYPTION_KEY`, context `<project>:env:<KEY>`);
  secret ones are never returned (`value: null`). `PORT` is reserved.
- At deploy time the worker decrypts them (they never travel through Redis) and passes them with
  `docker run --env-file` (a 0600 temp file, deleted right after) — not `-e KEY=value`, which `ps`
  would show. Deployments record the variable names they received (`deployInfo.envKeys`).
- Container output saved on failure has every secret value replaced by `[secret]`.
- Health check (deploy, start, restart): state `health-checking`, then `GET <path>` every second
  until `startupTimeoutSeconds` (default 60). Custom path → must answer 2xx/3xx; default `/` →
  any answer below 500. A container that exits fails at once. Unhealthy → `failed`, container
  stopped, and the project's previous deployment keeps serving. Result in `deployInfo.health`.

## Real-time updates (Socket.IO)

```
worker / API ── PUBLISH deployforge:events ──► Redis Pub/Sub ──► API EventsGateway ──► Socket.IO rooms
  build snapshot on every status/step/deploy change              user:<id>   (all my builds)
  command output while it runs (batched every 250 ms)            build:<id>  (owner only, after a DB check)
```

- Connect with `io({ auth: { token: <accessToken> } })`; invalid tokens are refused in the handshake
  and the socket is closed when the token expires (the client refreshes and reconnects).
- `subscribe` / `unsubscribe` `{ buildId }` → events `build` (snapshot) and `log` (`{ buildId, chunk }`).
- Pub/Sub is fire-and-forget: MongoDB stays the source of truth. Clients load state over REST,
  apply live events, and reload after reconnecting. Polling remains only as a slow fallback.
- Several API instances would need the Socket.IO Redis adapter; not needed for one.

## Projects + GitHub webhooks

A project = GitHub repository + branch (+ build settings, auto-deploy flag).

```
git push → GitHub → POST /api/webhooks/github/:projectId   (public, HMAC-authenticated)
  verify X-Hub-Signature-256 over the raw body → push event? configured branch? right repo?
  → dedupe (same commit already built; same X-GitHub-Delivery = unique index) → queue build → 202
worker: fetch exactly the pushed commit → build → test → artifact → auto-deploy (if enabled)
deploy: new container running → previous container of the project removed (newest request wins)
```

- Create a project (`POST /api/projects`): the response contains the webhook URL and secret,
  shown once. In GitHub: Settings → Webhooks → payload URL, content type `application/json`,
  that secret, "Just the push event".
- GitHub must reach the URL: set `PUBLIC_URL` (e.g. a tunnel such as `cloudflared` locally).
- Builds record their trigger (`manual` / `webhook`, pusher, commit message).
- Public repositories only (no GitHub OAuth / app).

## Authentication

- Every route needs `Authorization: Bearer <accessToken>` unless marked `@Public()` (global guard).
- Access tokens: JWT (HS256), 15 minutes, kept in memory by the client.
- Refresh tokens: random 256-bit values in an httpOnly, SameSite=Strict cookie scoped to
  `/api/auth`; only their SHA-256 is stored (`sessions`, TTL index). Each refresh rotates the
  token; reusing a rotated token revokes all of the user's sessions.
- Passwords: scrypt (N=2^15, r=8, p=1) with a random salt per password.
- Builds and deployments belong to their creator; other users get 404. Builds created before
  accounts existed are adopted by the first account that registers.

## Prerequisites

- Node.js 22+ (apps are built on Node 24 LTS by default)
- MongoDB (local or Atlas)
- Docker, with the daemon running
- Redis 6.2+ (for BullMQ)
- Git

## Setup

```bash
npm install
cp .env.example .env   # then set MONGO_URI
docker compose up -d redis   # from the repo root, if you have no local Redis
npm run start:dev            # API: http://localhost:5017, Swagger at /api/docs
npm run start:worker:dev     # worker (second terminal); restarts when the API rebuilds dist/
```

| Variable | Required | Description |
|---|---|---|
| `MONGO_URI` | yes | MongoDB connection string, including the database name |
| `JWT_ACCESS_SECRET` | yes | Signs access tokens; at least 32 random characters |
| `DATA_ENCRYPTION_KEY` | yes | 32 random bytes (base64); encrypts env vars and webhook secrets |
| `REDIS_URL` | no | Redis for the job queues (default `redis://localhost:6379`) |
| `PUBLIC_URL` | no | Base URL GitHub uses for webhooks (default `http://localhost:5017`) |
| `BUILD_CONCURRENCY` / `DEPLOY_CONCURRENCY` | no | Jobs one worker runs at once (default 2 / 4) |
| `PORT` | no | API port (default 5000; the client's Vite proxy expects 5017) |
| `MONGO_DB_NAME` | no | Overrides the database in `MONGO_URI` (e2e tests use `deployforge_e2e`) |
| `BUILD_WORKSPACE_DIR` | no | Where repos are cloned (default `./temp-builds`) |
| `ARTIFACT_RETENTION` | no | Artifacts kept per repository (default 5) |
| `CLONE_TIMEOUT_MS` / `BUILD_TIMEOUT_MS` / `TEST_TIMEOUT_MS` | no | Step limits; the process is killed when exceeded |
| `CONTAINER_MEMORY` / `CONTAINER_CPUS` | no | Caps for test and app containers (default `1g` / `1`) |

## API

| Method | Route | Description |
|---|---|---|
| GET | `/` | Health check (public) |
| POST | `/api/auth/register` \| `login` | Returns `{ accessToken, user }` and sets the `df_refresh` httpOnly cookie (public) |
| POST | `/api/auth/refresh` \| `logout` | Rotate / revoke the session cookie (public, cookie-based) |
| GET | `/api/auth/me` | Current user |
| POST | `/api/builds` | Start a build: `{ "repoUrl": "...", "config"?: { runtime, nodeVersion, installCommand, buildCommand, testCommand, startCommand, containerPort } }` → 202. Unset settings are auto-detected; `""` skips a step |
| GET | `/api/builds` | Latest 50 builds |
| GET | `/api/builds/:id` | Build details incl. step logs (400 malformed id, 404 unknown) |
| POST | `/api/deployments` | Deploy a build's tested artifact: `{ "buildId": "..." }` (409 if a deploy is running or there is no available artifact) |
| POST/GET | `/api/projects` | Create (returns webhook secret once) / list projects |
| GET/PATCH | `/api/projects/:id` | Project details / change branch, auto-deploy, build + health settings |
| GET/PUT/DELETE | `/api/projects/:id/env[/:KEY]` | Environment variables (secret values write-only) |
| GET | `/api/projects/:id/deployments` | Deployment versions, newest first |
| POST | `/api/projects/:id/rollback` | Redeploy an earlier version's image (never rebuilds) |
| POST | `/api/projects/:id/builds` | Build the branch tip now |
| POST | `/api/projects/:id/webhook-secret` | Rotate the webhook secret |
| POST | `/api/webhooks/github/:projectId` | GitHub push webhook (public, signature-checked) |
| GET | `/api/deployments` | Deployments (not deleted), state reconciled with Docker |
| POST | `/api/deployments/:buildId/stop` \| `start` \| `restart` | Lifecycle actions (idempotent; 409 while another action is in progress) |
| DELETE | `/api/deployments/:buildId` | Remove the container, keep the artifact (idempotent) |
| POST | `/api/deployments/refresh` | Re-read a deployed container's port mapping |

```bash
curl -X POST http://localhost:5017/api/builds \
  -H "Content-Type: application/json" \
  -d '{"repoUrl": "https://github.com/digitalocean/sample-nodejs"}'
```

## Tests

```bash
npm test           # unit tests (no database or Docker needed)
npm run test:e2e   # HTTP tests against MongoDB (uses the deployforge_e2e database)
npm run lint
```

## Troubleshooting

- **`command not found` for jest/eslint/tsc**: the project path contains a `:`
  (e.g. `CI:CD Engine`). npm adds `<path>/node_modules/.bin` to `PATH`, and `:` is
  the `PATH` separator, so the entry breaks. Rename the folder (e.g. `deployforge`).
- **`querySrv ENOTFOUND`**: the Atlas cluster host in `MONGO_URI` does not resolve;
  check the cluster still exists in Atlas.
- **Docker is not available**: start Docker Desktop and check `docker info`.
