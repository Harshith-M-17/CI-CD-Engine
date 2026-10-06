import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BuildsController } from './builds.controller';
import { BuildsService } from './builds.service';
import { Build, BuildSchema } from './schemas/build.schema';
import { CommonModule } from '../common/common.module';

@Module({
  imports: [MongooseModule.forFeature([{ name: Build.name, schema: BuildSchema }]), CommonModule],
  controllers: [BuildsController],
  providers: [BuildsService],
  exports: [BuildsService],
})
export class BuildsModule {}
