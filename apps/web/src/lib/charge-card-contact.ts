/** Shipping contact on the admin charge-card list (GET admin/coops/:coopId/charge-cards). */
export interface ChargeCardDeliveryAddress {
  street: string | null;
  number: string | null;
  box: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The address as display lines: "Kerkstraat 12 bus 3", "9000 Gent", "BE".
 * Empty parts drop out; a missing or empty address gives [].
 */
export function deliveryAddressLines(
  address: Partial<ChargeCardDeliveryAddress> | null | undefined,
  boxLabel = 'bus',
): string[] {
  if (!address || typeof address !== 'object') return [];
  const box = clean(address.box);
  const streetLine = [clean(address.street), clean(address.number), box ? `${boxLabel} ${box}` : '']
    .filter(Boolean)
    .join(' ');
  const cityLine = [clean(address.postalCode), clean(address.city)].filter(Boolean).join(' ');
  return [streetLine, cityLine, clean(address.country)].filter(Boolean);
}
