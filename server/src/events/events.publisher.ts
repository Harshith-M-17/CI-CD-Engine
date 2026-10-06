import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { Build } from '../builds/schemas/build.schema';
import { redisConnection } from '../queue/queue.constants';
import { buildSnapshot, DeployForgeEvent, EVENTS_CHANNEL } from './events.types';

const LOG_BATCH_MS = 250;
const MAX_CHUNK = 64 * 1024; // keep single messages small

export interface LogStream {
  write(chunk: string): void;
  /** Publish anything buffered now (call before saving, so logs precede status events) */
  flush(): Promise<void>;
}

/**
 * Publishes events to Redis Pub/Sub. Used by the worker (progress, live output)
 * and the API (queued, claims, drift); the API's gateway relays them to browsers.
 * Pub/Sub is fire-and-forget: a lost event is harmless because MongoDB holds the
 * real state and clients reload it over REST. Publishing never throws.
 */
@Injectable()
export class EventsPublisher implements OnModuleDestroy {
  private readonly logger = new Logger(EventsPublisher.name);
  private readonly redis: Redis;

  constructor(config: ConfigService) {
    this.redis = new Redis({ ...redisConnection(config, false), lazyConnect: true });
    this.redis.on('error', (error) => this.logger.warn(`Redis publisher: ${error.message}`));
  }

  async onModuleDestroy() {
    this.redis.disconnect();
  }

  /** A build's status/steps/deployment changed */
  async publishBuild(build: Build) {
    await this.publish({ type: 'build', build: buildSnapshot(build) });
  }

  /**
   * Live command output for one build, batched: at most one message per 250 ms,
   * so a chatty `npm install` does not flood Redis or the browser.
   */
  logStream(build: Pick<Build, 'id' | 'owner'>): LogStream {
    const buildId = build.id;
    const ownerId = String(build.owner);
    let buffer = '';
    let timer: NodeJS.Timeout | undefined;

    const flush = async () => {
      clearTimeout(timer);
      timer = undefined;
      while (buffer) {
        const chunk = buffer.slice(0, MAX_CHUNK);
        buffer = buffer.slice(MAX_CHUNK);
        await this.publish({ type: 'log', buildId, ownerId, chunk });
      }
    };

    return {
      write: (chunk: string) => {
        buffer += chunk;
        timer ??= setTimeout(() => void flush(), LOG_BATCH_MS);
      },
      flush,
    };
  }

  private async publish(event: DeployForgeEvent) {
    try {
      await this.redis.publish(EVENTS_CHANNEL, JSON.stringify(event));
    } catch (error) {
      this.logger.warn(`Could not publish ${event.type} event: ${error.message}`);
    }
  }
}
