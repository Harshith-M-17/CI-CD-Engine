import { Controller, Get, Post, Body, Param, HttpCode, HttpStatus, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiQuery,
} from '@nestjs/swagger';
import { BuildsService } from './builds.service';
import { StartBuildDto } from './dto/start-build.dto';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';
import { AuthUser, CurrentUser } from '../auth/auth.decorators';

@ApiTags('Builds')
@ApiBearerAuth()
@Controller('api/builds')
export class BuildsController {
  constructor(private readonly buildsService: BuildsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Queue a new build of a GitHub repository' })
  @ApiBody({ type: StartBuildDto })
  @ApiResponse({ status: 202, description: 'Build queued; a worker picks it up' })
  @ApiResponse({ status: 400, description: 'Invalid request body' })
  async create(@Body() startBuildDto: StartBuildDto, @CurrentUser() user: AuthUser) {
    return this.buildsService.startBuild(startBuildDto, user.id);
  }

  @Get()
  @ApiOperation({ summary: 'Get all builds (latest first, max 50)' })
  @ApiResponse({ status: 200, description: 'List of builds returned' })
  @ApiQuery({ name: 'project', required: false, description: 'Only builds of this project' })
  async findAll(
    @CurrentUser() user: AuthUser,
    @Query('project', new ParseObjectIdPipe({ optional: true })) project?: string,
  ) {
    return this.buildsService.findAll(user.id, project);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get detailed information about a specific build' })
  @ApiParam({ name: 'id', description: 'Build MongoDB ObjectId' })
  @ApiResponse({ status: 200, description: 'Build details returned' })
  @ApiResponse({ status: 400, description: 'Malformed build id' })
  @ApiResponse({ status: 404, description: 'Build not found' })
  async findOne(@Param('id', ParseObjectIdPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.buildsService.findOne(id, user.id);
  }
}
