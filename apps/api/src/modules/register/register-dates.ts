/**
 * Register dates are calendar days in Europe/Brussels, stored as Postgres DATE.
 * Prisma reads a DATE as a Date at 00:00 UTC of that day; these helpers use the
 * same form everywhere, so day comparisons are plain Date comparisons.
 */
const REGISTER_TIME_ZONE = 'Europe/Brussels';

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: REGISTER_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The Brussels calendar day of an instant, as YYYY-MM-DD. */
export function brusselsDayString(instant: Date): string {
  if (Number.isNaN(instant.getTime())) {
    throw new RangeError('Invalid date');
  }
  return dayFormatter.format(instant);
}

/** The Brussels calendar day of an instant, as a Date at 00:00 UTC (Prisma's DATE form). */
export function toRegisterDay(instant: Date): Date {
  return parseRegisterDay(brusselsDayString(instant));
}

/** Parse YYYY-MM-DD into a Date at 00:00 UTC. Throws on anything else. */
export function parseRegisterDay(day: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) {
    throw new RangeError(`Invalid register day: ${day}`);
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (date.toISOString().slice(0, 10) !== day) {
    throw new RangeError(`Invalid register day: ${day}`);
  }
  return date;
}

/** YYYY-MM-DD of a register day Date (00:00 UTC form). */
export function formatRegisterDay(day: Date): string {
  return day.toISOString().slice(0, 10);
}
