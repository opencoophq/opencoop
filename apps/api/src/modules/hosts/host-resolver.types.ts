/** What a request host maps to. `kind` says how the host reached the coop. */
export type HostResolution = { coopSlug: string; kind: 'custom' | 'alias' };
