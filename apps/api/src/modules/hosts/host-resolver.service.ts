import { Injectable, Logger } from '@nestjs/common';
import {
  ALIAS_ZONES,
  accAliasHostFor,
  aliasHostFor,
  aliasZoneFor,
  isPlatformHost,
  normalizeRequestHost,
  parseAliasHost,
} from '@opencoop/shared';
import { AppUrlService } from '../../common/urls/app-url.service';
import { isUnderPlatformZone } from '../../common/urls/custom-domains-flag';
// The file, not the module index: the index re-exports Nest modules.
import { effectiveAliasEnabled } from '../custom-domains/coop-alias';
import {
  isProEntitled,
  PRO_ENTITLEMENT_SELECT,
  type ProEntitlementCoop,
} from '../custom-domains/pro-entitlement';
import { PrismaService } from '../../prisma/prisma.service';
import { HostResolverCache } from './host-resolver.cache';
import type { HostResolution } from './host-resolver.types';

export type { HostResolution } from './host-resolver.types';

type CoopGate = ProEntitlementCoop & {
  slug: string;
  active: boolean;
  aliasEnabled: boolean;
  country: string | null;
};

/**
 * Maps a request host to the coop that owns it (CD-5, #323).
 *
 * Fails closed: an invalid host, a platform host, an unknown host, an inactive coop, a
 * custom domain that is not ACTIVE or whose coop is not Pro, or an alias that is not in
 * effect all return null. It never falls back to a default coop.
 *
 * - A host under opencoop.be / opencoop.eu is only ever an alias (`<slug>.` or
 *   `acc-<slug>.`), never a custom domain. An alias is Pro-only: it resolves only while
 *   `effectiveAliasEnabled(coop)` is true (the stored `aliasEnabled` survives a downgrade).
 *   It lives on the coop's own zone only (`aliasZoneFor(coop.country)`: opencoop.be for
 *   BE, opencoop.eu otherwise); the same slug on the other zone returns null (404).
 *   A retired slug resolves to the coop's current slug (slugs are permanent aliases,
 *   design 3.8), under the same Pro and zone rules, taken from the current coop.
 * - Each environment serves one alias form (`AppUrlService.aliasEnvironment()`, from
 *   `FRONTEND_URL`): prod (opencoop.be / opencoop.eu) resolves only `<slug>.` hosts, acc
 *   (acc.opencoop.be / acc.opencoop.eu) only `acc-<slug>.` hosts. Any other deployment
 *   (dev, tests, CI) resolves both. So on prod a legacy coop whose slug starts with `acc-`
 *   has no alias (its host reads as an acc alias and is refused), and on acc
 *   `acc-<slug>.` only ever names coop `<slug>`. Neither environment resolves an `acc-`
 *   host to the wrong coop.
 * - Any other host is a custom domain and must match `coops.customDomain` exactly. It
 *   resolves only while the coop is ACTIVE on that domain and Pro (`isProEntitled`).
 *
 * Cached results are tagged with a per-host generation (see HostResolverCache), so an
 * invalidation that runs while a resolve is reading the database is never undone by that
 * resolve's late cache write.
 */
@Injectable()
export class HostResolverService {
  private readonly logger = new Logger(HostResolverService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: HostResolverCache,
    private readonly urls: AppUrlService,
  ) {}

  async resolve(rawHost: unknown): Promise<HostResolution | null> {
    const host = normalizeRequestHost(typeof rawHost === 'string' ? rawHost : null);
    if (!host) {
      this.logger.debug('resolve outcome=invalid result=not_found');
      return null;
    }
    if (isPlatformHost(host)) {
      this.logger.debug('resolve outcome=platform result=not_found');
      return null;
    }

    const cached = await this.cache.get(host);
    if (cached.hit) {
      this.logger.debug(`resolve outcome=hit result=${cached.value?.kind ?? 'not_found'}`);
      return cached.value;
    }

    const result = isUnderPlatformZone(host)
      ? await this.resolveAlias(host)
      : await this.resolveCustom(host);
    await this.cache.set(host, result, cached.generation);
    this.logger.debug(`resolve outcome=miss result=${result?.kind ?? 'not_found'}`);
    return result;
  }

  /**
   * Drops the cached result for one host. A caller that removes or changes a custom
   * domain, or retires a slug, must call this for the previous host as well as
   * `invalidateCoop`: the coop row no longer names that host.
   */
  async invalidateHost(rawHost: string): Promise<void> {
    const host = normalizeRequestHost(rawHost);
    if (host) await this.cache.del([host]);
  }

  /**
   * Drops the cached results for every host the coop row names now: its custom domain,
   * and `<slug>` and `acc-<slug>` on both zones for the current slug and every slug in
   * its history. Use `invalidateHost` for a host the row no longer names.
   */
  async invalidateCoop(coopId: string): Promise<void> {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { slug: true, customDomain: true, slugHistory: { select: { slug: true } } },
    });
    if (!coop) return;
    const hosts = new Set<string>();
    const custom = normalizeRequestHost(coop.customDomain);
    if (custom) hosts.add(custom);
    const slugs = new Set([coop.slug, ...coop.slugHistory.map((row) => row.slug)]);
    for (const slug of slugs) {
      for (const zone of ALIAS_ZONES) {
        hosts.add(aliasHostFor(slug, zone));
        hosts.add(accAliasHostFor(slug, zone));
      }
    }
    await this.cache.del([...hosts]);
  }

  private async resolveAlias(host: string): Promise<HostResolution | null> {
    const parsed = parseAliasHost(host);
    if (!parsed) return null;
    // Read per call: FRONTEND_URL decides it, and tests change process.env.
    const environment = this.urls.aliasEnvironment();
    if (environment === 'prod' && parsed.acc) return null;
    if (environment === 'acc' && !parsed.acc) return null;
    const select = {
      slug: true,
      active: true,
      aliasEnabled: true,
      ...PRO_ENTITLEMENT_SELECT,
      country: true,
    } as const;
    let coop: CoopGate | null = await this.prisma.coop.findUnique({
      where: { slug: parsed.slug },
      select,
    });
    if (!coop) {
      const history = await this.prisma.coopSlug.findUnique({
        where: { slug: parsed.slug },
        select: { coop: { select } },
      });
      coop = history?.coop ?? null;
    }
    if (!coop || coop.active !== true || !effectiveAliasEnabled(coop)) return null;
    if (parsed.zone !== aliasZoneFor(coop.country)) return null;
    return { coopSlug: coop.slug, kind: 'alias' };
  }

  private async resolveCustom(host: string): Promise<HostResolution | null> {
    const coop = await this.prisma.coop.findUnique({
      where: { customDomain: host },
      select: { slug: true, active: true, customDomainStatus: true, ...PRO_ENTITLEMENT_SELECT },
    });
    if (!coop || coop.active !== true || coop.customDomainStatus !== 'ACTIVE') return null;
    if (!isProEntitled(coop)) return null;
    return { coopSlug: coop.slug, kind: 'custom' };
  }
}
