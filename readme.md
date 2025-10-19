🧠 GitHub Copilot Prompt
# 🚀 Project: Cloud-Based Mini CI/CD Platform (Render + Docker)

Goal:
Build a simplified CI/CD platform where users can input their GitHub repo URL,
and the backend clones it, runs a build/test process in a Docker container,
logs the results to MongoDB, and if successful, triggers a Render deploy hook.
Frontend displays build history and status — React only (no Tailwind or Bootstrap).

---

## 🧩 Tech Stack

- Frontend: React.js (no CSS frameworks, simple UI using plain CSS)
- Backend: Node.js + Express
- Database: MongoDB (Mongoose)
- Other tools: Docker CLI, simple-git, axios, dotenv, cors
- Deployment: Render (via deploy hook API)

---

## ⚙️ Backend Requirements (`/server` folder)

1. Initialize a Node.js project with Express and Mongoose.
   ```bash
   npm init -y
   npm install express mongoose cors axios dotenv simple-git child_process


Create routes:

POST /api/start-build → Accepts GitHub repo URL, clones it, runs Docker container to build/test.

GET /api/builds → Returns list of previous builds with status and timestamps.

GET /api/builds/:id → Returns detailed logs for one build.

POST /api/deploy → Triggers Render deploy hook if build succeeds.

Use environment variables:

MONGO_URI

RENDER_DEPLOY_HOOK_URL

PORT

Use simple-git to clone the repository into a temporary folder.

const git = require('simple-git');
await git().clone(repoUrl, tempDir);


Use Node’s child_process.exec to run Docker commands:

docker build -t temp-build .

docker run temp-build npm test

Capture logs and store in MongoDB.

Store builds in MongoDB collection:

{
  repoUrl: String,
  status: String, // success | failed | in-progress
  logs: String,
  createdAt: Date
}


Example success flow:

User sends POST /api/start-build with repo URL.

Backend clones repo, runs Docker build/test.

Logs stored in MongoDB.

If success → trigger POST /api/deploy.

Return build logs and status to frontend.

🖥️ Frontend Requirements (/client folder)

Initialize React app (Vite or CRA):

npm create vite@latest client --template react


Pages:

Home.jsx: Welcome + “Start Build” form (input GitHub repo URL + Start button).

Dashboard.jsx: List all builds (GET /api/builds).

Logs.jsx: View individual build logs (GET /api/builds/:id).

Components:

BuildCard.jsx → Show build status, time, repo link.

BuildLogs.jsx → Show logs in a scrollable box.

BuildForm.jsx → Input field + Start Build button.

API calls using Axios:

POST /api/start-build when user clicks “Start Build”.

Poll /api/builds every 10 seconds to update dashboard.

Use useEffect for auto-refresh.

UI:

Simple HTML + CSS (no Tailwind/Bootstrap).

Use flexbox and plain CSS files.

Clean, minimal layout (white background, dark text, modern look).

Show live build progress:

When build starts → display “In Progress 🟡”

When build succeeds → “Success ✅”

When fails → “Failed ❌”

Allow viewing detailed logs.

🧱 Folder Structure
ci-cd-platform/
│
├── server/
│   ├── index.js
│   ├── routes/
│   │   ├── buildRoutes.js
│   ├── models/
│   │   ├── Build.js
│   ├── utils/
│   │   ├── dockerRunner.js
│   │   ├── gitClone.js
│   ├── .env
│
├── client/
│   ├── src/
│   │   ├── components/
│   │   │   ├── BuildForm.jsx
│   │   │   ├── BuildCard.jsx
│   │   │   ├── BuildLogs.jsx
│   │   ├── pages/
│   │   │   ├── Home.jsx
│   │   │   ├── Dashboard.jsx
│   │   │   ├── Logs.jsx
│   │   ├── App.jsx
│   │   ├── api.js
│   │   ├── index.css
│   ├── package.json
│
└── README.md

🧠 Additional Instructions for Copilot

Generate minimal but complete backend APIs with Express.

Use async/await with proper try/catch blocks.

Use Mongoose schema for builds.

Add meaningful console logs for debugging.

In React, generate functional components using hooks (no class components).

Use plain CSS (create .css files manually).

Keep code clean, simple, and modular.

Make sure both client and server run independently with "proxy": "http://localhost:5000" for frontend dev.

✅ Deliverables

Working Node backend (/server) that:

Clones repos via Git

Runs build/tests inside Docker

Stores logs in MongoDB

Triggers Render deploy hook

React frontend (/client) that:

Lets users input GitHub repo

Displays build progress and logs

Shows build history