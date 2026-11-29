import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { renderToBuffer } from '@react-pdf/renderer';
import { RegisterExtract } from '@opencoop/pdf-templates';
import type { RegisterExtractLocale } from '@opencoop/pdf-templates';
import type { Prisma, RegisterExtractScope, ShareholderType } from '@opencoop/database';
import React from 'react';
import { PrismaService } from '../../prisma/prisma.service';
import { maskedShareholderName } from '../../common/utils/mask-pii';
import { HoldingsAsOfService } from './holdings-as-of.service';
import { RegisterSyncService } from './register-sync.service';
import { brusselsDayString, formatRegisterDay, parseRegisterDay } from './register-dates';
import {
  ExtractShareholder,
  buildRegisterExtractContent,
  displayName,
  registerExtractHash,
} from './register-extract';
import { EXTRACT_LOCALES } from './dto/register-query.dto';
import type {
  HoldingsAsOf,
  MemberHoldingAsOf,
  ReconciliationReport,
  RegisterEntryView,
} from './register.types';

/** Member display data added to register reads. `name` is masked without canViewPII. */
export interface RegisterPerson {
  memberNumber: number | null;
  name: string;
  type: ShareholderType | null;
}

export type RegisterHoldingsView = Omit<HoldingsAsOf, 'members'> & {
  members: (MemberHoldingAsOf & RegisterPerson)[];
  /** Coop.registerInitialisedAt is set. False: the backfill has not run for this coop. */
  registerInitialised: boolean;
};

export type RegisterEntryListItem = RegisterEntryView & {
  shareClassCode: string | null;
  shareholder: RegisterPerson;
  counterparty: RegisterPerson | null;
};

export interface GeneratedExtract {
  pdf: Buffer;
  extractId: string;
  contentHash: string;
  filename: string;
}

export interface ExtractVerification {
  found: boolean;
  extract?: {
    id: string;
    scope: RegisterExtractScope;
    asOf: string;
    language: string;
    createdAt: Date;
    lastSequenceNumber: number;
    shareholderId: string | null;
    /** When the member data in the stored content were first pseudonymised; null if never. */
    pseudonymisedAt: Date | null;
    /**
     * False when the fingerprint matched the extract as issued, before pseudonymisation:
     * the extract was issued by this register, but the stored content no longer
     * reproduces that fingerprint.
     */
    contentReproducible: boolean;
  };
}

const PERSON_SELECT = {
  id: true,
  type: true,
  memberNumber: true,
  firstName: true,
  lastName: true,
  companyName: true,
} as const;

const isExtractLocale = (value: unknown): value is RegisterExtractLocale =>
  typeof value === 'string' && (EXTRACT_LOCALES as readonly string[]).includes(value);

/**
 * Admin reads of the formal register and its PDF extracts. Every query filters on
 * the coopId of the route. Whether the coop has the feature switched on is checked
 * once, by FormalRegisterEnabledGuard.
 */
@Injectable()
export class RegisterService {
  private readonly logger = new Logger(RegisterService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly holdings: HoldingsAsOfService,
    private readonly sync: RegisterSyncService,
  ) {}

  async getHoldings(
    coopId: string,
    query: { asOf?: string; knownAt?: string; includeFormerMembers?: string },
    canViewPII: boolean,
  ): Promise<RegisterHoldingsView> {
    const [holdings, coop] = await Promise.all([
      this.holdings.getHoldingsAsOf(coopId, parseAsOf(query.asOf), {
        knownAt: parseKnownAt(query.knownAt),
        includeFormerMembers: query.includeFormerMembers === 'true',
      }),
      this.prisma.coop.findUnique({
        where: { id: coopId },
        select: { registerInitialisedAt: true },
      }),
    ]);
    const person = await this.people(
      coopId,
      holdings.members.map((m) => m.shareholderId),
      canViewPII,
    );
    return {
      ...holdings,
      members: holdings.members.map((m) => ({ ...m, ...person(m.shareholderId) })),
      registerInitialised: Boolean(coop?.registerInitialisedAt),
    };
  }

  async getEntries(
    coopId: string,
    query: { asOf?: string; knownAt?: string; shareholderId?: string },
    canViewPII: boolean,
  ): Promise<RegisterEntryListItem[]> {
    const entries = await this.holdings.getEntriesAsOf(coopId, parseAsOf(query.asOf), {
      knownAt: parseKnownAt(query.knownAt),
      ...(query.shareholderId ? { shareholderIds: [query.shareholderId] } : {}),
    });
    const [person, classes] = await Promise.all([
      this.people(
        coopId,
        entries.flatMap((e) => [e.shareholderId, e.counterpartyShareholderId ?? '']),
        canViewPII,
      ),
      this.prisma.shareClass.findMany({ where: { coopId }, select: { id: true, code: true } }),
    ]);
    const codes = new Map(classes.map((c) => [c.id, c.code]));
    return entries.map((e) => ({
      ...e,
      shareClassCode: codes.get(e.shareClassId) ?? null,
      shareholder: person(e.shareholderId),
      counterparty: e.counterpartyShareholderId ? person(e.counterpartyShareholderId) : null,
    }));
  }

  /**
   * Brings the register up to date, builds the canonical content, renders the PDF
   * and logs it in register_extracts. A coop without Coop.registerInitialisedAt
   * gets 409 and nothing is written: its register starts with the explicit backfill.
   * A failed sync aborts: a stale extract is never printed. Holdings and entries
   * are read with one sequence cut-off, so a concurrent write cannot split them.
   * The row is written only after the PDF rendered, so every logged fingerprint
   * belongs to a PDF that was handed out.
   */
  async generateExtract(
    coopId: string,
    query: { asOf?: string; locale?: string; shareholderId?: string },
    userId: string,
  ): Promise<GeneratedExtract> {
    const asOf = parseAsOf(query.asOf);
    const shareholderId = query.shareholderId || undefined;
    const scope: RegisterExtractScope = shareholderId ? 'MEMBER' : 'FULL';

    if (shareholderId) {
      const exists = await this.prisma.shareholder.findFirst({
        where: { coopId, id: shareholderId },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException('Shareholder not found');
    }
    const language = await this.extractLanguage(query.locale, userId);

    const initialised = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { registerInitialisedAt: true },
    });
    if (!initialised?.registerInitialisedAt) {
      throw new ConflictException('Register not initialised for this coop; run the backfill first');
    }

    let maxSequenceNumber: number;
    try {
      ({ lastSequenceNumber: maxSequenceNumber } = await this.sync.syncCoop(coopId, 'BACKFILL'));
    } catch (err) {
      this.logger.error(
        `Register sync before extract failed for coop ${coopId}: ${(err as Error)?.name ?? 'Error'}`,
      );
      throw new ServiceUnavailableException(
        'The register could not be brought up to date, so no extract was generated. Try again later.',
      );
    }

    // One cut-off for both reads: the register as the catch-up sync left it. No knownAt:
    // recordedAt is database time, and an app-clock knownAt could drop just-synced entries.
    const cut = { maxSequenceNumber };
    const [coop, shareClasses, holdings, entries] = await Promise.all([
      this.prisma.coop.findUnique({
        where: { id: coopId },
        select: { name: true, legalForm: true, vatNumber: true, coopAddress: true },
      }),
      this.prisma.shareClass.findMany({ where: { coopId } }),
      this.holdings.getHoldingsAsOf(coopId, asOf, { ...cut, includeFormerMembers: true }),
      this.holdings.getEntriesAsOf(coopId, asOf, {
        ...cut,
        ...(shareholderId ? { shareholderIds: [shareholderId] } : {}),
      }),
    ]);
    if (!coop) throw new NotFoundException('Coop not found');
    if (holdings.lastSequenceNumber !== maxSequenceNumber) {
      this.logger.error(
        `Register extract for coop ${coopId} read up to entry ${holdings.lastSequenceNumber}, ` +
          `the sync left ${maxSequenceNumber}`,
      );
      throw new ServiceUnavailableException(
        'The register could not be read up to date, so no extract was generated. Try again later.',
      );
    }
    if (shareholderId && !holdings.members.some((m) => m.shareholderId === shareholderId)) {
      throw new NotFoundException('This member has no register entries up to this date');
    }

    const ids = new Set<string>(holdings.members.map((m) => m.shareholderId));
    for (const e of entries) {
      ids.add(e.shareholderId);
      if (e.counterpartyShareholderId) ids.add(e.counterpartyShareholderId);
    }
    const shareholders: ExtractShareholder[] = await this.prisma.shareholder.findMany({
      where: { coopId, id: { in: [...ids] } },
      select: { ...PERSON_SELECT, companyId: true, address: true },
    });

    const content = buildRegisterExtractContent({
      scope,
      language,
      asOf,
      coop,
      shareClasses: shareClasses.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        pricePerShare: Number(c.pricePerShare),
        hasVotingRights: c.hasVotingRights,
        dividendRateOverride:
          c.dividendRateOverride === null ? null : Number(c.dividendRateOverride),
      })),
      holdings,
      shareholderId,
      entries,
      shareholders,
    });
    const contentHash = registerExtractHash(content);

    const element = React.createElement(RegisterExtract, {
      content,
      contentHash,
      generatedAt: new Date().toISOString(),
    });
    const pdf = (await renderToBuffer(element as never)) as Buffer;

    const row = await this.prisma.registerExtract.create({
      data: {
        coopId,
        scope,
        shareholderId: shareholderId ?? null,
        asOf,
        language,
        content: content as unknown as Prisma.InputJsonValue,
        contentHash,
        lastSequenceNumber: content.lastSequenceNumber,
        generatedByUserId: userId,
      },
      select: { id: true },
    });

    const member = content.members[0]?.memberNumber;
    const filename =
      scope === 'MEMBER'
        ? `register-extract-${content.asOf}-member-${member ?? 'x'}.pdf`
        : `register-extract-${content.asOf}.pdf`;
    return { pdf, extractId: row.id, contentHash, filename };
  }

  /**
   * Looks a printed fingerprint up among this coop's extracts: the stored fingerprint,
   * or the one a pseudonymised extract was issued with. The first one generated wins.
   */
  async verifyExtract(coopId: string, hash: string): Promise<ExtractVerification> {
    const fingerprint = hash.toLowerCase();
    const row = await this.prisma.registerExtract.findFirst({
      where: {
        coopId,
        OR: [{ contentHash: fingerprint }, { originalContentHash: fingerprint }],
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        scope: true,
        asOf: true,
        language: true,
        createdAt: true,
        lastSequenceNumber: true,
        shareholderId: true,
        contentHash: true,
        pseudonymisedAt: true,
      },
    });
    if (!row) return { found: false };
    return {
      found: true,
      extract: {
        id: row.id,
        scope: row.scope,
        asOf: formatRegisterDay(row.asOf),
        language: row.language,
        createdAt: row.createdAt,
        lastSequenceNumber: row.lastSequenceNumber,
        shareholderId: row.shareholderId,
        pseudonymisedAt: row.pseudonymisedAt,
        contentReproducible: row.contentHash === fingerprint,
      },
    };
  }

  reconcile(coopId: string): Promise<ReconciliationReport> {
    return this.sync.reconcile(coopId);
  }

  private async extractLanguage(
    requested: string | undefined,
    userId: string,
  ): Promise<RegisterExtractLocale> {
    if (isExtractLocale(requested)) return requested;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { preferredLanguage: true },
    });
    return isExtractLocale(user?.preferredLanguage) ? user.preferredLanguage : 'nl';
  }

  /** Display data per shareholder id, from this coop only. Unknown ids get a placeholder. */
  private async people(
    coopId: string,
    ids: string[],
    canViewPII: boolean,
  ): Promise<(id: string) => RegisterPerson> {
    const unique = [...new Set(ids.filter(Boolean))];
    const rows =
      unique.length === 0
        ? []
        : await this.prisma.shareholder.findMany({
            where: { coopId, id: { in: unique } },
            select: PERSON_SELECT,
          });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return (id) => {
      const s = byId.get(id);
      const memberNumber = s?.memberNumber ?? null;
      return {
        memberNumber,
        name: s && canViewPII ? displayName(s) : maskedShareholderName(memberNumber, id),
        type: s?.type ?? null,
      };
    };
  }
}

/** YYYY-MM-DD → register day; absent → today in Brussels. */
export function parseAsOf(asOf: string | undefined): Date {
  try {
    return parseRegisterDay(asOf ?? brusselsDayString(new Date()));
  } catch {
    throw new BadRequestException('asOf must be a valid day in the form YYYY-MM-DD');
  }
}

export function parseKnownAt(knownAt: string | undefined): Date | undefined {
  if (!knownAt) return undefined;
  const date = new Date(knownAt);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException('knownAt must be an ISO 8601 instant');
  }
  return date;
}
