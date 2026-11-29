const BIC = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/** Strips spaces and upper-cases. Null and undefined become an empty string. */
export function normalizeBic(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, '').toUpperCase();
}

/** ISO 9362 shape: bank code and country code in letters, 8 or 11 characters. */
export function isValidBic(value: string | null | undefined): boolean {
  return BIC.test(normalizeBic(value));
}
