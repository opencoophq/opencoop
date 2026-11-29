import { brusselsDayString, parseRegisterDay } from '../register/register-dates';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The record day of a dividend: the Brussels calendar day before the ex-dividend day,
 * as a register day (00:00 UTC). The calculation counts payments with
 * `bankDate < exDividendDate`, so a payment on the ex-date itself does not count.
 * The day arithmetic runs on UTC-midnight dates, so a DST change cannot shift it.
 */
export function recordDayFor(exDividendDate: Date): Date {
  const exDay = parseRegisterDay(brusselsDayString(exDividendDate));
  return new Date(exDay.getTime() - DAY_MS);
}
