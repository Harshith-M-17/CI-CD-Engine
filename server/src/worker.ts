import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker/worker.module';

/**
 * Worker entry point: `node dist/worker` (or `npm run start:worker`).
 * Runs builds and deployment actions taken from the Redis queues.
 */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // On SIGTERM/SIGINT: stop taking new jobs and let running ones finish
  // (BullMQ worker.close()). A hard kill instead leaves the job to be re-queued
  // as "stalled" once its lock expires.
  app.enableShutdownHooks();
  new Logger('Worker').log('DeployForge worker started');
}

bootstrap();
