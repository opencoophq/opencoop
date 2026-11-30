import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RegistrationsService } from '../registrations/registrations.service';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { ShareholderStatusService } from '../shareholder-status/shareholder-status.service';
import { RegisterSyncService } from '../register/register-sync.service';
import { computeTotalPaid } from '@opencoop/shared';

@Injectable()
export class PaymentsService {
  constructor(
    private prisma: PrismaService,
    private registrationsService: RegistrationsService,
    private adminNotificationsService: AdminNotificationsService,
    private shareholderStatus: ShareholderStatusService,
    private registerSync: RegisterSyncService,
  ) {}

  /**
   * Books a payment on a registration and updates its status. By default it then
   * runs the register live hook for the registration's member. A bulk path (bank
   * import, re-match, Ponto) passes deferRegisterSync and syncs all its members once
   * after its loop (docs/register/formal-register.md, "Bulk paths").
   */
  async addPayment(
    data: {
      registrationId: string;
      coopId: string;
      amount: number;
      bankDate: Date;
      bankTransactionId?: string;
      matchedByUserId?: string;
    },
    opts: { deferRegisterSync?: boolean } = {},
  ) {
    const registration = await this.prisma.registration.findUnique({
      where: { id: data.registrationId },
      include: { payments: true },
    });

    if (!registration || registration.coopId !== data.coopId) {
      // C4-style: do not confirm a foreign registration exists
      throw new NotFoundException('Registration not found');
    }

    // I6: Only allow payments on PENDING_PAYMENT or ACTIVE registrations
    if (!['PENDING_PAYMENT', 'ACTIVE'].includes(registration.status)) {
      throw new BadRequestException(
        `Cannot add payment to registration with status ${registration.status}`,
      );
    }

    const payment = await this.prisma.payment.create({
      data: {
        registrationId: data.registrationId,
        coopId: data.coopId,
        amount: data.amount,
        bankDate: data.bankDate,
        bankTransactionId: data.bankTransactionId || null,
        matchedByUserId: data.matchedByUserId || null,
        matchedAt: new Date(),
      },
    });

    // Notify coop admins of payment received
    const reg = await this.prisma.registration.findUnique({
      where: { id: data.registrationId },
      include: { shareholder: { select: { firstName: true, lastName: true, companyName: true } } },
    });
    if (reg) {
      const sh = reg.shareholder;
      const shareholderName =
        sh.companyName || [sh.firstName, sh.lastName].filter(Boolean).join(' ');
      this.adminNotificationsService
        .notifyAdminsOnEvent(data.coopId, 'payment_received', {
          shareholderName,
          paymentAmount: data.amount,
        })
        .catch(() => {});
    }

    // Update registration status based on cumulative payments
    const totalPaid = computeTotalPaid([...registration.payments, { amount: data.amount }]);
    const totalAmount = Number(registration.totalAmount);

    if (totalPaid >= totalAmount) {
      await this.prisma.registration.update({
        where: { id: data.registrationId },
        data: { status: 'COMPLETED' },
      });

      // Generate gift code if applicable
      await this.registrationsService.onRegistrationCompleted(data.registrationId);
    } else if (registration.status === 'PENDING_PAYMENT') {
      // First payment received — mark as ACTIVE (payments in progress)
      await this.prisma.registration.update({
        where: { id: data.registrationId },
        data: { status: 'ACTIVE' },
      });
      await this.shareholderStatus.recompute(registration.shareholderId);
    }

    // Every payment changes the register (PAYMENT entry, and ISSUE on the first one).
    if (!opts.deferRegisterSync) {
      await this.registerSync.syncAfterOperation(data.coopId, [registration.shareholderId]);
    }

    return payment;
  }

  async findUnlinkedByCoopId(coopId: string, search?: string, amount?: string) {
    const parsedAmount = amount === undefined || amount === '' ? undefined : Number(amount);
    if (parsedAmount !== undefined && !Number.isFinite(parsedAmount)) {
      throw new BadRequestException('Amount must be a valid number');
    }

    const shareholderSearch = search?.trim();
    return this.prisma.payment.findMany({
      where: {
        coopId,
        bankTransactionId: null,
        // Charge-card payments are never offered for linking; the dialog reads payment.registration.
        registrationId: { not: null },
        ...(parsedAmount === undefined ? {} : { amount: parsedAmount.toFixed(2) }),
        ...(shareholderSearch
          ? {
              registration: {
                shareholder: {
                  OR: [
                    { firstName: { contains: shareholderSearch, mode: 'insensitive' } },
                    { lastName: { contains: shareholderSearch, mode: 'insensitive' } },
                    { companyName: { contains: shareholderSearch, mode: 'insensitive' } },
                  ],
                },
              },
            }
          : {}),
      },
      include: {
        registration: {
          select: {
            ogmCode: true,
            totalAmount: true,
            status: true,
            shareholder: {
              select: {
                id: true,
                memberNumber: true,
                firstName: true,
                lastName: true,
                companyName: true,
              },
            },
          },
        },
      },
      orderBy: { bankDate: 'desc' },
      take: 100,
    });
  }
}
