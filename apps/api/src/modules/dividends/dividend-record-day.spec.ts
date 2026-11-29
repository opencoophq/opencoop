import { recordDayFor } from './dividend-record-day';

const day = (d: Date) => d.toISOString();

describe('recordDayFor', () => {
  it('is the Brussels day before a date-only ex-dividend date (UTC midnight)', () => {
    expect(day(recordDayFor(new Date('2025-12-31T00:00:00.000Z')))).toBe(
      '2025-12-30T00:00:00.000Z',
    );
  });

  it('crosses a year boundary', () => {
    expect(day(recordDayFor(new Date('2026-01-01T00:00:00.000Z')))).toBe(
      '2025-12-31T00:00:00.000Z',
    );
  });

  it('crosses a month boundary in a leap year', () => {
    expect(day(recordDayFor(new Date('2028-03-01T00:00:00.000Z')))).toBe(
      '2028-02-29T00:00:00.000Z',
    );
  });

  it('is not shifted by the spring DST change (29 March 2026)', () => {
    expect(day(recordDayFor(new Date('2026-03-29T00:00:00.000Z')))).toBe(
      '2026-03-28T00:00:00.000Z',
    );
    expect(day(recordDayFor(new Date('2026-03-30T00:00:00.000Z')))).toBe(
      '2026-03-29T00:00:00.000Z',
    );
  });

  it('is not shifted by the autumn DST change (25 October 2026)', () => {
    expect(day(recordDayFor(new Date('2026-10-25T00:00:00.000Z')))).toBe(
      '2026-10-24T00:00:00.000Z',
    );
    expect(day(recordDayFor(new Date('2026-10-26T00:00:00.000Z')))).toBe(
      '2026-10-25T00:00:00.000Z',
    );
  });

  it('uses the Brussels day of an ex-date stored as Brussels midnight', () => {
    // 2025-12-30T23:00Z is 31 December 00:00 in Brussels (winter time).
    expect(day(recordDayFor(new Date('2025-12-30T23:00:00.000Z')))).toBe(
      '2025-12-30T00:00:00.000Z',
    );
    // 2026-06-29T22:00Z is 30 June 00:00 in Brussels (summer time).
    expect(day(recordDayFor(new Date('2026-06-29T22:00:00.000Z')))).toBe(
      '2026-06-29T00:00:00.000Z',
    );
  });

  it('throws on an invalid date', () => {
    expect(() => recordDayFor(new Date('nope'))).toThrow(RangeError);
  });
});
