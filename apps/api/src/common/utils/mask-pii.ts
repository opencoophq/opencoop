export function maskShareholderPII(shareholder: any) {
  // The list renders a name as `companyName || `${firstName} ${lastName}``, so all
  // three must be masked. Use a stable, non-identifying label so a coop admin
  // without canViewPII still sees a consistent placeholder per row.
  // Label by the member number, as maskedShareholderName does. A shareholder record
  // calls it `memberNumber`; report rows (register, charge cards) `shareholderNumber`.
  const memberNumber = shareholder.memberNumber || shareholder.shareholderNumber;
  const maskedName = `Aandeelhouder #${memberNumber || shareholder.id?.slice(-4) || '****'}`;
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
    // Only fields the record already has; a narrow select stays narrow.
    ...maskPresentKeys(shareholder, [
      'bankIban',
      'bankBic',
      'birthDate',
      'nationalId',
      // For a Belgian company the VAT number is the KBO number (companyId).
      'vatNumber',
      'street',
      'houseNumber',
    ]),
    ...(shareholder.user
      ? { user: { ...shareholder.user, ...maskPresentKeys(shareholder.user, ['email']) } }
      : {}),
    ...(Array.isArray(shareholder.beneficialOwners)
      ? {
          beneficialOwners: shareholder.beneficialOwners.map((owner: any) => ({
            ...owner,
            ...maskPresentKeys(owner, ['firstName', 'lastName', 'nationalId']),
          })),
        }
      : {}),
  };
}

/** `'***'` for each listed key the record has with a value, `null` when the value is empty. */
function maskPresentKeys(record: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      result[key] = record[key] ? '***' : null;
    }
  }
  return result;
}

/** A registration (or a payment's registration) with its shareholder masked. */
export function maskRegistrationPII<T extends { shareholder?: unknown }>(registration: T): T {
  return registration.shareholder
    ? { ...registration, shareholder: maskShareholderPII(registration.shareholder) }
    : registration;
}

/** GET registrations: the paginated `{ items }` list. */
export function maskRegistrationListPII<T extends { items: Array<{ shareholder?: unknown }> }>(
  result: T,
): T {
  return { ...result, items: result.items.map(maskRegistrationPII) };
}

/** GET payments/unlinked: each payment's registration names its shareholder. */
export function maskPaymentPII<T extends { registration?: { shareholder?: unknown } | null }>(
  payment: T,
): T {
  return payment.registration
    ? { ...payment, registration: maskRegistrationPII(payment.registration) }
    : payment;
}

/**
 * A bank statement line: the counterparty is the payer's name from the bank;
 * the matched payment names a member through its registration or charge card.
 * The reference text can hold free text that names a person. When the import
 * found a structured (OGM) reference in it (`ogmCode`), only that reference is
 * shown; otherwise the text is masked.
 */
export function maskBankTransactionPII<
  T extends {
    counterparty?: string | null;
    referenceText?: string | null;
    ogmCode?: string | null;
    matchedPayment?: {
      registration?: { shareholder?: unknown } | null;
      chargeCard?: { shareholder?: unknown } | null;
    } | null;
  },
>(transaction: T): T {
  const payment = transaction.matchedPayment;
  return {
    ...transaction,
    ...(transaction.counterparty ? { counterparty: '***' } : {}),
    ...(transaction.referenceText ? { referenceText: transaction.ogmCode || '***' } : {}),
    ...(payment
      ? {
          matchedPayment: {
            ...maskPaymentPII(payment),
            ...(payment.chargeCard ? { chargeCard: maskRegistrationPII(payment.chargeCard) } : {}),
          },
        }
      : {}),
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

/** The label that replaces a shareholder's name for an admin without canViewPII. */
export function maskedShareholderName(memberNumber: number | null, shareholderId: string): string {
  return `Aandeelhouder #${memberNumber || shareholderId.slice(-4)}`;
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
    shareholderName: maskedShareholderName(row.shareholderNumber, row.shareholderId),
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
