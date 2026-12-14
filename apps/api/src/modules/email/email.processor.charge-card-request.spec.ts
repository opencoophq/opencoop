import { EmailProcessor } from './email.processor';

describe('EmailProcessor: charge card request notice', () => {
  function setup(coop: Record<string, unknown>) {
    const prisma = {
      coop: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'coop-1',
          name: 'Zonnecoop <Test>',
          emailEnabled: true,
          coopEmail: 'info@example.com',
          subscription: null,
          ...coop,
        }),
      },
      emailLog: { update: jest.fn().mockResolvedValue({}) },
    };
    const processor = new EmailProcessor(prisma as any);
    const platform = jest
      .spyOn(processor as any, 'sendViaPlatformSmtp')
      .mockResolvedValue(undefined);
    const graph = jest.spyOn(processor as any, 'sendViaGraph').mockResolvedValue(undefined);
    const smtp = jest.spyOn(processor as any, 'sendViaSmtp').mockResolvedValue(undefined);
    return { prisma, processor, platform, graph, smtp };
  }

  const job = {
    data: {
      emailLogId: 'log-1',
      coopId: 'coop-1',
      to: 'meldingen@example.com',
      subject: 'Nieuwe laadpasaanvraag bij Zonnecoop <Test>',
      templateKey: 'charge-card-request-notice',
      templateData: {
        coopName: 'stale name',
        cardLabel: 'Auto werk',
        requestedAt: '2026-12-14T10:05:00.000Z',
        dashboardUrl: 'https://opencoop.test/nl/dashboard/admin/charge-cards',
        logoUrl: null,
      },
    },
  } as any;

  it.each([
    ['platform', { emailProvider: null }],
    ['graph', { emailProvider: 'graph', graphClientId: 'x' }],
    ['smtp', { emailProvider: 'smtp', smtpHost: 'smtp.example.com' }],
  ])(
    'always sends through the platform sender (coop provider %s), with HTML and plain text',
    async (_, coop) => {
      const { prisma, processor, platform, graph, smtp } = setup(coop);
      await processor.handleSend(job);

      expect(graph).not.toHaveBeenCalled();
      expect(smtp).not.toHaveBeenCalled();
      expect(platform).toHaveBeenCalledTimes(1);
      const [coopName, replyTo, to, subject, html, , text] = platform.mock.calls[0] as string[];
      expect(coopName).toBe('Zonnecoop <Test>');
      expect(replyTo).toBe('info@example.com');
      expect(to).toBe('meldingen@example.com');
      expect(subject).toBe('Nieuwe laadpasaanvraag bij Zonnecoop <Test>');
      // Live coop name, escaped; the full document, not the generic wrapper.
      expect(html).toContain('bij Zonnecoop &lt;Test&gt;.');
      expect(html).not.toContain('stale name');
      expect(html).not.toContain('This email was sent by');
      expect(text).toContain(
        'Aanvraag bekijken: https://opencoop.test/nl/dashboard/admin/charge-cards',
      );
      expect(prisma.emailLog.update).toHaveBeenCalledWith({
        where: { id: 'log-1' },
        data: { status: 'SENT', sentAt: expect.any(Date) },
      });
    },
  );

  it('sends nothing when the coop has email switched off', async () => {
    const { prisma, processor, platform } = setup({ emailEnabled: false });
    await processor.handleSend(job);
    expect(platform).not.toHaveBeenCalled();
    expect(prisma.emailLog.update).toHaveBeenCalledWith({
      where: { id: 'log-1' },
      data: { status: 'FAILED', errorMessage: 'Email disabled for this cooperative' },
    });
  });
});
