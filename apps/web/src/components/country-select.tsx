'use client';

import { useMemo } from 'react';
import { COUNTRY_CODES, DEFAULT_COOP_COUNTRY } from '@opencoop/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const PINNED = ['BE', 'NL', 'LU', 'FR', 'DE'];

function regionLabel(names: Intl.DisplayNames | null, code: string): string {
  try {
    return names?.of(code) || code;
  } catch {
    return code;
  }
}

interface CountrySelectProps {
  value: string;
  onValueChange: (code: string) => void;
  /** BCP 47 tag used for country names, e.g. "nl" or "nl-BE". */
  locale: string;
  id?: string;
  disabled?: boolean;
}

/**
 * ISO 3166-1 alpha-2 country select. Pinned countries first, then A-Z by localised name.
 * Usage: <CountrySelect value={country} onValueChange={setCountry} locale={locale} />
 */
export function CountrySelect({ value, onValueChange, locale, id, disabled }: CountrySelectProps) {
  const options = useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([locale], { type: 'region' });
    } catch {
      names = null;
    }
    const all = COUNTRY_CODES.map((code) => ({ code, label: regionLabel(names, code) }));
    const pinned = PINNED.flatMap((code) => all.filter((o) => o.code === code));
    const rest = all
      .filter((o) => !PINNED.includes(o.code))
      .sort((a, b) => a.label.localeCompare(b.label, locale));
    return [...pinned, ...rest];
  }, [locale]);

  return (
    <Select value={value || DEFAULT_COOP_COUNTRY} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.code} value={o.code}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
