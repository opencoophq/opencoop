/** Schema defaults of `Channel.primaryColor` / `Channel.secondaryColor`. */
export const DEFAULT_BRAND_COLORS = {
  primaryColor: '#1e40af',
  secondaryColor: '#3b82f6',
} as const;

export interface BrandColors {
  primaryColor?: string | null;
  secondaryColor?: string | null;
}

/**
 * True when `requested` sets a brand color to a value other than `current`.
 * Own colors are a Professional feature (EE-75); a form that re-sends the
 * stored colors unchanged must keep working on Essentials.
 */
export function changesBrandColors(current: BrandColors, requested: BrandColors): boolean {
  return (['primaryColor', 'secondaryColor'] as const).some((field) => {
    const value = requested[field];
    if (value === undefined || value === null) return false;
    return value.toLowerCase() !== (current[field] ?? '').toLowerCase();
  });
}
