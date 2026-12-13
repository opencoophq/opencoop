/**
 * Member-facing shareholder serializer.
 *
 * Responses that a shareholder (or the parent of a minor) sees must never spread a
 * Shareholder row. They go through `toMemberShareholder`, which copies only the keys
 * listed below, at every level of nesting.
 *
 * Why an allowlist: shareholders carry admin-only data (internal notes in
 * `shareholder_notes`) and will gain more columns and relations over time. A spread, or
 * an `include` that grows, would hand all of it to the member. With an allowlist a new
 * column or relation stays hidden until someone adds it here on purpose. Adding a key
 * to one of these lists is a decision that members may see it.
 *
 * The lists match what `GET /auth/me` (shareholders, registeredShareholders,
 * minorShareholders) and `PUT /shareholders/:id/profile` returned before this
 * serializer existed, plus the fields getProfile computes per registration.
 */

interface Shape {
  /** Keys copied as-is (scalars, Decimal, Date, Json columns). */
  keys: readonly string[];
  /** Keys holding a relation (object or array) that is itself filtered by a shape. */
  nested?: Readonly<Record<string, Shape>>;
}

/** Shareholder columns a member may see. Never add `notes` or any admin-only field. */
export const MEMBER_SHAREHOLDER_KEYS = [
  'id',
  'coopId',
  'userId',
  'type',
  'status',
  'createdAt',
  'updatedAt',
  'firstName',
  'lastName',
  'nationalId',
  'birthDate',
  'companyName',
  'companyId',
  'vatNumber',
  'legalForm',
  'email',
  'phone',
  'address',
  'registeredByUserId',
  'bankIban',
  'bankBic',
  'channelId',
  'memberNumber',
  'emailReminderSentAt',
  'isEcoPowerClient',
  'ecoPowerId',
  'deceasedAt',
  'referralCode',
  'referredByShareholderId',
] as const;

export const MEMBER_REGISTRATION_KEYS = [
  'id',
  'coopId',
  'shareholderId',
  'shareClassId',
  'projectId',
  'type',
  'status',
  'createdAt',
  'updatedAt',
  'quantity',
  'pricePerShare',
  'totalAmount',
  'registerDate',
  'isSavings',
  'sellsRegistrationId',
  'certificateNumber',
  'fromShareholderId',
  'toShareholderId',
  'shareTransferId',
  'channelId',
  'processedByUserId',
  'processedAt',
  'rejectionReason',
  'ogmCode',
  'isGift',
  'giftCode',
  'giftClaimedAt',
  'giftClaimedByShareholderId',
  'referralShareholderId',
  'coopTermsAcceptedAt',
  'coopTermsVersion',
  'privacyAcceptedAt',
  'privacyVersion',
] as const;

/** Added per registration by AuthService.getProfile, not database columns. */
export const MEMBER_REGISTRATION_COMPUTED_KEYS = [
  'totalPaid',
  'sharesOwned',
  'sharesRemaining',
  'fullyPaid',
] as const;

export const MEMBER_SHARE_CLASS_KEYS = [
  'id',
  'coopId',
  'name',
  'code',
  'createdAt',
  'updatedAt',
  'pricePerShare',
  'minShares',
  'maxShares',
  'hasVotingRights',
  'dividendRateOverride',
  'isActive',
] as const;

export const MEMBER_PROJECT_KEYS = [
  'id',
  'coopId',
  'name',
  'description',
  'type',
  'capacityKw',
  'estimatedAnnualMwh',
  'startDate',
  'endDate',
  'targetShares',
  'isActive',
  'createdAt',
  'updatedAt',
] as const;

export const MEMBER_PAYMENT_KEYS = [
  'id',
  'registrationId',
  'chargeCardId',
  'coopId',
  'amount',
  'bankDate',
  'createdAt',
  'bankTransactionId',
  'matchedByUserId',
  'matchedAt',
] as const;

export const MEMBER_DIVIDEND_PAYOUT_KEYS = [
  'id',
  'dividendPeriodId',
  'shareholderId',
  'createdAt',
  'updatedAt',
  'grossAmount',
  'withholdingTax',
  'netAmount',
  'calculationDetails',
  'paidAt',
  'paymentReference',
  'statementDocumentId',
] as const;

export const MEMBER_DIVIDEND_PERIOD_KEYS = [
  'id',
  'coopId',
  'name',
  'year',
  'status',
  'createdAt',
  'updatedAt',
  'dividendRate',
  'withholdingTaxRate',
  'exDividendDate',
  'paymentDate',
] as const;

export const MEMBER_DOCUMENT_KEYS = [
  'id',
  'shareholderId',
  'type',
  'filePath',
  'generatedAt',
] as const;

/** The coop fields getProfile selects for a shareholding (a subset per include tree). */
export const MEMBER_COOP_KEYS = [
  'id',
  'name',
  'slug',
  'bankIban',
  'bankBic',
  'minimumHoldingPeriod',
  'chargeCardsEnabled',
  'volunteersEnabled',
] as const;

const COOP_SHAPE: Shape = {
  keys: MEMBER_COOP_KEYS,
  nested: { channels: { keys: ['logoUrl'] } },
};

const REGISTRATION_SHAPE: Shape = {
  keys: [...MEMBER_REGISTRATION_KEYS, ...MEMBER_REGISTRATION_COMPUTED_KEYS],
  nested: {
    shareClass: { keys: MEMBER_SHARE_CLASS_KEYS },
    project: { keys: MEMBER_PROJECT_KEYS },
    payments: { keys: MEMBER_PAYMENT_KEYS },
    giftClaimedByShareholder: { keys: ['id', 'firstName', 'lastName'] },
  },
};

const SHAREHOLDER_SHAPE: Shape = {
  keys: MEMBER_SHAREHOLDER_KEYS,
  nested: {
    coop: COOP_SHAPE,
    _count: { keys: ['chargeCards'] },
    registrations: REGISTRATION_SHAPE,
    dividendPayouts: {
      keys: MEMBER_DIVIDEND_PAYOUT_KEYS,
      nested: {
        dividendPeriod: {
          keys: MEMBER_DIVIDEND_PERIOD_KEYS,
          nested: { coop: { keys: ['name'] } },
        },
      },
    },
    documents: { keys: MEMBER_DOCUMENT_KEYS },
  },
};

const hasOwn = (row: object, key: string) => Object.prototype.hasOwnProperty.call(row, key);

/** Applies a shape to an object, an array of objects, or null/undefined (passed through). */
function applyShape(value: unknown, shape: Shape): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => applyShape(item, shape));
  if (typeof value !== 'object') return value;

  const row = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  // Only keys present on the row are copied, so a narrower include or select keeps
  // its narrower shape instead of gaining `undefined` keys.
  for (const key of shape.keys) {
    if (hasOwn(row, key)) out[key] = row[key];
  }
  for (const [key, child] of Object.entries(shape.nested ?? {})) {
    if (hasOwn(row, key)) out[key] = applyShape(row[key], child);
  }
  return out;
}

type MemberShareholderKey =
  | (typeof MEMBER_SHAREHOLDER_KEYS)[number]
  | 'coop'
  | '_count'
  | 'registrations'
  | 'dividendPayouts'
  | 'documents';

/**
 * The member-facing view of a shareholder row. The type keeps only allowlisted keys of
 * the input; nested relations keep their input type but are filtered at runtime too.
 */
export type MemberShareholder<T> = Pick<T, Extract<keyof T, MemberShareholderKey>>;

export function toMemberShareholder<T extends object>(row: T): MemberShareholder<T> {
  return applyShape(row, SHAREHOLDER_SHAPE) as MemberShareholder<T>;
}
