import { Body, Controller, Headers, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../auth/auth.decorators';
import { WebhooksService } from './webhooks.service';

@ApiTags('Webhooks')
@Controller('api/webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  /**
   * Public (GitHub has no JWT); authenticated instead by the HMAC signature
   * computed with the project's webhook secret.
   */
  @Public()
  @Post('github/:projectId')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'GitHub push webhook (configure with content type application/json)' })
  @ApiResponse({ status: 202, description: 'queued / ignored / skipped / duplicate' })
  @ApiResponse({ status: 401, description: 'Invalid signature' })
  github(
    @Param('projectId') projectId: string,
    @Headers('x-github-event') event: string,
    @Headers('x-github-delivery') deliveryId: string,
    @Headers('x-hub-signature-256') signature: string,
    @Headers('content-type') contentType: string,
    @Req() req: RawBodyRequest<Request>,
    @Body() payload: unknown,
  ) {
    return this.webhooks.handleGithub(projectId, {
      event,
      deliveryId,
      signature,
      contentType,
      rawBody: req.rawBody,
      payload,
    });
  }
}
