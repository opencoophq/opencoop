import { ForbiddenException } from '@nestjs/common';

/**
 * Shareholder fields that hold personal data. An admin without canViewPII sees
 * them masked ('***', or the member label for a name), so any value that admin
 * sends is a blind write: it would overwrite data they cannot see, with a mask
 * from the form or with a new value they cannot check (a bank account, say).
 */
export const SHAREHOLDER_PII_FIELDS = [
  'firstName',
  'lastName',
  'companyName',
  'companyId',
  'vatNumber',
  'nationalId',
  'birthDate',
  'email',
  'phone',
  'address',
  'bankIban',
  'bankBic',
  'beneficialOwners',
] as const;

/**
 * Fields that move who controls the member's account. A type change to MINOR
 * with a guardian unlinks the member's login and gives the guardian user the
 * member's self-service routes (bank details, profile), so an admin who may not
 * change the bank account directly may not change these either.
 */
export const SHAREHOLDER_ACCOUNT_FIELDS = [
  'type',
  'registeredByUserId',
  'registeredByShareholderId',
] as const;

/**
 * Refuses a shareholder update that changes personal or account fields when the
 * caller may not view personal data. Used by REST `PUT shareholders/:id` and MCP
 * `update_shareholder`. The legal form and the Ecopower fields stay editable.
 */
export function assertMayChangeShareholderPII(dto: object, canViewPII: boolean): void {
  if (canViewPII) return;
  const fields = [...SHAREHOLDER_PII_FIELDS, ...SHAREHOLDER_ACCOUNT_FIELDS].filter(
    (field) => (dto as Record<string, unknown>)[field] !== undefined,
  );
  if (fields.length > 0) {
    throw new ForbiddenException(
      `Changing personal data or the account owner requires the permission to view personal data (canViewPII). Remove these fields: ${fields.join(', ')}`,
    );
  }
}
