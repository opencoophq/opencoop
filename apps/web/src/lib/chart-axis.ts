/**
 * Y-axis helpers for euro charts. Recharts clips tick labels that are wider than the
 * axis, so the width must follow the longest label instead of being a fixed number.
 */

export function formatAxisEuro(value: number, locale: string): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(safe);
}

function niceStep(rawStep: number): number {
  if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const fraction = rawStep / magnitude;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * magnitude;
}

/** Round tick values (about `count` of them) that cover [min, max] with some padding. */
export function niceAxisTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const span = hi - lo || Math.max(Math.abs(hi) * 0.02, 1);
  const step = niceStep((span * 1.2) / Math.max(count - 1, 1));
  const start = Math.floor((lo - span * 0.1) / step) * step;
  const end = Math.ceil((hi + span * 0.1) / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}

/** Axis width in px that fits the longest of the given labels at about 12px text. */
export function axisWidthForLabels(labels: string[], charWidth = 7.5, padding = 16): number {
  const longest = labels.reduce((max, label) => Math.max(max, label.length), 0);
  return Math.max(48, Math.ceil(longest * charWidth + padding));
}
