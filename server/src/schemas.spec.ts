import { Schema } from 'mongoose';
import { BuildSchema } from './builds/schemas/build.schema';
import { ProjectSchema } from './projects/schemas/project.schema';
import { SessionSchema } from './auth/schemas/session.schema';

/**
 * Regression: declaring a reference with `type: Types.ObjectId` (the value class)
 * silently gives an untyped Mixed path, so ids get stored sometimes as strings and
 * sometimes as ObjectIds — and queries stop matching. They must be ObjectId paths.
 */
describe('schema reference fields', () => {
  it.each([
    ['Build.owner', BuildSchema, 'owner'],
    ['Build.project', BuildSchema, 'project'],
    ['Project.owner', ProjectSchema, 'owner'],
    ['Session.user', SessionSchema, 'user'],
  ])('%s is an ObjectId path', (_, schema, path) => {
    expect((schema as Schema).path(path).instance).toBe('ObjectId');
  });
});
