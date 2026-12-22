// Version ids of the published legal texts. Each id is the "last updated" date of the
// text, in ISO form. Sign-up stores TERMS_VERSION and DPA_VERSION on the user
// (users.termsVersion, users.dpaVersion); the DPA PDF filenames carry DPA_VERSION.
// Bump an id only together with the text it names.
export const TERMS_VERSION = '2026-12-01';
export const PRIVACY_VERSION = '2026-12-01';
export const DPA_VERSION = '2026-12-01';

export const LEGAL_LOCALES = ['nl', 'en', 'fr', 'de'] as const;
export type LegalLocale = (typeof LEGAL_LOCALES)[number];

/** Filename of the downloadable DPA PDF, e.g. `opencoop-dpa-nl-2026-12-01.pdf`. */
export function dpaPdfFilename(locale: LegalLocale): string {
  return `opencoop-dpa-${locale}-${DPA_VERSION}.pdf`;
}

/** Public URL path of the DPA PDF, served from apps/web/public/legal/. */
export function dpaPdfPath(locale: LegalLocale): string {
  return `/legal/${dpaPdfFilename(locale)}`;
}
