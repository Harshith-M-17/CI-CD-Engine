#!/bin/bash

# 🚀 NestJS Backend Setup Script

echo "🎯 Setting up NestJS CI/CD Backend..."
echo ""

# Check if we're in the server directory
if [ ! -f "package.json" ]; then
    echo "❌ Error: package.json not found. Please run this script from the server directory."
    exit 1
fi

# Check Node.js version
echo "📦 Checking Node.js version..."
NODE_VERSION=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
    echo "⚠️  Warning: Node.js 18+ is recommended. You have $(node -v)"
else
    echo "✅ Node.js version: $(node -v)"
fi

# Check if MongoDB is running
echo ""
echo "🔍 Checking MongoDB connection..."
if command -v mongosh &> /dev/null; then
    mongosh --eval "db.version()" --quiet > /dev/null 2>&1
    if [ $? -eq 0 ]; then
        echo "✅ MongoDB is running"
    else
        echo "⚠️  MongoDB is not running. Please start MongoDB."
    fi
elif command -v mongo &> /dev/null; then
    mongo --eval "db.version()" --quiet > /dev/null 2>&1
    if [ $? -eq 0 ]; then
        echo "✅ MongoDB is running"
    else
        echo "⚠️  MongoDB is not running. Please start MongoDB."
    fi
else
    echo "⚠️  MongoDB client not found. Please ensure MongoDB is installed and running."
fi

# Check if Docker is available
echo ""
echo "🐳 Checking Docker..."
if command -v docker &> /dev/null; then
    docker --version > /dev/null 2>&1
    if [ $? -eq 0 ]; then
        echo "✅ Docker is available: $(docker --version | cut -d',' -f1)"
    else
        echo "⚠️  Docker is installed but not running. Please start Docker."
    fi
else
    echo "⚠️  Docker not found. Docker is required for build and deployment features."
fi

# Create .env file if it doesn't exist
echo ""
echo "📝 Setting up environment variables..."
if [ ! -f ".env" ]; then
    if [ -f ".env.example" ]; then
        cp .env.example .env
        echo "✅ Created .env file from .env.example"
        echo "⚠️  Please update .env with your MongoDB URI"
    else
        echo "⚠️  .env.example not found. Please create .env manually."
    fi
else
    echo "✅ .env file already exists"
fi

# Install dependencies
echo ""
echo "📥 Installing dependencies..."
npm install
if [ $? -eq 0 ]; then
    echo "✅ Dependencies installed successfully"
else
    echo "❌ Failed to install dependencies"
    exit 1
fi

# Create temp directories if they don't exist
echo ""
echo "📁 Creating temporary directories..."
mkdir -p temp-builds temp-deploys tmp
echo "✅ Temporary directories created"

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "🎉 Setup complete!"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "📋 Next steps:"
echo ""
echo "  1. Update .env file with your MongoDB URI"
echo "     MONGO_URI=mongodb://localhost:27017/cicd-platform"
echo ""
echo "  2. Start the development server:"
echo "     npm run start:dev"
echo ""
echo "  3. Access the API at:"
echo "     http://localhost:5000"
echo ""
echo "  4. Check health endpoint:"
echo "     curl http://localhost:5000"
echo ""
echo "📚 Documentation:"
echo "  - README.md - Getting started guide"
echo "  - MIGRATION_GUIDE.md - Express to NestJS comparison"
echo "  - NESTJS_MIGRATION.md - Full migration details"
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
