/** How long the existence check may take before the page renders as if the API were down. */
export const COOP_LOOKUP_TIMEOUT_MS = 2500;

/**
 * Does a public coop with this slug exist? Server-side only.
 * - false: the slug cannot be a coop (characters a coop slug never has) or the API
 *   says 404. A reserved slug is still looked up: reservation only blocks new coops,
 *   and an older coop may already use one.
 * - true: the API knows the coop.
 * - null: the API could not answer (down, 5xx, slower than 2.5 s). Callers render the page as before
 *   instead of showing a 404 for a coop that may exist.
 */
export async function coopExists(
  slug: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean | null> {
  // Same character set as CreateCoopDto.slug.
  if (!/^[a-z0-9-]+$/.test(slug)) return false;

  const apiUrl = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
  if (!/^https?:\/\//.test(apiUrl)) return null;

  try {
    const res = await fetchImpl(`${apiUrl}/coops/${encodeURIComponent(slug)}/public-info`, {
      next: { revalidate: 300 },
      // A hanging API must not hang every coop page: give up and fail open (null).
      signal: AbortSignal.timeout(COOP_LOOKUP_TIMEOUT_MS),
    } as RequestInit);
    if (res.status === 404) return false;
    return res.ok ? true : null;
  } catch {
    return null;
  }
}
