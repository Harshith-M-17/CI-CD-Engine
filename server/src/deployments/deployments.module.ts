import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeploymentsController } from './deployments.controller';
import { DeploymentsService } from './deployments.service';
import { DeploymentSyncService } from './deployment-sync.service';
import { DeploymentHistoryService } from './deployment-history.service';
import { Deployment, DeploymentSchema } from './schemas/deployment.schema';
import { Project, ProjectSchema } from '../projects/schemas/project.schema';
import { Build, BuildSchema } from '../builds/schemas/build.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Build.name, schema: BuildSchema },
      { name: Deployment.name, schema: DeploymentSchema },
      { name: Project.name, schema: ProjectSchema },
    ]),
  ],
  controllers: [DeploymentsController],
  providers: [DeploymentsService, DeploymentSyncService, DeploymentHistoryService],
  exports: [DeploymentsService, DeploymentHistoryService],
})
export class DeploymentsModule {}
