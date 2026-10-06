import { BadRequestException, Injectable, Optional, PipeTransform } from '@nestjs/common';

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

/**
 * Rejects malformed MongoDB ObjectIds with a 400 before they reach Mongoose,
 * which would otherwise throw a CastError and surface as a 500.
 */
@Injectable()
export class ParseObjectIdPipe implements PipeTransform<string, string> {
  // @Optional: when Nest creates the pipe by class (DI), nothing is injected → {}
  constructor(@Optional() private readonly options: { optional?: boolean } = {}) {}

  transform(value: string): string {
    if (this.options.optional && (value === undefined || value === '')) {
      return undefined;
    }
    if (typeof value !== 'string' || !OBJECT_ID_PATTERN.test(value)) {
      throw new BadRequestException(`"${value}" is not a valid id`);
    }
    return value;
  }
}
