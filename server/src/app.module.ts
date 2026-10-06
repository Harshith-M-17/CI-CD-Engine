import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './database';
import { QueueModule } from './queue/queue.module';
import { BuildsModule } from './builds/builds.module';
import { DeploymentsModule } from './deployments/deployments.module';
import { CommonModule } from './common/common.module';
import { AppController } from './app.controller';
import { DatabaseMigrationsService } from './database-migrations.service';
import { AuthModule } from './auth/auth.module';
import { ProjectsModule } from './projects/projects.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { EventsModule } from './events/events.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    DatabaseModule,
    // API = producer only; fails fast (503) instead of hanging when Redis is down
    QueueModule.register({ failFast: true }),
    CommonModule,
    AuthModule,
    BuildsModule,
    DeploymentsModule,
    ProjectsModule,
    WebhooksModule,
    EventsModule,
  ],
  controllers: [AppController],
  providers: [DatabaseMigrationsService],
})
export class AppModule {}
