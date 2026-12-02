import { ValidateBy, type ValidationOptions } from 'class-validator';
import { isReservedCoopSlug } from '@opencoop/shared';

/**
 * Rejects a new slug that collides with a public site path or a platform host
 * name (see RESERVED_COOP_SLUGS and RESERVED_COOP_SLUG_PREFIXES). Use it only
 * where a new slug is accepted, never on a lookup.
 */
export function IsNotReservedCoopSlug(validationOptions?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isNotReservedCoopSlug',
      validator: {
        validate: (value: unknown) => typeof value !== 'string' || !isReservedCoopSlug(value),
        defaultMessage: () => 'This slug is reserved by OpenCoop',
      },
    },
    validationOptions,
  );
}
