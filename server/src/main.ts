import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap() {
  // rawBody: webhook signatures are verified over the exact bytes GitHub sent
  const app = await NestFactory.create(AppModule, { rawBody: true });

  // CORS + global validation pipe
  configureApp(app);

  // Swagger configuration
  const swaggerConfig = new DocumentBuilder()
    .setTitle('DeployForge API')
    .setDescription(
      'REST API for DeployForge, a self-hosted CI/CD and application deployment platform. ' +
        'Supports building, testing, and deploying applications from GitHub repositories.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .addTag('Auth', 'Registration, login and sessions')
    .addTag('Health', 'Health check endpoint')
    .addTag('Builds', 'Build management endpoints')
    .addTag('Deployments', 'Deployment management endpoints')
    .addTag('Projects', 'Repositories + branches that DeployForge builds')
    .addTag('Webhooks', 'GitHub push webhooks')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'list',
      filter: true,
      showRequestDuration: true,
    },
  });

  const port = process.env.PORT || 5000;
  await app.listen(port);
  console.log(`Server running on http://localhost:${port}`);
  console.log(`Swagger docs available at http://localhost:${port}/api/docs`);
}

bootstrap();
