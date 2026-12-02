const sendMail = jest.fn().mockResolvedValue({});
const graphPost = jest.fn().mockResolvedValue({});

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail })),
}));

// Real PNG encoding takes seconds inside Jest's VM sandbox; this spec tests the
// wiring, so a fake PNG is enough. epc-qr-attachment.spec.ts covers real output.
jest.mock('qrcode', () => ({
  toBuffer: jest.fn().mockResolvedValue(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
}));

jest.mock('@azure/identity', () => ({
  ClientSecretCredential: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@microsoft/microsoft-graph-client', () => ({
  Client: {
    initWithMiddleware: jest.fn(() => ({
      api: jest.fn(() => ({ post: graphPost })),
    })),
  },
}));

jest.mock('@microsoft/microsoft-graph-client/authProviders/azureTokenCredentials', () => ({
  TokenCredentialAuthenticationProvider: jest.fn(),
}));

import { Logger } from '@nestjs/common';
import * as QRCode from 'qrcode';
import { EmailProcessor } from './email.processor';
import { EPC_QR_CID } from './epc-qr-attachment';

describe('EmailProcessor share-purchase EPC-QR inline image', () => {
  const originalSmtpHost = process.env.SMTP_HOST;

  beforeAll(() => {
    process.env.SMTP_HOST = 'smtp.test.invalid';
  });

  afterAll(() => {
    if (originalSmtpHost === undefined) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = originalSmtpHost;
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const purchase = {
    shareholderName: 'Jan Peeters',
    shareClassName: 'Aandeel A',
    quantity: 3,
    totalAmount: 75,
    bankIban: 'BE68 5390 0754 7034',
    bankBic: 'GKCCBEBB',
    ogmCode: '+++123/4567/89012+++',
    language: 'nl',
  };

  function send(
    templateData: Record<string, unknown>,
    coop: Record<string, unknown> = {},
    templateKey = 'share-purchase',
  ) {
    const prisma = {
      coop: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'coop-1',
          name: 'Coop',
          emailEnabled: true,
          emailProvider: null,
          coopEmail: null,
          ...coop,
        }),
      },
      emailLog: { update: jest.fn().mockResolvedValue({}) },
    };
    return new EmailProcessor(prisma as any).handleSend({
      data: {
        emailLogId: 'log-1',
        coopId: 'coop-1',
        to: 'member@example.com',
        subject: 'Hi',
        templateKey,
        templateData,
      },
    } as any);
  }

  it('sends the QR as a cid inline attachment via nodemailer and references it in the html', async () => {
    await send(purchase);

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.attachments).toHaveLength(1);
    const [att] = mail.attachments;
    expect(att.cid).toBe(EPC_QR_CID);
    expect(att.filename).toBe('epc-qr.png');
    expect(att.contentType).toBe('image/png');
    expect(Buffer.isBuffer(att.content)).toBe(true);
    expect(QRCode.toBuffer).toHaveBeenCalledWith(
      expect.stringContaining('BE68539007547034\nEUR75.00\n\n+++123/4567/89012+++'),
      expect.objectContaining({ type: 'png', errorCorrectionLevel: 'M' }),
    );
    expect(mail.html).toContain(`src="cid:${EPC_QR_CID}"`);
  });

  it('sends no attachment and no img when the coop has no IBAN', async () => {
    await send({ ...purchase, bankIban: undefined });

    const mail = sendMail.mock.calls[0][0];
    expect(mail.attachments).toBeUndefined();
    expect(mail.html).not.toContain('cid:');
  });

  it('still sends the email without an img when QR generation fails, and logs no payment data', async () => {
    (QRCode.toBuffer as jest.Mock).mockRejectedValueOnce(new TypeError('boom BE68539007547034'));
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    try {
      await send(purchase);

      expect(sendMail).toHaveBeenCalledTimes(1);
      const mail = sendMail.mock.calls[0][0];
      expect(mail.attachments).toBeUndefined();
      expect(mail.html).not.toContain('<img');
      expect(mail.html).not.toContain('cid:');
      // The payment details still go out as text.
      expect(mail.html).toContain('BE68 5390 0754 7034');
      expect(mail.html).toContain('+++123/4567/89012+++');

      const logged = [...warn.mock.calls, ...error.mock.calls, ...log.mock.calls]
        .flat()
        .map(String)
        .join('\n');
      expect(logged).toContain('EPC-QR generation failed');
      expect(logged).toContain('TypeError');
      for (const secret of [
        'BE68539007547034',
        'BE68 5390 0754 7034',
        '5390',
        '+++123/4567/89012+++',
        'boom',
      ]) {
        expect(logged).not.toContain(secret);
      }
    } finally {
      warn.mockRestore();
      error.mockRestore();
      log.mockRestore();
    }
  });

  it('does not add a QR to other templates', async () => {
    await send(
      { shareholderName: 'Jan', amount: 75, bankIban: 'BE68539007547034', language: 'nl' },
      {},
      'payment-confirmed',
    );

    expect(sendMail.mock.calls[0][0].attachments).toBeUndefined();
  });

  it('sends the QR as an inline Graph fileAttachment', async () => {
    await send(purchase, {
      emailProvider: 'graph',
      graphClientId: 'client',
      graphClientSecret: 'legacy-secret',
      graphTenantId: 'tenant',
      graphFromEmail: 'coop@example.com',
    });

    expect(graphPost).toHaveBeenCalledTimes(1);
    const { message } = graphPost.mock.calls[0][0];
    expect(message.attachments).toEqual([
      expect.objectContaining({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: 'epc-qr.png',
        contentType: 'image/png',
        isInline: true,
        contentId: EPC_QR_CID,
        contentBytes: expect.any(String),
      }),
    ]);
    expect(message.body.content).toContain(`src="cid:${EPC_QR_CID}"`);
  });
});
