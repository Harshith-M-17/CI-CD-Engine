# CI/CD Platform - Quick Start Guide

## 🚀 Quick Start

### Step 1: Start MongoDB
```bash
# macOS with Homebrew
brew services start mongodb-community

# Or use MongoDB Atlas (cloud)
# Get connection string from: https://www.mongodb.com/cloud/atlas
```

### Step 2: Configure Backend
```bash
cd server
# Edit .env file with your MongoDB URI
# MONGO_URI=mongodb://localhost:27017/cicd-platform
```

### Step 3: Start Backend Server
```bash
cd server
npm run dev
# Backend running on http://localhost:5017
```

### Step 4: Start Frontend Server
```bash
cd client
npm run dev
# Frontend running on http://localhost:3000
```

### Step 5: Open Application
Open your browser and navigate to: **http://localhost:3000**

---

## ✅ What's Included

### Backend APIs ✅
- `POST /api/start-build` - Start a new build
- `GET /api/builds` - Get all builds
- `GET /api/builds/:id` - Get build details
- `POST /api/deploy` - Trigger deployment

### Frontend Pages ✅
- **Home** - Start new builds
- **Dashboard** - View all builds (auto-refresh every 10s)
- **Logs** - View detailed build logs

### Features ✅
- Git repository cloning
- Docker-based builds and tests
- MongoDB logging
- Real-time status updates
- Render deployment integration

---

## 📝 Testing the Platform

1. **Prepare a Test Repository:**
   - Your GitHub repo must have a `Dockerfile`
   - Your repo should have tests configured (e.g., `npm test`)

2. **Example Repository Structure:**
   ```
   your-repo/
   ├── Dockerfile
   ├── package.json (with test script)
   ├── src/
   └── tests/
   ```

3. **Sample Dockerfile** (see `sample-Dockerfile` in project root)

4. **Start a Build:**
   - Enter GitHub URL: `https://github.com/username/repository`
   - Click "Start Build"
   - Monitor progress on Dashboard

---

## 🔥 Current Status

✅ **Backend:** Complete and running
✅ **Frontend:** Complete and running
✅ **Database:** MongoDB integration ready
✅ **Docker:** Ready for container builds
✅ **APIs:** All 4 endpoints implemented
✅ **UI:** All pages and components ready

---

## 📌 Important Notes

1. **MongoDB Required:** Make sure MongoDB is running before starting the backend
2. **Docker Required:** Docker must be installed and running to execute builds
3. **Port Configuration:** 
   - Backend: 5017
   - Frontend: 3000
4. **Auto-Refresh:** Dashboard updates every 10 seconds automatically

---

## 🎯 Next Steps

- [ ] Start MongoDB service
- [ ] Configure `.env` file
- [ ] Start backend server
- [ ] Start frontend server
- [ ] Test with a GitHub repository
- [ ] Configure Render deploy hook (optional)

For detailed setup instructions, see `PROJECT_SETUP.md`
