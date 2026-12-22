import { act, useEffect } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { PlatformHostsContextProvider, usePlatformHosts } from './platform-hosts-context';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let latest: readonly string[] | undefined;

function Probe() {
  const hosts = usePlatformHosts();
  useEffect(() => {
    latest = hosts;
  });
  return null;
}

beforeEach(() => {
  latest = undefined;
  root = createRoot(document.createElement('div'));
});

afterEach(async () => {
  await act(async () => root.unmount());
});

describe('usePlatformHosts', () => {
  it('is empty without a provider', async () => {
    await act(async () => root.render(<Probe />));
    expect(latest).toEqual([]);
  });

  it('returns the hosts from the provider', async () => {
    await act(async () =>
      root.render(
        <PlatformHostsContextProvider hosts={['staging.example.org']}>
          <Probe />
        </PlatformHostsContextProvider>,
      ),
    );
    expect(latest).toEqual(['staging.example.org']);
  });
});
