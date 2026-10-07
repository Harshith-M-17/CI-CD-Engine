import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { DatabaseModule } from '../database';
import { QueueModule } from '../queue/queue.module';
import { CommonModule } from '../common/common.module';
import { Build, BuildSchema } from '../builds/schemas/build.schema';
import { Project, ProjectSchema } from '../projects/schemas/project.schema';
import { DeploymentsService } from '../deployments/deployments.service';
import { DeploymentSyncService } from '../deployments/deployment-sync.service';
import { HealthCheckService } from '../deployments/health-check.service';
import { DeploymentHistoryService } from '../deployments/deployment-history.service';
import { Deployment, DeploymentSchema } from '../deployments/schemas/deployment.schema';
import { BuildProcessor } from './build.processor';
import { DeploymentProcessor } from './deployment.processor';
import { WorkerBootstrapService } from './worker-bootstrap.service';
import { EventsPublisherModule } from '../events/events.module';

/**
 * The worker process: no HTTP server, only queue consumers. Same codebase and
 * models as the API (not a separate microservice), different entry point.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    // The worker keeps retrying its Redis connection instead of failing fast
    QueueModule.register({ failFast: false }),
    CommonModule,
    EventsPublisherModule,
    MongooseModule.forFeature([
      { name: Build.name, schema: BuildSchema },
      { name: Project.name, schema: ProjectSchema },
      { name: Deployment.name, schema: DeploymentSchema },
    ]),
  ],
  providers: [
    BuildProcessor,
    DeploymentProcessor,
    DeploymentSyncService,
    HealthCheckService,
    DeploymentHistoryService,
    // Shared with the API: auto-deploys use the same claim + enqueue path as manual ones
    DeploymentsService,
    WorkerBootstrapService,
  ],
})
export class WorkerModule {}
