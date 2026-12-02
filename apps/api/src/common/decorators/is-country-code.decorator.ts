import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, ValidateIf } from 'class-validator';
import { COUNTRY_CODES } from '@opencoop/shared';

/**
 * An optional coop country: trims and upper-cases the value, then accepts only
 * an assigned ISO 3166-1 alpha-2 code (`be` becomes `BE`; `Belgium` is
 * refused). Only an absent field is skipped. `null` is refused, because the
 * column is NOT NULL. Do not add @IsOptional(): it also lets `null` through.
 */
export function IsCountryCode(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value)),
    ValidateIf((_object, value) => value !== undefined),
    IsIn(COUNTRY_CODES, { message: 'country must be an ISO 3166-1 alpha-2 code, such as BE' }),
  );
}
