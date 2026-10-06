import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { SecretBoxService } from './common/crypto/secret-box.service';
import { webhookContext } from './projects/projects.service';

/** Reference fields that must hold ObjectIds (collection → fields) */
const REFERENCES: Record<string, string[]> = {
  builds: ['owner', 'project'],
  projects: ['owner'],
  sessions: ['user'],
};

/**
 * One-time, idempotent data fix. Reference fields were briefly declared with the
 * ObjectId *class* instead of the schema type, so Mongoose stored them untyped:
 * sometimes as strings, sometimes as ObjectIds. Queries now cast to ObjectId, so
 * any string left over is converted in place. Runs on API startup; once the data
 * is clean it matches nothing and does nothing.
 */
@Injectable()
export class DatabaseMigrationsService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Migrations');

  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly secretBox: SecretBoxService,
  ) {}

  async onApplicationBootstrap() {
    await this.convertStringIds();
    await this.encryptWebhookSecrets();
  }

  /** Webhook secrets created before Phase 9 were stored in plaintext */
  private async encryptWebhookSecrets() {
    const projects = this.connection.collection('projects');
    const plain = await projects
      .find({ webhookSecret: { $type: 'string', $not: /^v1:/ } })
      .project({ webhookSecret: 1 })
      .toArray();
    for (const project of plain) {
      const encrypted = this.secretBox.encrypt(
        project.webhookSecret,
        webhookContext(String(project._id)),
      );
      // Conditional on the old value: never overwrites a concurrent rotation
      await projects.updateOne(
        { _id: project._id, webhookSecret: project.webhookSecret },
        { $set: { webhookSecret: encrypted } },
      );
    }
    if (plain.length > 0) {
      this.logger.log(`projects.webhookSecret: encrypted ${plain.length} plaintext secret(s)`);
    }
  }

  private async convertStringIds() {
    for (const [collection, fields] of Object.entries(REFERENCES)) {
      for (const field of fields) {
        const result = await this.connection.collection(collection).updateMany(
          { [field]: { $type: 'string', $regex: /^[a-f\d]{24}$/i } },
          [{ $set: { [field]: { $toObjectId: `$${field}` } } }], // pipeline update: per-document conversion
        );
        if (result.modifiedCount > 0) {
          this.logger.log(
            `${collection}.${field}: converted ${result.modifiedCount} string id(s) to ObjectId`,
          );
        }
      }
    }
  }
}
