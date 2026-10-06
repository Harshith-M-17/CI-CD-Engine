import { Controller, Get, Post, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBody } from '@nestjs/swagger';
import { DeploymentsService } from './deployments.service';
import { CreateDeploymentDto } from './dto/create-deployment.dto';
import { RefreshDeploymentDto } from './dto/refresh-deployment.dto';

@ApiTags('Deployments')
@Controller('api/deployments')
export class DeploymentsController {
  constructor(private readonly deploymentsService: DeploymentsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Deploy a successful build's tested artifact (no rebuild)",
  })
  @ApiBody({ type: CreateDeploymentDto })
  @ApiResponse({ status: 201, description: 'Deployment created successfully' })
  @ApiResponse({ status: 400, description: 'Build has not succeeded' })
  @ApiResponse({ status: 404, description: 'Build not found' })
  @ApiResponse({
    status: 409,
    description: 'A deploy is already running, or the build has no available artifact',
  })
  async create(@Body() createDeploymentDto: CreateDeploymentDto) {
    return this.deploymentsService.create(createDeploymentDto);
  }

  @Get()
  @ApiOperation({ summary: 'List all active deployments' })
  @ApiResponse({ status: 200, description: 'List of deployments returned' })
  async findAll() {
    return this.deploymentsService.findAll();
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh deployment info (port mappings, URL)' })
  @ApiBody({ type: RefreshDeploymentDto })
  @ApiResponse({ status: 200, description: 'Deployment info refreshed' })
  @ApiResponse({ status: 400, description: 'Build has no container ID' })
  @ApiResponse({ status: 404, description: 'Build not found' })
  async refresh(@Body() refreshDeploymentDto: RefreshDeploymentDto) {
    return this.deploymentsService.refresh(refreshDeploymentDto);
  }
}
