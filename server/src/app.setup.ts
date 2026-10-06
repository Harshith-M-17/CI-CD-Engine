import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';

/**
 * App-wide settings shared by main.ts and the e2e tests, so tests exercise the
 * same validation behaviour as the running server.
 */
export function configureApp(app: INestApplication): void {
  app.enableCors();
  // Parses the httpOnly refresh-token cookie for /api/auth/refresh and /logout
  app.use(cookieParser());
  // GitHub push payloads can exceed the default 100 kB JSON limit
  (app as NestExpressApplication).useBodyParser('json', { limit: '2mb' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
