import { Injectable } from '@nestjs/common';
import { computeTotalPaid, extractOgmCode } from '@opencoop/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { OgmService } from '../ogm/ogm.service';
import {
  ChargeCardTarget,
  PaymentTarget,
  RegistrationTarget,
  acceptsCardPayment,
  toCents,
} from '../ogm/payment-target';
import {
  ChargeCardNotPayableError,
  recordChargeCardPayment,
} from '../charge-cards/charge-card-payments';

export interface BankTransactionMatchInput {
  id: string;
  date: Date;
  amount: number | string | { toString(): string };
  referenceText?: string | null;
  ogmCode?: string | null;
}

/**
 * How an incoming transfer may create a payment without an admin.
 * ANY_AMOUNT books any amount (CSV import, admin rematch). EXACT_REMAINING books only
 * a transfer that settles the registration exactly, or pays a charge card's exact fee.
 * Linking an existing unlinked payment of the same amount works under both rules.
 */
export type AutoMatchRule = 'EXACT_REMAINING' | 'ANY_AMOUNT';

export type UnmatchedReason =
  | 'NOT_INCOMING'
  | 'NO_OGM'
  | 'OGM_NOT_FOUND'
  | 'AMOUNT_MISMATCH'
  | 'INELIGIBLE_STATUS'
  | 'AUTO_CREATE_DISABLED'
  | 'CONFLICT';

export interface MatchOptions {
  matchedByUserId?: string;
  /** False links existing payments only. Default true. */
  allowCreate?: boolean;
  /** Default 'ANY_AMOUNT'. */
  rule?: AutoMatchRule;
  /**
   * A target the caller already loaded for this OGM (CSV import). The caller reuses the
   * object for later rows, so this service keeps its payments and status current.
   */
  targetOverride?: PaymentTarget;
}

export interface BankTransactionMatchResult {
  status: 'AUTO_MATCHED' | 'UNMATCHED';
  linkedExisting: boolean;
  createdPayment: boolean;
  /** The linked or created payment. */
  paymentId?: string;
  targetKind?: 'registration' | 'chargeCard';
  targetId?: string;
  /** Set if and only if status is UNMATCHED. */
  unmatchedReason?: UnmatchedReason;
}

type TargetRef = Pick<BankTransactionMatchResult, 'targetKind' | 'targetId'>;

function unmatched(reason: UnmatchedReason, target?: TargetRef): BankTransactionMatchResult {
  return {
    status: 'UNMATCHED',
    linkedExisting: false,
    createdPayment: false,
    unmatchedReason: reason,
    ...target,
  };
}

type TargetPayment = NonNullable<RegistrationTarget['payments']>[number];

class LinkConflictError extends Error {}

@Injectable()
export class BankMatchingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly ogm: OgmService,
  ) {}

  async matchTransaction(
    coopId: string,
    transaction: BankTransactionMatchInput,
    options: MatchOptions = {},
  ): Promise<BankTransactionMatchResult> {
    const { matchedByUserId, allowCreate = true, rule = 'ANY_AMOUNT', targetOverride } = options;
    const amount = Number(transaction.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return unmatched('NOT_INCOMING');
    }

    const ogmCode = extractOgmCode(transaction.ogmCode, transaction.referenceText);
    if (!ogmCode) {
      return unmatched('NO_OGM');
    }

    // One resolver for every OGM, scoped to the coop. The CSV import passes the target it
    // batch-loaded (targetOverride) and reuses that object for later rows of the same
    // file, so the updates to `cached` below keep it current. A freshly resolved target
    // is not cached.
    const target = targetOverride ?? (await this.ogm.resolveOgmTarget(coopId, ogmCode));
    // A target from another coop is treated as unknown, so nothing about it leaks.
    if (!target || target.coopId !== coopId) {
      return unmatched('OGM_NOT_FOUND');
    }
    if (target.kind === 'chargeCard') {
      return this.matchChargeCard(
        target,
        transaction,
        ogmCode,
        amount,
        matchedByUserId,
        allowCreate,
        rule,
      );
    }
    const registration = target;
    const ref: TargetRef = { targetKind: 'registration', targetId: registration.id };
    const cached = targetOverride ? registration : undefined;

    const payments: TargetPayment[] =
      registration.payments ??
      (await this.prisma.payment.findMany({
        where: { registrationId: registration.id, coopId },
        select: { id: true, amount: true, bankDate: true, bankTransactionId: true },
      }));
    const amountInCents = this.toCents(amount);
    const equalPayments = payments.filter(
      (payment) =>
        payment.bankTransactionId === null &&
        this.toCents(Number(payment.amount)) === amountInCents,
    );

    if (equalPayments.length > 0) {
      const closestPayment = equalPayments.reduce((closest, payment) => {
        const closestDistance = this.dateDistance(closest.bankDate, transaction.date);
        const paymentDistance = this.dateDistance(payment.bankDate, transaction.date);
        return paymentDistance < closestDistance ? payment : closest;
      });

      // Claim the payment and the bank row only while both are still free: a concurrent
      // linker (Ponto sync, rematch, another admin) must not silently overwrite the link.
      const linked = await this.prisma
        .$transaction(async (tx) => {
          const claimedPayment = await tx.payment.updateMany({
            where: { id: closestPayment.id, bankTransactionId: null },
            data: { bankTransactionId: transaction.id, matchedAt: new Date() },
          });
          const claimedTransaction = await tx.bankTransaction.updateMany({
            where: { id: transaction.id, matchStatus: 'UNMATCHED' },
            data: { matchStatus: 'AUTO_MATCHED', ogmCode },
          });
          if (claimedPayment.count !== 1 || claimedTransaction.count !== 1) {
            throw new LinkConflictError();
          }
        })
        .then(() => true)
        .catch((error: unknown) => {
          if (error instanceof LinkConflictError) return false;
          throw error;
        });
      if (!linked) {
        return unmatched('CONFLICT', ref);
      }
      if (cached?.payments) {
        const linkedPayment = cached.payments.find((payment) => payment.id === closestPayment.id);
        if (linkedPayment) linkedPayment.bankTransactionId = transaction.id;
      }

      return {
        status: 'AUTO_MATCHED',
        linkedExisting: true,
        createdPayment: false,
        paymentId: closestPayment.id,
        ...ref,
      };
    }

    if (!allowCreate) {
      return unmatched('AUTO_CREATE_DISABLED', ref);
    }
    if (!['PENDING_PAYMENT', 'ACTIVE'].includes(registration.status)) {
      return unmatched('INELIGIBLE_STATUS', ref);
    }
    if (
      rule === 'EXACT_REMAINING' &&
      amountInCents !== this.remainingCents(registration, payments)
    ) {
      return unmatched('AMOUNT_MISMATCH', ref);
    }

    // Claim the bank row first: a row another linker took, or one that is IGNORED,
    // must never get a payment. CSV import and rematch pass UNMATCHED rows only.
    const claimed = await this.prisma.bankTransaction.updateMany({
      where: { id: transaction.id, matchStatus: 'UNMATCHED' },
      data: { matchStatus: 'AUTO_MATCHED', ogmCode },
    });
    if (claimed.count !== 1) {
      return unmatched('CONFLICT', ref);
    }

    let createdPayment: Awaited<ReturnType<PaymentsService['addPayment']>>;
    try {
      createdPayment = await this.paymentsService.addPayment({
        registrationId: registration.id,
        coopId,
        amount,
        bankDate: transaction.date,
        bankTransactionId: transaction.id,
        ...(matchedByUserId ? { matchedByUserId } : {}),
      });
    } catch (error) {
      // Release the claim so the row returns to the review queue. Only while no
      // payment links it, so a partly successful addPayment is not undone here.
      await this.prisma.bankTransaction
        .updateMany({
          where: { id: transaction.id, matchStatus: 'AUTO_MATCHED', matchedPayment: { is: null } },
          data: { matchStatus: 'UNMATCHED' },
        })
        .catch(() => undefined);
      throw error;
    }
    if (cached?.payments) {
      cached.payments.push({
        id: createdPayment?.id || `created-${transaction.id}`,
        amount,
        bankDate: transaction.date,
        bankTransactionId: transaction.id,
      });
      if (
        cached.totalAmount !== undefined &&
        computeTotalPaid(cached.payments.map((payment) => ({ amount: Number(payment.amount) }))) >=
          Number(cached.totalAmount)
      ) {
        cached.status = 'COMPLETED';
      } else if (cached.status === 'PENDING_PAYMENT') {
        cached.status = 'ACTIVE';
      }
    }

    return {
      status: 'AUTO_MATCHED',
      linkedExisting: false,
      createdPayment: true,
      paymentId: createdPayment?.id,
      ...ref,
    };
  }

  /**
   * What is still owed on the registration, in cents: totalAmount minus every payment
   * (linked or not). Null when totalAmount is missing or not a number, so no amount fits.
   */
  private remainingCents(
    registration: RegistrationTarget,
    payments: TargetPayment[],
  ): number | null {
    if (registration.totalAmount === null || registration.totalAmount === undefined) return null;
    const total = Number(registration.totalAmount);
    if (!Number.isFinite(total)) return null;
    const paidCents = payments.reduce(
      (sum, payment) => sum + this.toCents(Number(payment.amount)),
      0,
    );
    return this.toCents(total) - paidCents;
  }

  /**
   * A charge card takes a payment only while REQUESTED. ANY_AMOUNT books at least its
   * fee; EXACT_REMAINING books exactly its fee. Anything else stays UNMATCHED for an
   * admin (refund or manual match).
   */
  private async matchChargeCard(
    card: ChargeCardTarget,
    transaction: BankTransactionMatchInput,
    ogmCode: string,
    amount: number,
    matchedByUserId: string | undefined,
    allowCreate: boolean,
    rule: AutoMatchRule,
  ): Promise<BankTransactionMatchResult> {
    const ref: TargetRef = { targetKind: 'chargeCard', targetId: card.id };
    if (!allowCreate) {
      return unmatched('AUTO_CREATE_DISABLED', ref);
    }
    if (card.status !== 'REQUESTED') {
      return unmatched('INELIGIBLE_STATUS', ref);
    }
    const amountFits =
      rule === 'EXACT_REMAINING'
        ? this.toCents(amount) === this.toCents(card.feeInclVat)
        : acceptsCardPayment(card, amount);
    if (!amountFits) {
      return unmatched('AMOUNT_MISMATCH', ref);
    }

    const booked = await this.prisma
      .$transaction(async (tx) => {
        // Claim the bank row first, so a concurrent linker cannot book it twice.
        const claimed = await tx.bankTransaction.updateMany({
          where: { id: transaction.id, matchStatus: 'UNMATCHED' },
          data: { matchStatus: 'AUTO_MATCHED', ogmCode },
        });
        if (claimed.count !== 1) throw new LinkConflictError();
        return recordChargeCardPayment(tx, card, {
          amount,
          bankDate: transaction.date,
          bankTransactionId: transaction.id,
          matchedByUserId,
        });
      })
      .catch((error: unknown): UnmatchedReason => {
        // Lost the bank row, or the card left REQUESTED before we locked it: the
        // transaction rolled back, so the row stays UNMATCHED for an admin.
        if (error instanceof ChargeCardNotPayableError) {
          if (error.status) card.status = error.status;
          return 'INELIGIBLE_STATUS';
        }
        if (error instanceof LinkConflictError) return 'CONFLICT';
        throw error;
      });
    if (typeof booked === 'string') {
      return unmatched(booked, ref);
    }

    // The CSV import reuses this object for later rows: a second transfer must see PAID.
    if (booked.paid) card.status = 'PAID';
    return {
      status: 'AUTO_MATCHED',
      linkedExisting: false,
      createdPayment: true,
      paymentId: booked.payment?.id,
      ...ref,
    };
  }

  private toCents(amount: number): number {
    return toCents(amount);
  }

  private dateDistance(left: Date, right: Date): number {
    return Math.abs(new Date(left).getTime() - new Date(right).getTime());
  }
}
