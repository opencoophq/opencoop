import { api, captureSessionToken } from './api';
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
