import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn } from 'class-validator';
import { COUNTRY_CODES } from '@opencoop/shared';

/**
 * A coop country: trims and upper-cases the value, then accepts only an
 * assigned ISO 3166-1 alpha-2 code (`be` becomes `BE`; `Belgium` is refused).
 * Combine with @IsOptional() for an optional field.
 */
export function IsCountryCode(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value)),
    IsIn(COUNTRY_CODES, { message: 'country must be an ISO 3166-1 alpha-2 code, such as BE' }),
  );
}
