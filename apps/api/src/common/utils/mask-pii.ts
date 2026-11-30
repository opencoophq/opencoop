/**
 * The stable, non-identifying label that replaces a member's name for an admin
 * without canViewPII: the member number, else the last 4 characters of the id.
 */
export function maskedShareholderName(shareholder: {
  id?: string | null;
  shareholderNumber?: number | null;
}): string {
  return `Aandeelhouder #${shareholder.shareholderNumber || shareholder.id?.slice(-4) || '****'}`;
}

export function maskShareholderPII(shareholder: any) {
  // The list renders a name as `companyName || `${firstName} ${lastName}``, so all
  // three must be masked. Use a stable, non-identifying label so a coop admin
  // without canViewPII still sees a consistent placeholder per row.
  const maskedName = maskedShareholderName(shareholder);
  return {
    ...shareholder,
    name: maskedName,
    firstName: maskedName,
    lastName: '',
    email: '***',
    phone: shareholder.phone ? '***' : null,
    address: shareholder.address ? '***' : null,
    city: shareholder.city ? '***' : null,
    postalCode: shareholder.postalCode ? '***' : null,
    companyName: shareholder.companyName ? maskedName : null,
    companyId: shareholder.companyId ? '***' : null,
  };
}

export function maskShareholderListPII(result: any) {
  if (Array.isArray(result)) {
    return result.map(maskShareholderPII);
  }
  // The paginated list endpoint returns `{ items, total, ... }`. (Older/other
  // shapes used `data` — handle both so masking never silently no-ops again.)
  if (result && Array.isArray(result.items)) {
    return { ...result, items: result.items.map(maskShareholderPII) };
  }
  if (result && Array.isArray(result.data)) {
    return { ...result, data: result.data.map(maskShareholderPII) };
  }
  return result;
}

/**
 * Masks a row that references a shareholder (for example a charge card) for
 * an admin without canViewPII. The name gets the same label scheme as
 * maskShareholderPII; the ids and the member number stay.
 */
export function maskShareholderRowPII<
  T extends {
    shareholderId: string;
    shareholderNumber: number | null;
    shareholderName: string;
    shareholderEmail: string | null;
  },
>(row: T): T {
  return {
    ...row,
    shareholderName: maskedShareholderName({
      id: row.shareholderId,
      shareholderNumber: row.shareholderNumber,
    }),
    shareholderEmail: row.shareholderEmail ? '***' : null,
  };
}

/**
 * Masks the dividend period detail (GET dividends/:id, and the calculate and
 * mark-paid responses, which return the same object) for an admin without
 * canViewPII. Amounts, share counts and shareholder ids stay.
 */
export function maskDividendPeriodPII<T extends { payouts: Array<{ shareholder: any }> }>(
  period: T,
): T {
  return {
    ...period,
    payouts: period.payouts.map((payout) => ({
      ...payout,
      shareholder: maskShareholderPII(payout.shareholder),
    })),
  };
}
