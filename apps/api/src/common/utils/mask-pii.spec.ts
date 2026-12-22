import {
  maskBankTransactionPII,
  maskPaymentPII,
  maskRegistrationListPII,
  maskShareholderPII,
  maskShareholderListPII,
  maskShareholderRowPII,
  maskedShareholderName,
} from './mask-pii';

describe('maskShareholderPII', () => {
  it('masks the fields the list renders (firstName/lastName/companyName/email)', () => {
    const masked = maskShareholderPII({
      id: 'abcd1234',
      firstName: 'Jan',
      lastName: 'Peeters',
      email: 'jan@example.be',
      companyName: null,
      sharesOwned: 5,
    });
    expect(masked.firstName).toBe('Aandeelhouder #1234');
    expect(masked.lastName).toBe('');
    expect(masked.email).toBe('***');
    // non-PII fields pass through untouched
    expect(masked.sharesOwned).toBe(5);
  });

  it('masks a company name', () => {
    const masked = maskShareholderPII({
      id: 'wxyz9999',
      companyName: 'Acme NV',
      email: 'info@acme.be',
    });
    expect(masked.companyName).toBe('Aandeelhouder #9999');
    expect(masked.email).toBe('***');
  });
});

describe('maskShareholderListPII', () => {
  it('masks the paginated { items } shape (regression: it previously no-op-ed on { data })', () => {
    const result = {
      items: [
        { id: 'a1', firstName: 'Jan', lastName: 'Peeters', email: 'jan@x.be' },
        { id: 'b2', companyName: 'Acme NV', email: 'info@acme.be' },
      ],
      total: 2,
      page: 1,
      pageSize: 25,
      totalPages: 1,
    };
    const masked = maskShareholderListPII(result);
    expect(masked.items[0].email).toBe('***');
    expect(masked.items[0].firstName).toContain('Aandeelhouder #');
    expect(masked.items[0].lastName).toBe('');
    expect(masked.items[1].companyName).toContain('Aandeelhouder #');
    expect(masked.items[1].email).toBe('***');
    // pagination metadata preserved
    expect(masked.total).toBe(2);
    expect(masked.totalPages).toBe(1);
  });

  it('masks a bare array', () => {
    const masked = maskShareholderListPII([
      { id: 'abcd1234', firstName: 'Jan', email: 'jan@x.be' },
    ]);
    expect(masked[0].email).toBe('***');
  });
});

describe('maskShareholderRowPII', () => {
  const row = {
    id: 'card-1',
    label: 'Auto Fien',
    shareholderId: 'sh-abcd1234',
    shareholderNumber: 42 as number | null,
    shareholderName: 'Fien Vermeulen',
    shareholderEmail: 'fien@example.be' as string | null,
  };

  it('replaces the name with the member-number label and hides the email', () => {
    expect(maskShareholderRowPII(row)).toEqual({
      ...row,
      shareholderName: 'Aandeelhouder #42',
      shareholderEmail: '***',
    });
  });

  it('falls back to the id suffix without a member number and keeps a missing email null', () => {
    const masked = maskShareholderRowPII({
      ...row,
      shareholderNumber: null,
      shareholderEmail: null,
    });
    expect(masked.shareholderName).toBe('Aandeelhouder #1234');
    expect(masked.shareholderEmail).toBeNull();
    expect(masked.shareholderId).toBe('sh-abcd1234');
    expect(masked.shareholderNumber).toBeNull();
  });

  it('does not change an already masked row', () => {
    const once = maskShareholderRowPII(row);
    expect(maskShareholderRowPII(once)).toEqual(once);
  });
});

describe('maskShareholderPII member label', () => {
  const shareholder = {
    id: 'sh-abcd1234',
    memberNumber: 42 as number | null,
    type: 'INDIVIDUAL',
    firstName: 'Jan',
    lastName: 'Peeters',
    email: 'jan@example.be',
  };

  it('labels the row with the member number from memberNumber and keeps that number', () => {
    const masked = maskShareholderPII(shareholder);
    expect(masked.firstName).toBe('Aandeelhouder #42');
    expect(masked.name).toBe('Aandeelhouder #42');
    expect(masked.memberNumber).toBe(42);
    expect(masked.id).toBe('sh-abcd1234');
    expect(masked.email).toBe('***');
  });

  it('falls back to the id suffix without a member number', () => {
    const masked = maskShareholderPII({ ...shareholder, memberNumber: null });
    expect(masked.firstName).toBe('Aandeelhouder #1234');
    expect(masked.memberNumber).toBeNull();
  });

  it('gives the same label as maskedShareholderName', () => {
    expect(maskShareholderPII(shareholder).firstName).toBe(
      maskedShareholderName(shareholder.memberNumber, shareholder.id),
    );
  });

  it('labels a report row by its shareholderNumber (the shareholder register row shape)', () => {
    const masked = maskShareholderPII({
      id: 'sh-abcd1234',
      shareholderNumber: 12,
      name: 'Jan Peeters',
      type: 'INDIVIDUAL',
      email: 'jan@example.be',
    });
    expect(masked.name).toBe('Aandeelhouder #12');
    expect(masked.shareholderNumber).toBe(12);
    expect(JSON.stringify(masked)).not.toMatch(/Jan|Peeters|jan@/);
  });
});

describe('maskShareholderPII bank, identity and linked data', () => {
  it('masks bank details, birth date, national id, the login email and beneficial owners', () => {
    const masked = maskShareholderPII({
      id: 'sh-abcd1234',
      memberNumber: 3,
      firstName: 'Jan',
      lastName: 'Peeters',
      email: 'jan@example.be',
      bankIban: 'BE68539007547034',
      bankBic: 'GEBABEBB',
      birthDate: new Date('1980-01-01'),
      nationalId: '80.01.01-123.45',
      street: 'Kerkstraat',
      houseNumber: '1',
      user: { id: 'user-1', email: 'jan@example.be' },
      beneficialOwners: [
        {
          id: 'bo-1',
          firstName: 'Piet',
          lastName: 'Peeters',
          nationalId: '70.01.01-123.45',
          ownershipPercentage: 50,
        },
      ],
    });
    expect(masked).toMatchObject({
      bankIban: '***',
      bankBic: '***',
      birthDate: '***',
      nationalId: '***',
      street: '***',
      houseNumber: '***',
      user: { id: 'user-1', email: '***' },
      beneficialOwners: [
        {
          id: 'bo-1',
          firstName: '***',
          lastName: '***',
          nationalId: '***',
          ownershipPercentage: 50,
        },
      ],
    });
    expect(JSON.stringify(masked)).not.toMatch(/Jan|Piet|Peeters|BE68|GEBA|example\.be|80\.01/);
  });

  it('adds no keys a narrow select did not have, and keeps empty values null', () => {
    const masked = maskShareholderPII({ id: 'sh-1', firstName: 'Jan', bankIban: null });
    expect(masked.bankIban).toBeNull();
    expect('bankBic' in masked).toBe(false);
    expect('user' in masked).toBe(false);
    expect('beneficialOwners' in masked).toBe(false);
  });
});

describe('registration, payment and bank transaction masks', () => {
  const shareholder = {
    id: 'sh-abcd1234',
    memberNumber: 9,
    type: 'INDIVIDUAL',
    firstName: 'Jan',
    lastName: 'Peeters',
    companyName: null,
  };

  it('maskRegistrationListPII masks each item and keeps the page fields, ids and amounts', () => {
    const masked = maskRegistrationListPII({
      items: [{ id: 'reg-1', totalAmount: 30, ogmCode: '+++090/0000/00101+++', shareholder }],
      total: 1,
      page: 1,
    });
    expect(masked).toMatchObject({
      total: 1,
      page: 1,
      items: [
        {
          id: 'reg-1',
          totalAmount: 30,
          ogmCode: '+++090/0000/00101+++',
          shareholder: { id: 'sh-abcd1234', firstName: 'Aandeelhouder #9', lastName: '' },
        },
      ],
    });
  });

  it('maskPaymentPII masks the shareholder of the payment registration', () => {
    const masked = maskPaymentPII({
      id: 'pay-1',
      amount: 30,
      registration: { ogmCode: 'x', shareholder },
    });
    expect(masked.registration.shareholder.firstName).toBe('Aandeelhouder #9');
    expect(maskPaymentPII({ id: 'pay-2', registration: null })).toEqual({
      id: 'pay-2',
      registration: null,
    });
  });

  it('maskBankTransactionPII hides the counterparty and matched member names, keeps the reference and amount', () => {
    const masked = maskBankTransactionPII({
      id: 'tx-1',
      amount: 30,
      counterparty: 'JAN PEETERS',
      referenceText: '+++090/0000/00101+++',
      ogmCode: '+++090/0000/00101+++',
      matchedPayment: {
        id: 'pay-1',
        registration: { id: 'reg-1', shareholder },
        chargeCard: { label: 'Auto', shareholder },
      },
    });
    expect(masked).toMatchObject({
      id: 'tx-1',
      amount: 30,
      counterparty: '***',
      referenceText: '+++090/0000/00101+++',
      matchedPayment: {
        id: 'pay-1',
        registration: { id: 'reg-1', shareholder: { firstName: 'Aandeelhouder #9' } },
        chargeCard: { label: 'Auto', shareholder: { firstName: 'Aandeelhouder #9' } },
      },
    });
    expect(JSON.stringify(masked)).not.toMatch(/Jan|Peeters|JAN PEETERS/);
  });

  it('maskBankTransactionPII shows only the OGM of a reference that also holds free text', () => {
    const masked = maskBankTransactionPII({
      id: 'tx-4',
      counterparty: null,
      referenceText: '+++090/0000/00101+++ aandelen Jan Peeters',
      ogmCode: '+++090/0000/00101+++',
      matchedPayment: null,
    });
    expect(masked.referenceText).toBe('+++090/0000/00101+++');
  });

  it('maskBankTransactionPII masks free reference text without a structured reference', () => {
    const masked = maskBankTransactionPII({
      id: 'tx-3',
      counterparty: 'JAN PEETERS',
      referenceText: 'aandelen voor Jan Peeters',
      ogmCode: null,
      matchedPayment: null,
    });
    expect(masked.referenceText).toBe('***');
    expect(JSON.stringify(masked)).not.toMatch(/Jan|Peeters/);
  });

  it('maskBankTransactionPII keeps an empty counterparty and an unmatched line as they are', () => {
    const line = { id: 'tx-2', counterparty: null, referenceText: null, matchedPayment: null };
    expect(maskBankTransactionPII(line)).toEqual(line);
  });
});
