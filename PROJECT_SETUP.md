# 🚀 CI/CD Platform - Setup Guide

## ✅ Project Status

Your CI/CD Platform has been successfully created! Here's what has been implemented:

### Backend (/server) ✅
- ✅ Express.js server with RESTful API
- ✅ MongoDB integration with Mongoose
- ✅ Git repository cloning (simple-git)
- ✅ Docker build and test execution
- ✅ Build logging and status tracking
- ✅ Render deployment hook integration
- ✅ All 4 API endpoints implemented

### Frontend (/client) ✅
- ✅ React app with Vite
- ✅ React Router for navigation
- ✅ Three pages: Home, Dashboard, Logs
- ✅ Three components: BuildForm, BuildCard, BuildLogs
- ✅ Axios API integration
- ✅ Auto-refresh polling (10s for dashboard, 5s for logs)
- ✅ Plain CSS styling (no frameworks)
- ✅ Proxy configuration to backend

---

## 📋 Prerequisites

Before running the application, ensure you have:

1. **Node.js** (v16 or higher)
   ```bash
   node --version
   ```

2. **MongoDB** (running locally or cloud instance)
   - Local: Install from https://www.mongodb.com/try/download/community
   - Cloud: Use MongoDB Atlas (https://www.mongodb.com/cloud/atlas)

3. **Docker** (for build/test execution)
   ```bash
   docker --version
   ```

4. **Git** (for cloning repositories)
   ```bash
   git --version
   ```

---

## 🚀 Getting Started

### 1. Backend Setup

```bash
# Navigate to server folder
cd server

# Install dependencies (already done)
npm install

# Configure environment variables
# Edit server/.env file with:
# - MONGO_URI: Your MongoDB connection string
# - RENDER_DEPLOY_HOOK_URL: Your Render deploy hook URL
# - PORT: Server port (default: 5017)

# Start the backend server
npm run dev
```

The backend will run on: **http://localhost:5017**

### 2. Frontend Setup

```bash
# Navigate to client folder (from project root)
cd client

# Install dependencies (already done)
npm install

# Start the frontend dev server
npm run dev
```

The frontend will run on: **http://localhost:3000**

---

## 🔧 Configuration

### Backend Environment Variables (server/.env)

```env
PORT=5017
MONGO_URI=mongodb://localhost:27017/cicd-platform
RENDER_DEPLOY_HOOK_URL=https://api.render.com/deploy/your-deploy-hook-url
```

**Important Notes:**
- Update `MONGO_URI` with your MongoDB connection string
- Update `RENDER_DEPLOY_HOOK_URL` with your actual Render deploy hook URL
- Make sure MongoDB is running before starting the backend

### Frontend Proxy Configuration

The frontend is configured to proxy API requests to `http://localhost:5017` (see `client/vite.config.js`)

---

## 📡 API Endpoints

### 1. Start Build
```
POST /api/start-build
Body: { "repoUrl": "https://github.com/username/repo" }
Response: { "buildId": "...", "status": "in-progress" }
```

### 2. Get All Builds
```
GET /api/builds
Response: { "success": true, "builds": [...] }
```

### 3. Get Build Details
```
GET /api/builds/:id
Response: { "success": true, "build": {...} }
```

### 4. Trigger Deployment
```
POST /api/deploy
Body: { "buildId": "..." }
Response: { "success": true, "message": "Deployment triggered" }
```

---

## 🎯 Usage Flow

1. **Start Both Servers**
   - Backend: `cd server && npm run dev`
   - Frontend: `cd client && npm run dev`

2. **Access the Application**
   - Open browser: http://localhost:3000

3. **Start a Build**
   - Enter GitHub repository URL
   - Click "Start Build"
   - Redirected to Dashboard

4. **Monitor Builds**
   - Dashboard auto-refreshes every 10 seconds
   - View build status: In Progress 🟡, Success ✅, or Failed ❌

5. **View Logs**
   - Click "View Logs" on any build card
   - See detailed build and test logs
   - Trigger deployment if build succeeded

---

## 📁 Project Structure

```
CI:CD Engine/
│
├── server/                     # Backend Node.js application
│   ├── index.js               # Express server entry point
│   ├── models/
│   │   └── Build.js          # MongoDB schema for builds
│   ├── routes/
│   │   └── buildRoutes.js    # API routes
│   ├── utils/
│   │   ├── dockerRunner.js   # Docker build/test utilities
│   │   └── gitClone.js       # Git cloning utilities
│   ├── .env                   # Environment variables
│   ├── .gitignore
│   └── package.json
│
├── client/                     # Frontend React application
│   ├── src/
│   │   ├── components/
│   │   │   ├── BuildCard.jsx     # Build status card
│   │   │   ├── BuildCard.css
│   │   │   ├── BuildForm.jsx     # Build input form
│   │   │   ├── BuildForm.css
│   │   │   ├── BuildLogs.jsx     # Logs display
│   │   │   └── BuildLogs.css
│   │   ├── pages/
│   │   │   ├── Home.jsx          # Landing page
│   │   │   ├── Home.css
│   │   │   ├── Dashboard.jsx     # Builds list
│   │   │   ├── Dashboard.css
│   │   │   ├── Logs.jsx          # Build details
│   │   │   └── Logs.css
│   │   ├── App.jsx               # Main app component
│   │   ├── App.css
│   │   ├── api.js                # API client
│   │   └── index.css
│   ├── vite.config.js          # Vite configuration
│   └── package.json
│
├── readme.md                   # Project requirements
└── PROJECT_SETUP.md           # This file
```

---

## 🐛 Troubleshooting

### Backend Issues

**MongoDB Connection Error**
```
❌ MongoDB connection error: connect ECONNREFUSED
```
**Solution:** Ensure MongoDB is running
```bash
# macOS (if installed via Homebrew)
brew services start mongodb-community

# Or use MongoDB Atlas cloud instance
```

**Docker Command Not Found**
```
❌ Docker is not available
```
**Solution:** Install Docker from https://www.docker.com/products/docker-desktop

**Port Already in Use**
```
Error: listen EADDRINUSE: address already in use :::5017
```
**Solution:** Change the PORT in `.env` or kill the process using the port

### Frontend Issues

**Proxy Error - Cannot Connect to Backend**
```
http proxy error: /api/builds
```
**Solution:** Ensure backend server is running on port 5017

**Module Not Found**
```
Cannot find module 'axios'
```
**Solution:** Reinstall dependencies
```bash
cd client
npm install
```

---

## 🎨 Features Implemented

### Backend Features
- ✅ RESTful API with Express
- ✅ MongoDB integration with Mongoose
- ✅ Async build processing (non-blocking)
- ✅ Git repository cloning with simple-git
- ✅ Docker container build and test execution
- ✅ Comprehensive error handling
- ✅ Build status tracking (in-progress, success, failed)
- ✅ Detailed logging for debugging
- ✅ Temporary directory cleanup
- ✅ Render deployment integration

### Frontend Features
- ✅ React with functional components and hooks
- ✅ React Router for navigation
- ✅ Axios for API calls
- ✅ Auto-refresh polling
- ✅ Responsive design
- ✅ Status indicators with emojis
- ✅ Real-time build progress tracking
- ✅ Detailed log viewer
- ✅ Clean, modern UI with plain CSS
- ✅ Form validation
- ✅ Loading states
- ✅ Error handling and display

---

## 🚢 Deployment Checklist

### Backend Deployment (Render/Heroku/Railway)
- [ ] Set environment variables in deployment platform
- [ ] Configure MongoDB connection (use MongoDB Atlas)
- [ ] Ensure Docker is available in deployment environment
- [ ] Update CORS settings if needed

### Frontend Deployment (Vercel/Netlify)
- [ ] Update API base URL in `src/api.js`
- [ ] Build the production bundle: `npm run build`
- [ ] Deploy the `dist` folder

---

## 📝 Next Steps

1. **Test the Application**
   - Try building a sample GitHub repository
   - Verify logs are captured correctly
   - Test deployment trigger

2. **MongoDB Setup**
   - For local: Install and start MongoDB
   - For cloud: Create MongoDB Atlas account and get connection string

3. **Docker Setup**
   - Ensure Docker Desktop is installed and running
   - Test Docker commands work in terminal

4. **Render Setup**
   - Create a Render account
   - Get your deploy hook URL
   - Update `.env` file

5. **Customize**
   - Add authentication (optional)
   - Add webhook support (optional)
   - Enhance UI/UX as needed

---

## 🆘 Support

If you encounter any issues:

1. Check that all services are running (MongoDB, Docker, Backend, Frontend)
2. Verify environment variables are set correctly
3. Check console logs for detailed error messages
4. Ensure ports 3000 and 5017 are available

---

## 🎉 Success!

Your CI/CD Platform is ready to use! Start both servers and access the application at:
**http://localhost:3000**

Happy building! 🚀
