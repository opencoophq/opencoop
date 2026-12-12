import { notFound } from 'next/navigation';
import { coopExists } from '@/lib/coop-exists';
import { CoopShell } from '@/components/site/site-shell';

/**
 * /<locale>/<anything> lands here when no static route matches. An unknown or
 * reserved slug is a real 404 (status and page), not a redirect to a login page.
 * Coop pages are white-label: the Day/Night palette and switch, no OpenCoop chrome.
 */
export default async function CoopSlugLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string; coopSlug: string }>;
}) {
  const { coopSlug } = await params;
  if ((await coopExists(coopSlug)) === false) notFound();
  return <CoopShell>{children}</CoopShell>;
}
