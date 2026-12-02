import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { maskedShareholderName } from '../../common/utils/mask-pii';
import { HoldingsAsOfService } from '../register/holdings-as-of.service';
import { RegisterSyncService } from '../register/register-sync.service';
import { applyDividendCap, DividendCapClassInput, DividendCapClassResult } from './dividend-cap';
import { recordDayFor } from './dividend-record-day';
import { CreateDividendPeriodDto } from './dto/create-dividend-period.dto';
import {
  calculateDividend,
  apportionWithholdingTax,
  computeTotalPaid,
  computeVestedShares,
} from '@opencoop/shared';
import {
  EmailSource,
  resolveShareholderEmailWithSource,
} from '../shareholders/shareholder-email.resolver';

export interface DividendExportRow {
  id: string;
  type: string;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  email: string | null;
  emailSource: EmailSource;
  grossAmount: number;
  withholdingTax: number;
  netAmount: number;
  reference: string;
}

// A type alias, not an interface: Prisma's JSON input needs an implicit index signature.
type DividendCalculationDetail = {
  shareClassId: string;
  shareClassName: string;
  quantity: number;
  pricePerShare: number;
  totalValue: number;
  dividendRate: number;
  dividendAmount: number;
};

/** Paid-in capital per member per share class on the record day, from the register. */
interface CapPaidIn {
  sequenceNumber: number;
  byMember: Map<string, Map<string, number>>;
}

const toNumberOrNull = (value: Prisma.Decimal | number | string | null | undefined) =>
  value === null || value === undefined ? null : Number(value);

@Injectable()
export class DividendsService {
  private readonly logger = new Logger(DividendsService.name);

  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
    private holdings: HoldingsAsOfService,
    private registerSync: RegisterSyncService,
  ) {}

  async findAll(coopId: string) {
    const periods = await this.prisma.dividendPeriod.findMany({
      where: { coopId },
      include: {
        payouts: {
          select: {
            grossAmount: true,
            withholdingTax: true,
            netAmount: true,
          },
        },
      },
      orderBy: { year: 'desc' },
    });

    // Calculate totals for each period
    return periods.map((period) => {
      const totals = period.payouts.reduce(
        (acc, payout) => ({
          totalGross: acc.totalGross + Number(payout.grossAmount),
          totalTax: acc.totalTax + Number(payout.withholdingTax),
          totalNet: acc.totalNet + Number(payout.netAmount),
        }),
        { totalGross: 0, totalTax: 0, totalNet: 0 },
      );

      const { payouts, ...periodData } = period;
      return {
        ...periodData,
        ...totals,
        payoutCount: payouts.length,
      };
    });
  }

  // C4: Added coopId for tenant isolation
  async findById(id: string, coopId: string) {
    const period = await this.prisma.dividendPeriod.findFirst({
      where: { id, coopId },
      include: {
        payouts: {
          include: {
            shareholder: {
              select: {
                id: true,
                type: true,
                firstName: true,
                lastName: true,
                companyName: true,
                email: true,
              },
            },
          },
        },
      },
    });

    if (!period) {
      throw new NotFoundException('Dividend period not found');
    }

    // Calculate totals
    const totals = period.payouts.reduce(
      (acc, payout) => ({
        totalGross: acc.totalGross + Number(payout.grossAmount),
        totalTax: acc.totalTax + Number(payout.withholdingTax),
        totalNet: acc.totalNet + Number(payout.netAmount),
      }),
      { totalGross: 0, totalTax: 0, totalNet: 0 },
    );

    // Cap figures exist only for a period calculated with the cap on.
    const hasCap = period.capRate !== null;
    const totalUncappedGross = hasCap
      ? Math.round(
          period.payouts.reduce(
            (sum, p) => sum + Number(p.uncappedGrossAmount ?? p.grossAmount),
            0,
          ) * 100,
        ) / 100
      : null;
    const capBaseMismatchCount = period.payouts.filter(
      (p) =>
        Array.isArray(p.capDetails) &&
        (p.capDetails as Array<{ baseMismatch?: boolean }>).some((c) => c?.baseMismatch),
    ).length;

    // Map payouts to include shares count and rename fields for frontend
    const payouts = period.payouts.map((payout) => ({
      id: payout.id,
      shareholder: payout.shareholder,
      shares:
        (payout.calculationDetails as Array<{ quantity: number }>)?.reduce(
          (sum, d) => sum + (d.quantity || 0),
          0,
        ) || 0,
      grossAmount: Number(payout.grossAmount),
      taxAmount: Number(payout.withholdingTax),
      netAmount: Number(payout.netAmount),
      paidInCapital: toNumberOrNull(payout.paidInCapital),
      uncappedGrossAmount: toNumberOrNull(payout.uncappedGrossAmount),
      capAmount: toNumberOrNull(payout.capAmount),
    }));

    return {
      id: period.id,
      name: period.name,
      year: period.year,
      exDividendDate: period.exDividendDate,
      paymentDate: period.paymentDate,
      dividendRate: Number(period.dividendRate),
      status: period.status,
      capRate: toNumberOrNull(period.capRate),
      capRegisterSequenceNumber: period.capRegisterSequenceNumber,
      ...totals,
      totalUncappedGross,
      capBaseMismatchCount,
      payouts,
    };
  }

  async create(
    coopId: string,
    dto: CreateDividendPeriodDto,
    actorId?: string,
    ip?: string,
    userAgent?: string,
  ) {
    // Check if period for year already exists
    const existing = await this.prisma.dividendPeriod.findFirst({
      where: {
        coopId,
        year: dto.year,
      },
    });

    if (existing) {
      throw new ConflictException(`Dividend period for ${dto.year} already exists`);
    }

    // Convert percentage to decimal (e.g., 2.5% -> 0.025)
    const dividendRateDecimal = dto.dividendRate / 100;
    const withholdingTaxRateDecimal = (dto.withholdingTaxRate ?? 30) / 100;

    const period = await this.prisma.dividendPeriod.create({
      data: {
        coopId,
        name: dto.name,
        year: dto.year,
        dividendRate: dividendRateDecimal,
        withholdingTaxRate: withholdingTaxRateDecimal,
        exDividendDate: new Date(dto.exDividendDate),
        paymentDate: dto.paymentDate ? new Date(dto.paymentDate) : null,
      },
    });

    await this.auditService.log({
      coopId,
      entity: 'DividendPeriod',
      entityId: period.id,
      action: 'CREATE',
      changes: [{ field: 'year', oldValue: null, newValue: dto.year }],
      actorId,
      ipAddress: ip,
      userAgent,
    });

    return period;
  }

  // C4: Added coopId for tenant isolation
  async calculate(
    periodId: string,
    coopId: string,
    actorId?: string,
    ip?: string,
    userAgent?: string,
  ) {
    const period = await this.prisma.dividendPeriod.findFirst({
      where: { id: periodId, coopId },
      include: { coop: { select: { dividendCapEnabled: true, dividendCapRate: true } } },
    });

    if (!period) {
      throw new NotFoundException('Dividend period not found');
    }

    if (period.status === 'PAID') {
      throw new BadRequestException('Cannot recalculate paid dividend periods');
    }

    // Get all completed buy registrations with payments before ex-dividend date
    const eligibleRegistrations = await this.prisma.registration.findMany({
      where: {
        coopId: period.coopId,
        type: 'BUY',
        status: { in: ['ACTIVE', 'COMPLETED'] },
        payments: {
          some: {
            bankDate: { lt: period.exDividendDate },
          },
        },
      },
      include: {
        shareClass: true,
        payments: {
          where: { bankDate: { lt: period.exDividendDate } },
          select: { amount: true },
        },
      },
    });

    // Group by shareholder
    const shareholderRegistrations = new Map<string, typeof eligibleRegistrations>();
    for (const reg of eligibleRegistrations) {
      const existing = shareholderRegistrations.get(reg.shareholderId) || [];
      existing.push(reg);
      shareholderRegistrations.set(reg.shareholderId, existing);
    }

    // A transfer writes a completed SELL on the source and a new BUY for the
    // recipient. Counting only BUYs pays both. Subtract sells that were
    // completed before the ex-dividend date. A still-pending sale is not
    // subtracted: the member still holds the shares on the record date.
    const completedSells = await this.prisma.registration.findMany({
      where: {
        coopId: period.coopId,
        type: 'SELL',
        status: 'COMPLETED',
        sellsRegistrationId: { not: null },
        OR: [
          { processedAt: { lt: period.exDividendDate } },
          { processedAt: null, registerDate: { lt: period.exDividendDate } },
        ],
      },
      select: { sellsRegistrationId: true, quantity: true },
    });
    const soldByBuyId = new Map<string, number>();
    for (const sell of completedSells) {
      if (!sell.sellsRegistrationId) continue;
      soldByBuyId.set(
        sell.sellsRegistrationId,
        (soldByBuyId.get(sell.sellsRegistrationId) ?? 0) + sell.quantity,
      );
    }

    // Calculate dividends for each shareholder
    const payouts: Array<{
      dividendPeriodId: string;
      shareholderId: string;
      grossAmount: number;
      withholdingTax: number;
      netAmount: number;
      calculationDetails: DividendCalculationDetail[];
      cap?: {
        uncappedGrossAmount: number;
        paidInCapital: number;
        capAmount: number;
        capDetails: DividendCapClassResult[];
      };
    }> = [];
    for (const [shareholderId, registrations] of shareholderRegistrations) {
      const calculationDetails: DividendCalculationDetail[] = [];
      let totalGross = 0;

      for (const reg of registrations) {
        const dividendRate = reg.shareClass.dividendRateOverride
          ? Number(reg.shareClass.dividendRateOverride)
          : Number(period.dividendRate);

        // Compute vested shares from payments made before ex-dividend date
        const totalPaid = computeTotalPaid(reg.payments);
        const pricePerShare = Number(reg.pricePerShare);
        const vestedQuantity = computeVestedShares(totalPaid, pricePerShare, reg.quantity);
        const heldQuantity = Math.max(0, vestedQuantity - (soldByBuyId.get(reg.id) ?? 0));

        if (heldQuantity <= 0) continue;

        const shareValue = heldQuantity * pricePerShare;
        const dividend = calculateDividend(
          shareValue,
          dividendRate,
          Number(period.withholdingTaxRate),
        );

        totalGross += dividend.gross;

        calculationDetails.push({
          shareClassId: reg.shareClassId,
          shareClassName: reg.shareClass.name,
          quantity: heldQuantity,
          pricePerShare,
          totalValue: shareValue,
          dividendRate,
          dividendAmount: dividend.gross,
        });
      }

      if (calculationDetails.length === 0) continue;

      // Sum gross, rounded to whole cents. Tax/net are deferred to period-level
      // apportionment below so the per-payout taxes reconcile exactly.
      const sumGross =
        Math.round(calculationDetails.reduce((sum, d) => sum + d.dividendAmount, 0) * 100) / 100;

      payouts.push({
        dividendPeriodId: periodId,
        shareholderId,
        grossAmount: sumGross,
        withholdingTax: 0,
        netAmount: 0,
        calculationDetails,
      });
    }

    // Dividend cap: read the register before anything is deleted, so a failed read
    // leaves the previous payouts in place.
    const capRate = period.coop.dividendCapEnabled ? Number(period.coop.dividendCapRate) : null;
    let capPaidIn: CapPaidIn | null = null;
    if (capRate !== null) {
      capPaidIn = await this.readCapPaidIn(
        coopId,
        period.exDividendDate,
        payouts.map((p) => p.shareholderId),
      );
      for (const p of payouts) {
        const paidIn = capPaidIn.byMember.get(p.shareholderId);
        const byClass = new Map<string, DividendCapClassInput>();
        for (const d of p.calculationDetails) {
          const c = byClass.get(d.shareClassId) ?? {
            shareClassId: d.shareClassId,
            shareClassName: d.shareClassName,
            uncappedGross: 0,
            paidIn: paidIn?.get(d.shareClassId) ?? 0,
            baseValue: 0,
          };
          c.uncappedGross += d.dividendAmount;
          c.baseValue += d.totalValue;
          byClass.set(d.shareClassId, c);
        }
        const capped = applyDividendCap({ capRate, classes: [...byClass.values()] });
        p.grossAmount = capped.totals.capped;
        p.cap = {
          uncappedGrossAmount: capped.totals.uncappedGross,
          paidInCapital: capped.totals.paidIn,
          capAmount: capped.totals.cap,
          capDetails: capped.classes,
        };
      }
    }

    // Period-level rounding: apportion withholding tax so payouts reconcile to round(totalGross * rate)
    const apportioned = apportionWithholdingTax(
      payouts.map((p) => p.grossAmount),
      Number(period.withholdingTaxRate),
    );
    payouts.forEach((p, idx) => {
      p.withholdingTax = apportioned[idx];
      p.netAmount = Math.round((p.grossAmount - apportioned[idx]) * 100) / 100;
    });

    // Delete existing payouts for recalculation
    await this.prisma.dividendPayout.deleteMany({
      where: { dividendPeriodId: periodId },
    });

    // Create payouts. Cap columns are written only when the cap is on.
    await this.prisma.dividendPayout.createMany({
      data: payouts.map((p) => ({
        dividendPeriodId: p.dividendPeriodId,
        shareholderId: p.shareholderId,
        grossAmount: p.grossAmount,
        withholdingTax: p.withholdingTax,
        netAmount: p.netAmount,
        calculationDetails: p.calculationDetails,
        ...(p.cap
          ? {
              uncappedGrossAmount: p.cap.uncappedGrossAmount,
              paidInCapital: p.cap.paidInCapital,
              capAmount: p.cap.capAmount,
              capDetails: p.cap.capDetails as unknown as Prisma.InputJsonValue,
            }
          : {}),
      })),
    });

    // Update period status and the cap snapshot (null when the cap is off)
    await this.prisma.dividendPeriod.update({
      where: { id: periodId },
      data: {
        status: 'CALCULATED',
        capRate,
        capRegisterSequenceNumber: capPaidIn?.sequenceNumber ?? null,
      },
    });

    const oldCapRate = toNumberOrNull(period.capRate);
    await this.auditService.log({
      coopId: period.coopId,
      entity: 'DividendPeriod',
      entityId: periodId,
      action: 'UPDATE',
      changes: [
        { field: 'status', oldValue: period.status, newValue: 'CALCULATED' },
        { field: 'payoutCount', oldValue: null, newValue: payouts.length },
        // Only when a cap is or was involved, so cap-off calculations log as before.
        ...(oldCapRate !== null || capRate !== null
          ? [{ field: 'capRate', oldValue: oldCapRate, newValue: capRate }]
          : []),
      ],
      actorId,
      ipAddress: ip,
      userAgent,
    });

    return this.findById(periodId, coopId);
  }

  /**
   * Paid-in capital per member per class on the record day (the Brussels day before
   * the ex-dividend date). Mirrors the register extract: a coop without
   * Coop.registerInitialisedAt gets 409; the register is brought up to date first (503 on failure), and
   * the read must reach the sequence number the sync left (503 otherwise).
   */
  private async readCapPaidIn(
    coopId: string,
    exDividendDate: Date,
    shareholderIds: string[],
  ): Promise<CapPaidIn> {
    // Coop.registerInitialisedAt is the marker, as for the register extract. A coop can
    // hold register entries without it (a backfill that did not finish cleanly).
    const initialised = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { registerInitialisedAt: true },
    });
    if (!initialised?.registerInitialisedAt) {
      throw new ConflictException('Register not initialised for this coop; run the backfill first');
    }

    let maxSequenceNumber: number;
    try {
      ({ lastSequenceNumber: maxSequenceNumber } = await this.registerSync.syncCoop(
        coopId,
        'BACKFILL',
      ));
    } catch (err) {
      this.logger.error(
        `Register sync before dividend cap failed for coop ${coopId}: ${(err as Error)?.name ?? 'Error'}`,
      );
      throw new ServiceUnavailableException(
        'The register could not be brought up to date, so the dividend was not calculated. Try again later.',
      );
    }

    const holdings = await this.holdings.getHoldingsAsOf(coopId, recordDayFor(exDividendDate), {
      maxSequenceNumber,
      shareholderIds,
    });
    if (holdings.lastSequenceNumber !== maxSequenceNumber) {
      this.logger.error(
        `Dividend cap for coop ${coopId} read the register up to entry ${holdings.lastSequenceNumber}, ` +
          `the sync left ${maxSequenceNumber}`,
      );
      throw new ServiceUnavailableException(
        'The register could not be read up to date, so the dividend was not calculated. Try again later.',
      );
    }

    const byMember = new Map<string, Map<string, number>>();
    for (const m of holdings.members) {
      byMember.set(
        m.shareholderId,
        new Map(m.classes.map((c) => [c.shareClassId, c.paidInAmount])),
      );
    }
    return { sequenceNumber: maxSequenceNumber, byMember };
  }

  // C4: Added coopId for tenant isolation
  async markAsPaid(
    periodId: string,
    coopId: string,
    paymentReference?: string,
    actorId?: string,
    ip?: string,
    userAgent?: string,
  ) {
    const period = await this.prisma.dividendPeriod.findFirst({
      where: { id: periodId, coopId },
    });

    if (!period) {
      throw new NotFoundException('Dividend period not found');
    }

    if (period.status !== 'CALCULATED') {
      throw new BadRequestException('Can only mark calculated periods as paid');
    }

    const now = new Date();

    // Update all payouts
    await this.prisma.dividendPayout.updateMany({
      where: { dividendPeriodId: periodId },
      data: {
        paidAt: now,
        paymentReference,
      },
    });

    // Update period status
    await this.prisma.dividendPeriod.update({
      where: { id: periodId },
      data: { status: 'PAID' },
    });

    await this.auditService.log({
      coopId: period.coopId,
      entity: 'DividendPeriod',
      entityId: periodId,
      action: 'UPDATE',
      changes: [
        { field: 'status', oldValue: period.status, newValue: 'PAID' },
        ...(paymentReference
          ? [{ field: 'paymentReference', oldValue: null, newValue: paymentReference }]
          : []),
      ],
      actorId,
      ipAddress: ip,
      userAgent,
    });

    return this.findById(periodId, coopId);
  }

  async getExportRows(periodId: string, coopId: string): Promise<DividendExportRow[]> {
    const period = await this.prisma.dividendPeriod.findFirst({
      where: { id: periodId, coopId },
      include: {
        coop: {
          select: { name: true },
        },
        payouts: {
          include: {
            shareholder: {
              select: {
                id: true,
                type: true,
                firstName: true,
                lastName: true,
                companyName: true,
                email: true,
                user: { select: { email: true } },
              },
            },
          },
        },
      },
    });

    if (!period) {
      throw new NotFoundException('Dividend period not found');
    }

    if (period.payouts.length === 0) {
      throw new BadRequestException('No payouts to export');
    }

    return period.payouts.map((payout) => {
      const { email, source } = resolveShareholderEmailWithSource(payout.shareholder);
      return {
        id: payout.shareholder.id,
        type: payout.shareholder.type,
        firstName: payout.shareholder.firstName,
        lastName: payout.shareholder.lastName,
        companyName: payout.shareholder.companyName,
        email,
        emailSource: source,
        grossAmount: Number(payout.grossAmount),
        withholdingTax: Number(payout.withholdingTax),
        netAmount: Number(payout.netAmount),
        reference: `Dividend ${period.name || period.year} - ${period.coop.name}`,
      };
    });
  }

  // C4: Added coopId for tenant isolation
  /**
   * Without canViewPII the name becomes the member label and the email `***`.
   * The shareholder id, amounts and payment reference stay.
   */
  async exportToCsv(periodId: string, coopId: string, canViewPII: boolean): Promise<string> {
    const payouts = await this.getExportRows(periodId, coopId);

    // CSV header
    const header = [
      'Shareholder ID',
      'Name',
      'Type',
      'Email',
      'Email source',
      'Gross Amount',
      'Withholding Tax',
      'Net Amount',
      'Reference',
    ].join(';');

    // CSV rows
    const rows = payouts.map((payout) => {
      const name = !canViewPII
        ? maskedShareholderName(null, payout.id)
        : payout.type === 'COMPANY'
          ? payout.companyName || ''
          : `${payout.firstName || ''} ${payout.lastName || ''}`.trim();
      const email = canViewPII ? payout.email || '' : payout.email ? '***' : '';

      return [
        payout.id,
        `"${name}"`,
        payout.type,
        email,
        payout.emailSource,
        payout.grossAmount.toFixed(2),
        payout.withholdingTax.toFixed(2),
        payout.netAmount.toFixed(2),
        `"${payout.reference}"`,
      ].join(';');
    });

    return [header, ...rows].join('\n');
  }
}
