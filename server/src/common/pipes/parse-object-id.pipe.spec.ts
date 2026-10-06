import { BadRequestException } from '@nestjs/common';
import { ParseObjectIdPipe } from './parse-object-id.pipe';

describe('ParseObjectIdPipe', () => {
  const pipe = new ParseObjectIdPipe();

  it('passes a valid ObjectId through unchanged', () => {
    expect(pipe.transform('507f1f77bcf86cd799439011')).toBe('507f1f77bcf86cd799439011');
  });

  it.each(['abc', '507f1f77bcf86cd79943901z', '507f1f77bcf86cd7994390111', ''])(
    'rejects %p with a BadRequestException',
    (value) => {
      expect(() => pipe.transform(value)).toThrow(BadRequestException);
    },
  );
});
