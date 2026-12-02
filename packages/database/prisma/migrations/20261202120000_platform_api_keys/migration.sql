-- Platform API keys (EE-71): an api_keys row with a null coopId spans all coops.
-- Additive: coopId becomes nullable, plus a CHECK. Every existing row has a coopId,
-- so no existing row changes. The API only reads a platform key for a live SYSTEM_ADMIN.
ALTER TABLE "api_keys" ALTER COLUMN "coopId" DROP NOT NULL;

-- A platform key is always read-only. The DB refuses a writable one, whatever the API does.
ALTER TABLE "api_keys"
  ADD CONSTRAINT "api_keys_platform_read_only" CHECK ("coopId" IS NOT NULL OR "scope" = 'READ_ONLY');

-- ROLLBACK (manual; revoke and delete platform keys first, or SET NOT NULL fails):
--   DELETE FROM "api_keys" WHERE "coopId" IS NULL;
--   ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_platform_read_only";
--   ALTER TABLE "api_keys" ALTER COLUMN "coopId" SET NOT NULL;
