import { Logger } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SubscribeNewsletterDto } from './dto/subscribe-newsletter.dto';
import { readNewsletterConfig } from './newsletter.config';
import { NewsletterService } from './newsletter.service';

// No test talks to Brevo: every request goes to a jest mock.
const TEST_ENV = {
  NEWSLETTER_BREVO_API_KEY: 'test-key-not-real',
  NEWSLETTER_BREVO_LIST_ID: '9001',
  NEWSLETTER_BREVO_DOI_TEMPLATE_ID_NL: '11',
  NEWSLETTER_BREVO_DOI_TEMPLATE_ID_EN: '12',
  NEWSLETTER_BREVO_DOI_TEMPLATE_ID_FR: '13',
  NEWSLETTER_BREVO_DOI_TEMPLATE_ID_DE: '14',
  FRONTEND_URL: 'https://acc.opencoop.be',
};

const DTO: SubscribeNewsletterDto = {
  email: ' Ada@Example.com ',
  firstName: 'Ada',
  consent: true,
  locale: 'fr',
  source: 'website-gids',
};

function mockFetch(status: number) {
  return jest.fn(async () => new Response(status === 204 ? null : '{}', { status }));
}

describe('NewsletterService', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env, ...TEST_ENV };
  });
  afterAll(() => {
    process.env = env;
  });

  it('only calls the Brevo double opt-in endpoint, with list, language and source', async () => {
    const fetchMock = mockFetch(204);
    const service = new NewsletterService(fetchMock as unknown as typeof fetch);

    await expect(service.subscribe(DTO)).resolves.toEqual({ status: 'pending_confirmation' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    // Not POST /v3/contacts: that would put the contact on the list without the click.
    expect(url).toBe('https://api.brevo.com/v3/contacts/doubleOptinConfirmation');
    expect(JSON.parse(init.body as string)).toEqual({
      email: 'ada@example.com',
      attributes: { LANGUAGE: 'fr', SOURCE: 'website-gids', FIRSTNAME: 'Ada' },
      includeListIds: [9001],
      templateId: 13,
      redirectionUrl: 'https://acc.opencoop.be/fr/nieuwsbrief/bevestigd',
    });
    expect((init.headers as Record<string, string>)['api-key']).toBe('test-key-not-real');
  });

  it('leaves FIRSTNAME out when no first name is given', async () => {
    const fetchMock = mockFetch(201);
    await new NewsletterService(fetchMock as unknown as typeof fetch).subscribe({
      ...DTO,
      firstName: '  ',
      source: 'website-footer',
      locale: 'nl',
    });
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(body.attributes).toEqual({ LANGUAGE: 'nl', SOURCE: 'website-footer' });
  });

  it('reports enabled only when the configuration is complete', () => {
    expect(new NewsletterService(mockFetch(204) as unknown as typeof fetch).isEnabled()).toBe(true);
    delete process.env.NEWSLETTER_BREVO_DOI_TEMPLATE_ID_FR;
    expect(new NewsletterService(mockFetch(204) as unknown as typeof fetch).isEnabled()).toBe(false);
  });

  it('is disabled without a key and calls nothing', async () => {
    delete process.env.NEWSLETTER_BREVO_API_KEY;
    const fetchMock = mockFetch(204);
    await expect(
      new NewsletterService(fetchMock as unknown as typeof fetch).subscribe(DTO),
    ).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps a Brevo 400 to 400 and other errors to 502', async () => {
    await expect(
      new NewsletterService(mockFetch(400) as unknown as typeof fetch).subscribe(DTO),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      new NewsletterService(mockFetch(500) as unknown as typeof fetch).subscribe(DTO),
    ).rejects.toMatchObject({ status: 502 });
  });

  it('never logs the email address or the key', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await new NewsletterService(mockFetch(400) as unknown as typeof fetch)
      .subscribe(DTO)
      .catch(() => undefined);
    await new NewsletterService(
      jest.fn(async () => {
        throw new Error('network down for ada@example.com');
      }) as unknown as typeof fetch,
    )
      .subscribe(DTO)
      .catch(() => undefined);
    const logged = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
    expect(logged).not.toMatch(/ada@example\.com/i);
    expect(logged).not.toContain('test-key-not-real');
    warn.mockRestore();
    error.mockRestore();
  });
});

function without(env: Record<string, string>, key: string): Record<string, string> {
  const copy = { ...env };
  delete copy[key];
  return copy;
}

describe('readNewsletterConfig', () => {
  it('defaults to list 8 on opencoop.be', () => {
    const result = readNewsletterConfig({
      ...without(TEST_ENV, 'NEWSLETTER_BREVO_LIST_ID'),
      FRONTEND_URL: 'https://opencoop.be',
    });
    expect(result.ok && result.config.listId).toBe(8);
  });

  it('refuses the production list anywhere but opencoop.be', () => {
    const result = readNewsletterConfig({ ...TEST_ENV, NEWSLETTER_BREVO_LIST_ID: '8' });
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('production only') });
    expect(readNewsletterConfig(without(TEST_ENV, 'NEWSLETTER_BREVO_LIST_ID')).ok).toBe(false);
  });

  it('needs a template id for every language', () => {
    expect(readNewsletterConfig(without(TEST_ENV, 'NEWSLETTER_BREVO_DOI_TEMPLATE_ID_DE'))).toEqual({
      ok: false,
      reason: 'NEWSLETTER_BREVO_DOI_TEMPLATE_ID_DE is not set',
    });
  });
});

describe('SubscribeNewsletterDto', () => {
  const errorsFor = async (body: Record<string, unknown>) =>
    (await validate(plainToInstance(SubscribeNewsletterDto, body))).map((e) => e.property);

  it('requires the consent box to be ticked', async () => {
    expect(await errorsFor({ ...DTO, email: 'ada@example.com', consent: false })).toEqual([
      'consent',
    ]);
    expect(await errorsFor({ ...DTO, email: 'ada@example.com', consent: undefined })).toEqual([
      'consent',
    ]);
  });

  it('accepts only known languages and sources', async () => {
    expect(
      await errorsFor({ ...DTO, email: 'ada@example.com', locale: 'es', source: 'website-blog' }),
    ).toEqual(['locale', 'source']);
  });

  it('rejects an invalid email', async () => {
    expect(await errorsFor({ ...DTO, email: 'not-an-email' })).toEqual(['email']);
  });
});
