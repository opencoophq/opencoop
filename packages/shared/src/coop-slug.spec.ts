import { COOP_SLUG_PATTERN, isReservedCoopSlug, RESERVED_COOP_SLUGS } from './coop-slug';

describe('isReservedCoopSlug', () => {
  it('reserves the planned site pages from the brief', () => {
    for (const slug of [
      'blog',
      'contact',
      'partners',
      'cases',
      'about',
      'over-ons',
      'features',
      'gidsen',
      'nieuwsbrief',
    ]) {
      expect(isReservedCoopSlug(slug)).toBe(true);
    }
  });

  it('ignores case and surrounding spaces', () => {
    expect(isReservedCoopSlug(' Blog ')).toBe(true);
  });

  it('allows ordinary coop slugs', () => {
    expect(isReservedCoopSlug('bronsgroen')).toBe(false);
    expect(isReservedCoopSlug('blog-coop')).toBe(false);
  });

  it('only lists slugs that a coop could otherwise choose', () => {
    for (const slug of RESERVED_COOP_SLUGS) {
      expect(slug).toMatch(COOP_SLUG_PATTERN);
    }
  });
});
