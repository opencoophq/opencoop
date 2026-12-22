-- Custom domain, alias and slug history (epic #316, CD-3 #319).
-- Additive only: new enum, new columns with defaults or NULL, one new table.
-- No existing column changes. Nothing reads these columns yet.

-- CreateEnum
CREATE TYPE "CustomDomainStatus" AS ENUM ('NONE', 'PENDING_DNS', 'PENDING_CERT', 'ACTIVE', 'FAILED');

-- AlterTable
ALTER TABLE "coops" ADD COLUMN     "aliasEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "customDomain" TEXT,
ADD COLUMN     "customDomainCfId" TEXT,
ADD COLUMN     "customDomainCheckedAt" TIMESTAMP(3),
ADD COLUMN     "customDomainFailureReason" TEXT,
ADD COLUMN     "customDomainProofToken" TEXT,
ADD COLUMN     "customDomainRevision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "customDomainStatus" "CustomDomainStatus" NOT NULL DEFAULT 'NONE';

-- One coop per host. The host is stored lower-cased, so the unique index
-- compares hosts case-insensitively. The DB refuses a mixed-case value.
CREATE UNIQUE INDEX "coops_customDomain_key" ON "coops"("customDomain");
ALTER TABLE "coops"
  ADD CONSTRAINT "coops_custom_domain_lowercase" CHECK ("customDomain" = lower("customDomain"));

-- CreateTable
CREATE TABLE "coop_slugs" (
    "id" TEXT NOT NULL,
    "coopId" TEXT,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "coop_slugs_pkey" PRIMARY KEY ("id")
);

-- A slug is never released: unique across all coops, current and retired.
CREATE UNIQUE INDEX "coop_slugs_slug_key" ON "coop_slugs"("slug");

-- CreateIndex
CREATE INDEX "coop_slugs_coopId_idx" ON "coop_slugs"("coopId");

-- The row outlives its coop (SET NULL), so a deleted coop's slug stays taken.
ALTER TABLE "coop_slugs" ADD CONSTRAINT "coop_slugs_coopId_fkey" FOREIGN KEY ("coopId") REFERENCES "coops"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed every existing coop's current slug. Idempotent: a re-run inserts nothing.
INSERT INTO "coop_slugs" ("id", "coopId", "slug", "createdAt")
SELECT gen_random_uuid()::text, c."id", c."slug", c."createdAt"
FROM "coops" c
ON CONFLICT ("slug") DO NOTHING;

-- ROLLBACK (manual; drops the slug history):
--   DROP TABLE "coop_slugs";
--   ALTER TABLE "coops" DROP CONSTRAINT "coops_custom_domain_lowercase";
--   DROP INDEX "coops_customDomain_key";
--   ALTER TABLE "coops" DROP COLUMN "aliasEnabled", DROP COLUMN "customDomain",
--     DROP COLUMN "customDomainCfId", DROP COLUMN "customDomainCheckedAt",
--     DROP COLUMN "customDomainFailureReason", DROP COLUMN "customDomainProofToken",
--     DROP COLUMN "customDomainRevision", DROP COLUMN "customDomainStatus";
--   DROP TYPE "CustomDomainStatus";
