import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, ValidateIf } from 'class-validator';

/**
 * A boolean body field that accepts only `true`, `false`, `"true"` and `"false"`.
 *
 * The global ValidationPipe sets `enableImplicitConversion`, which runs
 * `Boolean(value)` on a `boolean` property: the string `"false"` becomes `true`
 * and any garbage string passes `@IsBoolean()`. This transform reads the raw
 * value (`obj[key]`) instead, maps the four accepted forms, and leaves anything
 * else as it was, so `@IsBoolean()` refuses it with a 400.
 *
 * `optional: true` skips only an absent field. `null` is refused: the columns
 * behind these flags are NOT NULL. Do not add `@IsOptional()`: it lets `null` through.
 */
export function IsStrictBoolean(options: { optional?: boolean } = {}): PropertyDecorator {
  const decorators = [
    Transform(({ obj, key }) => toStrictBoolean((obj as Record<string, unknown>)[key])),
    IsBoolean(),
  ];
  if (options.optional) decorators.unshift(ValidateIf((_object, value) => value !== undefined));
  return applyDecorators(...decorators);
}

export function toStrictBoolean(value: unknown): unknown {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
}
