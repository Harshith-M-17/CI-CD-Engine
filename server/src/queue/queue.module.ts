import { DynamicModule, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { BUILD_QUEUE, DEPLOYMENT_QUEUE, redisConnection } from './queue.constants';

/**
 * Redis connection + queue registration, shared by the API (producer) and the
 * worker (consumer). `forApi()` fails fast when Redis is down; the worker keeps
 * retrying the connection instead.
 */
@Module({})
export class QueueModule {
  static register({ failFast }: { failFast: boolean }): DynamicModule {
    const queues = BullModule.registerQueue({ name: BUILD_QUEUE }, { name: DEPLOYMENT_QUEUE });
    return {
      module: QueueModule,
      global: true,
      imports: [
        BullModule.forRootAsync({
          inject: [ConfigService],
          useFactory: (config: ConfigService) => ({
            connection: redisConnection(config, failFast),
            prefix: 'deployforge',
          }),
        }),
        queues,
      ],
      exports: [queues],
    };
  }
}
