-- Ponto Connect go-live. Additive only: new enum, new nullable columns, a new
-- table and a backfill. Existing rows keep working.
--
-- The new enum value DISCONNECT_PENDING is not used in this migration, so
-- ALTER TYPE ... ADD VALUE is safe inside the migration transaction.

-- CreateEnum
CREATE TYPE "PontoAutoMatchRule" AS ENUM ('EXACT_REMAINING', 'ANY_AMOUNT');

-- AlterEnum
ALTER TYPE "PontoConnectionStatus" ADD VALUE 'DISCONNECT_PENDING';

-- AlterTable
ALTER TABLE "bank_transactions" ADD COLUMN     "pontoAccountRowId" TEXT;

-- AlterTable
ALTER TABLE "coops" ADD COLUMN     "pontoAutoMatchRule" "PontoAutoMatchRule" NOT NULL DEFAULT 'EXACT_REMAINING';

-- AlterTable
ALTER TABLE "ponto_connections" ADD COLUMN     "lastRefreshAt" TIMESTAMP(3),
ADD COLUMN     "oauthCodeVerifier" TEXT,
ADD COLUMN     "oauthStartedAt" TIMESTAMP(3),
ADD COLUMN     "oauthStateHash" TEXT,
ADD COLUMN     "pendingRevokeOrganizationId" TEXT,
ADD COLUMN     "revokeAttemptedAt" TIMESTAMP(3),
ALTER COLUMN "accessToken" DROP NOT NULL,
ALTER COLUMN "refreshToken" DROP NOT NULL,
ALTER COLUMN "tokenExpiresAt" DROP NOT NULL;

-- CreateTable
CREATE TABLE "ponto_accounts" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "coopId" TEXT NOT NULL,
    "pontoAccountId" TEXT NOT NULL,
    "iban" TEXT,
    "description" TEXT,
    "currency" TEXT,
    "syncEnabled" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ponto_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ponto_accounts_pontoAccountId_key" ON "ponto_accounts"("pontoAccountId");

-- CreateIndex
CREATE INDEX "ponto_accounts_coopId_idx" ON "ponto_accounts"("coopId");

-- CreateIndex
CREATE INDEX "ponto_accounts_connectionId_idx" ON "ponto_accounts"("connectionId");

-- CreateIndex
CREATE INDEX "bank_transactions_pontoAccountRowId_idx" ON "bank_transactions"("pontoAccountRowId");

-- CreateIndex
CREATE UNIQUE INDEX "ponto_connections_oauthStateHash_key" ON "ponto_connections"("oauthStateHash");

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_pontoAccountRowId_fkey" FOREIGN KEY ("pontoAccountRowId") REFERENCES "ponto_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ponto_accounts" ADD CONSTRAINT "ponto_accounts_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ponto_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ponto_accounts" ADD CONSTRAINT "ponto_accounts_coopId_fkey" FOREIGN KEY ("coopId") REFERENCES "coops"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: one ponto_accounts row per connection that already has a Ponto
-- account id. The first connection (oldest) wins if two coops ever stored the
-- same account id, so the unique index cannot fail this migration.
INSERT INTO "ponto_accounts" ("id", "connectionId", "coopId", "pontoAccountId", "iban", "syncEnabled", "lastSyncAt", "createdAt", "updatedAt")
SELECT concat('pa_', gen_random_uuid()), c."id", c."coopId", c."pontoAccountId", c."iban", true, c."lastSyncAt", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "ponto_connections" c
WHERE c."pontoAccountId" IS NOT NULL
ORDER BY c."createdAt" ASC
ON CONFLICT ("pontoAccountId") DO NOTHING;

-- Link existing Ponto bank rows to that account. Before this migration a coop
-- had at most one Ponto account, so the coop identifies it.
UPDATE "bank_transactions" bt
SET "pontoAccountRowId" = pa."id"
FROM "ponto_accounts" pa
WHERE bt."pontoTransactionId" IS NOT NULL
  AND bt."pontoAccountRowId" IS NULL
  AND bt."coopId" = pa."coopId";
