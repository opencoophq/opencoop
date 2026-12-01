import type { LegalLocale } from '@opencoop/shared';

import terms_nl from './terms.nl.md';
import terms_en from './terms.en.md';
import terms_fr from './terms.fr.md';
import terms_de from './terms.de.md';
import privacy_nl from './privacy.nl.md';
import privacy_en from './privacy.en.md';
import privacy_fr from './privacy.fr.md';
import privacy_de from './privacy.de.md';
import dpa_nl from './dpa.nl.md';
import dpa_en from './dpa.en.md';
import dpa_fr from './dpa.fr.md';
import dpa_de from './dpa.de.md';

export type LegalKind = 'terms' | 'privacy' | 'dpa';

const TEXTS: Record<LegalKind, Record<LegalLocale, string>> = {
  terms: { nl: terms_nl, en: terms_en, fr: terms_fr, de: terms_de },
  privacy: { nl: privacy_nl, en: privacy_en, fr: privacy_fr, de: privacy_de },
  dpa: { nl: dpa_nl, en: dpa_en, fr: dpa_fr, de: dpa_de },
};

/** Markdown of a legal text for a locale; unknown locales fall back to Dutch. */
export function getLegalMarkdown(kind: LegalKind, locale: string): string {
  const texts = TEXTS[kind];
  return texts[locale as LegalLocale] ?? texts.nl;
}
