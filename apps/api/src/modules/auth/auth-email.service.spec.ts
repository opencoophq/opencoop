import { AuthEmailService } from './auth-email.service';
import { AppUrlService } from '../../common/urls/app-url.service';

describe('AuthEmailService.sendVerificationEmail', () => {
  const OLD = process.env.FRONTEND_URL;
  afterEach(() => {
    if (OLD === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = OLD;
  });

  function build() {
    const emailService = { sendPlatformEmail: jest.fn().mockResolvedValue(undefined) };
    const service = new AuthEmailService(emailService as never, new AppUrlService());
    return { service, emailService };
  }

  it('links to FRONTEND_URL/verify-email?token=<token>', async () => {
    process.env.FRONTEND_URL = 'https://opencoop.be';
    const { service, emailService } = build();

    await service.sendVerificationEmail('jan@x.com', 'tok123', 'en');

    const mail = emailService.sendPlatformEmail.mock.calls[0][0];
    expect(mail.to).toBe('jan@x.com');
    expect(mail.html).toContain('<a href="https://opencoop.be/verify-email?token=tok123"');
  });

  it('falls back to http://localhost:3002 when FRONTEND_URL is unset', async () => {
    delete process.env.FRONTEND_URL;
    const { service, emailService } = build();

    await service.sendVerificationEmail('jan@x.com', 'tok123');

    const mail = emailService.sendPlatformEmail.mock.calls[0][0];
    expect(mail.html).toContain('<a href="http://localhost:3002/verify-email?token=tok123"');
  });
});
