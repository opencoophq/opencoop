import type { CSSProperties } from 'react';

const INK = '#0b1220';
const WHITE = '#ffffff';
const BLACK = '#000000';

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a #rgb or #rrggbb colour; null when it is not one. */
export function luminance(hex: string | null | undefined): number | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Text colour for a coop-coloured fill: white when it reaches AA, then ink, then whichever of
 * white and black reads best (black beats ink on mid greys such as #797979). White when the
 * colour is invalid.
 */
export function textOnBrand(hex: string | null | undefined): string {
  const l = luminance(hex);
  if (l === null) return WHITE;
  if (contrast(l, 1) >= 4.5) return WHITE;
  if (contrast(l, luminance(INK)!) >= 4.5) return INK;
  return contrast(l, 1) >= contrast(l, 0) ? WHITE : BLACK;
}

/** A coop-coloured fill (button, step, avatar) with readable text on it. */
export function brandFill(hex: string | null | undefined): CSSProperties {
  return hex ? { backgroundColor: hex, color: textOnBrand(hex) } : {};
}

/**
 * Text in the coop colour. In Day it is the colour as chosen; in Night it is mixed towards
 * white (`--oc-brand-text-mix` in oc-site.css), so a dark brand colour stays AA on the
 * Night canvas.
 */
export function brandText(hex: string | null | undefined): CSSProperties {
  return hex ? { color: `color-mix(in oklab, ${hex} var(--oc-brand-text-mix, 100%), white)` } : {};
}
