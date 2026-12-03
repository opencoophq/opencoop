const sendMail = jest.fn().mockResolvedValue({});
const graphPost = jest.fn().mockResolvedValue({});
const graphApi = jest.fn(() => ({ post: graphPost }));

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail })),
}));

jest.mock('@azure/identity', () => ({
  ClientSecretCredential: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@microsoft/microsoft-graph-client', () => ({
  Client: { initWithMiddleware: jest.fn(() => ({ api: graphApi })) },
}));

jest.mock('@microsoft/microsoft-graph-client/authProviders/azureTokenCredentials', () => ({
  TokenCredentialAuthenticationProvider: jest.fn(),
}));

jest.mock('../../common/crypto/stored-secret', () => ({
  decryptStoredSecret: (value: string) => value,
}));

import { EmailProcessor } from './email.processor';

/**
 * AP-01: coop mail through the platform relay uses the platform mailbox with
 * the coop's name. A coop's own SMTP or Microsoft Graph sender is unchanged.
 */
describe('EmailProcessor sender per provider', () => {
  const envKeys = ['SMTP_HOST', 'SMTP_FROM', 'SMTP_REPLY_TO'] as const;
  const previous: Partial<Record<(typeof envKeys)[number], string | undefined>> = {};

  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of envKeys) previous[key] = process.env[key];
    process.env.SMTP_HOST = 'smtp.test.invalid';
    delete process.env.SMTP_FROM;
    delete process.env.SMTP_REPLY_TO;
  });

  afterEach(() => {
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });

  function send(coop: Record<string, unknown>) {
    const prisma = {
      coop: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'coop-1',
          name: 'Bronsgroen',
          emailEnabled: true,
          emailProvider: null,
          coopEmail: 'info@bronsgroen.be',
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
        templateKey: 'share-purchase',
        templateData: {
          shareholderName: 'Jan Peeters',
          shareClassName: 'A',
          quantity: 1,
          totalAmount: 25,
          language: 'nl',
        },
      },
    } as any);
  }

  it('sends platform-relay coop mail from noreply@mail.opencoop.be with the coop name', async () => {
    await send({});

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Bronsgroen <noreply@mail.opencoop.be>',
        replyTo: 'info@bronsgroen.be',
      }),
    );
  });

  it('does not add the platform Reply-To to coop mail without a coop email', async () => {
    process.env.SMTP_REPLY_TO = 'support@opencoop.be';
    await send({ coopEmail: null });

    const mail = sendMail.mock.calls[0][0];
    expect(mail.from).toBe('Bronsgroen <noreply@mail.opencoop.be>');
    expect(mail.replyTo).toBeUndefined();
  });

  it('still takes the address from an explicit SMTP_FROM', async () => {
    process.env.SMTP_FROM = 'OpenCoop <noreply@opencoop.be>';
    await send({});

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'Bronsgroen <noreply@opencoop.be>' }),
    );
  });

  it('keeps a coop SMTP sender unchanged', async () => {
    process.env.SMTP_FROM = 'OpenCoop <noreply@mail.opencoop.be>';
    await send({
      emailProvider: 'smtp',
      smtpHost: 'smtp.bronsgroen.be',
      smtpPort: 587,
      smtpUser: null,
      smtpPass: null,
      smtpFrom: 'Bronsgroen <leden@bronsgroen.be>',
    });

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Bronsgroen <leden@bronsgroen.be>',
        replyTo: 'info@bronsgroen.be',
      }),
    );
  });

  it('keeps the coop SMTP fallback From when smtpFrom is empty', async () => {
    await send({
      emailProvider: 'smtp',
      smtpHost: 'smtp.bronsgroen.be',
      smtpPort: 587,
      smtpUser: null,
      smtpPass: null,
      smtpFrom: null,
    });

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'Bronsgroen <noreply@opencoop.be>' }),
    );
  });

  it('keeps a coop Microsoft Graph sender unchanged', async () => {
    await send({
      emailProvider: 'graph',
      graphClientId: 'client',
      graphClientSecret: 'secret',
      graphTenantId: 'tenant',
      graphFromEmail: 'leden@bronsgroen.be',
    });

    expect(sendMail).not.toHaveBeenCalled();
    expect(graphApi).toHaveBeenCalledWith('/users/leden@bronsgroen.be/sendMail');
    const message = graphPost.mock.calls[0][0].message;
    expect(message.replyTo).toEqual([{ emailAddress: { address: 'info@bronsgroen.be' } }]);
  });
});
