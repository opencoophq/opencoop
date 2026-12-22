import { axisWidthForLabels, formatAxisEuro, niceAxisTicks } from './chart-axis';

describe('euro chart axis', () => {
  it('shows the full value without decimals', () => {
    expect(formatAxisEuro(1007037.5, 'nl-BE')).toMatch(/1\.007\.03[78]/);
  });

  it('falls back to zero for invalid numbers', () => {
    expect(formatAxisEuro(Number.NaN, 'nl-BE')).toMatch(/0/);
  });

  it('gives round ticks that cover the data range', () => {
    const ticks = niceAxisTicks(1003587.5, 1007037.5);
    expect(ticks[0]).toBeLessThanOrEqual(1003587.5);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(1007037.5);
    expect(ticks.every((t) => t % 100 === 0)).toBe(true);
  });

  it('handles a flat series and bad input', () => {
    expect(niceAxisTicks(5000, 5000).length).toBeGreaterThan(1);
    expect(niceAxisTicks(Number.NaN, 5)).toEqual([]);
  });

  it('makes the axis wide enough for the longest label', () => {
    const labels = ['€ 1.007.000', '€ 1.004.000'];
    expect(axisWidthForLabels(labels)).toBeGreaterThanOrEqual(labels[0].length * 7);
    expect(axisWidthForLabels([])).toBe(48);
  });
});
