# CI/CD Platform - NestJS Backend

A modern, scalable CI/CD platform backend built with NestJS, TypeScript, MongoDB, and Docker.

## ✨ Features

- 🚀 **Modern Stack**: NestJS + TypeScript + MongoDB
- 🏗️ **Clean Architecture**: Modular design with DTOs, Services, and Controllers
- ✅ **Type Safety**: Full TypeScript support with strict typing
- 🔍 **Validation**: Automatic request validation with class-validator
- 🐳 **Docker Integration**: Build and deploy containerized applications
- 📝 **Logging**: Built-in logger for debugging and monitoring
- 🧪 **Testing**: Jest integration with unit and e2e tests
- 🔐 **Environment Config**: Secure configuration management

## 🏗️ Architecture

```
src/
├── main.ts                    # Application bootstrap
├── app.module.ts              # Root module
├── app.controller.ts          # Health check endpoint
├── builds/                    # Builds feature module
│   ├── builds.module.ts
│   ├── builds.controller.ts   # REST endpoints
│   ├── builds.service.ts      # Business logic
│   ├── dto/                   # Request validation
│   │   ├── start-build.dto.ts
│   │   ├── deploy.dto.ts
│   │   └── refresh-deploy.dto.ts
│   └── schemas/
│       └── build.schema.ts    # MongoDB schema
└── common/                    # Shared utilities
    ├── common.module.ts
    └── services/
        ├── git.service.ts     # Git operations
        └── docker.service.ts  # Docker operations
```

## 🚀 Quick Start

### Prerequisites

- Node.js 18+ 
- MongoDB (local or remote)
- Docker (for building/deploying projects)
- Git

### Installation

```bash
# Install dependencies
npm install

# Copy environment file
cp .env.example .env

# Update .env with your MongoDB URI
# MONGO_URI=mongodb://localhost:27017/cicd-platform
```

### Development

```bash
# Start in development mode (with hot reload)
npm run start:dev

# Server will start on http://localhost:5000
```

### Production

```bash
# Build the application
npm run build

# Start production server
npm run start:prod
```

## 📚 API Endpoints

### Health Check
```
GET /
```

### Builds
```
POST   /api/start-build    # Start a new build
GET    /api/builds         # Get all builds
GET    /api/builds/:id     # Get build by ID
```

### Deployments
```
POST   /api/deploy         # Deploy a build
GET    /api/deployments    # Get all deployments
POST   /api/deploy/refresh # Refresh deployment info
```

## 📝 API Examples

### Start a Build

```bash
curl -X POST http://localhost:5000/api/start-build \
  -H "Content-Type: application/json" \
  -d '{"repoUrl": "https://github.com/username/repo"}'
```

Response:
```json
{
  "message": "Build started",
  "buildId": "507f1f77bcf86cd799439011",
  "status": "in-progress"
}
```

### Get All Builds

```bash
curl http://localhost:5000/api/builds
```

### Deploy a Build

```bash
curl -X POST http://localhost:5000/api/deploy \
  -H "Content-Type: application/json" \
  -d '{"buildId": "507f1f77bcf86cd799439011"}'
```

## 🧪 Testing

```bash
# Run unit tests
npm run test

# Run e2e tests
npm run test:e2e

# Run tests with coverage
npm run test:cov

# Run tests in watch mode
npm run test:watch
```

## 🔧 Available Scripts

| Command | Description |
|---------|-------------|
| `npm run start` | Start the application |
| `npm run start:dev` | Start with hot reload |
| `npm run start:debug` | Start in debug mode |
| `npm run start:prod` | Start production build |
| `npm run build` | Build the application |
| `npm run format` | Format code with Prettier |
| `npm run lint` | Lint and fix code |
| `npm test` | Run unit tests |
| `npm run test:watch` | Run tests in watch mode |
| `npm run test:cov` | Run tests with coverage |
| `npm run test:e2e` | Run e2e tests |

## 🔒 Environment Variables

Create a `.env` file in the server directory:

```env
# MongoDB Connection
MONGO_URI=mongodb://localhost:27017/cicd-platform

# Server Port
PORT=5000
```

## 📖 Documentation

- [Migration Guide](./MIGRATION_GUIDE.md) - Express to NestJS migration details
- [NestJS Migration Docs](./NESTJS_MIGRATION.md) - Full migration documentation
- [NestJS Official Docs](https://docs.nestjs.com/)

## 🏛️ Design Patterns

This project follows:

- **Dependency Injection**: All services use NestJS DI
- **Repository Pattern**: MongoDB integration through Mongoose
- **DTO Pattern**: Request/response validation
- **Service Layer**: Business logic separated from controllers
- **Module Pattern**: Feature-based code organization

## 🔍 Code Quality

```bash
# Lint code
npm run lint

# Format code
npm run format
```

## 🐳 Docker Support

The backend itself can be containerized:

```dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY dist ./dist
CMD ["node", "dist/main"]
```

## 🤝 Contributing

1. Follow TypeScript best practices
2. Write tests for new features
3. Use conventional commit messages
4. Run linter before committing

## 📄 License

ISC

## 🆘 Troubleshooting

### MongoDB Connection Error
- Ensure MongoDB is running
- Check MONGO_URI in .env file
- Verify network connectivity

### Docker Not Available
- Install Docker Desktop
- Ensure Docker daemon is running
- Check `docker --version`

### Port Already in Use
- Change PORT in .env file
- Kill process using port 5000: `lsof -ti:5000 | xargs kill`

## 📞 Support

For issues and questions, please check:
- [NestJS Documentation](https://docs.nestjs.com/)
- [Migration Guide](./MIGRATION_GUIDE.md)
- Project documentation files

---

Built with ❤️ using NestJS
