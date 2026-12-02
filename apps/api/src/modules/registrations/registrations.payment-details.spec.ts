// documents.service imports @react-pdf/renderer (ESM only); mock it before the service loads.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { NotFoundException } from '@nestjs/common';
import { RegistrationsService } from './registrations.service';
import { AppUrlService } from '../../common/urls/app-url.service';

/** GET registrations/:id/payment-details and canViewPII. */
describe('RegistrationsService.getPaymentDetails and canViewPII', () => {
  const shareholder = {
    id: 'shareholder-ada-1234',
    memberNumber: 7,
    type: 'INDIVIDUAL',
    firstName: 'Ada',
    lastName: 'Lovelace',
    companyName: null,
    bankIban: 'BE68539007547034',
    bankBic: 'GEBABEBB',
  };

  function build(type: 'BUY' | 'SELL') {
    const prisma = {
      registration: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'reg-1',
          type,
          totalAmount: 30,
          ogmCode: '+++090/0000/00101+++',
          quantity: 3,
          shareholder,
          shareClass: {},
          payments: [],
        }),
      },
      coop: {
        findUnique: jest.fn().mockResolvedValue({
          name: 'Zonnecoop',
          bankIban: 'BE71096123456769',
          bankBic: 'GKCCBEBB',
        }),
      },
    };
    const service = new RegistrationsService(
      prisma as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      new AppUrlService(),
    );
    return { service, prisma };
  }

  it('keeps the coop name and IBAN on a purchase and hides only the member name', async () => {
    const { service } = build('BUY');
    const details = await service.getPaymentDetails('reg-1', 'coop-1', false);
    expect(details).toMatchObject({
      direction: 'incoming',
      beneficiaryName: 'Zonnecoop',
      iban: 'BE71096123456769',
      bic: 'GKCCBEBB',
      shareholderName: 'Aandeelhouder #7',
      bankDetailsHidden: false,
      amount: 30,
      ogmCode: '+++090/0000/00101+++',
    });
  });

  it('leaves out the member IBAN and name on a refund without canViewPII', async () => {
    const { service } = build('SELL');
    const details = await service.getPaymentDetails('reg-1', 'coop-1', false);
    expect(details).toMatchObject({
      direction: 'outgoing',
      beneficiaryName: 'Aandeelhouder #7',
      iban: '',
      bic: '',
      shareholderName: 'Aandeelhouder #7',
      bankDetailsHidden: true,
      amount: 30,
    });
    expect(JSON.stringify(details)).not.toMatch(/Ada|Lovelace|BE68|GEBA/);
  });

  it('returns the member IBAN and name on a refund with canViewPII', async () => {
    const { service } = build('SELL');
    const details = await service.getPaymentDetails('reg-1', 'coop-1', true);
    expect(details).toMatchObject({
      beneficiaryName: 'Ada Lovelace',
      iban: 'BE68539007547034',
      bic: 'GEBABEBB',
      shareholderName: 'Ada Lovelace',
      bankDetailsHidden: false,
    });
  });

  it('looks the registration up within the coop and 404s for another coop', async () => {
    const { service, prisma } = build('BUY');
    prisma.registration.findFirst.mockResolvedValue(null);
    await expect(service.getPaymentDetails('reg-of-coop-2', 'coop-1', true)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.registration.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'reg-of-coop-2', coopId: 'coop-1' } }),
    );
  });
});
