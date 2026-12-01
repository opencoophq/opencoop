import { ValidateBy, type ValidationOptions } from 'class-validator';
import { isReservedCoopSlug } from '@opencoop/shared';

/** Rejects slugs that collide with a public site path (see RESERVED_COOP_SLUGS). */
export function IsNotReservedCoopSlug(validationOptions?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isNotReservedCoopSlug',
      validator: {
        validate: (value: unknown) => typeof value !== 'string' || !isReservedCoopSlug(value),
        defaultMessage: () => 'This slug is reserved for a page on opencoop.be',
      },
    },
    validationOptions,
  );
}
