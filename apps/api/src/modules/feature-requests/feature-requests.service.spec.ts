import { FeatureRequestsService } from './feature-requests.service';

describe('FeatureRequestsService', () => {
  const prisma = { featureRequest: { create: jest.fn(), update: jest.fn() } };
  const emailService = { sendPlatformEmail: jest.fn() };
  let service: FeatureRequestsService;
  const originalToken = process.env.GITHUB_TOKEN;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.GITHUB_TOKEN;
    prisma.featureRequest.create.mockResolvedValue({ id: 'fr1' });
    emailService.sendPlatformEmail.mockResolvedValue(undefined);
    service = new FeatureRequestsService(prisma as any, emailService as any);
  });

  afterAll(() => {
    if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalToken;
  });

  it.each([undefined, '', '../bad', 'org/inbox'])(
    'prevents unverified writes for %s',
    async (repo) => {
      const old = process.env.MCP_FEEDBACK_GITHUB_REPO;
      const spy = jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(
          new Response(JSON.stringify({ private: false, visibility: 'public', full_name: repo })),
        );
      try {
        if (repo === undefined) delete process.env.MCP_FEEDBACK_GITHUB_REPO;
        else process.env.MCP_FEEDBACK_GITHUB_REPO = repo;
        process.env.GITHUB_TOKEN = 'test-only';
        await service.create({
          name: 'Test',
          email: 'test@example.invalid',
          title: 't',
          description: 'd',
        });
        await new Promise((resolve) => setImmediate(resolve));
        expect(spy).toHaveBeenCalledTimes(repo === 'org/inbox' ? 1 : 0);
        expect(spy.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
        expect(prisma.featureRequest.update).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
        if (old === undefined) delete process.env.MCP_FEEDBACK_GITHUB_REPO;
        else process.env.MCP_FEEDBACK_GITHUB_REPO = old;
      }
    },
  );

  it('sends only to the checked private target without contact fields', async () => {
    const old = process.env.MCP_FEEDBACK_GITHUB_REPO;
    process.env.MCP_FEEDBACK_GITHUB_REPO = 'org/inbox';
    process.env.GITHUB_TOKEN = 'test-only';
    const spy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ private: true, visibility: 'private', full_name: 'org/inbox' }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ number: 1, html_url: 'https://github.com/org/inbox/issues/1' }),
          { status: 201 },
        ),
      );
    try {
      await service.create({
        name: 'Fixture',
        email: 'test@example.invalid',
        title: 'Report from FIXTURE',
        description: 'Fixture test@example.invalid',
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy.mock.calls[0][0]).toBe('https://api.github.com/repos/org/inbox');
      const [url, init] = spy.mock.calls[1];
      expect(url).toBe('https://api.github.com/repos/org/inbox/issues');
      expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
      expect(String(init?.body)).not.toMatch(/fixture|example.invalid/i);
      expect(prisma.featureRequest.update).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      if (old === undefined) delete process.env.MCP_FEEDBACK_GITHUB_REPO;
      else process.env.MCP_FEEDBACK_GITHUB_REPO = old;
    }
  });

  it('escapes the title in the HTML thank-you mail', async () => {
    await service.create({
      name: 'Jane',
      email: 'Jane@Example.com',
      title: '<img src=x onerror=alert(1)> & "more"',
      description: 'd',
      locale: 'en',
    });

    const thanks = emailService.sendPlatformEmail.mock.calls
      .map(([options]) => options)
      .find((options) => options.templateKey === 'feature-request-thanks');
    expect(thanks.to).toBe('Jane@Example.com');
    expect(thanks.html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;more&quot;');
    expect(thanks.html).not.toContain('<img');
  });

  it('keeps the team notification as plain text', async () => {
    await service.create({
      name: 'Jane',
      email: 'j@example.com',
      title: 'A & B',
      description: 'd',
    });

    const notice = emailService.sendPlatformEmail.mock.calls
      .map(([options]) => options)
      .find((options) => options.templateKey === 'feature-request-notification');
    expect(notice.html).toBeUndefined();
    expect(notice.text).toContain('Title: A & B');
  });
});
