import { suggestMatch, toCents } from './bank-suggestion';

const OGM = '+++123/4567/89012+++';
const tx = { matchStatus: 'UNMATCHED', amount: '250.00', ogmCode: OGM };
const holder = { firstName: 'Jan', lastName: 'Peeters' };

describe('suggestMatch', () => {
  it('suggests an unlinked payment with the same OGM and the same amount', () => {
    const s = suggestMatch(
      tx,
      [{ id: 'p1', amount: 250, registration: { ogmCode: OGM, shareholder: holder } }],
      [],
    );
    expect(s).toEqual({
      target: { paymentId: 'p1' },
      name: 'Jan Peeters',
      ogmCode: OGM,
      expectedAmount: 250,
    });
  });

  it('skips a payment whose amount differs: the API refuses it', () => {
    const s = suggestMatch(
      tx,
      [{ id: 'p1', amount: 200, registration: { ogmCode: OGM, shareholder: holder } }],
      [],
    );
    expect(s).toBeNull();
  });

  it('falls through to a matchable registration when the payment amount differs', () => {
    const s = suggestMatch(
      tx,
      [{ id: 'p1', amount: 200, registration: { ogmCode: OGM } }],
      [
        {
          id: 'r1',
          ogmCode: OGM,
          totalAmount: 250,
          status: 'PENDING_PAYMENT',
          shareholder: holder,
        },
      ],
    );
    expect(s?.target).toEqual({ registrationId: 'r1' });
  });

  it.each(['PENDING_PAYMENT', 'ACTIVE'])('suggests a %s registration', (status) => {
    const s = suggestMatch(tx, [], [{ id: 'r1', ogmCode: OGM, totalAmount: 250, status }]);
    expect(s?.target).toEqual({ registrationId: 'r1' });
  });

  it.each(['PENDING', 'COMPLETED', 'CANCELLED'])(
    'does not suggest a %s registration: the API refuses it',
    (status) => {
      expect(
        suggestMatch(tx, [], [{ id: 'r1', ogmCode: OGM, totalAmount: 250, status }]),
      ).toBeNull();
    },
  );

  it('suggests nothing for matched, outgoing, OGM-less or invalid lines', () => {
    const reg = [{ id: 'r1', ogmCode: OGM, totalAmount: 250, status: 'ACTIVE' }];
    expect(suggestMatch({ ...tx, matchStatus: 'AUTO_MATCHED' }, [], reg)).toBeNull();
    expect(suggestMatch({ ...tx, amount: '-250' }, [], reg)).toBeNull();
    expect(suggestMatch({ ...tx, ogmCode: null }, [], reg)).toBeNull();
    expect(suggestMatch({ ...tx, amount: 'abc' }, [], reg)).toBeNull();
  });
});

describe('toCents', () => {
  it('rounds euros to cents and rejects non-numbers', () => {
    expect(toCents('0.1')).toBe(10);
    expect(toCents(19.999)).toBe(2000);
    expect(toCents('x')).toBeNull();
  });
});
