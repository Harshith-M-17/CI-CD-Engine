import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';
import { Project, ProjectSchema } from '../projects/schemas/project.schema';
import { Build, BuildSchema } from '../builds/schemas/build.schema';
import { BuildsModule } from '../builds/builds.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Build.name, schema: BuildSchema },
    ]),
    BuildsModule,
  ],
  controllers: [WebhooksController],
  providers: [WebhooksService],
})
export class WebhooksModule {}
