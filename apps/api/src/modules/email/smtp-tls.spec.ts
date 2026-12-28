import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import * as nodemailer from 'nodemailer';
import { EmailProcessor } from './email.processor';
import { EmailService } from './email.service';
import { smtpTlsOptions } from './smtp-tls';

// Real nodemailer, with createTransport observable.
jest.mock('nodemailer', () => {
  const actual = jest.requireActual('nodemailer');
  return { ...actual, createTransport: jest.fn(actual.createTransport) };
});

const createTransport = nodemailer.createTransport as unknown as jest.Mock;

describe('smtpTlsOptions', () => {
  it.each([25, 587, 2525])('requires STARTTLS on port %i', (port) => {
    expect(smtpTlsOptions(port)).toEqual({ secure: false, requireTLS: true });
  });

  it('keeps implicit TLS on port 465 without forcing STARTTLS', () => {
    expect(smtpTlsOptions(465)).toEqual({ secure: true, requireTLS: false });
  });
});

describe('SMTP transports', () => {
  const envKeys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const;
  const previous: Partial<Record<(typeof envKeys)[number], string | undefined>> = {};
  const mail = ['member@example.com', 'Hi', '<p>Hi</p>'] as const;

  beforeEach(() => {
    createTransport.mockClear();
    for (const key of envKeys) {
      previous[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });

  function usePlatform(host: string, port: number | null) {
    process.env.SMTP_HOST = host;
    if (port !== null) process.env.SMTP_PORT = String(port);
    process.env.SMTP_USER = 'mailer';
    process.env.SMTP_PASS = 'not-a-real-password';
  }

  const senders: Array<[string, (host: string, port: number | null) => Promise<unknown>]> = [
    [
      'platform SMTP in EmailProcessor',
      (host, port) => {
        usePlatform(host, port);
        return (new EmailProcessor({} as any) as any).sendViaPlatformSmtp('Coop', null, ...mail);
      },
    ],
    [
      'coop SMTP in EmailProcessor',
      (host, port) =>
        (new EmailProcessor({} as any) as any).sendViaSmtp(
          {
            smtpHost: host,
            smtpPort: port,
            smtpUser: 'mailer',
            smtpPass: 'not-a-real-password',
            smtpFrom: null,
            coopEmail: null,
            name: 'Coop',
          },
          ...mail,
        ),
    ],
    [
      'platform SMTP in EmailService',
      (host, port) => {
        usePlatform(host, port);
        const prisma = { emailLog: { create: jest.fn().mockResolvedValue({}) } };
        return new EmailService(prisma as any, {} as any).sendPlatformEmail({
          to: mail[0],
          subject: mail[1],
          html: mail[2],
        });
      },
    ],
  ];

  describe.each(senders)('%s', (_name, send) => {
    it.each([
      [587, 587, false, true],
      [null, 587, false, true],
      [465, 465, true, false],
    ])('port %p opens port %i with secure %p, requireTLS %p', async (port, used, secure, req) => {
      createTransport.mockReturnValueOnce({ sendMail: jest.fn().mockResolvedValue({}) });

      await send('smtp.example.com', port);

      expect(createTransport).toHaveBeenCalledWith(
        expect.objectContaining({ port: used, secure, requireTLS: req }),
      );
    });

    it('fails when STARTTLS is stripped, before login or mail is sent', async () => {
      const { server, port, commands } = await startPlaintextSmtp();
      try {
        await expect(send('127.0.0.1', port)).rejects.toThrow(/STARTTLS/i);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }

      expect(commands).toContain('EHLO');
      expect(commands).not.toContain('AUTH');
      expect(commands).not.toContain('MAIL');
    });
  });

  it.each(['Coop @ Home', 'Zon "Kracht', 'Coop (BE'])(
    'keeps the From of coop name %p valid for nodemailer',
    async (name) => {
      const json = nodemailer.createTransport({ jsonTransport: true });
      const sendMail = jest.spyOn(json, 'sendMail');
      createTransport.mockReturnValue(json);
      const processor = new EmailProcessor({} as any) as any;

      try {
        process.env.SMTP_HOST = 'smtp.example.com';
        await processor.sendViaPlatformSmtp(name, null, ...mail);
        await processor.sendViaSmtp({ smtpHost: 'smtp.example.com', name }, ...mail);
      } finally {
        createTransport.mockImplementation(jest.requireActual('nodemailer').createTransport);
      }

      const infos = await Promise.all(sendMail.mock.results.map((result) => result.value));
      expect(infos.map((info) => info.envelope.from)).toEqual([
        'noreply@mail.opencoop.be',
        'noreply@opencoop.be',
      ]);
    },
  );
});

/** An SMTP server that offers login but no STARTTLS, as a stripping attacker shows it. */
async function startPlaintextSmtp(): Promise<{ server: Server; port: number; commands: string[] }> {
  const commands: string[] = [];
  const server = createServer((socket: Socket) => {
    socket.on('error', () => undefined);
    socket.write('220 test ESMTP\r\n');
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        const command = line.split(' ')[0].toUpperCase();
        commands.push(command);
        if (command === 'EHLO') socket.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (command === 'AUTH') socket.write('235 ok\r\n');
        else if (command === 'DATA') socket.write('354 go\r\n');
        else if (command === 'STARTTLS') socket.write('502 not implemented\r\n');
        else if (command === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: (server.address() as AddressInfo).port, commands };
}
