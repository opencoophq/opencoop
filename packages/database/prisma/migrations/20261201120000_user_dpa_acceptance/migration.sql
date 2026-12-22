-- DPA acceptance at sign-up, next to the existing terms acceptance.
-- Additive: nullable columns, no default, no backfill. Existing users stay NULL.
ALTER TABLE "users" ADD COLUMN "dpaAcceptedAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "dpaVersion" TEXT;

-- ROLLBACK (manual):
--   ALTER TABLE "users" DROP COLUMN "dpaVersion";
--   ALTER TABLE "users" DROP COLUMN "dpaAcceptedAt";
