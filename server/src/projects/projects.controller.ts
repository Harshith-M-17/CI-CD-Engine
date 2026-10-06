import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ProjectsService } from './projects.service';
import { CreateProjectDto, SetEnvVarDto, UpdateProjectDto } from './dto/project.dto';
import { AuthUser, CurrentUser } from '../auth/auth.decorators';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';

@ApiTags('Projects')
@ApiBearerAuth()
@Controller('api/projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a project; the response contains the webhook secret (shown once)',
  })
  create(@Body() dto: CreateProjectDto, @CurrentUser() user: AuthUser) {
    return this.projects.create(dto, user.id);
  }

  @Get()
  @ApiOperation({ summary: 'Your projects, with latest build and live deployment' })
  findAll(@CurrentUser() user: AuthUser) {
    return this.projects.findAll(user.id);
  }

  @Get(':id')
  findOne(@Param('id', ParseObjectIdPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.findOne(id, user.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change branch, auto-deploy or build settings' })
  update(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateProjectDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.projects.update(id, user.id, dto);
  }

  @Get(':id/env')
  @ApiOperation({ summary: 'Environment variables (secret values are never returned)' })
  listEnv(@Param('id', ParseObjectIdPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.listEnv(id, user.id);
  }

  @Put(':id/env/:key')
  @ApiOperation({
    summary: 'Create or replace a variable (encrypted at rest; applies on the next deploy)',
  })
  setEnv(
    @Param('id', ParseObjectIdPipe) id: string,
    @Param('key') key: string,
    @Body() dto: SetEnvVarDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.projects.setEnv(id, user.id, key, dto);
  }

  @Delete(':id/env/:key')
  deleteEnv(
    @Param('id', ParseObjectIdPipe) id: string,
    @Param('key') key: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.projects.deleteEnv(id, user.id, key);
  }

  @Post(':id/webhook-secret')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate the webhook secret (update it in GitHub afterwards)' })
  rotateSecret(@Param('id', ParseObjectIdPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.rotateSecret(id, user.id);
  }

  @Post(':id/builds')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Build the tip of the project's branch now" })
  @ApiResponse({ status: 202, description: 'Build queued' })
  build(@Param('id', ParseObjectIdPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.build(id, user.id);
  }
}
