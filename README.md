# DeployForge

**Self-hosted CI/CD & application deployment platform.**

Paste a public GitHub repository URL and DeployForge will clone it, build a Docker
image once, run the repository's tests inside that exact image, keep it as a
versioned artifact, and deploy that same tested image as a container on your machine.

```
React SPA (Vite :3000) ──/api──► NestJS API (:5017) ──► MongoDB
                                      │ enqueue (202)
                                      ▼
                                 Redis (BullMQ) ──► Worker ──► git clone → docker build → test
                                                         └──► docker run → app on localhost:<port>
```

| Part | Stack | Docs |
|---|---|---|
| `client/` | React 19, React Router 7, Axios, Vite 7 | — |
| `server/` | NestJS 10, TypeScript, Mongoose 8, Swagger | [server/README.md](server/README.md) |

## Run locally

Requirements: Node.js 22+, Docker (daemon running), MongoDB (local or Atlas), Redis, Git.

```bash
docker compose up -d redis   # job queue (skip if Redis already runs locally)

# API + worker
cd server
npm install
cp .env.example .env      # set MONGO_URI and JWT_ACCESS_SECRET
npm run start:dev         # API: http://localhost:5017  (Swagger: /api/docs)
npm run start:worker:dev  # worker, in a second terminal

# Web UI (second terminal)
cd client
npm install
npm run dev               # http://localhost:3000
```

No MongoDB handy? Run one in Docker:
`docker run -d --name deployforge-mongo -p 127.0.0.1:27017:27017 mongo:7`
and set `MONGO_URI=mongodb://localhost:27017/deployforge`.

## Status

Early stage. Works today: build → test → deploy of public Node.js repositories,
with per-step status and logs; each successful build keeps a tested Docker image
(artifact) that deploys reuse without rebuilding. Builds and deployments run in a
separate worker fed by a Redis/BullMQ queue; accounts use JWT; projects build and deploy
automatically on GitHub push (signed webhooks); build output and status stream live over
WebSockets; encrypted env vars and HTTP health checks gate every deploy; every deploy is a version that can be
rolled back to its existing image.
