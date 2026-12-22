import { brandFill, brandText, luminance, textOnBrand } from './coop-color';

describe('coop colour helpers', () => {
  it('reads #rgb and #rrggbb, and refuses anything else', () => {
    expect(luminance('#ffffff')).toBeCloseTo(1);
    expect(luminance('#000')).toBeCloseTo(0);
    expect(luminance('red')).toBeNull();
    expect(luminance('')).toBeNull();
    expect(luminance(null)).toBeNull();
    expect(luminance(undefined)).toBeNull();
  });

  it('puts ink on light brand colours and white on dark ones', () => {
    expect(textOnBrand('#f59e0b')).toBe('#0b1220'); // demo amber: white would be 2.15:1
    expect(textOnBrand('#1e40af')).toBe('#ffffff');
    expect(textOnBrand('not-a-colour')).toBe('#ffffff');
  });

  it('reaches AA on every grey, falling back to black where ink falls short', () => {
    expect(textOnBrand('#797979')).toBe('#000000'); // white 4.35, ink 4.30, black 4.82
    const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    for (let v = 0; v <= 255; v += 1) {
      const hex = '#' + v.toString(16).padStart(2, '0').repeat(3);
      const fg = luminance(textOnBrand(hex))!;
      expect(ratio(luminance(hex)!, fg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('returns no style without a colour', () => {
    expect(brandFill(undefined)).toEqual({});
    expect(brandText(null)).toEqual({});
    expect(brandFill('#1e40af')).toEqual({ backgroundColor: '#1e40af', color: '#ffffff' });
    expect(brandText('#1e40af').color).toContain('var(--oc-brand-text-mix, 100%)');
  });
});
