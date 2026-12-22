/**
 * Every static route directly under app/[locale] shadows a coop with the same
 * slug, so it must be in RESERVED_COOP_SLUGS. This fails when a new page is
 * added without reserving its path.
 * @jest-environment node
 */
import fs from 'node:fs';
import path from 'node:path';
import { isReservedCoopSlug } from '@opencoop/shared';

const LOCALE_DIR = path.join(__dirname, '..', 'app', '[locale]');

function routeSegments(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('['))
    .flatMap((entry) =>
      // A route group "(auth)" adds no path segment: its children are top-level routes.
      entry.name.startsWith('(') ? routeSegments(path.join(dir, entry.name)) : [entry.name],
    );
}

it('reserves every top-level route segment as a coop slug', () => {
  const segments = routeSegments(LOCALE_DIR).filter((segment) => segment.length >= 3);
  expect(segments.length).toBeGreaterThan(10);
  expect(segments.filter((segment) => !isReservedCoopSlug(segment))).toEqual([]);
});
