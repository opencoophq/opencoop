// Date and time helpers for the general meeting form.
// Times are 24-hour "HH:MM" strings in every UI language, English included.

// DD/MM/YYYY
export const DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
// HH:MM (24h)
export const TIME_RE = /^(\d{1,2}):(\d{2})$/;

// A new meeting starts at this time.
export const DEFAULT_MEETING_TIME = '19:00';

const STEP_MINUTES = 15;

const pad = (n: number) => String(n).padStart(2, '0');

function normalizeTime(value: string | null | undefined): string | null {
  const match = value?.trim().match(TIME_RE);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

/**
 * The 96 quarter-hour times from 00:00 to 23:45. A valid `current` time that
 * is not on the grid (for example 19:10 on an older meeting) is added in time
 * order, so editing that meeting keeps its time.
 */
export function buildTimeOptions(current?: string | null): string[] {
  const options: string[] = [];
  for (let m = 0; m < 24 * 60; m += STEP_MINUTES) {
    options.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  }
  const extra = normalizeTime(current);
  if (extra && !options.includes(extra)) {
    options.push(extra);
    options.sort();
  }
  return options;
}

export function parseDateTime(dateStr: string, timeStr: string): Date | null {
  const dMatch = dateStr.trim().match(DATE_RE);
  const tMatch = timeStr.trim().match(TIME_RE);
  if (!dMatch || !tMatch) return null;
  const [, dd, mm, yyyy] = dMatch;
  const [, hh, min] = tMatch;
  const day = Number(dd),
    month = Number(mm),
    year = Number(yyyy),
    hour = Number(hh),
    minute = Number(min);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59) return null;
  const dt = new Date(year, month - 1, day, hour, minute, 0);
  if (Number.isNaN(dt.getTime())) return null;
  // Round-trip sanity: reject e.g. 31/02/2026 which overflows into March, and
  // a time that does not exist when clocks jump forward (02:30 on a DST day).
  if (
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day ||
    dt.getHours() !== hour ||
    dt.getMinutes() !== minute
  ) {
    return null;
  }
  return dt;
}

export function formatDateParts(iso: string | undefined): { dateStr: string; timeStr: string } {
  if (!iso) return { dateStr: '', timeStr: '' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { dateStr: '', timeStr: '' };
  return {
    dateStr: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
    timeStr: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}
