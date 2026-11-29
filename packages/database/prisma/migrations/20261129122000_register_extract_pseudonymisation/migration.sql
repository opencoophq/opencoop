-- Pseudonymisation of register extracts (docs/register/extract-retention.md).
-- Additive only: two nullable columns, a CHECK and an index. No existing row changes.
-- The UPDATE trigger on register_extracts stays: a pseudonymised row replaces the
-- old row (DELETE + INSERT with the same id) in one transaction.

-- AlterTable
ALTER TABLE "register_extracts" ADD COLUMN "originalContentHash" TEXT,
ADD COLUMN "pseudonymisedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "register_extracts_originalContentHash_idx" ON "register_extracts"("originalContentHash");

-- Both set (pseudonymised) or both null (as issued). The original fingerprint has the
-- same form as contentHash. The IS NOT NULL tests matter: `NULL ~ ...` is NULL, and a
-- CHECK accepts NULL.
ALTER TABLE "register_extracts"
  ADD CONSTRAINT "register_extracts_pseudonymised_check" CHECK (
    ("pseudonymisedAt" IS NULL AND "originalContentHash" IS NULL)
    OR (
      "pseudonymisedAt" IS NOT NULL
      AND "originalContentHash" IS NOT NULL
      AND "originalContentHash" ~ '^[0-9a-f]{64}$'
    )
  );
