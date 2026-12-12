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

  it('gives no session when the account switched while refreshing', async () => {
    localStorage.setItem('accessToken', jwt(-60_000, 'a-expired'));
    fetchMock.mockImplementation(async () => {
      switchSession(B);
      return reply(JSON.stringify({ accessToken: jwt(15 * 60_000, 'x'), refreshToken: 'r' }), 200);
    });
    expect(await captureFreshSessionToken(60_000)).toBeNull();
  });
});
