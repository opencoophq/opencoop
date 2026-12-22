# Legal pages and sign-up acceptance

## Texts

The public pages `/{nl,en,fr,de}/{terms,privacy,dpa}` render Markdown files from
`apps/web/src/content/legal/<doc>.<locale>.md`. These files are the lawyer-approved
texts, copied without edits. Do not reword them in code review. A text change comes
from the lawyer and replaces the whole file.

Each file starts with `# <title>` and the "last updated" line. `parseLegalDocument()`
in `packages/shared/src/legal-document.ts` turns a file into headings, paragraphs,
lists and tables. The web page and the DPA PDF use the same parser, so they show the
same text. A round-trip test checks that the parser drops no text.

`apps/web/src/content/legal/legal-content.spec.ts` checks the title and the "last
updated" line of all 12 files, and that no internal notes are present. For the four
privacy files it also checks that the newsletter and product-update lines are in
sections 3, 4, 5, 6 and in the Brevo row of section 8.

## Versions

`packages/shared/src/legal.ts` holds `TERMS_VERSION`, `PRIVACY_VERSION` and
`DPA_VERSION`. Each is the ISO date of the "last updated" line (now `2026-12-01`).
Change a version only together with its text.

## DPA PDF

The DPA is downloadable as one PDF per language:
`apps/web/public/legal/opencoop-dpa-<locale>-<DPA_VERSION>.pdf`, served at
`/legal/…`. The PDFs are committed static files. After a DPA text or version change,
regenerate them:

```bash
pnpm --filter @opencoop/pdf-templates generate:dpa-pdfs
```

The content test fails when a PDF for the current `DPA_VERSION` is missing. A signed
paper copy is sent on request by support@opencoop.be; the app does not do this.

## Acceptance at sign-up

`POST /auth/onboarding` is the only self-service sign-up that creates a coop and its
first admin. The form has one unticked checkbox. With it, the person accepts the
terms and the DPA and declares authority to bind the cooperative. The label links to
`/terms`, `/dpa` and the DPA PDF.

The API requires `termsAccepted: true` and `dpaAccepted: true` and answers `400`
otherwise. On success it stores on the user:

| Column            | Value                          |
| ----------------- | ------------------------------ |
| `termsAcceptedAt` | time of sign-up                |
| `termsVersion`    | `TERMS_VERSION`                |
| `dpaAcceptedAt`   | same time as `termsAcceptedAt` |
| `dpaVersion`      | `DPA_VERSION`                  |

The audit log also records the acceptance with both versions.

Users created before migration `20261201120000_user_dpa_acceptance` have
`dpaAcceptedAt` and `dpaVersion` set to `NULL`. There is no backfill. Existing coops
get an announcement email about the new texts. The app does not ask them to accept
again (no blocking dialog).
