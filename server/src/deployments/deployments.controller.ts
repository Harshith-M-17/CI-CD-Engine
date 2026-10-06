import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { DeploymentsService } from './deployments.service';
import { CreateDeploymentDto } from './dto/create-deployment.dto';
import { RefreshDeploymentDto } from './dto/refresh-deployment.dto';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';
import { AuthUser, CurrentUser } from '../auth/auth.decorators';

@ApiTags('Deployments')
@ApiBearerAuth()
@Controller('api/deployments')
export class DeploymentsController {
  constructor(private readonly deploymentsService: DeploymentsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: "Deploy or redeploy a successful build's tested artifact (no rebuild)",
  })
  @ApiBody({ type: CreateDeploymentDto })
  @ApiResponse({ status: 202, description: 'Deployment queued; follow deployInfo.state' })
  @ApiResponse({ status: 400, description: 'Build has not succeeded' })
  @ApiResponse({ status: 404, description: 'Build not found' })
  @ApiResponse({
    status: 409,
    description: 'An action is already in progress, or the build has no available artifact',
  })
  async create(@Body() createDeploymentDto: CreateDeploymentDto, @CurrentUser() user: AuthUser) {
    return this.deploymentsService.create(createDeploymentDto, user.id);
  }

  @Get()
  @ApiOperation({ summary: 'List deployments (state reconciled with Docker)' })
  @ApiResponse({ status: 200, description: 'List of deployments returned' })
  async findAll(@CurrentUser() user: AuthUser) {
    return this.deploymentsService.findAll(user.id);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh deployment info (state, port mappings, URL)' })
  @ApiBody({ type: RefreshDeploymentDto })
  @ApiResponse({ status: 200, description: 'Deployment info refreshed' })
  @ApiResponse({ status: 400, description: 'Build has no container ID' })
  @ApiResponse({ status: 404, description: 'Build not found' })
  async refresh(@Body() refreshDeploymentDto: RefreshDeploymentDto, @CurrentUser() user: AuthUser) {
    return this.deploymentsService.refresh(refreshDeploymentDto, user.id);
  }

  @Post(':buildId/stop')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Stop a running deployment (no-op if already stopped)' })
  @ApiParam({ name: 'buildId' })
  @ApiResponse({ status: 409, description: 'Another action is in progress, or invalid state' })
  stop(@Param('buildId', ParseObjectIdPipe) buildId: string, @CurrentUser() user: AuthUser) {
    return this.deploymentsService.stop(buildId, user.id);
  }

  @Post(':buildId/start')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Start a stopped deployment (no-op if already running)' })
  @ApiParam({ name: 'buildId' })
  start(@Param('buildId', ParseObjectIdPipe) buildId: string, @CurrentUser() user: AuthUser) {
    return this.deploymentsService.start(buildId, user.id);
  }

  @Post(':buildId/restart')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Restart a deployment' })
  @ApiParam({ name: 'buildId' })
  restart(@Param('buildId', ParseObjectIdPipe) buildId: string, @CurrentUser() user: AuthUser) {
    return this.deploymentsService.restart(buildId, user.id);
  }

  @Delete(':buildId')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Delete a deployment: removes the container, keeps the artifact (no-op if deleted)',
  })
  @ApiParam({ name: 'buildId' })
  remove(@Param('buildId', ParseObjectIdPipe) buildId: string, @CurrentUser() user: AuthUser) {
    return this.deploymentsService.remove(buildId, user.id);
  }
}
