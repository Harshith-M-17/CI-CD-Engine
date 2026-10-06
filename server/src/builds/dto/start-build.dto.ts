import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Matches, ValidateNested } from 'class-validator';
import { BuildConfigDto } from './build-config.dto';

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

  @ApiPropertyOptional({
    type: BuildConfigDto,
    description: 'Build settings; anything unset is auto-detected',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => BuildConfigDto)
  config?: BuildConfigDto;
}
