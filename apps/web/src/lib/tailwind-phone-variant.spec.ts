/** @jest-environment node */
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import tailwindConfig, { PHONE_MEDIA_QUERY } from '../../tailwind.config';

// Builds real CSS from the app's Tailwind config for a few class names.
async function cssFor(classes: string): Promise<string> {
  const result = await postcss([
    tailwindcss({
      ...tailwindConfig,
      content: [{ raw: `<div class="${classes}"></div>`, extension: 'html' }],
    }),
  ]).process('@tailwind utilities;', { from: undefined });
  return result.css;
}

describe('tailwind phone variant', () => {
  it('uses the documented touch-only media query', () => {
    expect(PHONE_MEDIA_QUERY).toBe(
      '(hover: none) and (pointer: coarse) and (max-width: 767px), (hover: none) and (pointer: coarse) and (max-height: 500px)',
    );
  });

  it('emits phone:hidden and phone:flex inside that media query, after the base rule', async () => {
    const css = await cssFor('hidden phone:hidden phone:flex');
    const media = `@media ${PHONE_MEDIA_QUERY}`;
    expect(css).toContain(media);
    const mediaBlock = css.slice(css.indexOf(media));
    expect(mediaBlock).toContain('.phone\\:hidden');
    expect(mediaBlock).toContain('.phone\\:flex');
    // `hidden phone:flex` only works if the phone rule comes after the base `.hidden`.
    expect(css.indexOf('.hidden')).toBeLessThan(css.indexOf(media));
  }, 30000);

  it('keeps min-* and max-* variants working', async () => {
    const css = await cssFor('max-md:block min-[500px]:block');
    expect(css).toContain('.max-md\\:block');
    expect(css).toContain('.min-\\[500px\\]\\:block');
  }, 30000);
});
