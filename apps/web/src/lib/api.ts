import {
  clearAllSessions,
  removeSession,
  getActiveSessionId,
  getAllSessions,
  switchSession,
  updateActiveSessionToken,
  updateSessionToken,
} from './sessions';
import { hasPendingPostLoginRedirect, rememberPostLoginRedirect } from './post-login-redirect';
import { PLAN_LIMIT_EVENT, parsePlanLimitError } from './plan-limit';
import { decodeJwtPayload } from './jwt-payload';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

// Keep in sync with apps/api/src/modules/auth/session-lifetime.ts.
const SESSION_ROTATION_REQUEST_HEADER = 'X-Session-Rotation';
const SESSION_ROTATION_RESPONSE_HEADER = 'x-session-token';

interface FetchOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /**
   * Send with this access token instead of the active session's, for a write that belongs to
   * the session that started it (a pending write flushed during logout or an account switch).
   * Such a request never touches local auth state: no refresh and retry on 401, no session
   * rotation, no auth cleanup or redirect, no plan-limit or subscription events. A 401 just
   * fails the call.
   */
  pinnedAccessToken?: string;
}

/**
 * Binds a later request to the session that is active now (see `pinnedAccessToken`).
 * `token()` gives the token to pin when the request is sent: the session's current token
 * while it is still the active one (it may have been refreshed meanwhile), otherwise the
 * token captured now. `isActive()` tells whether that session is still the active one, so
 * follow-up reads can be skipped after an account switch. Null without a session.
 */
export function captureSessionToken(): { token: () => string; isActive: () => boolean } | null {
  if (typeof window === 'undefined') return null;
  const sessionId = getActiveSessionId();
  const captured = localStorage.getItem('accessToken');
  if (!captured) return null;
  const isActive = () =>
    getActiveSessionId() === sessionId && !!localStorage.getItem('accessToken');
  return {
    isActive,
    token: () => (isActive() ? (localStorage.getItem('accessToken') ?? captured) : captured),
  };
}

/** Expiry of a JWT in epoch milliseconds (from its `exp` claim), or null when unreadable. */
function tokenExpiresAtMs(token: string): number | null {
  try {
    const exp = decodeJwtPayload<{ exp?: unknown }>(token).exp;
    return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Like captureSessionToken, but first makes sure the active session's access token stays
 * valid for at least `minValidityMs`. A token that expires sooner (or whose expiry cannot be
 * read) is refreshed first; the refresh stores the new tokens only for the session it
 * refreshed (see tryRefreshToken). Null when there is no session, the refresh fails, or the
 * active session changed while refreshing: the caller must then not report the write as done.
 */
export async function captureFreshSessionToken(
  minValidityMs: number,
): Promise<ReturnType<typeof captureSessionToken>> {
  if (typeof window === 'undefined') return null;
  const sessionId = getActiveSessionId();
  const token = localStorage.getItem('accessToken');
  if (!token) return null;
  const expiresAt = tokenExpiresAtMs(token);
  if (expiresAt === null || expiresAt - Date.now() < minValidityMs) {
    if ((await tryRefreshToken()) !== 'refreshed') return null;
    if (getActiveSessionId() !== sessionId) return null;
  }
  return captureSessionToken();
}

export function resolveLogoUrl(logoUrl: string | null | undefined): string | null {
  if (!logoUrl) return null;
  if (logoUrl.startsWith('http')) return logoUrl;
  return `${API_URL}${logoUrl}`;
}

/**
 * `refreshed`: new tokens stored for the session that is still active.
 * `failed`: the active session could not be refreshed.
 * `switched`: the active account changed while refreshing. Any new tokens went only into
 * the refreshing session's own saved entry; the active session was not touched.
 */
type RefreshResult = 'refreshed' | 'failed' | 'switched';

// One refresh at a time per session (they share the refresh token, which rotates). Keyed by
// session id, so an A -> B -> A switch while refreshes overlap reuses A's refresh.
const refreshesInFlight = new Map<string | null, Promise<RefreshResult>>();

async function tryRefreshToken(): Promise<RefreshResult> {
  const owner = getActiveSessionId();
  const running = refreshesInFlight.get(owner);
  if (running) return running;

  const stillOwner = () => getActiveSessionId() === owner;

  const promise = (async (): Promise<RefreshResult> => {
    const refreshToken = localStorage.getItem('refreshToken');
    if (!refreshToken) return 'failed';

    const postRefresh = async (token: string): Promise<RefreshResult> => {
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [SESSION_ROTATION_REQUEST_HEADER]: '1',
        },
        body: JSON.stringify({ refreshToken: token }),
      });
      if (!response.ok) return stillOwner() ? 'failed' : 'switched';
      const data = await response.json();
      // Ownership is checked before anything is stored: after an account switch these are
      // still the refreshing session's credentials, never the now active session's.
      if (!stillOwner()) {
        if (owner) updateSessionToken(owner, data.accessToken, data.refreshToken);
        return 'switched';
      }
      updateActiveSessionToken(data.accessToken, data.refreshToken);
      return 'refreshed';
    };

    try {
      const first = await postRefresh(refreshToken);
      if (first !== 'failed') return first;
      // Another tab may have stored the replacement after winning the rotation. Only for the
      // same session: after a switch the stored refresh token belongs to another account.
      if (!stillOwner()) return 'switched';
      const latest = localStorage.getItem('refreshToken');
      if (latest && latest !== refreshToken) return postRefresh(latest);
      return 'failed';
    } catch {
      return stillOwner() ? 'failed' : 'switched';
    }
  })();
  refreshesInFlight.set(owner, promise);
  // Cleared once settled. Attached after set(): the body can finish synchronously.
  void promise.finally(() => {
    if (refreshesInFlight.get(owner) === promise) refreshesInFlight.delete(owner);
  });
  return promise;
}

function clearAuthAndRedirect() {
  const activeId = getActiveSessionId();
  if (activeId) removeSession(activeId);

  // If other sessions remain, switch to the first available one
  const remaining = getAllSessions();
  if (remaining.length > 0) {
    switchSession(remaining[0].id);
    window.location.href = '/dashboard';
    return;
  }

  // A stale token can fail here after the dashboard layout already consumed
  // a deep link and navigated (e.g. a coop login page saw a token and
  // replaced to /dashboard before this request discovered the session was
  // actually dead). Keep whatever is already queued; only fall back to the
  // page the user is on now if nothing better is waiting. Same sanitiser
  // and storage the dashboard layout and login pages use.
  if (!hasPendingPostLoginRedirect()) {
    rememberPostLoginRedirect(window.location.pathname);
  }

  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  localStorage.removeItem('user');
  clearAllSessions();
  window.location.href = '/login';
}

function buildHeaders(
  customHeaders: Record<string, string> | undefined,
  isFormData: boolean,
  pinnedAccessToken?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(customHeaders || {}),
  };

  if (pinnedAccessToken !== undefined) {
    // No rotation header: the server then never reissues this session's refresh token in
    // a response that could be stored into whichever session is active by then.
    headers['Authorization'] = `Bearer ${pinnedAccessToken}`;
    return headers;
  }

  const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    headers[SESSION_ROTATION_REQUEST_HEADER] = '1';
  }

  return headers;
}

function buildBody(body: unknown, isFormData: boolean): BodyInit | undefined {
  if (isFormData) return body as FormData;
  if (body) return JSON.stringify(body);
  return undefined;
}

/**
 * Shared core: fetch with the auth header, transparently refresh the access
 * token once on 401 and retry, redirect to login if the refresh fails, and
 * surface subscription-required errors. Returns the raw Response (the caller
 * decides how to interpret a non-ok status). Used by both `api()` and `apiFetch()`
 * so the security-sensitive refresh flow lives in exactly one place.
 */
async function fetchWithAuth(path: string, options: FetchOptions = {}): Promise<Response> {
  const { body, headers: customHeaders, pinnedAccessToken, ...rest } = options;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;

  const doFetch = () =>
    fetch(`${API_URL}${path}`, {
      ...rest,
      headers: buildHeaders(customHeaders as Record<string, string>, isFormData, pinnedAccessToken),
      body: buildBody(body, isFormData),
    });

  const owner = typeof window !== 'undefined' ? getActiveSessionId() : null;
  let response = await doFetch();

  // A pinned request belongs to its own session: leave local auth state alone.
  if (pinnedAccessToken !== undefined) return response;

  // On 401, attempt token refresh and retry once
  if (response.status === 401 && typeof window !== 'undefined') {
    // Sent as another account than the active one now: neither refresh, retry nor clear the
    // active session for it.
    if (getActiveSessionId() !== owner) return response;
    const refreshed = await tryRefreshToken();
    if (refreshed === 'switched') return response;
    if (refreshed === 'refreshed') {
      response = await doFetch();
    }

    if (response.status === 401) {
      // The account may have changed (another tab) while the retry was in flight: the
      // failure is the old account's, so leave the active one signed in.
      if (getActiveSessionId() !== owner) return response;
      clearAuthAndRedirect();
      throw new Error('Unauthorized');
    }
  }

  rememberRotatedSession(response, owner);

  // Surface subscription-required errors to the UI. Clone the response so its
  // body stays readable by the caller's own error handling below.
  if (!response.ok && response.status === 403 && typeof window !== 'undefined') {
    const error = await response
      .clone()
      .json()
      .catch(() => ({}));
    if (error.code === 'SUBSCRIPTION_REQUIRED') {
      window.dispatchEvent(new CustomEvent('subscription-required'));
    }
    // Plan limits (EE-75): PlanLimitDialog in the dashboard layout listens for this.
    const planLimit = parsePlanLimitError(error);
    if (planLimit) {
      window.dispatchEvent(new CustomEvent(PLAN_LIMIT_EVENT, { detail: planLimit }));
    }
  }

  return response;
}

export async function api<T = unknown>(path: string, options: FetchOptions = {}): Promise<T> {
  const owner = typeof window !== 'undefined' ? getActiveSessionId() : null;
  const response = await fetchWithAuth(path, options);

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Request failed' }));
    const err = new Error(error.message || `HTTP ${response.status}`) as Error & {
      status?: number;
      code?: string;
      reason?: string;
    };
    err.status = response.status;
    if (typeof error.code === 'string') err.code = error.code;
    if (typeof error.reason === 'string') err.reason = error.reason;
    throw err;
  }

  // Handle empty responses (204 No Content, or 200 with empty body)
  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) return undefined as T;
  const data = JSON.parse(text) as T;
  // An explicit refresh (invitation acceptance) stores its tokens here, for the session that
  // sent it: the active one, or after an account switch only that session's saved entry.
  const record = data as unknown as { accessToken?: unknown; refreshToken?: unknown };
  if (
    options.pinnedAccessToken === undefined &&
    path === '/auth/refresh' &&
    record &&
    typeof record.accessToken === 'string'
  ) {
    const refreshToken = typeof record.refreshToken === 'string' ? record.refreshToken : undefined;
    if (getActiveSessionId() === owner) updateActiveSessionToken(record.accessToken, refreshToken);
    else if (owner) updateSessionToken(owner, record.accessToken, refreshToken);
  }
  return data;
}

function rememberRotatedSession(response: Response, owner: string | null) {
  if (typeof window === 'undefined') return;
  const refreshToken = response.headers.get(SESSION_ROTATION_RESPONSE_HEADER);
  if (!refreshToken) return;
  // The rotated token belongs to the session that sent the request. After an account switch
  // it goes into that session's saved entry, never into the now active session.
  if (getActiveSessionId() !== owner) {
    const saved = owner ? getAllSessions().find((s) => s.id === owner) : undefined;
    if (saved) updateSessionToken(saved.id, saved.accessToken, refreshToken);
    return;
  }
  const accessToken = localStorage.getItem('accessToken');
  if (!accessToken) return;
  updateActiveSessionToken(accessToken, refreshToken);
}

export async function apiFetch(path: string, options: FetchOptions = {}): Promise<Response> {
  const response = await fetchWithAuth(path, options);

  if (!response.ok) {
    const err = new Error(`HTTP ${response.status}`) as Error & { status?: number; code?: string };
    err.status = response.status;
    if (response.status === 403) {
      const body = await response
        .clone()
        .json()
        .catch(() => null);
      if (parsePlanLimitError(body)) err.code = 'PLAN_LIMIT';
    }
    throw err;
  }

  return response;
}
