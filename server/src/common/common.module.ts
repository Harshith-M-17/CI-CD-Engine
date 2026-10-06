import { Module, Global } from '@nestjs/common';
import { GitService } from './services/git.service';
import { DockerService } from './services/docker.service';

@Global()
@Module({
  providers: [GitService, DockerService],
  exports: [GitService, DockerService],
})
export class CommonModule {}
