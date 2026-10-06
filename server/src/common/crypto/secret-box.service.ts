import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { decrypt, encrypt, isEncrypted, parseKey } from './secret-box';

/** Encrypt/decrypt with DATA_ENCRYPTION_KEY; the process refuses to start without it */
@Injectable()
export class SecretBoxService {
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    this.key = parseKey(config.getOrThrow<string>('DATA_ENCRYPTION_KEY'));
  }

  encrypt(plaintext: string, context: string) {
    return encrypt(this.key, plaintext, context);
  }

  decrypt(stored: string, context: string) {
    return decrypt(this.key, stored, context);
  }

  isEncrypted(value: string | null | undefined) {
    return isEncrypted(value);
  }
}
