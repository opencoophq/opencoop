import { createHash } from 'crypto';
import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { DividendSepaService, csvTextCell } from './dividend-sepa.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuditService } from '../audit/audit.service';

const COOP = 'coop-1';
const PERIOD = 'period-1';
const COOP_IBAN = 'BE68539007547034';
// MsgId of the default period: sha256 over period id, execution date, debtor IBAN and
// the sorted EndToEndId:amountCents:creditorIban list, computed here independently.
const DEFAULT_MSG_ID =
  'OCDIV-2025-' +
  createHash('sha256')
    .update(
      'period-1|2026-12-15|BE68539007547034|' +
        'DIV2025-1:1234:NL91ABNA0417164300|DIV2025-2:5:DE89370400440532013000',
    )
    .digest('hex')
    .slice(0, 12);
const IBANS = ['NL91ABNA0417164300', 'DE89370400440532013000', 'BE71096123456769'];

type ShareholderRow = {
  id: string;
  memberNumber: number | null;
  type: 'INDIVIDUAL' | 'COMPANY' | 'MINOR';
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  bankIban: string | null;
  bankBic: string | null;
};

function shareholder(n: number, over: Partial<ShareholderRow> = {}): ShareholderRow {
  return {
    id: `sh-${n}`,
    memberNumber: n,
    type: 'INDIVIDUAL',
    firstName: 'Jan',
    lastName: `Peeters${n}`,
    companyName: null,
    bankIban: IBANS[(n - 1) % IBANS.length],
    bankBic: null,
    ...over,
  };
}

function payout(id: string, net: string, sh: ShareholderRow) {
  // Prisma returns Decimal; its string form is what the service reads.
  return { id, netAmount: { toString: () => net }, shareholder: sh };
}

function makePeriod(over: Record<string, unknown> = {}) {
  return {
    id: PERIOD,
    year: 2025,
    name: 'Dividend 2025',
    status: 'CALCULATED',
    paymentDate: new Date('2026-12-15T00:00:00.000Z'),
    payouts: [
      payout('payout-aaaaaaaaaaaaaaa1', '12.34', shareholder(1)),
      payout('payout-aaaaaaaaaaaaaaa2', '0.05', shareholder(2, { bankBic: 'deut deff' })),
    ],
    ...over,
  };
}

function makeCoop(over: Record<string, unknown> = {}) {
  return {
    name: 'Zonnecoöperatie Vlaanderen',
    bankIban: COOP_IBAN,
    bankBic: 'GKCCBEBB',
    dividendSepaExportEnabled: true,
    ...over,
  };
}

describe('DividendSepaService', () => {
  const prisma = {
    coop: { findUnique: jest.fn() },
    dividendPeriod: { findFirst: jest.fn() },
    auditLog: { findMany: jest.fn() },
  };
  const audit = { log: jest.fn() };
  let service: DividendSepaService;
  let logSpies: jest.SpyInstance[];

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-29T10:00:00.000Z'));
    jest.clearAllMocks();
    prisma.coop.findUnique.mockResolvedValue(makeCoop());
    prisma.dividendPeriod.findFirst.mockResolvedValue(makePeriod());
    prisma.auditLog.findMany.mockResolvedValue([]);
    service = new DividendSepaService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    logSpies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
  });

  afterEach(() => {
    // No IBAN may reach a log line, whatever the test did.
    const logged = JSON.stringify(logSpies.map((spy) => spy.mock.calls));
    for (const iban of [COOP_IBAN, ...IBANS]) expect(logged).not.toContain(iban.slice(4));
    logSpies.forEach((spy) => spy.mockRestore());
    jest.useRealTimers();
  });

  describe('access', () => {
    it('scopes the period query by coop', async () => {
      await service.getSummary(COOP, PERIOD, true);
      const arg = prisma.dividendPeriod.findFirst.mock.calls[0][0];
      expect(arg.where).toEqual({ id: PERIOD, coopId: COOP });
      expect(arg.select.payouts.where).toEqual({ shareholder: { coopId: COOP } });
    });

    it('answers 404 for a period of another coop (not found under this coop)', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(null);
      await expect(service.getSummary(COOP, PERIOD, true)).rejects.toThrow(NotFoundException);
      await expect(service.buildFile(COOP, PERIOD, {})).rejects.toThrow(
        'Dividend period not found',
      );
      await expect(service.buildExcludedCsv(COOP, PERIOD)).rejects.toThrow(NotFoundException);
    });

    it('answers 404 when the coop has SEPA export turned off', async () => {
      prisma.coop.findUnique.mockResolvedValue(makeCoop({ dividendSepaExportEnabled: false }));
      for (const call of [
        () => service.getSummary(COOP, PERIOD, true),
        () => service.buildFile(COOP, PERIOD, {}),
        () => service.buildExcludedCsv(COOP, PERIOD),
      ]) {
        await expect(call()).rejects.toThrow(
          new NotFoundException('SEPA export is not enabled for this coop'),
        );
      }
      expect(prisma.dividendPeriod.findFirst).not.toHaveBeenCalled();
    });

    it('answers 404 when the coop does not exist', async () => {
      prisma.coop.findUnique.mockResolvedValue(null);
      await expect(service.getSummary(COOP, PERIOD, true)).rejects.toThrow(NotFoundException);
    });

    it.each(['DRAFT'])('answers 409 for a %s period', async (status) => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(makePeriod({ status }));
      await expect(service.getSummary(COOP, PERIOD, true)).rejects.toThrow(ConflictException);
      await expect(service.buildFile(COOP, PERIOD, {})).rejects.toThrow(ConflictException);
    });

    it.each(['CALCULATED', 'PAID'])('accepts a %s period', async (status) => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(makePeriod({ status }));
      await expect(service.getSummary(COOP, PERIOD, true)).resolves.toMatchObject({ status });
    });
  });

  describe('getSummary', () => {
    it('lists earlier exports of this period, newest first, from the audit log', async () => {
      prisma.auditLog.findMany.mockResolvedValue([
        {
          createdAt: new Date('2026-11-28T09:00:00.000Z'),
          changes: [
            {
              field: 'sepaExport',
              oldValue: null,
              newValue: {
                format: 'pain.001.001.09',
                messageId: 'OCDIV-2025-0123456789ab',
                executionDate: '2026-12-01',
                includedCount: 2,
                includedTotal: 12.39,
                excludedCount: 1,
              },
            },
          ],
        },
        // Malformed or foreign entries are skipped, not shown half-filled.
        { createdAt: new Date('2026-11-27T09:00:00.000Z'), changes: [{ field: 'other' }] },
        { createdAt: new Date('2026-11-26T09:00:00.000Z'), changes: null },
      ]);

      const summary = await service.getSummary(COOP, PERIOD, true);

      expect(prisma.auditLog.findMany).toHaveBeenCalledWith({
        where: { coopId: COOP, entity: 'DividendPeriod', entityId: PERIOD, action: 'EXPORT' },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true, changes: true },
      });
      expect(summary.previousExports).toEqual([
        {
          exportedAt: '2026-11-28T09:00:00.000Z',
          msgId: 'OCDIV-2025-0123456789ab',
          executionDate: '2026-12-01',
          transactionCount: 2,
          total: 12.39,
        },
      ]);
    });

    it('returns an empty list before the first export', async () => {
      expect((await service.getSummary(COOP, PERIOD, true)).previousExports).toEqual([]);
    });

    it('classifies every exclusion reason and totals the included payouts', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({
          payouts: [
            payout('p-ok-1', '10.10', shareholder(1)),
            payout('p-ok-2', '0.20', shareholder(2, { bankIban: 'de89 3704 0044 0532 0130 00' })),
            payout('p-zero', '0.00', shareholder(3)),
            payout('p-noiban', '5.00', shareholder(4, { bankIban: null })),
            payout('p-blank', '5.00', shareholder(5, { bankIban: '   ' })),
            payout('p-bad', '5.00', shareholder(6, { bankIban: 'BE68539007547035' })),
            payout('p-tr', '5.00', shareholder(7, { bankIban: 'TR330006100519786457841326' })),
            payout('p-bic', '5.00', shareholder(8, { bankBic: 'NOPE' })),
            payout(
              'p-co',
              '7.00',
              shareholder(9, {
                type: 'COMPANY',
                companyName: 'Peeters & Zonen',
                bankIban: null,
              }),
            ),
          ],
        }),
      );

      const summary = await service.getSummary(COOP, PERIOD, true);

      expect(summary).toMatchObject({
        periodId: PERIOD,
        status: 'CALCULATED',
        debtor: { name: 'Zonnecoöperatie Vlaanderen', ibanValid: true, bicValid: true },
        executionDateDefault: '2026-12-15',
        includedCount: 2,
        includedTotal: 10.3,
        excludedCount: 7,
      });
      expect(summary.excluded.map((e) => [e.shareholderId, e.reason])).toEqual([
        ['sh-3', 'ZERO_AMOUNT'],
        ['sh-4', 'NO_IBAN'],
        ['sh-5', 'NO_IBAN'],
        ['sh-6', 'INVALID_IBAN'],
        ['sh-7', 'NON_SEPA_IBAN'],
        ['sh-8', 'INVALID_BIC'],
        ['sh-9', 'NO_IBAN'],
      ]);
      expect(summary.excluded[6]).toEqual({
        shareholderId: 'sh-9',
        memberNumber: 9,
        name: 'Peeters & Zonen',
        reason: 'NO_IBAN',
        netAmount: 7,
      });
      expect(JSON.stringify(summary)).not.toMatch(/bankIban|NL91|DE89|BE68|TR33/i);
    });

    it('masks the names of excluded members for an admin without canViewPII', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({
          payouts: [
            payout('p-noiban', '5.00', shareholder(4, { bankIban: null })),
            payout(
              'p-co',
              '7.00',
              shareholder(9, { type: 'COMPANY', companyName: 'Peeters & Zonen', bankIban: null }),
            ),
            payout('p-nonr', '3.00', shareholder(11, { memberNumber: null, bankIban: null })),
          ],
        }),
      );
      const full = await service.getSummary(COOP, PERIOD, true);

      const masked = await service.getSummary(COOP, PERIOD, false);

      expect(masked.excluded.map((e) => e.name)).toEqual([
        'Aandeelhouder #4',
        'Aandeelhouder #9',
        `Aandeelhouder #${'sh-11'.slice(-4)}`,
      ]);
      for (const row of full.excluded) {
        expect(row.name).not.toMatch(/^Aandeelhouder #/);
        expect(JSON.stringify(masked)).not.toContain(row.name);
      }
      // Everything but the names is the same.
      expect({ ...masked, excluded: masked.excluded.map((e) => ({ ...e, name: '' })) }).toEqual({
        ...full,
        excluded: full.excluded.map((e) => ({ ...e, name: '' })),
      });
    });

    it('reports a missing debtor BIC as null and an invalid debtor IBAN as false', async () => {
      prisma.coop.findUnique.mockResolvedValue(makeCoop({ bankIban: 'BE00', bankBic: null }));
      const summary = await service.getSummary(COOP, PERIOD, true);
      expect(summary.debtor).toEqual({
        name: 'Zonnecoöperatie Vlaanderen',
        ibanValid: false,
        bicValid: null,
      });
    });

    it('marks a non-SEPA debtor IBAN as not valid', async () => {
      prisma.coop.findUnique.mockResolvedValue(
        makeCoop({ bankIban: 'TR330006100519786457841326' }),
      );
      expect((await service.getSummary(COOP, PERIOD, true)).debtor.ibanValid).toBe(false);
    });

    it('defaults the execution date to today in Brussels when the payment date is past', async () => {
      // 23:30 UTC on 29 Nov is already 30 Nov in Brussels.
      jest.setSystemTime(new Date('2026-11-29T23:30:00.000Z'));
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({ paymentDate: new Date('2026-06-01T00:00:00.000Z') }),
      );
      expect((await service.getSummary(COOP, PERIOD, true)).executionDateDefault).toBe(
        '2026-11-30',
      );
    });

    it('defaults to today without a payment date', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(makePeriod({ paymentDate: null }));
      expect((await service.getSummary(COOP, PERIOD, true)).executionDateDefault).toBe(
        '2026-11-29',
      );
    });

    it('keeps a payment date of today', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({ paymentDate: new Date('2026-11-29T00:00:00.000Z') }),
      );
      expect((await service.getSummary(COOP, PERIOD, true)).executionDateDefault).toBe(
        '2026-11-29',
      );
    });
  });

  describe('buildFile', () => {
    it('builds a pain.001 with the included payouts and the coop as debtor', async () => {
      const { filename, xml } = await service.buildFile(COOP, PERIOD, {});

      expect(filename).toBe('dividend-2025-pain.001.001.09.xml');
      expect(DEFAULT_MSG_ID).toMatch(/^OCDIV-2025-[0-9a-f]{12}$/);
      expect(xml).toContain(`<MsgId>${DEFAULT_MSG_ID}</MsgId>`);
      expect(xml).toContain(`<PmtInfId>${DEFAULT_MSG_ID}-1</PmtInfId>`);
      expect(xml).toContain('<Dt>2026-12-15</Dt>');
      expect(xml).toContain('<CtrlSum>12.39</CtrlSum>');
      expect(xml).toContain('<Nm>Zonnecooperatie Vlaanderen</Nm>');
      expect(xml).toContain(`<IBAN>${COOP_IBAN}</IBAN>`);
      expect(xml).toContain('<BICFI>GKCCBEBB</BICFI>');
      expect(xml).toContain('<EndToEndId>DIV2025-1</EndToEndId>');
      expect(xml).toContain('<EndToEndId>DIV2025-2</EndToEndId>');
      expect(xml).toContain('<BICFI>DEUTDEFF</BICFI>');
      expect(xml).toContain('<Ustrd>Dividend Dividend 2025 Zonnecooperatie Vlaanderen</Ustrd>');
    });

    describe('stable MsgId (blocks a double upload at the bank)', () => {
      const msgId = (xml: string) => /<MsgId>([^<]+)<\/MsgId>/.exec(xml)?.[1];

      it('is the same on every download of the same payouts and date', async () => {
        const first = msgId((await service.buildFile(COOP, PERIOD, {})).xml);
        jest.setSystemTime(new Date('2026-11-29T15:45:00.000Z'));
        const second = msgId((await service.buildFile(COOP, PERIOD, {})).xml);
        expect(first).toBe(DEFAULT_MSG_ID);
        expect(second).toBe(first);
      });

      it('does not depend on the order the payouts are loaded in', async () => {
        const period = makePeriod();
        prisma.dividendPeriod.findFirst.mockResolvedValue({
          ...period,
          payouts: [...period.payouts].reverse(),
        });
        expect(msgId((await service.buildFile(COOP, PERIOD, {})).xml)).toBe(DEFAULT_MSG_ID);
      });

      it('changes when an amount changes', async () => {
        const period = makePeriod();
        prisma.dividendPeriod.findFirst.mockResolvedValue({
          ...period,
          payouts: [payout('payout-aaaaaaaaaaaaaaa1', '12.35', shareholder(1)), period.payouts[1]],
        });
        const id = msgId((await service.buildFile(COOP, PERIOD, {})).xml);
        expect(id).toMatch(/^OCDIV-2025-[0-9a-f]{12}$/);
        expect(id).not.toBe(DEFAULT_MSG_ID);
      });

      it('changes when the execution date changes', async () => {
        const id = msgId(
          (await service.buildFile(COOP, PERIOD, { executionDate: '2026-12-16' })).xml,
        );
        expect(id).not.toBe(DEFAULT_MSG_ID);
      });

      it('changes when a payout leaves the file', async () => {
        const period = makePeriod();
        prisma.dividendPeriod.findFirst.mockResolvedValue({
          ...period,
          payouts: [period.payouts[0]],
        });
        expect(msgId((await service.buildFile(COOP, PERIOD, {})).xml)).not.toBe(DEFAULT_MSG_ID);
      });

      it('changes when a creditor IBAN is corrected', async () => {
        const period = makePeriod();
        prisma.dividendPeriod.findFirst.mockResolvedValue({
          ...period,
          payouts: [
            payout('payout-aaaaaaaaaaaaaaa1', '12.34', shareholder(1, { bankIban: IBANS[2] })),
            period.payouts[1],
          ],
        });
        expect(msgId((await service.buildFile(COOP, PERIOD, {})).xml)).not.toBe(DEFAULT_MSG_ID);
      });

      it('changes when the debtor IBAN changes', async () => {
        prisma.coop.findUnique.mockResolvedValue(makeCoop({ bankIban: 'BE71096123456769' }));
        expect(msgId((await service.buildFile(COOP, PERIOD, {})).xml)).not.toBe(DEFAULT_MSG_ID);
      });

      it('ignores IBAN spacing and case', async () => {
        prisma.coop.findUnique.mockResolvedValue(makeCoop({ bankIban: 'be68 5390 0754 7034' }));
        expect(msgId((await service.buildFile(COOP, PERIOD, {})).xml)).toBe(DEFAULT_MSG_ID);
      });
    });

    it('uses the year in the remittance without a period name', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(makePeriod({ name: null }));
      const { xml } = await service.buildFile(COOP, PERIOD, {});
      expect(xml).toContain('<Ustrd>Dividend 2025 Zonnecooperatie Vlaanderen</Ustrd>');
    });

    it('falls back to the payout id for the EndToEndId and to the member number for the name', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({
          payouts: [
            payout(
              'cm3x9y0abc0001lq08hzk1k2',
              '1.00',
              shareholder(1, { memberNumber: null, firstName: '名前', lastName: null }),
            ),
            payout('p-2', '1.00', shareholder(7, { firstName: '', lastName: '王' })),
          ],
        }),
      );
      const { xml } = await service.buildFile(COOP, PERIOD, {});
      expect(xml).toContain('<EndToEndId>DIV2025-lq08hzk1k2</EndToEndId>');
      expect(xml).toContain('<Nm>Member 7</Nm>');
    });

    it('keeps EndToEndIds unique when a fallback collides', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({
          payouts: [
            payout('xxxxxxxxxxxxxxx0000000042', '1.00', shareholder(1, { memberNumber: null })),
            payout('p-2', '1.00', shareholder(2, { memberNumber: null })),
            payout('yyyyyyyyyyyyyyy0000000042', '1.00', shareholder(3, { memberNumber: null })),
          ],
        }),
      );
      const { xml } = await service.buildFile(COOP, PERIOD, {});
      const ids = [...xml.matchAll(/<EndToEndId>([^<]+)<\/EndToEndId>/g)].map((m) => m[1]);
      expect(new Set(ids).size).toBe(3);
      ids.forEach((id) => expect(id.length).toBeLessThanOrEqual(35));
    });

    it('transliterates creditor names and cuts them at 70 characters', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({
          payouts: [
            payout('p-1', '1.00', shareholder(1, { firstName: 'Élise', lastName: 'Müller-Søren' })),
            payout(
              'p-2',
              '1.00',
              shareholder(2, { type: 'COMPANY', companyName: `${'Groot'.repeat(20)} & Co` }),
            ),
          ],
        }),
      );
      const { xml } = await service.buildFile(COOP, PERIOD, {});
      expect(xml).toContain('<Nm>Elise Muller-Soren</Nm>');
      const names = [...xml.matchAll(/<Nm>([^<]+)<\/Nm>/g)].map((m) => m[1]);
      names.forEach((name) => expect(name.length).toBeLessThanOrEqual(70));
    });

    it('writes NOTPROVIDED as the debtor agent without a coop BIC', async () => {
      prisma.coop.findUnique.mockResolvedValue(makeCoop({ bankBic: null }));
      const { xml } = await service.buildFile(COOP, PERIOD, {});
      expect(xml).toContain('<Id>NOTPROVIDED</Id>');
    });

    it('accepts an explicit execution date of today or later', async () => {
      const { xml } = await service.buildFile(COOP, PERIOD, { executionDate: '2026-11-29' });
      expect(xml).toContain('<Dt>2026-11-29</Dt>');
    });

    it.each([
      ['a past date', '2026-11-28', 'executionDate must be today or later'],
      ['a malformed date', '29/11/2026', 'executionDate must be a date in YYYY-MM-DD format'],
      ['a roll-over date', '2026-02-31', 'executionDate must be a date in YYYY-MM-DD format'],
      ['a date-time', '2026-12-01T10:00:00Z', 'executionDate must be a date in YYYY-MM-DD format'],
    ])('answers 400 for %s', async (_label, executionDate, message) => {
      await expect(service.buildFile(COOP, PERIOD, { executionDate })).rejects.toThrow(
        new BadRequestException(message),
      );
    });

    it.each([
      ['missing', null],
      ['invalid', 'BE68539007547035'],
      ['outside SEPA', 'TR330006100519786457841326'],
    ])('answers 409 when the coop IBAN is %s', async (_label, bankIban) => {
      prisma.coop.findUnique.mockResolvedValue(makeCoop({ bankIban }));
      await expect(service.buildFile(COOP, PERIOD, {})).rejects.toThrow(
        new ConflictException(
          'Coop bank account (IBAN) is missing or invalid; set it in the coop settings',
        ),
      );
    });

    it('answers 409 when the coop BIC is invalid', async () => {
      prisma.coop.findUnique.mockResolvedValue(makeCoop({ bankBic: 'XX' }));
      await expect(service.buildFile(COOP, PERIOD, {})).rejects.toThrow(
        new ConflictException(
          'Coop bank BIC is invalid; correct it or leave it empty in the coop settings',
        ),
      );
    });

    it('answers 409 when no payout can be included', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({ payouts: [payout('p-1', '5.00', shareholder(1, { bankIban: null }))] }),
      );
      await expect(service.buildFile(COOP, PERIOD, {})).rejects.toThrow(
        new ConflictException('No payouts with a valid IBAN to include'),
      );
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('writes an audit entry with counts and the total, never an IBAN or name', async () => {
      await service.buildFile(COOP, PERIOD, {
        actorId: 'user-1',
        ipAddress: '10.0.0.1',
        userAgent: 'jest',
      });
      expect(audit.log).toHaveBeenCalledTimes(1);
      const entry = audit.log.mock.calls[0][0];
      expect(entry).toMatchObject({
        coopId: COOP,
        entity: 'DividendPeriod',
        entityId: PERIOD,
        action: 'EXPORT',
        actorId: 'user-1',
        ipAddress: '10.0.0.1',
        userAgent: 'jest',
      });
      expect(entry.changes).toEqual([
        {
          field: 'sepaExport',
          oldValue: null,
          newValue: {
            format: 'pain.001.001.09',
            messageId: DEFAULT_MSG_ID,
            executionDate: '2026-12-15',
            includedCount: 2,
            includedTotal: 12.39,
            excludedCount: 0,
          },
        },
      ]);
      const json = JSON.stringify(entry);
      for (const iban of [COOP_IBAN, ...IBANS]) expect(json).not.toContain(iban);
      expect(json).not.toContain('Peeters');
    });

    it('logs ids and counts', async () => {
      await service.buildFile(COOP, PERIOD, {});
      const lines = logSpies[0].mock.calls.map((call) => String(call[0]));
      expect(lines.some((line) => line.includes(PERIOD) && line.includes('included=2'))).toBe(true);
    });
  });

  describe('buildExcludedCsv', () => {
    it('neutralises names that a spreadsheet would read as a formula', async () => {
      const company = (n: number, companyName: string) =>
        payout(`p-${n}`, '1.00', shareholder(n, { type: 'COMPANY', companyName, bankIban: null }));
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({
          payouts: [
            company(1, '=HYPERLINK("http://x")'),
            company(2, '+32 Zonen'),
            company(3, '-Min'),
            company(4, '@SUM(A1)'),
            company(5, 'Normal NV'),
          ],
        }),
      );
      const { csv } = await service.buildExcludedCsv(COOP, PERIOD);
      expect(csv.split('\n').slice(1)).toEqual([
        `1;"'=HYPERLINK(""http://x"")";NO_IBAN;1.00`,
        `2;"'+32 Zonen";NO_IBAN;1.00`,
        `3;"'-Min";NO_IBAN;1.00`,
        `4;"'@SUM(A1)";NO_IBAN;1.00`,
        '5;"Normal NV";NO_IBAN;1.00',
      ]);
    });

    it.each(['=1', '+1', '-1', '@1', '\t1', '\r1'])('csvTextCell guards %j', (value) => {
      expect(csvTextCell(value)).toBe(`"'${value}"`);
    });

    it('csvTextCell quotes plain text and doubles inner quotes', () => {
      expect(csvTextCell('a "b" c')).toBe('"a ""b"" c"');
      expect(csvTextCell('')).toBe('""');
    });

    it('lists excluded payouts with member number, name, reason and net amount', async () => {
      prisma.dividendPeriod.findFirst.mockResolvedValue(
        makePeriod({
          payouts: [
            payout('p-ok', '1.00', shareholder(1)),
            payout(
              'p-1',
              '12.5',
              shareholder(4, {
                bankIban: null,
                type: 'COMPANY',
                companyName: 'Peeters "De Zon" & Zonen',
              }),
            ),
            payout('p-2', '3.00', shareholder(5, { memberNumber: null, bankIban: 'XX00' })),
          ],
        }),
      );
      const { filename, csv } = await service.buildExcludedCsv(COOP, PERIOD);
      expect(filename).toBe('dividend-2025-sepa-excluded.csv');
      expect(csv.split('\n')).toEqual([
        'Member number;Name;Reason;Net amount',
        '4;"Peeters ""De Zon"" & Zonen";NO_IBAN;12.50',
        ';"Jan Peeters5";INVALID_IBAN;3.00',
      ]);
      expect(csv).not.toContain('XX00');
    });
  });
});
