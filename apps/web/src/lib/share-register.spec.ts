import {
  actorTypeKey,
  entryTypeKey,
  extractLanguageFor,
  filenameFromContentDisposition,
  formatRegisterDay,
  isRegisterUninitialised,
  isValidFingerprint,
  otherParty,
  paidInShown,
  registerErrorKey,
  safeNumber,
  todayBrussels,
  toDay,
} from './share-register';

describe('share register helpers', () => {
  it('takes the first 10 characters as the day', () => {
    expect(toDay('2026-05-09T00:00:00.000Z')).toBe('2026-05-09');
    expect(toDay('2026-05-09')).toBe('2026-05-09');
    expect(toDay(null)).toBeNull();
    expect(toDay(undefined)).toBeNull();
    expect(toDay('garbage')).toBeNull();
  });

  it('formats a day without a timezone shift', () => {
    expect(formatRegisterDay('2026-05-09T00:00:00.000Z', 'en-US')).toBe('05/09/2026');
    expect(formatRegisterDay('2026-01-01T00:00:00.000Z', 'nl-BE')).toBe('01/01/2026');
    expect(formatRegisterDay(null, 'nl-BE')).toBe('—');
    expect(formatRegisterDay('2026-13-45', 'nl-BE')).toBe('—');
  });

  it('computes today in Brussels', () => {
    expect(todayBrussels(new Date('2026-06-30T22:30:00Z'))).toBe('2026-07-01');
    expect(todayBrussels(new Date('2026-01-15T12:00:00Z'))).toBe('2026-01-15');
  });

  it('falls back to 0 for null, undefined and NaN', () => {
    expect(safeNumber(null)).toBe(0);
    expect(safeNumber(undefined)).toBe(0);
    expect(safeNumber(NaN)).toBe(0);
    expect(safeNumber('12.5')).toBe(12.5);
    expect(safeNumber('')).toBe(0);
    expect(safeNumber(7)).toBe(7);
  });

  it('recognises entry and actor types', () => {
    expect(entryTypeKey('TRANSFER')).toBe('TRANSFER');
    expect(entryTypeKey('NOPE')).toBeNull();
    expect(actorTypeKey('UNKNOWN_BACKFILL')).toBe('UNKNOWN_BACKFILL');
    expect(actorTypeKey(undefined)).toBeNull();
  });

  it('maps the UI language to an extract language', () => {
    expect(extractLanguageFor('fr')).toBe('fr');
    expect(extractLanguageFor('de-DE')).toBe('de');
    expect(extractLanguageFor('es')).toBe('nl');
  });

  it('validates fingerprints', () => {
    expect(isValidFingerprint('a'.repeat(64))).toBe(true);
    expect(isValidFingerprint(` ${'A'.repeat(64)} `)).toBe(true);
    expect(isValidFingerprint('abc')).toBe(false);
  });

  it('maps statuses to error keys', () => {
    expect(registerErrorKey(404, 'load')).toBe('notEnabled');
    expect(registerErrorKey(404, 'extract')).toBe('extractNotFound');
    expect(registerErrorKey(403, 'extract')).toBe('extractForbidden');
    expect(registerErrorKey(503, 'extract')).toBe('extractUnavailable');
    expect(registerErrorKey(409, 'extract')).toBe('extractNotInitialised');
    expect(registerErrorKey(500, 'load')).toBe('loadFailed');
    expect(registerErrorKey(undefined, 'extract')).toBe('extractFailed');
  });

  it('treats only a loaded register that the API reports as not initialised as such', () => {
    expect(isRegisterUninitialised({ registerInitialised: false })).toBe(true);
    // A new coop is initialised at creation: an empty register is not "uninitialised".
    const emptyButInitialised = { registerInitialised: true, lastSequenceNumber: 0 };
    expect(isRegisterUninitialised(emptyButInitialised)).toBe(false);
    expect(isRegisterUninitialised(null)).toBe(false);
    expect(isRegisterUninitialised(undefined)).toBe(false);
    expect(isRegisterUninitialised({})).toBe(false);
    // An answer without the field (an API from before the marker) is unknown, not "uninitialised".
    const olderApi: { registerInitialised?: boolean; lastSequenceNumber: number } = {
      lastSequenceNumber: 0,
    };
    expect(isRegisterUninitialised(olderApi)).toBe(false);
  });

  it('shows the payment amount as paid-in on a PAYMENT entry', () => {
    expect(paidInShown({ entryType: 'PAYMENT', amount: 250, paidInAmount: 0 })).toBe(250);
    expect(paidInShown({ entryType: 'TRANSFER', amount: 300, paidInAmount: 200 })).toBe(200);
    expect(paidInShown({ entryType: 'ISSUE', amount: 500, paidInAmount: 0 })).toBe(0);
    expect(paidInShown({ entryType: 'PAYMENT', amount: Number.NaN, paidInAmount: 0 })).toBe(0);
  });
});

describe('filenameFromContentDisposition', () => {
  it('reads a quoted filename', () => {
    expect(
      filenameFromContentDisposition('attachment; filename="register-extract-2025-06-30.pdf"'),
    ).toBe('register-extract-2025-06-30.pdf');
  });

  it('reads an unquoted filename', () => {
    expect(filenameFromContentDisposition('attachment; filename=extract.pdf')).toBe('extract.pdf');
  });

  it('prefers the RFC 5987 filename*', () => {
    expect(
      filenameFromContentDisposition(
        'attachment; filename="a.pdf"; filename*=UTF-8\'\'uittreksel%20lid.pdf',
      ),
    ).toBe('uittreksel lid.pdf');
  });

  it('strips path parts', () => {
    expect(filenameFromContentDisposition('attachment; filename="../../etc/x.pdf"')).toBe('x.pdf');
  });

  it('returns null for a missing, empty or malformed header', () => {
    expect(filenameFromContentDisposition(null)).toBeNull();
    expect(filenameFromContentDisposition(undefined)).toBeNull();
    expect(filenameFromContentDisposition('')).toBeNull();
    expect(filenameFromContentDisposition('attachment')).toBeNull();
    expect(filenameFromContentDisposition('attachment; filename=""')).toBeNull();
    expect(filenameFromContentDisposition("attachment; filename*=UTF-8''%E0%A4%A")).toBeNull();
  });

  describe('otherParty', () => {
    const alice = { name: 'Alice', memberNumber: 1, type: 'INDIVIDUAL' };
    const bob = { name: 'Bob', memberNumber: 2, type: 'INDIVIDUAL' };
    const transfer = {
      counterpartyShareholderId: 'b',
      shareholder: alice,
      counterparty: bob,
    };

    it('shows the transferee in the transferor timeline', () => {
      expect(otherParty(transfer, 'a')).toBe(bob);
    });

    it('shows the transferor in the transferee timeline', () => {
      expect(otherParty(transfer, 'b')).toBe(alice);
    });

    it('returns null for an entry without a counterparty', () => {
      expect(
        otherParty(
          {
            counterpartyShareholderId: null,
            shareholder: alice,
            counterparty: null,
          },
          'a',
        ),
      ).toBeNull();
    });
  });
});
