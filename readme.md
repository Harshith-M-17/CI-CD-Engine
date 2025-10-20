
# 🚀 Project: Cloud-Based Mini CI/CD Platform (Render + Docker)

A simplified CI/CD platform where users can input their GitHub repo URL,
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
