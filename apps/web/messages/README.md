# Translation Conventions

## Enum-to-Label Mappings

Role enums (`SYSTEM_ADMIN`, `COOP_ADMIN`, `SHAREHOLDER`) must never be displayed raw in the UI. Always use translated labels:

```tsx
t(`system.users.roles.${user.role}`);
```

The same pattern applies to other enums (shareholder types, transaction statuses, etc.) — use the corresponding translation keys under their respective namespaces.

## Adding Translations

All user-facing strings must have translations in all four locale files: `en.json`, `nl.json`, `fr.json` and `de.json`. When adding a new enum value:

1. Add the key under the appropriate `roles`/`types`/`statuses` object in both files
2. Use the enum value as the key (e.g., `"COOP_ADMIN": "Administrator"`)
3. Use the translation function with template literals in components: ``t(`namespace.${enumValue}`)``

## Dutch (`nl`): formal address

Dutch copy addresses the reader with the formal **u-form**: `u`, `uw`. Do not use the informal form: `je`, `jij`, `jou`, `jouw`, `jullie`.

| Write                         | Not                           |
| ----------------------------- | ----------------------------- |
| `Uw e-mailadres is bevestigd` | `Je e-mailadres is bevestigd` |
| `Controleer uw inbox`         | `Check je inbox`              |
| `U wordt doorgestuurd`        | `Je wordt doorgestuurd`       |
| `Hebt u nog geen account?`    | `Heb je nog geen account?`    |

The rule covers the Dutch copy of the app UI: the strings in `nl.json`.

Write new and changed strings in the u-form. Older strings still use the je-form; a separate task converts them. When you change such a string for another reason, convert that string in the same change. Keep one form inside a screen: do not leave `u` and `je` side by side in text you touch.

The verb takes the form that goes with `u`: `u kunt`, `u hebt`, `u bent`, `u wilt`. An imperative has no pronoun and stays as it is: `Vul uw naam in`.
