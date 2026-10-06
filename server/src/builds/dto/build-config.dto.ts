import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export const RUNTIMES = ['auto', 'node', 'dockerfile'] as const;
export type Runtime = (typeof RUNTIMES)[number];

/** Node.js LTS lines with security support (Node 26 becomes LTS in late October 2026) */
export const SUPPORTED_NODE_VERSIONS = ['24', '22'] as const;
export type NodeVersion = (typeof SUPPORTED_NODE_VERSIONS)[number];

// One line, no control characters. Commands run inside the build/test containers,
// and are written into the generated Dockerfile in JSON (exec) form, so they can
// never inject extra Dockerfile instructions.
const SINGLE_LINE = /^[^\r\n\0]*$/;
const COMMAND_HELP = 'Leave unset to auto-detect; set to "" to skip this step.';

/**
 * Optional per-build settings. Anything left unset is auto-detected from the repository.
 */
export class BuildConfigDto {
  @ApiPropertyOptional({
    enum: RUNTIMES,
    default: 'auto',
    description:
      'auto: use the repo Dockerfile if present, else generate one for Node.js. ' +
      'node: always generate. dockerfile: always use the repo Dockerfile.',
  })
  @IsOptional()
  @IsIn(RUNTIMES)
  runtime?: Runtime;

  @ApiPropertyOptional({ enum: SUPPORTED_NODE_VERSIONS, default: '24' })
  @IsOptional()
  @IsIn(SUPPORTED_NODE_VERSIONS, {
    message: `nodeVersion must be one of the supported LTS versions: ${SUPPORTED_NODE_VERSIONS.join(', ')}`,
  })
  nodeVersion?: NodeVersion;

  @ApiPropertyOptional({ example: 'npm ci', description: COMMAND_HELP })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(SINGLE_LINE, { message: 'installCommand must be a single line' })
  installCommand?: string;

  @ApiPropertyOptional({ example: 'npm run build', description: COMMAND_HELP })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(SINGLE_LINE, { message: 'buildCommand must be a single line' })
  buildCommand?: string;

  @ApiPropertyOptional({ example: 'npm test', description: COMMAND_HELP })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(SINGLE_LINE, { message: 'testCommand must be a single line' })
  testCommand?: string;

  @ApiPropertyOptional({ example: 'npm start', description: COMMAND_HELP })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(SINGLE_LINE, { message: 'startCommand must be a single line' })
  startCommand?: string;

  @ApiPropertyOptional({
    example: 3000,
    description: 'Port the app listens on inside the container (passed to it as PORT)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  containerPort?: number;
}
