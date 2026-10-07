import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsMongoId,
  IsInt,
  Max,
  Min,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { BuildConfigDto } from '../../builds/dto/build-config.dto';
import { GITHUB_REPO_URL } from '../../builds/dto/start-build.dto';

// A safe subset of git branch names: no leading "-" (would look like an option),
// no "..", no "//", not ending in "/" or ".lock"
export const BRANCH_NAME = /^(?!-)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/-]{1,100}(?<!\/)(?<!\.lock)$/;

// An absolute URL path: /health, /api/status?probe=1
const HEALTH_PATH = /^\/[A-Za-z0-9._~\/?=&%-]{0,200}$/;

/** Reserved: set by the platform for every container */
const RESERVED_ENV = ['PORT'];

export class SetEnvVarDto {
  @ApiProperty({ example: 'postgres://user:pass@db:5432/app' })
  @IsString()
  @MaxLength(4096)
  @Matches(/^[^\r\n\0]*$/, { message: 'value must be a single line' })
  value: string;

  @ApiPropertyOptional({
    default: true,
    description: 'Secret values are never returned by the API',
  })
  @IsOptional()
  @IsBoolean()
  secret?: boolean;
}

export const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export const isReservedEnvKey = (key: string) => RESERVED_ENV.includes(key.toUpperCase());

class HealthSettings {
  @ApiPropertyOptional({ example: '/health', nullable: true })
  @IsOptional()
  @Matches(HEALTH_PATH, { message: 'healthCheckPath must be a path starting with /' })
  healthCheckPath?: string | null;

  @ApiPropertyOptional({ example: 60, minimum: 5, maximum: 600 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(600)
  startupTimeoutSeconds?: number;
}

export class CreateProjectDto extends HealthSettings {
  @ApiProperty({ example: 'my-api' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @ApiProperty({ example: 'https://github.com/owner/repo' })
  @Matches(GITHUB_REPO_URL, { message: 'repoUrl must be https://github.com/<owner>/<repo>' })
  repoUrl: string;

  @ApiPropertyOptional({ default: 'main' })
  @IsOptional()
  @Matches(BRANCH_NAME, { message: 'branch is not a valid branch name' })
  branch?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  autoDeploy?: boolean;

  @ApiPropertyOptional({ type: BuildConfigDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BuildConfigDto)
  config?: BuildConfigDto;
}

export class UpdateProjectDto extends HealthSettings {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(BRANCH_NAME, { message: 'branch is not a valid branch name' })
  branch?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoDeploy?: boolean;

  @ApiPropertyOptional({ type: BuildConfigDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BuildConfigDto)
  config?: BuildConfigDto;
}

export class RollbackDto {
  @ApiProperty({ description: 'ID of an earlier deployment version of this project' })
  @IsMongoId()
  deploymentId: string;
}
