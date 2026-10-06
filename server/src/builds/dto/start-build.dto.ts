import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, Matches } from 'class-validator';

export class StartBuildDto {
  @ApiProperty({
    description: 'GitHub repository URL to build',
    example: 'https://github.com/owner/repo',
  })
  @IsString()
  @IsNotEmpty()
  // Anchored at both ends: only https://github.com/<owner>/<repo>[.git][/] is accepted
  @Matches(/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/?$/, {
    message: 'Invalid GitHub repository URL (expected https://github.com/<owner>/<repo>)',
  })
  repoUrl: string;
}
