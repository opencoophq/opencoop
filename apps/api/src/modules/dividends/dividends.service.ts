import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { maskedShareholderName } from '../../common/utils/mask-pii';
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

@Injectable()
export class DividendsService {
  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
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
    }));

    return {
      id: period.id,
      name: period.name,
      year: period.year,
      exDividendDate: period.exDividendDate,
      paymentDate: period.paymentDate,
      dividendRate: Number(period.dividendRate),
      status: period.status,
      ...totals,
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

    // Delete existing payouts for recalculation
    await this.prisma.dividendPayout.deleteMany({
      where: { dividendPeriodId: periodId },
    });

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
      calculationDetails: Array<{
        shareClassId: string;
        shareClassName: string;
        quantity: number;
        pricePerShare: number;
        totalValue: number;
        dividendRate: number;
        dividendAmount: number;
      }>;
    }> = [];
    for (const [shareholderId, registrations] of shareholderRegistrations) {
      const calculationDetails: Array<{
        shareClassId: string;
        shareClassName: string;
        quantity: number;
        pricePerShare: number;
        totalValue: number;
        dividendRate: number;
        dividendAmount: number;
      }> = [];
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

    // Period-level rounding: apportion withholding tax so payouts reconcile to round(totalGross * rate)
    const apportioned = apportionWithholdingTax(
      payouts.map((p) => p.grossAmount),
      Number(period.withholdingTaxRate),
    );
    payouts.forEach((p, idx) => {
      p.withholdingTax = apportioned[idx];
      p.netAmount = Math.round((p.grossAmount - apportioned[idx]) * 100) / 100;
    });

    // Create payouts
    await this.prisma.dividendPayout.createMany({
      data: payouts.map((p) => ({
        dividendPeriodId: p.dividendPeriodId,
        shareholderId: p.shareholderId,
        grossAmount: p.grossAmount,
        withholdingTax: p.withholdingTax,
        netAmount: p.netAmount,
        calculationDetails: p.calculationDetails,
      })),
    });

    // Update period status
    await this.prisma.dividendPeriod.update({
      where: { id: periodId },
      data: { status: 'CALCULATED' },
    });

    await this.auditService.log({
      coopId: period.coopId,
      entity: 'DividendPeriod',
      entityId: periodId,
      action: 'UPDATE',
      changes: [
        { field: 'status', oldValue: period.status, newValue: 'CALCULATED' },
        { field: 'payoutCount', oldValue: null, newValue: payouts.length },
      ],
      actorId,
      ipAddress: ip,
      userAgent,
    });

    return this.findById(periodId, coopId);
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
        ? maskedShareholderName({ id: payout.id })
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
