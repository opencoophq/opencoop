import type { Pain001Input } from './pain001';

/** A valid two-transaction input for pain.001 specs. Test data only. */
export function sampleInput(overrides: Partial<Pain001Input> = {}): Pain001Input {
  return {
    messageId: 'OCDIV-2025-0123456789ab',
    paymentInfoId: 'OCDIV-2025-0123456789ab-1',
    createdAt: new Date('2026-11-29T10:00:00.000Z'),
    executionDate: '2026-12-01',
    initiatingPartyName: 'Zonnecooperatie Vlaanderen',
    debtor: { name: 'Zonnecooperatie Vlaanderen', iban: 'BE68539007547034', bic: 'GKCCBEBB' },
    transactions: [
      {
        endToEndId: 'DIV2025-1',
        amountCents: 1234,
        creditorName: 'Jan Peeters',
        iban: 'NL91ABNA0417164300',
        bic: 'ABNANL2A',
        remittance: 'Dividend 2025 Zonnecooperatie Vlaanderen',
      },
      {
        endToEndId: 'DIV2025-2',
        amountCents: 5,
        creditorName: 'Peeters + Zonen',
        iban: 'DE89370400440532013000',
        bic: null,
        remittance: 'Dividend 2025 Zonnecooperatie Vlaanderen',
      },
    ],
    ...overrides,
  };
}
