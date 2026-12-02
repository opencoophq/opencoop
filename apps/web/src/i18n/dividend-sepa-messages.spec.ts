/**
 * The dividend detail page reads `admin.dividendDetail.sepa` in every locale. The four
 * files must hold the same keys, and every string must format with the page's arguments.
 */
import { createTranslator } from 'next-intl';
import en from '../../messages/en.json';
import nl from '../../messages/nl.json';
import fr from '../../messages/fr.json';
import de from '../../messages/de.json';

const LOCALES = { en, nl, fr, de } as const;
const NAMESPACE = 'admin.dividendDetail.sepa';

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : leaves(value, `${prefix}${key}.`),
  );
}

const sepaOf = (messages: (typeof LOCALES)[keyof typeof LOCALES]) =>
  messages.admin.dividendDetail.sepa as unknown as Tree;

const ARGS = {
  count: 2,
  payments: 3,
  total: '€ 12,39',
  date: '28/11/2026',
  executionDate: '01/12/2026',
};

describe.each(Object.entries(LOCALES))('dividend SEPA messages (%s)', (locale, messages) => {
  it('has the same keys as English', () => {
    expect(leaves(sepaOf(messages)).sort()).toEqual(leaves(sepaOf(en)).sort());
  });

  it('has the re-export warning, its confirmation and the BIC errors', () => {
    const keys = leaves(sepaOf(messages));
    for (const key of [
      'previousExportsWarning',
      'previousExportRow',
      'confirmReexport',
      'debtorBicInvalid',
      'errorBic',
    ]) {
      expect(keys).toContain(key);
    }
  });

  it('formats every string', () => {
    const t = createTranslator({ locale, messages: messages as never, namespace: NAMESPACE });
    for (const key of leaves(sepaOf(messages))) {
      expect(() => (t as (k: string, a: unknown) => string)(key, ARGS)).not.toThrow();
    }
  });

  it('puts the count, date and total into the re-export warning', () => {
    const t = createTranslator({ locale, messages: messages as never, namespace: NAMESPACE });
    const text = (t as (k: string, a: unknown) => string)('previousExportsWarning', ARGS);
    expect(text).toContain('28/11/2026');
    expect(text).toContain('€ 12,39');
    expect(text).toMatch(/\b3\b/);
  });
});
