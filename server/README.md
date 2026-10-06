# DeployForge — API (NestJS)

Backend for DeployForge, a self-hosted CI/CD and application deployment platform.
It clones a public GitHub repository, builds a Docker image, runs the repo's tests
inside that image, and can deploy a successful build as a local container.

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
    ├── enums/                  # BuildStatus, BuildStepStatus
    ├── pipes/                  # ParseObjectIdPipe (400 for malformed ids)
    ├── utils/with-timeout.ts
    └── services/
        ├── git.service.ts      # simple-git shallow clone into temp-builds/
        └── docker.service.ts   # Docker CLI: build, test, run, cleanup
```

Pipeline step states: `pending` (not started) → `running` → `success` | `failure` | `skipped`.

Builds run inside the API process. If the server restarts mid-build, the build is
marked failed on the next startup (a queue + worker replaces this later).

## Prerequisites

- Node.js 20+
- MongoDB (local or Atlas)
- Docker, with the daemon running
- Git

## Setup

```bash
npm install
cp .env.example .env   # then set MONGO_URI
npm run start:dev      # http://localhost:5017, Swagger at /api/docs
```

| Variable | Required | Description |
|---|---|---|
| `MONGO_URI` | yes | MongoDB connection string, including the database name |
| `PORT` | no | API port (default 5000; the client's Vite proxy expects 5017) |
| `MONGO_DB_NAME` | no | Overrides the database in `MONGO_URI` (e2e tests use `deployforge_e2e`) |
| `BUILD_WORKSPACE_DIR` | no | Where repos are cloned (default `./temp-builds`) |

## API

| Method | Route | Description |
|---|---|---|
| GET | `/` | Health check |
| POST | `/api/builds` | Start a build: `{ "repoUrl": "https://github.com/<owner>/<repo>" }` → 202 + `buildId` |
| GET | `/api/builds` | Latest 50 builds |
| GET | `/api/builds/:id` | Build details incl. step logs (400 malformed id, 404 unknown) |
| POST | `/api/deployments` | Deploy a successful build: `{ "buildId": "..." }` (409 if a deploy is already running) |
| GET | `/api/deployments` | Builds that have a deployment URL |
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
