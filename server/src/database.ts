import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';

/**
 * MongoDB connection shared by the API and the worker. forRootAsync reads config
 * after ConfigModule has loaded .env, and fails fast if MONGO_URI is missing.
 */
export const DatabaseModule = MongooseModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    uri: config.getOrThrow<string>('MONGO_URI'),
    // Optional override of the database named in the URI (e2e tests use their own)
    dbName: config.get<string>('MONGO_DB_NAME'),
  }),
});
