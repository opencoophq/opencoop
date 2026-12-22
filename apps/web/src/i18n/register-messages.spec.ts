/**
 * The share register page reads the `register` namespace in every locale.
 * The four files must hold the same keys, and every string must format
 * with the arguments the page passes.
 */
import { createTranslator } from 'next-intl';
import en from '../../messages/en.json';
import nl from '../../messages/nl.json';
import fr from '../../messages/fr.json';
import de from '../../messages/de.json';

const LOCALES = { en, nl, fr, de } as const;

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : leaves(value, `${prefix}${key}.`),
  );
}

const ARGS = { label: 'X', name: 'X', date: '01/01/2026', count: 3, expected: 1, register: 2 };

describe.each(Object.entries(LOCALES))('register messages (%s)', (locale, messages) => {
  it('has the same keys as English', () => {
    const expected = leaves(en.register as Tree).sort();
    expect(leaves(messages.register as Tree).sort()).toEqual(expected);
  });

  it('formats every string', () => {
    const t = createTranslator({ locale, messages: messages as never, namespace: 'register' });
    for (const key of leaves(messages.register as Tree)) {
      expect(() => (t as (k: string, a: unknown) => string)(key, ARGS)).not.toThrow();
    }
  });
});
