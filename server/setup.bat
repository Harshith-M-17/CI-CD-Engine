@echo off
REM 🚀 NestJS Backend Setup Script for Windows

echo 🎯 Setting up NestJS CI/CD Backend...
echo.

REM Check if we're in the server directory
if not exist "package.json" (
    echo ❌ Error: package.json not found. Please run this script from the server directory.
    exit /b 1
)

REM Check Node.js
echo 📦 Checking Node.js version...
node -v >nul 2>&1
if %errorlevel% neq 0 (
    echo ❌ Node.js is not installed. Please install Node.js 18 or higher.
    exit /b 1
) else (
    node -v
    echo ✅ Node.js is installed
)

REM Check Docker
echo.
echo 🐳 Checking Docker...
docker --version >nul 2>&1
if %errorlevel% neq 0 (
    echo ⚠️  Docker not found. Docker is required for build and deployment features.
) else (
    docker --version
    echo ✅ Docker is available
)

REM Create .env file if it doesn't exist
echo.
echo 📝 Setting up environment variables...
if not exist ".env" (
    if exist ".env.example" (
        copy .env.example .env >nul
        echo ✅ Created .env file from .env.example
        echo ⚠️  Please update .env with your MongoDB URI
    ) else (
        echo ⚠️  .env.example not found. Please create .env manually.
    )
) else (
    echo ✅ .env file already exists
)

REM Install dependencies
echo.
echo 📥 Installing dependencies...
call npm install
if %errorlevel% neq 0 (
    echo ❌ Failed to install dependencies
    exit /b 1
)
echo ✅ Dependencies installed successfully

REM Create temp directories
echo.
echo 📁 Creating temporary directories...
if not exist "temp-builds" mkdir temp-builds
if not exist "temp-deploys" mkdir temp-deploys
if not exist "tmp" mkdir tmp
echo ✅ Temporary directories created

echo.
echo ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
echo 🎉 Setup complete!
echo ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
echo.
echo 📋 Next steps:
echo.
echo   1. Update .env file with your MongoDB URI
echo      MONGO_URI=mongodb://localhost:27017/cicd-platform
echo.
echo   2. Start the development server:
echo      npm run start:dev
echo.
echo   3. Access the API at:
echo      http://localhost:5000
echo.
echo   4. Check health endpoint:
echo      curl http://localhost:5000
echo.
echo 📚 Documentation:
echo   - README.md - Getting started guide
echo   - MIGRATION_GUIDE.md - Express to NestJS comparison
echo   - NESTJS_MIGRATION.md - Full migration details
echo.
echo ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
pause
