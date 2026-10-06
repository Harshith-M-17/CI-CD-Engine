import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, Matches } from 'class-validator';

export class StartBuildDto {
  @ApiProperty({
    description: 'GitHub repository URL to build',
    example: 'https://github.com/owner/repo',
  })
  @IsString()
  @IsNotEmpty()
  @Matches(/^https:\/\/github\.com\/[\w-]+\/[\w-]+/, {
    message: 'Invalid GitHub repository URL',
  })
  repoUrl: string;
}
