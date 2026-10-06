import { Module, Global } from '@nestjs/common';
import { GitService } from './services/git.service';
import { DockerService } from './services/docker.service';
import { SecretBoxService } from './crypto/secret-box.service';

@Global()
@Module({
  providers: [GitService, DockerService, SecretBoxService],
  exports: [GitService, DockerService, SecretBoxService],
})
export class CommonModule {}
