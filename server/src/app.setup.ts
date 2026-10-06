import { INestApplication, ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';

/**
 * App-wide settings shared by main.ts and the e2e tests, so tests exercise the
 * same validation behaviour as the running server.
 */
export function configureApp(app: INestApplication): void {
  app.enableCors();
  // Parses the httpOnly refresh-token cookie for /api/auth/refresh and /logout
  app.use(cookieParser());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
