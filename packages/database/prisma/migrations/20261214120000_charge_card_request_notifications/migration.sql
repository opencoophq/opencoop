-- Charge card request notifications.
-- Additive only: one new coops column (with a default), two new tables, one new
-- unique index on charge_cards. No existing column changes, no data rewrite.
--
-- charge_card_notification_recipients: per-coop external addresses that get a
-- mail when a charge card is requested. No account, no rights; just the address.
-- The address is stored lower-cased (CHECK below), so the unique index on
-- ("coopId", "email") is unique on ("coopId", lower(email)), as in
-- 20261202130000_custom_domain_schema.
--
-- charge_card_notification_deliveries: one row per (card, recipient) notice;
-- its unique index makes the trigger send at most once per request and recipient.
--
-- Tenancy (docs/adr/0001-forced-postgres-rls.md): both tables carry a NOT NULL
-- "coopId" with leading-"coopId" indexes, so they take the standard
-- coop_isolation policy in the RLS wave that covers charge_cards (Wave 2a).
-- Composite ("coopId", id) foreign keys keep a delivery, its card and its
-- recipient in one coop (decision 2). charge_cards gets the ("coopId", "id")
-- unique index those keys need.

-- AlterTable
ALTER TABLE "coops" ADD COLUMN     "chargeCardRequestNotificationsEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "charge_card_notification_recipients" (
    "id" TEXT NOT NULL,
    "coopId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "charge_card_notification_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "charge_card_notification_deliveries" (
    "id" TEXT NOT NULL,
    "coopId" TEXT NOT NULL,
    "chargeCardId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "emailLogId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "charge_card_notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "charge_card_notification_recipients_coopId_email_key" ON "charge_card_notification_recipients"("coopId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "charge_card_notification_recipients_coopId_id_key" ON "charge_card_notification_recipients"("coopId", "id");

-- CreateIndex
CREATE INDEX "charge_card_notification_deliveries_coopId_recipientId_idx" ON "charge_card_notification_deliveries"("coopId", "recipientId");

-- CreateIndex
CREATE UNIQUE INDEX "charge_card_notification_deliveries_chargeCardId_recipientI_key" ON "charge_card_notification_deliveries"("chargeCardId", "recipientId");

-- CreateIndex
CREATE UNIQUE INDEX "charge_cards_coopId_id_key" ON "charge_cards"("coopId", "id");

-- AddForeignKey
ALTER TABLE "charge_card_notification_recipients" ADD CONSTRAINT "charge_card_notification_recipients_coopId_fkey" FOREIGN KEY ("coopId") REFERENCES "coops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_card_notification_recipients" ADD CONSTRAINT "charge_card_notification_recipients_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_card_notification_deliveries" ADD CONSTRAINT "charge_card_notification_deliveries_coopId_fkey" FOREIGN KEY ("coopId") REFERENCES "coops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_card_notification_deliveries" ADD CONSTRAINT "charge_card_notification_deliveries_coopId_chargeCardId_fkey" FOREIGN KEY ("coopId", "chargeCardId") REFERENCES "charge_cards"("coopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_card_notification_deliveries" ADD CONSTRAINT "charge_card_notification_deliveries_coopId_recipientId_fkey" FOREIGN KEY ("coopId", "recipientId") REFERENCES "charge_card_notification_recipients"("coopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Stored lower-cased: the unique index then covers lower(email).
ALTER TABLE "charge_card_notification_recipients"
  ADD CONSTRAINT "charge_card_notification_recipients_email_lowercase" CHECK ("email" = lower("email"));

-- ROLLBACK (manual):
--   DROP TABLE "charge_card_notification_deliveries";
--   DROP TABLE "charge_card_notification_recipients";
--   DROP INDEX "charge_cards_coopId_id_key";
--   ALTER TABLE "coops" DROP COLUMN "chargeCardRequestNotificationsEnabled";
