import {
  DEFAULT_MEETING_TIME,
  buildTimeOptions,
  formatDateParts,
  parseDateTime,
} from './meeting-time';

describe('buildTimeOptions', () => {
  it('lists 96 times in 15-minute steps from 00:00 to 23:45', () => {
    const options = buildTimeOptions();
    expect(options).toHaveLength(96);
    expect(options[0]).toBe('00:00');
    expect(options[1]).toBe('00:15');
    expect(options[95]).toBe('23:45');
    expect(options).toContain(DEFAULT_MEETING_TIME);
    expect(options.every((o) => /^\d{2}:\d{2}$/.test(o))).toBe(true);
  });

  it('adds an off-grid current value as an extra option, in time order', () => {
    const options = buildTimeOptions('19:10');
    expect(options).toHaveLength(97);
    const i = options.indexOf('19:10');
    expect(options[i - 1]).toBe('19:00');
    expect(options[i + 1]).toBe('19:15');
  });

  it('pads a one-digit hour before adding it', () => {
    const options = buildTimeOptions('9:05');
    expect(options).toHaveLength(97);
    expect(options).toContain('09:05');
    expect(options).not.toContain('9:05');
  });

  it('does not duplicate an on-grid value', () => {
    expect(buildTimeOptions('19:15')).toHaveLength(96);
    expect(buildTimeOptions('09:00')).toHaveLength(96);
  });

  it.each([undefined, null, '', 'abc', '24:00', '12:60', '7'])(
    'ignores the invalid value %p',
    (value) => {
      expect(buildTimeOptions(value)).toHaveLength(96);
    },
  );
});

describe('meeting time round trip', () => {
  it('keeps an off-grid time through edit and submit', () => {
    const iso = new Date(2026, 4, 9, 19, 10).toISOString();
    const { dateStr, timeStr } = formatDateParts(iso);
    expect(timeStr).toBe('19:10');
    expect(buildTimeOptions(timeStr)).toContain(timeStr);
    const dt = parseDateTime(dateStr, timeStr);
    expect(dt?.toISOString()).toBe(iso);
  });

  it('submits a picked option as that local time', () => {
    const dt = parseDateTime('09/05/2026', '19:45');
    expect(dt).not.toBeNull();
    expect(dt?.getHours()).toBe(19);
    expect(dt?.getMinutes()).toBe(45);
  });

  it('returns empty parts for a missing or invalid date', () => {
    expect(formatDateParts(undefined)).toEqual({ dateStr: '', timeStr: '' });
    expect(formatDateParts('nonsense')).toEqual({ dateStr: '', timeStr: '' });
  });

  it('rejects an empty time and an impossible date', () => {
    expect(parseDateTime('09/05/2026', '')).toBeNull();
    expect(parseDateTime('31/02/2026', '19:00')).toBeNull();
  });

  it('rejects a time that does not exist on a daylight-saving day', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'Europe/Brussels';
    try {
      // Belgian clocks jump from 02:00 to 03:00 on 29/03/2026.
      expect(parseDateTime('29/03/2026', '02:30')).toBeNull();
      expect(parseDateTime('29/03/2026', '03:00')?.getHours()).toBe(3);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });
});
