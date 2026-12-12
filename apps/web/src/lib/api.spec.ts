import { api, captureFreshSessionToken, captureSessionToken } from './api';
import { saveSession, switchSession } from './sessions';

// A pending write confirmed by account A and flushed while the browser switches to account B
// must stay A's: sent with A's token, and its response must not refresh, rotate or clear B.

const fetchMock = jest.fn();

// jsdom has no fetch Response; api() only uses these members.
function reply(body: string, status: number, headers: Record<string, string> = {}) {
  const res = {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => body,
    json: async () => JSON.parse(body),
    clone: () => res,
  };
  return res;
}

const login = (name: string, accessToken: string, refreshToken: string) =>
  saveSession({ accessToken, refreshToken, user: { id: name, email: `${name}@example.test` } });

let A = '';
let B = '';

const saved = (id: string) =>
  (
    JSON.parse(localStorage.getItem('savedSessions') ?? '[]') as Array<Record<string, unknown>>
  ).find((session) => session.id === id);

const authOf = (call: unknown[]) =>
  ((call[1] as RequestInit).headers as Record<string, string>).Authorization;

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  A = login('a', 'access-a', 'refresh-a');
  B = login('b', 'access-b', 'refresh-b');
  switchSession(A);
});

describe('captureSessionToken', () => {
  it("keeps A's token after a switch to B, and reports A as no longer active", () => {
    const session = captureSessionToken()!;
    expect(session.token()).toBe('access-a');
    switchSession(B);
    expect(session.token()).toBe('access-a');
    expect(session.isActive()).toBe(false);
  });

  it("follows A's refreshed token while A is still the active session", () => {
    const session = captureSessionToken()!;
    localStorage.setItem('accessToken', 'access-a2');
    expect(session.token()).toBe('access-a2');
    expect(session.isActive()).toBe(true);
  });

  it('is null without a session', () => {
    localStorage.clear();
    expect(captureSessionToken()).toBeNull();
  });
});

describe('api with pinnedAccessToken', () => {
  it("a 401 for A's write after switching to B: no refresh or retry, B untouched", async () => {
    const session = captureSessionToken()!;
    switchSession(B);
    fetchMock.mockResolvedValue(reply('{"message":"Unauthorized"}', 401));

    await expect(
      api('/admin/coops/c1/bank-transactions/t1/match', {
        method: 'POST',
        body: { paymentId: 'p1' },
        pinnedAccessToken: session.token(),
      }),
    ).rejects.toMatchObject({ status: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(authOf(fetchMock.mock.calls[0])).toBe('Bearer access-a');
    expect(fetchMock.mock.calls[0][0]).not.toContain('/auth/refresh');
    expect(localStorage.getItem('accessToken')).toBe('access-b');
    expect(localStorage.getItem('refreshToken')).toBe('refresh-b');
    expect(localStorage.getItem('activeSessionId')).toBe(B);
  });

  it('does not ask for rotation, and a rotated token in the response is not stored into B', async () => {
    const session = captureSessionToken()!;
    switchSession(B);
    fetchMock.mockResolvedValue(reply('{"success":true}', 200, { 'x-session-token': 'rotated-a' }));

    await api('/admin/coops/c1/bank-transactions/t1/match', {
      method: 'POST',
      body: { paymentId: 'p1' },
      pinnedAccessToken: session.token(),
    });

    const headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers['X-Session-Rotation']).toBeUndefined();
    expect(localStorage.getItem('refreshToken')).toBe('refresh-b');
  });

  it('an unpinned request still uses the active session (B) as before', async () => {
    switchSession(B);
    fetchMock.mockResolvedValue(reply('[]', 200));
    await api('/admin/coops/c1/bank-transactions');
    expect(authOf(fetchMock.mock.calls[0])).toBe('Bearer access-b');
  });
});

// An access token that expires `inMs` from now (only the payload matters to the client).
const jwt = (inMs: number, tag: string) => {
  const payload = Buffer.from(
    JSON.stringify({ sub: tag, exp: Math.floor((Date.now() + inMs) / 1000) }),
  ).toString('base64url');
  return `h.${payload}.s`;
};

describe('captureFreshSessionToken', () => {
  it('uses a token that stays valid long enough without refreshing', async () => {
    const valid = jwt(10 * 60_000, 'a');
    localStorage.setItem('accessToken', valid);
    const session = await captureFreshSessionToken(60_000);
    expect(session!.token()).toBe(valid);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refreshes an expired token first and binds the write to the fresh one', async () => {
    localStorage.setItem('accessToken', jwt(-60_000, 'a-expired'));
    const fresh = jwt(15 * 60_000, 'a-fresh');
    fetchMock.mockResolvedValue(
      reply(JSON.stringify({ accessToken: fresh, refreshToken: 'refresh-a2' }), 200),
    );

    const session = await captureFreshSessionToken(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/auth/refresh');
    expect(session!.token()).toBe(fresh);
    // A switch to B afterwards still sends A's fresh token, never the expired one.
    switchSession(B);
    expect(session!.token()).toBe(fresh);
  });

  it('refreshes a token that would expire inside the window', async () => {
    localStorage.setItem('accessToken', jwt(5_000, 'a-soon'));
    fetchMock.mockResolvedValue(
      reply(JSON.stringify({ accessToken: jwt(15 * 60_000, 'a2'), refreshToken: 'r2' }), 200),
    );
    expect(await captureFreshSessionToken(60_000)).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives no session when the refresh fails, so no match is shown as done', async () => {
    const expired = jwt(-60_000, 'a-expired');
    localStorage.setItem('accessToken', expired);
    fetchMock.mockResolvedValue(reply('{"message":"Unauthorized"}', 401));
    expect(await captureFreshSessionToken(60_000)).toBeNull();
    expect(localStorage.getItem('accessToken')).toBe(expired);
  });

  it("an account switch during A's refresh: no session, and B's credentials stay B's", async () => {
    localStorage.setItem('accessToken', jwt(-60_000, 'a-expired'));
    const freshA = jwt(15 * 60_000, 'a-fresh');
    const savedB = saved(B);
    fetchMock.mockImplementation(async () => {
      switchSession(B);
      return reply(JSON.stringify({ accessToken: freshA, refreshToken: 'refresh-a2' }), 200);
    });

    expect(await captureFreshSessionToken(60_000)).toBeNull();

    // B: active keys and saved entry unchanged.
    expect(localStorage.getItem('activeSessionId')).toBe(B);
    expect(localStorage.getItem('accessToken')).toBe('access-b');
    expect(localStorage.getItem('refreshToken')).toBe('refresh-b');
    expect(saved(B)).toEqual(savedB);
    // A keeps its rotated tokens in its own saved entry, so A stays usable.
    expect(saved(A)).toMatchObject({ accessToken: freshA, refreshToken: 'refresh-a2' });
  });
});

describe('unpinned requests across an account switch', () => {
  it('a 401 for a request sent as A, answered after the switch to B: B is not refreshed or cleared', async () => {
    let answer!: (value: unknown) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const request = api('/admin/coops/c1/bank-transactions');
    switchSession(B);
    answer(reply('{"message":"Unauthorized"}', 401));

    await expect(request).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('activeSessionId')).toBe(B);
    expect(localStorage.getItem('accessToken')).toBe('access-b');
    expect(saved(B)).toMatchObject({ accessToken: 'access-b', refreshToken: 'refresh-b' });
  });

  it("a rotated token for A's request answered after the switch goes to A's saved entry", async () => {
    let answer!: (value: unknown) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const request = api('/admin/coops/c1/bank-transactions');
    switchSession(B);
    answer(reply('[]', 200, { 'x-session-token': 'refresh-a-rotated' }));
    await request;

    expect(localStorage.getItem('refreshToken')).toBe('refresh-b');
    expect(saved(B)).toMatchObject({ refreshToken: 'refresh-b' });
    expect(saved(A)).toMatchObject({ refreshToken: 'refresh-a-rotated' });
  });
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const isRefresh = (url: unknown) => String(url).endsWith('/auth/refresh');
const refreshBody = (init: unknown) =>
  JSON.parse(String((init as RequestInit).body)) as { refreshToken: string };

describe('refresh and retry across an account switch', () => {
  it('a retry that fails after another tab switched to B does not log B out', async () => {
    let dataCalls = 0;
    fetchMock.mockImplementation(async (url: unknown) => {
      if (isRefresh(url)) {
        return reply(JSON.stringify({ accessToken: 'access-a2', refreshToken: 'refresh-a2' }), 200);
      }
      dataCalls += 1;
      if (dataCalls === 2) switchSession(B); // the retry is in flight when B takes over
      return reply('{"message":"Unauthorized"}', 401);
    });

    await expect(api('/admin/coops/c1/bank-transactions')).rejects.toMatchObject({
      status: 401,
    });

    expect(dataCalls).toBe(2);
    expect(localStorage.getItem('activeSessionId')).toBe(B);
    expect(localStorage.getItem('accessToken')).toBe('access-b');
    expect(saved(B)).toMatchObject({ accessToken: 'access-b', refreshToken: 'refresh-b' });
    expect(saved(A)).toBeDefined();
  });

  it("A -> B -> A while refreshes overlap: A's refresh is reused, not started twice", async () => {
    const pendingRefreshes: Array<{ token: string; resolve: (value: unknown) => void }> = [];
    const dataCalls = new Map<string, number>();
    fetchMock.mockImplementation((url: unknown, init: unknown) => {
      if (isRefresh(url)) {
        const token = refreshBody(init).refreshToken;
        return new Promise((resolve) => pendingRefreshes.push({ token, resolve }));
      }
      const n = (dataCalls.get(String(url)) ?? 0) + 1;
      dataCalls.set(String(url), n);
      return Promise.resolve(n === 1 ? reply('{"message":"Unauthorized"}', 401) : reply('[]', 200));
    });

    const asA = api('/a1');
    await tick();
    switchSession(B);
    const asB = api('/b1');
    await tick();
    switchSession(A);
    const asAAgain = api('/a2');
    await tick();

    expect(pendingRefreshes.map((r) => r.token)).toEqual(['refresh-a', 'refresh-b']);

    for (const r of pendingRefreshes) {
      const tag = r.token === 'refresh-a' ? 'a' : 'b';
      r.resolve(
        reply(
          JSON.stringify({ accessToken: `access-${tag}2`, refreshToken: `refresh-${tag}2` }),
          200,
        ),
      );
    }
    await expect(asA).resolves.toEqual([]);
    await expect(asAAgain).resolves.toEqual([]);
    await expect(asB).rejects.toMatchObject({ status: 401 });

    // A is active: it has A's new tokens; B's refreshed tokens stayed in B's saved entry.
    expect(localStorage.getItem('accessToken')).toBe('access-a2');
    expect(saved(B)).toMatchObject({ accessToken: 'access-b2', refreshToken: 'refresh-b2' });
  });
});

describe('explicit /auth/refresh (invitation acceptance)', () => {
  it('stores the new tokens for the active session in the normal case', async () => {
    fetchMock.mockResolvedValue(
      reply(JSON.stringify({ accessToken: 'access-a2', refreshToken: 'refresh-a2' }), 200),
    );
    await api('/auth/refresh', { method: 'POST', body: { refreshToken: 'refresh-a' } });
    expect(localStorage.getItem('accessToken')).toBe('access-a2');
    expect(localStorage.getItem('refreshToken')).toBe('refresh-a2');
    expect(saved(A)).toMatchObject({ accessToken: 'access-a2', refreshToken: 'refresh-a2' });
  });

  it("does not overwrite B when another tab switched to B during A's refresh", async () => {
    const savedB = saved(B);
    fetchMock.mockImplementation(async () => {
      switchSession(B);
      return reply(JSON.stringify({ accessToken: 'access-a2', refreshToken: 'refresh-a2' }), 200);
    });
    await api('/auth/refresh', { method: 'POST', body: { refreshToken: 'refresh-a' } });

    expect(localStorage.getItem('accessToken')).toBe('access-b');
    expect(localStorage.getItem('refreshToken')).toBe('refresh-b');
    expect(saved(B)).toEqual(savedB);
    expect(saved(A)).toMatchObject({ accessToken: 'access-a2', refreshToken: 'refresh-a2' });
  });
});
