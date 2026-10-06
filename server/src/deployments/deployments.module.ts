import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeploymentsController } from './deployments.controller';
import { DeploymentsService } from './deployments.service';
import { DeploymentSyncService } from './deployment-sync.service';
import { Build, BuildSchema } from '../builds/schemas/build.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: Build.name, schema: BuildSchema }])],
  controllers: [DeploymentsController],
  providers: [DeploymentsService, DeploymentSyncService],
  exports: [DeploymentsService],
})
export class DeploymentsModule {}
