export interface Session {
  id: string;
  email: string;
  name?: string;
  role: string;
  accessToken: string;
  refreshToken?: string;
  user: Record<string, unknown>;
}

function generateSessionId(): string {
  return Math.random().toString(36).substring(2) + Date.now().toString(36);
}

/**
 * Saved sessions come from localStorage and may predate the current shape.
 * Keep only entries that can be rendered safely: string id and email, string
 * or absent name. Anything else is dropped or coerced instead of crashing the
 * account menu.
 */
export function sanitizeSessions(input: unknown): Session[] {
  if (!Array.isArray(input)) return [];
  const out: Session[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (typeof s.id !== 'string' || !s.id) continue;
    if (typeof s.email !== 'string' || !s.email) continue;
    out.push({
      ...(s as unknown as Session),
      id: s.id,
      email: s.email,
      name: typeof s.name === 'string' && s.name ? s.name : undefined,
      role: typeof s.role === 'string' ? s.role : '',
    });
  }
  return out;
}

function getSessions(): Session[] {
  try {
    const raw = localStorage.getItem('savedSessions');
    return raw ? sanitizeSessions(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function setSessions(sessions: Session[]): void {
  localStorage.setItem('savedSessions', JSON.stringify(sessions));
}

export function saveSession(params: {
  accessToken: string;
  refreshToken?: string | null;
  user: Record<string, unknown>;
}): string {
  const { accessToken, refreshToken, user } = params;
  const sessions = getSessions();

  // Reuse existing session for this email, or create new one
  const existingIndex = sessions.findIndex((s) => s.email === String(user.email ?? ''));
  const sessionId = existingIndex >= 0 ? sessions[existingIndex].id : generateSessionId();

  const session: Session = {
    id: sessionId,
    email: String(user.email ?? ''),
    name: user.name ? String(user.name) : undefined,
    role: String(user.role ?? ''),
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    user,
  };

  if (existingIndex >= 0) {
    sessions[existingIndex] = session;
  } else {
    sessions.push(session);
  }

  setSessions(sessions);
  localStorage.setItem('activeSessionId', sessionId);
  // Mirror to top-level keys that the rest of the app reads (api.ts, dashboard layout, etc.)
  localStorage.setItem('accessToken', accessToken);
  if (refreshToken) {
    localStorage.setItem('refreshToken', refreshToken);
  } else {
    localStorage.removeItem('refreshToken');
  }
  localStorage.setItem('user', JSON.stringify(user));
  return sessionId;
}

export function switchSession(sessionId: string): boolean {
  const sessions = getSessions();
  const session = sessions.find((s) => s.id === sessionId);
  if (!session) return false;

  localStorage.setItem('accessToken', session.accessToken);
  if (session.refreshToken) {
    localStorage.setItem('refreshToken', session.refreshToken);
  } else {
    localStorage.removeItem('refreshToken');
  }
  localStorage.setItem('user', JSON.stringify(session.user));
  localStorage.setItem('activeSessionId', sessionId);
  return true;
}

export function removeSession(sessionId: string): Session | null {
  const sessions = getSessions();
  const index = sessions.findIndex((s) => s.id === sessionId);
  if (index < 0) return null;

  const removed = sessions[index];
  sessions.splice(index, 1);
  setSessions(sessions);
  return removed;
}

export function getAllSessions(): Session[] {
  return getSessions();
}

export function getActiveSessionId(): string | null {
  return localStorage.getItem('activeSessionId');
}

export function clearAllSessions(): void {
  localStorage.removeItem('savedSessions');
  localStorage.removeItem('activeSessionId');
}

/**
 * Stores new tokens in one saved session's entry only, by id. The top-level keys (the
 * active session) are left alone, so tokens refreshed for an account the user has since
 * switched away from cannot land in the account that is active now.
 */
export function updateSessionToken(
  sessionId: string,
  accessToken: string,
  refreshToken?: string,
): void {
  const sessions = getSessions();
  const index = sessions.findIndex((s) => s.id === sessionId);
  if (index < 0) return;
  sessions[index].accessToken = accessToken;
  if (refreshToken) sessions[index].refreshToken = refreshToken;
  setSessions(sessions);
}

export function updateActiveSessionToken(accessToken: string, refreshToken?: string): void {
  localStorage.setItem('accessToken', accessToken);
  if (refreshToken) localStorage.setItem('refreshToken', refreshToken);

  const activeId = getActiveSessionId();
  if (!activeId) return;

  const sessions = getSessions();
  const index = sessions.findIndex((s) => s.id === activeId);
  if (index >= 0) {
    sessions[index].accessToken = accessToken;
    if (refreshToken) sessions[index].refreshToken = refreshToken;
    setSessions(sessions);
  }
}
