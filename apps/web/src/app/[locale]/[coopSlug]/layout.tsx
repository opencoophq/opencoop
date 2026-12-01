import { notFound } from 'next/navigation';
import { coopExists } from '@/lib/coop-exists';

/**
 * /<locale>/<anything> lands here when no static route matches. An unknown or
 * reserved slug is a real 404 (status and page), not a redirect to a login page.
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
  return children;
}
