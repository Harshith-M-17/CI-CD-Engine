import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import Redis from 'ioredis';
import { isValidObjectId, Model } from 'mongoose';
import { Server, Socket } from 'socket.io';
import { Build } from '../builds/schemas/build.schema';
import { redisConnection } from '../queue/queue.constants';
import { DeployForgeEvent, EVENTS_CHANNEL } from './events.types';

const userRoom = (userId: string) => `user:${userId}`;
const buildRoom = (buildId: string) => `build:${buildId}`;

/**
 * Socket.IO endpoint for live updates (path /socket.io, same port as the API).
 *
 * Separation between users and builds is done with rooms:
 * - every authenticated socket joins `user:<its user id>` (dashboard updates);
 * - it joins `build:<id>` only after the server checks it owns that build.
 * Events are emitted only to those rooms, so nobody receives another user's logs.
 */
@WebSocketGateway({ cors: { origin: true } })
export class EventsGateway
  implements OnGatewayInit, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(EventsGateway.name);
  private subscriber: Redis;

  @WebSocketServer()
  private readonly server: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
  ) {}

  /** Relay events from Redis (published by the worker or the API) to the right rooms */
  async onModuleInit() {
    this.subscriber = new Redis({ ...redisConnection(this.config, false), lazyConnect: true });
    this.subscriber.on('error', (error) => this.logger.warn(`Redis subscriber: ${error.message}`));
    this.subscriber.on('message', (_channel, message) => this.relay(message));
    await this.subscriber
      .subscribe(EVENTS_CHANNEL)
      .catch((error) =>
        this.logger.warn(`Live updates unavailable until Redis is reachable: ${error.message}`),
      );
  }

  async onModuleDestroy() {
    this.subscriber?.disconnect();
  }

  /**
   * Authenticate during the handshake (same JWT as REST): an unauthenticated
   * socket never connects. The socket is closed when its token expires; the
   * client reconnects with a refreshed token.
   */
  afterInit(server: Server) {
    server.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth?.token;
        const payload = await this.jwt.verifyAsync(token, { algorithms: ['HS256'] });
        socket.data.userId = payload.sub;
        socket.data.expiry = setTimeout(
          () => socket.disconnect(true),
          Math.max(0, payload.exp * 1000 - Date.now()),
        );
        await socket.join(userRoom(payload.sub));
        next();
      } catch {
        next(new Error('unauthorized'));
      }
    });
  }

  handleDisconnect(socket: Socket) {
    clearTimeout(socket.data.expiry);
  }

  /** Join a build's room to receive its live logs and status (owner only) */
  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: { buildId?: string }) {
    const buildId = body?.buildId;
    const owned =
      isValidObjectId(buildId) &&
      (await this.buildModel.exists({ _id: buildId, owner: socket.data.userId }));
    if (!owned) {
      return { ok: false, error: 'Build not found' }; // same answer whether it exists or not
    }
    await socket.join(buildRoom(buildId));
    return { ok: true };
  }

  @SubscribeMessage('unsubscribe')
  async unsubscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: { buildId?: string }) {
    if (typeof body?.buildId === 'string') {
      await socket.leave(buildRoom(body.buildId));
    }
    return { ok: true };
  }

  private relay(message: string) {
    let event: DeployForgeEvent;
    try {
      event = JSON.parse(message);
    } catch {
      return;
    }
    if (event.type === 'build') {
      const { buildId, ownerId } = event.build;
      // A socket in both rooms still receives the event once
      this.server.to([buildRoom(buildId), userRoom(ownerId)]).emit('build', event.build);
    } else if (event.type === 'log') {
      this.server
        .to(buildRoom(event.buildId))
        .emit('log', { buildId: event.buildId, chunk: event.chunk });
    }
  }
}
