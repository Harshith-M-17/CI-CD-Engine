import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { BuildsModule } from './builds/builds.module';
import { DeploymentsModule } from './deployments/deployments.module';
import { CommonModule } from './common/common.module';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    // forRootAsync reads config after ConfigModule has loaded .env, and fails
    // fast with a clear message if MONGO_URI is missing
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.getOrThrow<string>('MONGO_URI'),
        // Optional override of the database named in the URI (e2e tests use their own)
        dbName: config.get<string>('MONGO_DB_NAME'),
      }),
    }),
    CommonModule,
    AuthModule,
    BuildsModule,
    DeploymentsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
