import { act, createElement, useEffect } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { CONFIRM_ARM_DELAY_MS, OAuthConfirmDeps, useOAuthConfirm } from './use-oauth-confirm';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let latest: ReturnType<typeof useOAuthConfirm>;

function Probe(props: { deps: OAuthConfirmDeps }) {
  const value = useOAuthConfirm(props.deps);
  useEffect(() => {
    latest = value;
  });
  return null;
}

async function render(deps: OAuthConfirmDeps) {
  await act(async () => root.render(createElement(Probe, { deps })));
}

function makeDeps(overrides: Partial<OAuthConfirmDeps> = {}): OAuthConfirmDeps {
  return {
    searchParams: new URLSearchParams('ticket=T1'),
    describe: jest.fn(async () => ({ host: 'leden.bronsgroen.be', email: 'j@x.com' })),
    confirm: jest.fn(async () => ({
      redirectUrl: 'https://leden.bronsgroen.be/oauth-callback?relay=C',
    })),
    cancel: jest.fn(async () => undefined),
    navigate: jest.fn(),
    stripQuery: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  root = createRoot(document.createElement('div'));
});

/** Renders and waits until Continue is armed. */
async function renderArmed(deps: OAuthConfirmDeps) {
  await render(deps);
  await act(async () => {
    jest.advanceTimersByTime(CONFIRM_ARM_DELAY_MS);
  });
}

afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
});

describe('useOAuthConfirm (CD-7)', () => {
  it('shows host and email, strips the ticket from the URL, and does nothing until a click', async () => {
    const deps = makeDeps();
    await render(deps);
    expect(latest.status).toBe('ready');
    expect(latest.info).toEqual({ host: 'leden.bronsgroen.be', email: 'j@x.com' });
    expect(deps.stripQuery).toHaveBeenCalled();
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.navigate).not.toHaveBeenCalled();
  });

  it('a re-render with the ticket gone keeps the ticket for the click', async () => {
    const deps = makeDeps();
    await renderArmed(deps);
    await render({ ...deps, searchParams: new URLSearchParams('') });
    await act(async () => latest.onConfirm());
    expect(deps.describe).toHaveBeenCalledTimes(1);
    expect(deps.confirm).toHaveBeenCalledWith('T1');
    expect(deps.navigate).toHaveBeenCalledWith(
      'https://leden.bronsgroen.be/oauth-callback?relay=C',
    );
  });

  it('confirm is sent once even on a double click', async () => {
    const deps = makeDeps();
    await renderArmed(deps);
    await act(async () => {
      latest.onConfirm();
      latest.onConfirm();
    });
    expect(deps.confirm).toHaveBeenCalledTimes(1);
  });

  it('cancel burns the ticket and never confirms', async () => {
    const deps = makeDeps();
    await render(deps);
    await act(async () => latest.onCancel());
    expect(deps.cancel).toHaveBeenCalledWith('T1');
    expect(latest.status).toBe('cancelled');
    await act(async () => latest.onConfirm());
    expect(deps.confirm).not.toHaveBeenCalled();
  });

  it('refuses a non-https redirect from the API', async () => {
    const deps = makeDeps({
      confirm: jest.fn(async () => ({ redirectUrl: 'javascript:alert(1)' })),
    });
    await renderArmed(deps);
    await act(async () => latest.onConfirm());
    expect(deps.navigate).not.toHaveBeenCalled();
    expect(latest.status).toBe('failed');
  });

  it('Continue does nothing until the page is ready and the arm delay has passed', async () => {
    const deps = makeDeps();
    await render(deps);
    expect(latest.status).toBe('ready');
    expect(latest.armed).toBe(false);
    await act(async () => latest.onConfirm());
    expect(deps.confirm).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(CONFIRM_ARM_DELAY_MS - 1);
    });
    expect(latest.armed).toBe(false);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(latest.armed).toBe(true);
    await act(async () => latest.onConfirm());
    expect(deps.confirm).toHaveBeenCalledWith('T1');
  });

  it('is never armed while the ticket is still being described', async () => {
    const deps = makeDeps({ describe: jest.fn(() => new Promise<never>(() => undefined)) });
    await render(deps);
    await act(async () => {
      jest.advanceTimersByTime(5 * CONFIRM_ARM_DELAY_MS);
    });
    expect(latest.status).toBe('loading');
    expect(latest.armed).toBe(false);
  });

  it('?error=missing_email shows its own message and calls nothing', async () => {
    const deps = makeDeps({ searchParams: new URLSearchParams('error=missing_email') });
    await render(deps);
    expect(latest.status).toBe('missingEmail');
    expect(deps.describe).not.toHaveBeenCalled();
    expect(deps.stripQuery).toHaveBeenCalled();
  });

  it('a 403 (platform admin on a coop host) shows its own message', async () => {
    const deps = makeDeps({
      confirm: jest.fn(async () => Promise.reject(Object.assign(new Error('x'), { status: 403 }))),
    });
    await renderArmed(deps);
    await act(async () => latest.onConfirm());
    expect(latest.status).toBe('platformRole');
    expect(deps.navigate).not.toHaveBeenCalled();
  });

  it('fails without a ticket', async () => {
    const deps = makeDeps({ searchParams: new URLSearchParams('') });
    await render(deps);
    expect(latest.status).toBe('failed');
    expect(deps.describe).not.toHaveBeenCalled();
  });

  it('fails when the ticket is unknown or expired', async () => {
    await render(makeDeps({ describe: jest.fn(async () => Promise.reject(new Error('400'))) }));
    expect(latest.status).toBe('failed');
  });
});
