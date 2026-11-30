import { ForbiddenException } from '@nestjs/common';
import {
  assertMayChangeShareholderPII,
  SHAREHOLDER_ACCOUNT_FIELDS,
  SHAREHOLDER_PII_FIELDS,
} from './pii-write-guard';

describe('assertMayChangeShareholderPII', () => {
  it('lets an admin with canViewPII change every field', () => {
    expect(() =>
      assertMayChangeShareholderPII({ firstName: 'Ada', bankIban: 'BE68539007547034' }, true),
    ).not.toThrow();
  });

  it.each([...SHAREHOLDER_PII_FIELDS, ...SHAREHOLDER_ACCOUNT_FIELDS].map((field) => [field]))(
    'refuses %s without canViewPII, whatever the value',
    (field) => {
      for (const value of ['***', 'Aandeelhouder #12', 'a real value', '', null]) {
        expect(() => assertMayChangeShareholderPII({ [field]: value }, false)).toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it('names the refused fields in the message', () => {
    expect(() =>
      assertMayChangeShareholderPII(
        { email: 'new@example.com', bankIban: '***', legalForm: 'CV' },
        false,
      ),
    ).toThrow(/canViewPII.*email, bankIban/);
  });

  it('allows the fields that are not personal data without canViewPII', () => {
    expect(() =>
      assertMayChangeShareholderPII(
        { legalForm: 'CV', isEcoPowerClient: true, ecoPowerId: 'EP-1' },
        false,
      ),
    ).not.toThrow();
  });

  it('ignores keys that are present but undefined (a DTO instance)', () => {
    expect(() =>
      assertMayChangeShareholderPII({ firstName: undefined, legalForm: 'CV' }, false),
    ).not.toThrow();
  });
});
