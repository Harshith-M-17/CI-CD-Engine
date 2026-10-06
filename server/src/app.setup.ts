import { INestApplication, ValidationPipe } from '@nestjs/common';

/**
 * App-wide settings shared by main.ts and the e2e tests, so tests exercise the
 * same validation behaviour as the running server.
 */
export function configureApp(app: INestApplication): void {
  app.enableCors();

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
