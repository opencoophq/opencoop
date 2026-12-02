import type { NewsletterLocale } from './dto/subscribe-newsletter.dto';
import { frontendUrlFromEnv } from '../../common/urls/frontend-url';

/** Armlab Brevo list "OpenCoop - Nieuwsbrief". Only opencoop.be itself may write to it. */
export const PRODUCTION_NEWSLETTER_LIST_ID = 8;
export const PRODUCTION_ORIGIN = 'https://opencoop.be';

export interface NewsletterConfig {
  apiKey: string;
  listId: number;
  templateIds: Record<NewsletterLocale, number>;
  /** Site origin for the confirmation redirect, e.g. https://opencoop.be. */
  origin: string;
}

export type NewsletterConfigResult =
  | { ok: true; config: NewsletterConfig }
  | { ok: false; reason: string };

const LOCALES: NewsletterLocale[] = ['nl', 'en', 'fr', 'de'];

function positiveInt(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  return n > 0 ? n : null;
}

/**
 * Reads the newsletter settings from the environment. Names only; values are
 * never logged. See docs/OPERATIONS.md "Newsletter signup (Brevo, Armlab account)".
 */
export function readNewsletterConfig(env: NodeJS.ProcessEnv = process.env): NewsletterConfigResult {
  const apiKey = env.NEWSLETTER_BREVO_API_KEY?.trim();
  if (!apiKey) return { ok: false, reason: 'NEWSLETTER_BREVO_API_KEY is not set' };

  const listId = env.NEWSLETTER_BREVO_LIST_ID?.trim()
    ? positiveInt(env.NEWSLETTER_BREVO_LIST_ID)
    : PRODUCTION_NEWSLETTER_LIST_ID;
  if (listId === null) return { ok: false, reason: 'NEWSLETTER_BREVO_LIST_ID is not a number' };

  const templateIds = {} as Record<NewsletterLocale, number>;
  for (const locale of LOCALES) {
    const name = `NEWSLETTER_BREVO_DOI_TEMPLATE_ID_${locale.toUpperCase()}`;
    const id = positiveInt(env[name]);
    if (id === null) return { ok: false, reason: `${name} is not set` };
    templateIds[locale] = id;
  }

  const origin = (frontendUrlFromEnv(env) || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(origin)) return { ok: false, reason: 'FRONTEND_URL is not set' };

  // acc, staging and local runs must use a test list, never the production list.
  if (listId === PRODUCTION_NEWSLETTER_LIST_ID && origin !== PRODUCTION_ORIGIN) {
    return {
      ok: false,
      reason: `list ${PRODUCTION_NEWSLETTER_LIST_ID} is production only; set NEWSLETTER_BREVO_LIST_ID to a test list`,
    };
  }

  return { ok: true, config: { apiKey, listId, templateIds, origin } };
}
