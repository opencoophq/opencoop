import { act, createElement, useEffect } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { RELAY_VERIFIER_KEY } from './oauth-relay';
import { OAuthCallbackDeps, OAuthResult, useOAuthCallback } from './use-oauth-callback';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SESSION = { accessToken: 'a', refreshToken: 'r', user: { id: 'u1' } };

function memoryStorage(entries: Record<string, string> = {}) {
  const data = new Map(Object.entries(entries));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => void data.delete(key),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let root: Root;
let container: HTMLDivElement;
let latest: { mfaToken: string | null; failed: boolean };

function Probe(props: { deps: OAuthCallbackDeps }) {
  const value = useOAuthCallback(props.deps);
  useEffect(() => {
    latest = value;
  });
  return null;
}

async function render(deps: OAuthCallbackDeps) {
  await act(async () => root.render(createElement(Probe, { deps })));
}

function makeDeps(overrides: Partial<OAuthCallbackDeps> & { query?: string }): OAuthCallbackDeps {
  return {
    searchParams: new URLSearchParams(overrides.query ?? ''),
    host: 'leden.bronsgroen.be',
    storage: memoryStorage({ [RELAY_VERIFIER_KEY]: 'v'.repeat(43) }),
    exchange: jest.fn(async () => SESSION),
    onSession: jest.fn(),
    stripQuery: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
});

describe('useOAuthCallback: relay code (CD-7)', () => {
  it('a re-render with the code gone from the URL does not cancel or repeat the redeem', async () => {
    const pending = deferred<OAuthResult>();
    const exchange = jest.fn(() => pending.promise);
    const deps = makeDeps({ query: 'relay=CODE', exchange });
    await render(deps);
    // Next updates useSearchParams after history.replaceState: same page, no relay param.
    await render({ ...deps, searchParams: new URLSearchParams('') });
    await act(async () => pending.resolve(SESSION));

    expect(exchange).toHaveBeenCalledTimes(1);
    expect(exchange).toHaveBeenCalledWith('CODE', 'v'.repeat(43));
    expect(deps.onSession).toHaveBeenCalledWith(SESSION);
    expect(latest.failed).toBe(false);
  });

  it('strips the code before the redeem starts and never after navigation', async () => {
    jest.useFakeTimers();
    const calls: string[] = [];
    const pending = deferred<OAuthResult>();
    const deps = makeDeps({
      query: 'relay=CODE',
      exchange: jest.fn(() => {
        calls.push('exchange');
        return pending.promise;
      }),
      onSession: jest.fn(() => calls.push('onSession')),
      stripQuery: jest.fn(() => calls.push('stripQuery')),
    });
    await render(deps);
    expect(calls).toEqual(['stripQuery', 'exchange']);
    // The repeat strip after hydration (exchange still pending).
    await act(async () => jest.runOnlyPendingTimers());
    expect(calls).toEqual(['stripQuery', 'exchange', 'stripQuery']);
    await act(async () => pending.resolve(SESSION));
    await act(async () => jest.runAllTimers());
    expect(calls).toEqual(['stripQuery', 'exchange', 'stripQuery', 'onSession']);
    jest.useRealTimers();
  });

  /**
   * Models the Next 15 app router: `history.replaceState` is patched into a history
   * restore that drops a `router.push` still in flight (app-router-instance ACTION_RESTORE).
   * With the old order (strip after onSession) the user stayed on /oauth-callback.
   */
  it('lands on /dashboard with a router that drops a pending push on replaceState', async () => {
    const router = {
      path: '/nl/oauth-callback',
      pending: null as string | null,
      push(path: string) {
        this.pending = path;
      },
      replaceState() {
        this.pending = null;
      },
      settle() {
        if (this.pending) this.path = this.pending;
        this.pending = null;
      },
    };
    const deps = makeDeps({
      query: 'relay=CODE',
      onSession: jest.fn(() => router.push('/dashboard')),
      stripQuery: jest.fn(() => router.replaceState()),
    });
    await render(deps);
    await act(async () => undefined);
    router.settle();
    expect(deps.onSession).toHaveBeenCalledWith(SESSION);
    expect(router.path).toBe('/dashboard');
  });

  it('uses the verifier once', async () => {
    const storage = memoryStorage({ [RELAY_VERIFIER_KEY]: 'v'.repeat(43) });
    await render(makeDeps({ query: 'relay=CODE', storage }));
    expect(storage.data.has(RELAY_VERIFIER_KEY)).toBe(false);
  });

  it('shows the MFA step when the exchange asks for it', async () => {
    const deps = makeDeps({
      query: 'relay=CODE',
      exchange: jest.fn(async () => ({ requiresMfa: true, mfaToken: 'm1' })),
    });
    await render(deps);
    expect(latest.mfaToken).toBe('m1');
    expect(deps.onSession).not.toHaveBeenCalled();
  });

  it('fails when the exchange is refused', async () => {
    const deps = makeDeps({
      query: 'relay=CODE',
      exchange: jest.fn(async () => Promise.reject(new Error('400'))),
    });
    await render(deps);
    expect(latest.failed).toBe(true);
    expect(deps.onSession).not.toHaveBeenCalled();
    expect(deps.stripQuery).toHaveBeenCalled();
  });

  it('without a verifier it still sends the code (so the server burns it) and fails', async () => {
    const deps = makeDeps({ query: 'relay=CODE', storage: memoryStorage() });
    await render(deps);
    expect(deps.exchange).toHaveBeenCalledWith('CODE', '');
    expect(deps.onSession).not.toHaveBeenCalled();
    expect(latest.failed).toBe(true);
  });
});

describe('useOAuthCallback: repeat strip after hydration', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('strips again on the next macrotask while the exchange is pending', async () => {
    const pending = deferred<OAuthResult>();
    const deps = makeDeps({ query: 'relay=CODE', exchange: jest.fn(() => pending.promise) });
    await render(deps);
    expect(deps.stripQuery).toHaveBeenCalledTimes(1);
    await act(async () => jest.runOnlyPendingTimers());
    expect(deps.stripQuery).toHaveBeenCalledTimes(2);
    expect(deps.exchange).toHaveBeenCalledTimes(1);
  });

  it('never strips after onSession', async () => {
    const pending = deferred<OAuthResult>();
    const deps = makeDeps({ query: 'relay=CODE', exchange: jest.fn(() => pending.promise) });
    await render(deps);
    await act(async () => pending.resolve(SESSION));
    await act(async () => jest.runAllTimers());

    const onSession = deps.onSession as jest.Mock;
    const strip = deps.stripQuery as jest.Mock;
    expect(onSession).toHaveBeenCalledTimes(1);
    const sessionOrder = onSession.mock.invocationCallOrder[0];
    expect(Math.max(...strip.mock.invocationCallOrder)).toBeLessThan(sessionOrder);
    expect(strip).toHaveBeenCalledTimes(1);
    expect(deps.exchange).toHaveBeenCalledTimes(1);
  });

  it('strips again when the exchange fails', async () => {
    const pending = deferred<OAuthResult>();
    const deps = makeDeps({ query: 'relay=CODE', exchange: jest.fn(() => pending.promise) });
    await render(deps);
    await act(async () => pending.reject(new Error('400')));
    expect(latest.failed).toBe(true);
    expect(deps.stripQuery).toHaveBeenCalledTimes(2);
    expect(deps.exchange).toHaveBeenCalledTimes(1);
  });

  it('strips again when the exchange asks for MFA', async () => {
    const pending = deferred<OAuthResult>();
    const deps = makeDeps({ query: 'relay=CODE', exchange: jest.fn(() => pending.promise) });
    await render(deps);
    await act(async () => pending.resolve({ requiresMfa: true, mfaToken: 'm1' }));
    expect(latest.mfaToken).toBe('m1');
    expect(deps.stripQuery).toHaveBeenCalledTimes(2);
    expect(deps.exchange).toHaveBeenCalledTimes(1);
  });

  it('a re-render does not schedule another exchange or strip', async () => {
    const pending = deferred<OAuthResult>();
    const deps = makeDeps({ query: 'relay=CODE', exchange: jest.fn(() => pending.promise) });
    await render(deps);
    await render({ ...deps, searchParams: new URLSearchParams('') });
    await act(async () => jest.runAllTimers());
    expect(deps.stripQuery).toHaveBeenCalledTimes(2);
    expect(deps.exchange).toHaveBeenCalledTimes(1);
  });

  it('the platform data path does not strip', async () => {
    const deps = makeDeps({
      host: 'opencoop.be',
      query: `data=${encodeURIComponent(JSON.stringify(SESSION))}`,
    });
    await render(deps);
    await act(async () => jest.runAllTimers());
    expect(deps.onSession).toHaveBeenCalledWith(SESSION);
    expect(deps.stripQuery).not.toHaveBeenCalled();
  });
});

describe('useOAuthCallback: extra platform host (the FRONTEND_URL host)', () => {
  const host = 'staging.example.org';
  const data = `data=${encodeURIComponent(JSON.stringify(SESSION))}`;

  it('data logs in with platformHosts', async () => {
    const deps = makeDeps({ host, platformHosts: [host], query: data });
    await render(deps);
    expect(deps.onSession).toHaveBeenCalledWith(SESSION);
    expect(latest.failed).toBe(false);
  });

  it('mfaToken shows the MFA step with platformHosts', async () => {
    await render(makeDeps({ host, platformHosts: [host], query: 'mfaToken=m1' }));
    expect(latest.mfaToken).toBe('m1');
  });

  it.each([
    ['data', data],
    ['mfaToken', 'mfaToken=m1'],
  ])('%s is refused without platformHosts (coop host)', async (_label, query) => {
    const deps = makeDeps({ host, query });
    await render(deps);
    expect(latest.failed).toBe(true);
    expect(latest.mfaToken).toBeNull();
    expect(deps.onSession).not.toHaveBeenCalled();
  });

  it('relay still redeems the code with platformHosts', async () => {
    const deps = makeDeps({ host, platformHosts: [host], query: 'relay=CODE' });
    await render(deps);
    expect(deps.exchange).toHaveBeenCalledWith('CODE', 'v'.repeat(43));
    expect(deps.onSession).toHaveBeenCalledWith(SESSION);
  });
});

describe('useOAuthCallback: coop host accepts only the relay code', () => {
  it.each([
    ['data', `data=${encodeURIComponent(JSON.stringify(SESSION))}`],
    ['mfaToken', 'mfaToken=attacker-mfa'],
    ['nothing', ''],
  ])('%s on a coop host is refused and saves no session', async (_label, query) => {
    const deps = makeDeps({ query });
    await render(deps);
    expect(latest.failed).toBe(true);
    expect(latest.mfaToken).toBeNull();
    expect(deps.onSession).not.toHaveBeenCalled();
    expect(deps.exchange).not.toHaveBeenCalled();
  });

  it.each(['bronsgroen.opencoop.be', 'leden.bronsgroen.be'])('also on %s', async (host) => {
    const deps = makeDeps({ host, query: `data=${encodeURIComponent(JSON.stringify(SESSION))}` });
    await render(deps);
    expect(deps.onSession).not.toHaveBeenCalled();
  });
});

describe('useOAuthCallback: platform host, as before', () => {
  it('data saves the session', async () => {
    const deps = makeDeps({
      host: 'opencoop.be',
      query: `data=${encodeURIComponent(JSON.stringify(SESSION))}`,
    });
    await render(deps);
    expect(deps.onSession).toHaveBeenCalledWith(SESSION);
    expect(deps.exchange).not.toHaveBeenCalled();
  });

  it('mfaToken shows the MFA step', async () => {
    await render(makeDeps({ host: 'localhost:3002', query: 'mfaToken=m1' }));
    expect(latest.mfaToken).toBe('m1');
  });

  it('bad data fails', async () => {
    await render(makeDeps({ host: 'opencoop.be', query: 'data=%7Bnot-json' }));
    expect(latest.failed).toBe(true);
  });
});
