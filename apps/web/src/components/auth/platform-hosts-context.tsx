'use client';

import { createContext, useContext } from 'react';

const EMPTY: readonly string[] = [];

const PlatformHostsContext = createContext<readonly string[]>(EMPTY);

/** Client half of `PlatformHostsProvider`: holds the hosts the server read. */
export function PlatformHostsContextProvider({
  hosts,
  children,
}: {
  hosts: readonly string[];
  children: React.ReactNode;
}) {
  return <PlatformHostsContext.Provider value={hosts}>{children}</PlatformHostsContext.Provider>;
}

/**
 * Extra platform hosts (the FRONTEND_URL host) for `isCoopBrowserHost`. Empty without a
 * provider, so only the default platform hosts count.
 */
export function usePlatformHosts(): readonly string[] {
  return useContext(PlatformHostsContext);
}
