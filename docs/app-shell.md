# Logged-in app shell (Day + Night, TE-34 Slice B)

Engineering notes for the dashboard redesign. The approved design is the app redesign
package (`DESIGN.md`, tokens, prototype) kept outside the repo; this file records how the
code implements it and where it deliberately differs.

## Files

| What                                                                                                                 | Where                                                                        |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Shell frame (rail, sidebar, top bar, inspector column, status bar, phone tab bar, Meer sheet, shortcuts dialog)      | `apps/web/src/components/app/app-shell.tsx`                                  |
| Navigation model (sections, permissions, badges, active route, phone tabs)                                           | `apps/web/src/components/app/nav-model.ts` (unit tests: `nav-model.spec.ts`) |
| Page slots: `PageActions`, `SidebarSlot`, `Inspector`, `InspectorHead`, `InspectorSection`, `useToast`               | `apps/web/src/components/app/shell-context.tsx`                              |
| Cmd+K palette                                                                                                        | `apps/web/src/components/app/command-palette.tsx`                            |
| Building blocks: `StatusPill` + `statusTone`, `KpiStrip`, `PageHead`, `Stepper`, `Who`, `EmptyState`, `SkeletonRows` | `apps/web/src/components/app/primitives.tsx`                                 |
| J/K row keys and selectable row props                                                                                | `apps/web/src/components/app/use-row-keys.ts`                                |
| App tokens, shadcn bridge, shell and component CSS                                                                   | `apps/web/src/styles/oc-app.css`                                             |
| Shared Day/Night palette (also the public site)                                                                      | `apps/web/src/styles/oc-tokens.css` (scopes `.oc-site` and `.oc-app`)        |
| Layout that feeds the shell (session, coops, permissions, stats, Ponto)                                              | `apps/web/src/app/[locale]/dashboard/layout.tsx`                             |
| Screenshot script (desktop, iPad, phone, Day and Night, palette, slide-over, sheets)                                 | `e2e/scripts/app-screenshots.mjs`                                            |
| E2E: theme default and persistence, rail, drawer, tab bar, Cmd+K, G-jumps                                            | `e2e/tests/admin/app-shell.spec.ts`                                          |

## How it fits together

- `.oc-app.oc-shell` is a CSS grid: rail 56, sidebar 240, main, inspector 320, status bar 28. Only the view panel (`.oc-view`), sidebar and inspector scroll; the page itself does not.
- Breakpoints (`oc-app.css`): from 1280 the inspector is a column; 1024 to 1279 it is a
  slide-over; 641 to 1023 the sidebar is a drawer opened by the panel button in the top bar;
  640 and below the rail and status bar go, a 5-item tab bar (4 sections plus Meer) and the
  Meer sheet take over, and the inspector becomes a bottom sheet.
- The sidebar only shows when the active section has more than one page, or when the page
  fills `SidebarSlot` (dividend periods, shareholder filters). `[` hides it.
- Pages put their actions in the top bar with `<PageActions>` (secondary buttons, then
  exactly one filled primary). The top bar hides actions on phones, so pages also render
  the primary next to their title below 641px.
- `<Inspector open onClose>` portals into the inspector column. Rows use `rowProps()` (focus,
  `aria-selected`, click and Enter) and `useRowKeys()` (J/K; arrows while a row has focus).
- Inside the shell the shadcn variables (`--background`, `--primary`, `--border`, ...)
  map to the app palette (`html:has(.oc-app)`), so every dashboard page and
  `components/ui` follow Day and Night without per-page work. `Button` reads
  `--oc-btn-h`, `--oc-btn-h-sm` and `--oc-btn-fw` (36, 30, 600 in the app; 44 on phones);
  outside the app the old sizes apply. `Badge`, `Tabs` and `Table` carry `data-ui` hooks
  that `oc-app.css` restyles to pills, underline tabs and the 4.8 table.
- Status colour goes by enum (`statusTone`), never by label text.

## Theme

One preference for the whole site, kept by next-themes (`storageKey="oc-theme"`,
`attribute={['class','data-theme']}`, `enableSystem`). It follows `prefers-color-scheme`
until someone uses a switch; nothing is written to localStorage on page load. The 36x36
rail toggle, Shift+T and the Cmd+K command all call `setTheme`, which stores `oc-theme`.
During a switch `html.theme-switching` turns transitions off for two frames.

## Keyboard

Cmd/Ctrl+K palette, Esc closes palette/drawer/sheet/slide-over, G then A/D/I (also T for
transactions, V for meetings), `[` sidebar, Shift+T theme, `?` shortcuts dialog, J/K and
Enter on inspector tables. Single-key shortcuts are ignored while typing or with a dialog
or menu open.

## Deviations from DESIGN.md

- Rail sections follow the real routes and permissions: Laadpassen, Vrijwilligers and
  Aandelenregister sit in the Aandeelhouders section when the coop has them; system admins
  get a Systeem section; Instellingen also holds Wat is nieuw and Mijn instellingen.
- Cmd+K searches pages, shareholders (existing list API, name search) and commands. It has
  no Bankregel group: no API searches bank lines by OGM or amount yet.
- The status bar shows tenant and Ponto sync (only for users with `canManageSettings`,
  who may read the Ponto status). It does not show the dividend peildatum, which would
  need an extra request on every page.
- The account menu (avatar) also holds language, documentation, other saved sessions and
  log out, which the old sidebar had.
