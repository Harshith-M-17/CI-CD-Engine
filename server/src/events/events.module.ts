import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { EventsPublisher } from './events.publisher';
import { EventsGateway } from './events.gateway';
import { Build, BuildSchema } from '../builds/schemas/build.schema';
import { AuthModule } from '../auth/auth.module';

/** Publisher only: used by the worker (it has no HTTP/WebSocket server) */
@Global()
@Module({ providers: [EventsPublisher], exports: [EventsPublisher] })
export class EventsPublisherModule {}

/** API: publisher + the Socket.IO gateway that relays events to browsers */
@Module({
  imports: [
    EventsPublisherModule,
    AuthModule, // JwtService for authenticating sockets
    MongooseModule.forFeature([{ name: Build.name, schema: BuildSchema }]),
  ],
  providers: [EventsGateway],
})
export class EventsModule {}
