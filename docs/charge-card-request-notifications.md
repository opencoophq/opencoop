# Charge card request notifications

When a shareholder requests a charge card (a new `charge_cards` row with status
`REQUESTED`), OpenCoop emails a per-coop list of external addresses. The people behind
those addresses have no account and no rights; the mail asks them to log in.

## Data

| Table / column                                | What                                                                                                                                                                                                                                                   |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `charge_card_notification_recipients`         | `id`, `coopId`, `email`, `enabled`, `createdAt`, `createdBy` (user id, `SET NULL` when the user is deleted). `email` is stored lower-cased (CHECK `..._email_lowercase`), so the unique index `(coopId, email)` is unique on `(coopId, lower(email))`. |
| `charge_card_notification_deliveries`         | One row per (card, recipient) notice: `coopId`, `chargeCardId`, `recipientId`, `emailLogId`, `createdAt`. Unique `(chargeCardId, recipientId)`.                                                                                                        |
| `coops.chargeCardRequestNotificationsEnabled` | Master switch, default `true`. The settings screen's toggle.                                                                                                                                                                                           |

Migration `20261214120000_charge_card_request_notifications` is additive. It also adds a
unique index `charge_cards (coopId, id)`, which the composite foreign keys need.

Tenancy (ADR 0001, `docs/adr/0001-forced-postgres-rls.md`): both tables carry a NOT NULL
`"coopId"` and leading-`coopId` indexes, so they take the standard `coop_isolation` policy
in the wave that covers `charge_cards` (2a). No policy is created now: the RLS roles do
not exist yet. Deliveries use composite `(coopId, chargeCardId)` and `(coopId, recipientId)`
foreign keys, so a delivery can never pair a card and a recipient of different coops
(decision 2). The cross-tenant contract test seeds a recipient per coop and maps the
`recipients/:id` route param.

No addresses are hard-coded anywhere (code, migration, seed, fixtures). Tests use
`example.com` or `*.invalid`.

## API

All under `/admin/coops/:coopId/charge-card-notifications`, guarded like the other coop
settings: `JwtAuthGuard`, `RolesGuard` (`COOP_ADMIN`, `SYSTEM_ADMIN`), `CoopGuard`,
`SubscriptionGuard` (writes refused for a read-only coop), `PermissionGuard` with
`canManageSettings`. Shareholders and admins without that permission get 403.

| Method | Path              | Body          | Result                                                                                             |
| ------ | ----------------- | ------------- | -------------------------------------------------------------------------------------------------- |
| GET    | `/`               |               | `{ enabled, maxRecipients, recipients[] }`                                                         |
| PATCH  | `/`               | `{ enabled }` | master switch; same shape as GET                                                                   |
| POST   | `/recipients`     | `{ email }`   | 201 recipient. 400 `EMAIL_REQUIRED`, `INVALID_EMAIL`, `RECIPIENT_LIMIT`; 409 `DUPLICATE_RECIPIENT` |
| PATCH  | `/recipients/:id` | `{ enabled }` | one recipient on or off (API only; the screen does not show it)                                    |
| DELETE | `/recipients/:id` |               | 204; 404 for an id of another coop                                                                 |

The limit (10 per coop, `MAX_CHARGE_CARD_NOTIFICATION_RECIPIENTS`) is enforced in a
transaction that locks the coop row, so racing adds cannot pass it. Every change writes an
audit log entry.

## Trigger and idempotency

`ChargeCardsService.request` calls `ChargeCardRequestNotifier.notifyRequested(card)` after
the card is committed. Nothing else calls it: not a new shareholder, not a re-enable, not
an admin action.

For each enabled recipient (when the master switch is on) the notifier:

1. claims the pair with `INSERT ... ON CONFLICT DO NOTHING` on
   `charge_card_notification_deliveries` (Prisma `createMany({ skipDuplicates: true })`);
   no row inserted means it was already sent, so it stops;
2. queues the mail with `EmailService.sendChargeCardRequestNotice` (email log + Bull job);
3. stores the email log id on the delivery row.

If step 2 fails, the claim is released so a later run can send. Every error is caught and
logged; the request itself never fails or waits on mail delivery beyond queueing.

## The mail

Copy and layout: `apps/api/src/modules/email/charge-card-request-notice.ts`
(`CHARGE_CARD_REQUEST_NOTICE_COPY`, final copy from Noa, Dec 2026). Change wording there.

- Dutch, formal u-form, 600px, white on light grey, coop logo top left (default channel
  logo), bulletproof 48px button "Aanvraag bekijken" (white on `#1e40af`, 8.6:1), a
  plain-text part with the visible URL, a preheader, no unsubscribe link.
- Content: coop name, card label (or "geen label opgegeven"), time as `dd/mm/jjjj om uu:mm
(Brusselse tijd)`, link to `<coop base URL>/nl/dashboard/admin/charge-cards`. The base URL
  is `AppUrlService.forCoop` (custom domain when active). No shareholder name, address,
  national number, OGM or id, in the subject, preheader, body or URL. Coop name and label
  are HTML-escaped.
- Sent through the platform sender (`SMTP_FROM`, default `noreply@mail.opencoop.be`) with
  the coop name as display name and the coop email as Reply-To, also when the coop has its
  own Graph or SMTP set up. A coop with email switched off (`emailEnabled = false`, as the
  demo coop) sends nothing; the email log row shows FAILED.

## UI

`apps/web/src/app/[locale]/dashboard/admin/settings/charge-card-notifications/page.tsx`,
reached from the Instellingen sidebar and a card on the settings page. One card (max
640px): title and switch, explanation, address field with Toevoegen (stacked on phones),
48px rows with a 36x36 remove button, privacy footer. Switch off: list dimmed, field and
button disabled. Remove has no modal; the toast offers "Ongedaan maken" for 6 seconds
(re-adds the address). Errors show under the field with `role="alert"`.

## Tests

- API unit: `charge-card-request-notice.spec.ts`, `charge-card-request-notifier.spec.ts`,
  `charge-card-notification-recipients.service.spec.ts`,
  `email.processor.charge-card-request.spec.ts`, plus trigger assertions in
  `charge-cards.service.spec.ts`.
- API database (`TEST_DATABASE_URL`): `charge-card-notifications.http.db.spec.ts` (real
  AppModule: admin flow, codes, limit race, tenant isolation, 401/403),
  `charge-card-request-notifier.db.spec.ts` (send once, dedupe and concurrent runs, mail
  failure does not block, switch off, no trigger on other events, lowercase CHECK,
  composite FKs), and the cross-tenant contract test.
- Web: `page.spec.tsx`, `recipient-validation.spec.ts`, `nav-model.spec.ts`.
- E2E: `e2e/tests/admin/settings.spec.ts` (add, duplicate, remove with undo toast).
