import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { cnameTargetFor } from '@opencoop/shared';
import { customDomainsEnabledFromEnv } from '../../common/urls/custom-domains-flag';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { newProofToken } from '../email/sender-domain-proof';
import { HostResolverService } from '../hosts/host-resolver.service';
import { CloudflareSaasClient } from './cloudflare-saas.client';
import { readCloudflareSaasConfig } from './cloudflare-saas.config';
import {
  CloudflareSaasConflictError,
  CloudflareSaasError,
  CloudflareSaasNotFoundError,
} from './cloudflare-saas.errors';
import type { CustomHostname } from './cloudflare-saas.types';
import { effectiveAliasEnabled } from './coop-alias';
import { customDomainAuditEntry, type CustomDomainAuditEntry } from './custom-domain-audit';
import { invalidateCustomDomainHosts } from './custom-domain-host-cache';
import { CustomDomainProofChecker, customDomainProofTxt } from './custom-domain-proof';
import {
  isCustomDomainReason,
  mapCustomDomainStatus,
  type CustomDomainReason,
  type CustomDomainStatusValue,
} from './custom-domain-status';
import { checkCustomDomainShape } from './custom-domain-validation';
import { isProEntitled, PRO_ENTITLEMENT_SELECT } from './pro-entitlement';

/** A claim that is not ACTIVE this long after it went pending is released. */
export const CUSTOM_DOMAIN_RELEASE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
/** Rows per scheduler run. The oldest check goes first, so every row gets its turn. */
export const CUSTOM_DOMAIN_RECHECK_BATCH = 50;

/** Tests only: a fixed clock. */
export const CUSTOM_DOMAIN_CLOCK = Symbol('CUSTOM_DOMAIN_CLOCK');
export interface CustomDomainClock {
  now(): Date;
}

const SELECT = {
  id: true,
  slug: true,
  country: true,
  ...PRO_ENTITLEMENT_SELECT,
  aliasEnabled: true,
  customDomain: true,
  customDomainStatus: true,
  customDomainCheckedAt: true,
  customDomainProofToken: true,
  customDomainCfId: true,
  customDomainFailureReason: true,
  customDomainRevision: true,
  customDomainPendingSince: true,
} as const;

type DomainRow = Prisma.CoopGetPayload<{ select: typeof SELECT }>;

/** Every customDomain* column back to its empty value. */
const CLEARED = {
  customDomain: null,
  customDomainStatus: 'NONE',
  customDomainFailureReason: null,
  customDomainProofToken: null,
  customDomainCfId: null,
  customDomainCheckedAt: null,
  customDomainPendingSince: null,
} satisfies Prisma.CoopUpdateManyMutationInput;

export interface CustomDomainActor {
  actorId?: string;
  ipAddress?: string;
  userAgent?: string;
}

/** The only shape a route returns. Never the Cloudflare id, the revision or raw provider data. */
export interface CustomDomainView {
  host: string | null;
  status: CustomDomainStatusValue;
  reason: CustomDomainReason | null;
  checkedAt: string | null;
  /** While not ACTIVE: when the claim is released if it is still not ACTIVE. */
  releaseAt: string | null;
  cnameTarget: string;
  proofTxt: { name: string; value: string } | null;
  aliasEnabled: boolean;
  eligible: boolean;
}

export type CustomDomainGate = 'off' | 'unavailable' | 'ready';

/** Both flags and the Cloudflare config, read per call. */
export function customDomainGate(): CustomDomainGate {
  if (!customDomainsEnabledFromEnv()) return 'off';
  const cfg = readCloudflareSaasConfig();
  if (!cfg.enabled) return 'off';
  return cfg.ok ? 'ready' : 'unavailable';
}

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    statusCode: 503,
    message: 'Custom domains are not available right now.',
    error: 'Service Unavailable',
    code: 'CUSTOM_DOMAINS_UNAVAILABLE',
  });
}

function domainUnavailable(): ConflictException {
  // One body for every cause: another coop holds the host, or a race on the
  // unique index was lost. It never names or hints at the holder.
  return new ConflictException({
    statusCode: 409,
    message: 'This domain is not available.',
    error: 'Conflict',
    code: 'DOMAIN_UNAVAILABLE',
  });
}

function conflict(code: string, message: string): ConflictException {
  return new ConflictException({ statusCode: 409, message, error: 'Conflict', code });
}

function errorClass(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Custom domain lifecycle (CD-9, #327): register, check, expire and remove a
 * coop's own host on Cloudflare for SaaS. Every write to the customDomain*
 * columns is a compare-and-swap on customDomainRevision.
 */
@Injectable()
export class CustomDomainService {
  private readonly logger = new Logger(CustomDomainService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly cf: CloudflareSaasClient,
    private readonly proofs: CustomDomainProofChecker,
    private readonly hostResolver: HostResolverService,
    @Optional() @Inject(CUSTOM_DOMAIN_CLOCK) private readonly clock?: CustomDomainClock,
  ) {}

  async get(coopId: string): Promise<CustomDomainView> {
    this.assertEnabled();
    return this.toView(await this.requireCoop(coopId));
  }

  async register(
    coopId: string,
    rawHost: string,
    actor: CustomDomainActor = {},
  ): Promise<CustomDomainView> {
    this.assertEnabled();
    const coop = await this.requireCoop(coopId);

    if (!isProEntitled(coop)) {
      throw new ForbiddenException({
        statusCode: 403,
        message: 'A custom domain requires the Professional plan.',
        error: 'Forbidden',
        code: 'PRO_REQUIRED',
      });
    }
    if (!effectiveAliasEnabled(coop)) {
      throw conflict('ALIAS_REQUIRED', 'Switch on the coop alias first: the domain points to it.');
    }

    const shape = checkCustomDomainShape(rawHost);
    if (!shape.ok) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'This is not a valid custom domain.',
        error: 'Bad Request',
        code: 'INVALID_DOMAIN',
        reason: shape.reason,
      });
    }
    const host = shape.host;

    if (coop.customDomain === host) return this.toView(coop);
    if (coop.customDomain) {
      throw conflict('REMOVE_FIRST', 'Remove the current custom domain first.');
    }

    const holder = await this.prisma.coop.findFirst({
      where: { customDomain: host, id: { not: coopId } },
      select: SELECT,
    });
    if (holder) {
      // A claim that never went ACTIVE within the window is released to the next claimant.
      if (!this.isExpired(holder)) throw domainUnavailable();
      const released = await this.releaseClaim(holder, 'expired');
      if (!released) throw domainUnavailable();
    }

    const now = this.now();
    const claimed = await this.guardedUpdate(coop, {
      customDomain: host,
      customDomainStatus: 'PENDING_DNS',
      customDomainFailureReason: 'cname_pending',
      customDomainProofToken: newProofToken(),
      customDomainCfId: null,
      customDomainCheckedAt: null,
      customDomainPendingSince: now,
    });
    if (!claimed) {
      throw conflict('CONCURRENT_UPDATE', 'The domain changed meanwhile. Reload and try again.');
    }
    await this.recordChange(coop, claimed, 'REGISTER', actor);

    // Cloudflare failing here does not undo the claim: the next check retries.
    try {
      return this.toView(await this.ensureHostname(claimed));
    } catch (error) {
      this.logger.warn(
        `Custom hostname create failed for coop ${coopId}: ${cfCode(error) ?? errorClass(error)}`,
      );
      return this.toView(claimed);
    }
  }

  async check(coopId: string, actor: CustomDomainActor = {}): Promise<CustomDomainView> {
    this.assertEnabled();
    const coop = await this.requireCoop(coopId);
    try {
      return this.toView(await this.refresh(coop, actor));
    } catch (error) {
      if (error instanceof CloudflareSaasError) {
        this.logger.warn(`Custom domain check failed for coop ${coopId}: ${error.code}`);
        throw unavailable();
      }
      throw error;
    }
  }

  async remove(coopId: string, actor: CustomDomainActor = {}): Promise<CustomDomainView> {
    this.assertEnabled();
    const coop = await this.requireCoop(coopId);
    if (!coop.customDomain) return this.toView(coop);

    // Cloudflare first: if it fails, the claim stays as it was and the admin retries.
    if (coop.customDomainCfId) {
      try {
        await this.cf.deleteCustomHostname(coop.customDomainCfId);
      } catch (error) {
        if (error instanceof CloudflareSaasError) {
          this.logger.warn(`Custom hostname delete failed for coop ${coopId}: ${error.code}`);
          throw unavailable();
        }
        throw error;
      }
    }

    let cleared = await this.guardedUpdate(coop, CLEARED);
    if (!cleared) {
      // The Cloudflare hostname is already gone. A recheck may have bumped the revision
      // meanwhile; while the row still names the same host, clear it on the fresh revision.
      const fresh = await this.reload(coop);
      if (fresh.customDomain === coop.customDomain) {
        if (fresh.customDomainCfId && fresh.customDomainCfId !== coop.customDomainCfId) {
          await this.cf.deleteCustomHostname(fresh.customDomainCfId).catch((error: unknown) => {
            this.logger.warn(
              `Custom hostname delete failed for coop ${coopId}: ${cfCode(error) ?? errorClass(error)}`,
            );
          });
        }
        cleared = await this.guardedUpdate(fresh, CLEARED);
      }
    }
    if (!cleared) {
      throw conflict('CONCURRENT_UPDATE', 'The domain changed meanwhile. Reload and try again.');
    }
    await this.recordChange(coop, cleared, 'REMOVE', actor);
    return this.toView(cleared);
  }

  /** Every 30 minutes: claims still waiting for DNS or a certificate. */
  async recheckPending(): Promise<void> {
    if (customDomainGate() !== 'ready') return;
    await this.recheckBatch({ customDomainStatus: { in: ['PENDING_DNS', 'PENDING_CERT'] } });
  }

  /**
   * Nightly: claims oldest-checked first, so a lost CNAME, proof or certificate is
   * noticed. Above the batch size the rest are covered on the following nights.
   */
  async recheckAll(): Promise<void> {
    if (customDomainGate() !== 'ready') return;
    await this.recheckBatch({ customDomain: { not: null } });
  }

  private async recheckBatch(where: Prisma.CoopWhereInput): Promise<void> {
    const rows = await this.prisma.coop.findMany({
      where,
      select: SELECT,
      orderBy: { customDomainCheckedAt: { sort: 'asc', nulls: 'first' } },
      take: CUSTOM_DOMAIN_RECHECK_BATCH,
    });
    for (const row of rows) {
      try {
        await this.refresh(row);
      } catch (error) {
        // One coop's failure never stops the others. Coop id and error class only.
        this.logger.warn(`Custom domain recheck failed for coop ${row.id}: ${errorClass(error)}`);
      }
    }
  }

  /**
   * One read of Cloudflare and of the DNS proof, saved against the revision
   * that was read. Cloudflare errors propagate: the route turns them into a
   * 503, the scheduler logs and skips.
   *
   * TODO(EE-75, #334): a coop that leaves Pro keeps its domain here; the grace
   * period and the deactivation land with the entitlement work.
   */
  private async refresh(start: DomainRow, actor: CustomDomainActor = {}): Promise<DomainRow> {
    if (!start.customDomain) return start;
    const host = start.customDomain;

    // Release an expired claim first, so a claim whose Cloudflare calls keep failing
    // is still released and cannot block the real owner.
    const due = await this.expireIfDue(start);
    if (due.customDomain !== host) return due;
    // Still expired: the release failed or lost a race. Do not recreate a hostname that
    // is about to go; note the attempt and release on the next run.
    if (this.isExpired(due)) return this.stampChecked(due);

    let row: DomainRow;
    try {
      row = await this.ensureHostname(due);
    } catch (error) {
      // Note the attempt, so a failing row moves to the back of the scheduler batch.
      await this.stampChecked(due);
      throw error;
    }
    if (row.customDomain !== host) return row;
    // A Cloudflare 409 with no exact match: nothing to read yet. Note the attempt.
    if (!row.customDomainCfId) return this.stampChecked(row);

    let hostname: CustomHostname;
    try {
      hostname = await this.cf.getCustomHostname(row.customDomainCfId);
    } catch (error) {
      if (!(error instanceof CloudflareSaasNotFoundError)) throw error;
      // Deleted at Cloudflare: forget the id and create the hostname once more.
      const forgotten = await this.guardedUpdate(row, { customDomainCfId: null });
      if (!forgotten) return this.reload(row);
      row = await this.ensureHostname(forgotten);
      if (!row.customDomainCfId || row.customDomain !== host) return row;
      hostname = await this.cf.getCustomHostname(row.customDomainCfId);
    }

    const now = this.now();
    const proof = await this.proofs.check(host, row.customDomainProofToken);
    if (proof === 'error') {
      // No DNS answer says nothing about the proof: keep the status, note the check.
      const checked = await this.guardedUpdate(row, { customDomainCheckedAt: now });
      if (!checked) return this.reload(row);
      return this.expireIfDue(checked);
    }

    const next = mapCustomDomainStatus(hostname, proof);
    let pendingSince: Date | null = row.customDomainPendingSince;
    if (next.status === 'ACTIVE') pendingSince = null;
    else if (row.customDomainStatus === 'ACTIVE' || pendingSince === null) pendingSince = now;

    const updated = await this.guardedUpdate(row, {
      customDomainStatus: next.status,
      customDomainFailureReason: next.reason,
      customDomainCheckedAt: now,
      customDomainPendingSince: pendingSince,
    });
    // Another writer won: its result stands and this one is dropped.
    if (!updated) return this.reload(row);

    if (
      updated.customDomainStatus !== row.customDomainStatus ||
      updated.customDomainFailureReason !== row.customDomainFailureReason
    ) {
      await this.recordChange(row, updated, 'STATUS_CHANGE', actor);
    }
    return this.expireIfDue(updated);
  }

  /** Writes customDomainCheckedAt only. Returns the current row when another writer won. */
  private async stampChecked(row: DomainRow): Promise<DomainRow> {
    return (
      (await this.guardedUpdate(row, { customDomainCheckedAt: this.now() })) ?? this.reload(row)
    );
  }

  private async expireIfDue(row: DomainRow): Promise<DomainRow> {
    if (!this.isExpired(row)) return row;
    return (await this.releaseClaim(row, 'expired')) ?? this.reload(row);
  }

  /**
   * Makes sure Cloudflare has a custom hostname for the claimed host and that
   * its id is stored. Throws on a Cloudflare error other than a conflict.
   */
  private async ensureHostname(row: DomainRow): Promise<DomainRow> {
    const host = row.customDomain;
    if (!host || row.customDomainCfId) return row;

    let id: string;
    let created = false;
    try {
      id = (await this.cf.createCustomHostname(host)).id;
      created = true;
    } catch (error) {
      if (!(error instanceof CloudflareSaasConflictError)) throw error;
      // It already exists at Cloudflare: adopt the exact match, if any. acc and prod share the
      // zone, so adopt it only when it points at this environment's origin. One with no origin
      // (fallback, prod) or another origin is not ours: removing the claim would delete it.
      const list = await this.cf.listCustomHostnames({ hostname: host });
      const match = list.items.find((item) => item.hostname === host);
      if (!match) return row;
      const cfg = readCloudflareSaasConfig();
      const origin = cfg.enabled && cfg.ok ? cfg.customOriginServer : null;
      if (!origin || match.customOriginServer !== origin) {
        this.logger.warn(
          `Custom hostname for coop ${row.id} exists with another origin; not adopted`,
        );
        return row;
      }
      id = match.id;
    }

    const stored = await this.guardedUpdate(row, { customDomainCfId: id });
    if (stored) return stored;

    const current = await this.reload(row);
    if (created && current.customDomain !== host) {
      // The claim went away while Cloudflare created the hostname: drop it again.
      try {
        await this.cf.deleteCustomHostname(id);
      } catch (error) {
        this.logger.warn(
          `Orphan custom hostname delete failed for coop ${row.id}: ${cfCode(error) ?? errorClass(error)}`,
        );
      }
    }
    return current;
  }

  /**
   * Releases a claim that expired. Deletes the Cloudflare hostname first; if
   * that fails, the claim stays and null is returned. Also null when another
   * writer changed the row meanwhile.
   */
  private async releaseClaim(stale: DomainRow, why: 'expired'): Promise<DomainRow | null> {
    // Re-read right before the Cloudflare delete: a claim that changed meanwhile (went
    // ACTIVE, was removed or re-registered) is not released, and its hostname stays.
    const row = await this.prisma.coop.findUnique({ where: { id: stale.id }, select: SELECT });
    if (
      !row ||
      row.customDomainRevision !== stale.customDomainRevision ||
      row.customDomain !== stale.customDomain ||
      !this.isExpired(row)
    ) {
      return null;
    }
    if (row.customDomainCfId) {
      try {
        await this.cf.deleteCustomHostname(row.customDomainCfId);
      } catch (error) {
        this.logger.warn(
          `Custom hostname delete failed on release for coop ${row.id}: ${cfCode(error) ?? errorClass(error)}`,
        );
        return null;
      }
    }
    const cleared = await this.guardedUpdate(row, CLEARED);
    if (!cleared) {
      // The hostname is gone at Cloudflare but another writer changed the row. If it
      // still names the deleted id, forget it, so the next check creates the hostname again.
      const fresh = await this.reload(row);
      if (row.customDomainCfId && fresh.customDomainCfId === row.customDomainCfId) {
        await this.guardedUpdate(fresh, { customDomainCfId: null });
      }
      return null;
    }
    await this.recordChange(row, cleared, 'REMOVE', {}, [
      { field: 'releaseReason', oldValue: null, newValue: why },
    ]);
    return cleared;
  }

  /**
   * Updates the row only while its revision still equals the one in `before`,
   * and bumps it. Null when another writer got there first. A unique-index
   * race on the host is DOMAIN_UNAVAILABLE.
   */
  private async guardedUpdate(
    before: DomainRow,
    data: Prisma.CoopUpdateManyMutationInput,
  ): Promise<DomainRow | null> {
    try {
      const result = await this.prisma.coop.updateMany({
        where: { id: before.id, customDomainRevision: before.customDomainRevision },
        data: { ...data, customDomainRevision: { increment: 1 } },
      });
      if (result.count === 0) return null;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw domainUnavailable();
      }
      throw error;
    }
    return this.prisma.coop.findUnique({ where: { id: before.id }, select: SELECT });
  }

  /** One audit entry and a host cache invalidation for a status change. */
  private async recordChange(
    before: DomainRow,
    after: DomainRow,
    action: CustomDomainAuditEntry['action'],
    actor: CustomDomainActor,
    extra: CustomDomainAuditEntry['changes'] = [],
  ): Promise<void> {
    const changes: CustomDomainAuditEntry['changes'] = [];
    for (const field of [
      'customDomain',
      'customDomainStatus',
      'customDomainFailureReason',
    ] as const) {
      if (before[field] !== after[field]) {
        changes.push({ field, oldValue: before[field], newValue: after[field] });
      }
    }
    // The token is a published TXT value, but the log only says it changed.
    if (before.customDomainProofToken !== after.customDomainProofToken) {
      changes.push({
        field: 'customDomainProofToken',
        oldValue: before.customDomainProofToken ? '[set]' : null,
        newValue: after.customDomainProofToken ? '[set]' : '[cleared]',
      });
    }
    changes.push(...extra);

    try {
      await this.audit.log({ ...customDomainAuditEntry(before.id, action, changes), ...actor });
    } catch (error) {
      this.logger.error(`Custom domain audit failed for coop ${before.id}: ${errorClass(error)}`);
    }
    // The change is committed. A cache failure must not turn that into a 500; the
    // cached result expires on its own short TTL.
    try {
      await invalidateCustomDomainHosts(
        this.hostResolver,
        before.id,
        before.customDomain ? [before.customDomain] : [],
      );
    } catch (error) {
      this.logger.warn(
        `Host cache invalidation failed for coop ${before.id}: ${errorClass(error)}`,
      );
    }
  }

  private isExpired(row: DomainRow): boolean {
    if (row.customDomainStatus === 'ACTIVE' || !row.customDomainPendingSince) return false;
    return (
      row.customDomainPendingSince.getTime() <=
      this.now().getTime() - CUSTOM_DOMAIN_RELEASE_AFTER_MS
    );
  }

  /** 404 while the feature is off, before any read. 503 when Cloudflare is not configured. */
  private assertEnabled(): void {
    const state = customDomainGate();
    if (state === 'off') throw new NotFoundException();
    if (state === 'unavailable') throw unavailable();
  }

  private async requireCoop(coopId: string): Promise<DomainRow> {
    const coop = await this.prisma.coop.findUnique({ where: { id: coopId }, select: SELECT });
    if (!coop) throw new NotFoundException('Cooperative not found');
    return coop;
  }

  private async reload(row: DomainRow): Promise<DomainRow> {
    return (
      (await this.prisma.coop.findUnique({ where: { id: row.id }, select: SELECT })) ?? {
        ...row,
        ...CLEARED,
      }
    );
  }

  private now(): Date {
    return this.clock?.now() ?? new Date();
  }

  private toView(row: DomainRow): CustomDomainView {
    const host = row.customDomain;
    const status = row.customDomainStatus as CustomDomainStatusValue;
    const reason = row.customDomainFailureReason;
    const pendingSince = row.customDomainPendingSince;
    return {
      host,
      status,
      reason: host && isCustomDomainReason(reason) ? reason : null,
      checkedAt: row.customDomainCheckedAt?.toISOString() ?? null,
      releaseAt:
        host && status !== 'ACTIVE' && pendingSince
          ? new Date(pendingSince.getTime() + CUSTOM_DOMAIN_RELEASE_AFTER_MS).toISOString()
          : null,
      cnameTarget: cnameTargetFor(row.slug, row.country),
      proofTxt:
        host && row.customDomainProofToken
          ? customDomainProofTxt(host, row.customDomainProofToken)
          : null,
      aliasEnabled: effectiveAliasEnabled(row),
      eligible: isProEntitled(row),
    };
  }
}

function cfCode(error: unknown): string | null {
  return error instanceof CloudflareSaasError ? error.code : null;
}
