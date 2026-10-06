import { Controller, Get, Post, Body, Param, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { BuildsService } from './builds.service';
import { StartBuildDto } from './dto/start-build.dto';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';

@ApiTags('Builds')
@Controller('api/builds')
export class BuildsController {
  constructor(private readonly buildsService: BuildsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Start a new build from a GitHub repository' })
  @ApiBody({ type: StartBuildDto })
  @ApiResponse({ status: 202, description: 'Build started successfully' })
  @ApiResponse({ status: 400, description: 'Invalid request body' })
  async create(@Body() startBuildDto: StartBuildDto) {
    return this.buildsService.startBuild(startBuildDto);
  }

  @Get()
  @ApiOperation({ summary: 'Get all builds (latest first, max 50)' })
  @ApiResponse({ status: 200, description: 'List of builds returned' })
  async findAll() {
    return this.buildsService.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get detailed information about a specific build' })
  @ApiParam({ name: 'id', description: 'Build MongoDB ObjectId' })
  @ApiResponse({ status: 200, description: 'Build details returned' })
  @ApiResponse({ status: 400, description: 'Malformed build id' })
  @ApiResponse({ status: 404, description: 'Build not found' })
  async findOne(@Param('id', ParseObjectIdPipe) id: string) {
    return this.buildsService.findOne(id);
  }
}
