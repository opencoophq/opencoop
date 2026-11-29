-- CreateEnum
CREATE TYPE "RegisterEntryType" AS ENUM ('ISSUE', 'PAYMENT', 'TRANSFER', 'WITHDRAWAL', 'EXCLUSION', 'REPAYMENT', 'CORRECTION');

-- CreateEnum
CREATE TYPE "RegisterActorType" AS ENUM ('USER', 'SYSTEM', 'UNKNOWN_BACKFILL');

-- CreateEnum
CREATE TYPE "RegisterEntryOrigin" AS ENUM ('LIVE', 'BACKFILL');

-- CreateEnum
CREATE TYPE "RegisterSourceType" AS ENUM ('REGISTRATION', 'PAYMENT', 'MANUAL', 'EXIT_PAYOUT');

-- CreateEnum
CREATE TYPE "RegisterExtractScope" AS ENUM ('MEMBER', 'FULL');

-- AlterTable
ALTER TABLE "coops" ADD COLUMN     "formalRegisterEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "register_entries" (
    "id" TEXT NOT NULL,
    "coopId" TEXT NOT NULL,
    "sequenceNumber" INTEGER NOT NULL,
    "entryType" "RegisterEntryType" NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "shareholderId" TEXT NOT NULL,
    "counterpartyShareholderId" TEXT,
    "shareClassId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "paidInAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "pricePerShare" DECIMAL(10,2),
    "lotId" TEXT,
    "counterpartyLotId" TEXT,
    "groupId" TEXT,
    "transferReason" "TransferReason",
    "correctsEntryId" TEXT,
    "note" TEXT,
    "actorType" "RegisterActorType" NOT NULL,
    "actorUserId" TEXT,
    "origin" "RegisterEntryOrigin" NOT NULL,
    "sourceType" "RegisterSourceType" NOT NULL,
    "sourceId" TEXT,
    "sourceRevision" INTEGER NOT NULL DEFAULT 0,
    "previousHash" TEXT,
    "entryHash" TEXT NOT NULL,

    CONSTRAINT "register_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "register_extracts" (
    "id" TEXT NOT NULL,
    "coopId" TEXT NOT NULL,
    "scope" "RegisterExtractScope" NOT NULL,
    "shareholderId" TEXT,
    "asOf" DATE NOT NULL,
    "language" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "lastSequenceNumber" INTEGER NOT NULL,
    "generatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "register_extracts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "register_entries_correctsEntryId_key" ON "register_entries"("correctsEntryId");

-- CreateIndex
CREATE INDEX "register_entries_coopId_effectiveDate_idx" ON "register_entries"("coopId", "effectiveDate");

-- CreateIndex
CREATE INDEX "register_entries_shareholderId_idx" ON "register_entries"("shareholderId");

-- CreateIndex
CREATE INDEX "register_entries_counterpartyShareholderId_idx" ON "register_entries"("counterpartyShareholderId");

-- CreateIndex
CREATE INDEX "register_entries_coopId_lotId_idx" ON "register_entries"("coopId", "lotId");

-- CreateIndex
CREATE UNIQUE INDEX "register_entries_coopId_sequenceNumber_key" ON "register_entries"("coopId", "sequenceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "register_entries_coopId_sourceType_sourceId_entryType_sourc_key" ON "register_entries"("coopId", "sourceType", "sourceId", "entryType", "sourceRevision");

-- CreateIndex
CREATE INDEX "register_extracts_coopId_createdAt_idx" ON "register_extracts"("coopId", "createdAt");

-- CreateIndex
CREATE INDEX "register_extracts_contentHash_idx" ON "register_extracts"("contentHash");

-- AddForeignKey
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_coopId_fkey" FOREIGN KEY ("coopId") REFERENCES "coops"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_shareholderId_fkey" FOREIGN KEY ("shareholderId") REFERENCES "shareholders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_counterpartyShareholderId_fkey" FOREIGN KEY ("counterpartyShareholderId") REFERENCES "shareholders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_shareClassId_fkey" FOREIGN KEY ("shareClassId") REFERENCES "share_classes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_correctsEntryId_fkey" FOREIGN KEY ("correctsEntryId") REFERENCES "register_entries"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "register_extracts" ADD CONSTRAINT "register_extracts_coopId_fkey" FOREIGN KEY ("coopId") REFERENCES "coops"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "register_extracts" ADD CONSTRAINT "register_extracts_shareholderId_fkey" FOREIGN KEY ("shareholderId") REFERENCES "shareholders"("id") ON DELETE CASCADE ON UPDATE NO ACTION;


-- ----------------------------------------------------------------------------
-- Integrity rules Prisma cannot express. Hand-written; not part of the drift
-- check (prisma migrate diff ignores CHECK constraints and triggers).
-- ----------------------------------------------------------------------------

ALTER TABLE "register_entries"
  ADD CONSTRAINT "register_entries_sequence_positive_check" CHECK ("sequenceNumber" > 0),
  ADD CONSTRAINT "register_entries_non_negative_check"
    CHECK ("quantity" >= 0 AND "amount" >= 0 AND "paidInAmount" >= 0),
  ADD CONSTRAINT "register_entries_transfer_parties_check"
    CHECK (("entryType" = 'TRANSFER') = ("counterpartyShareholderId" IS NOT NULL)
           AND ("counterpartyShareholderId" IS NULL OR "counterpartyShareholderId" <> "shareholderId")),
  ADD CONSTRAINT "register_entries_correction_target_check"
    CHECK (("entryType" = 'CORRECTION') = ("correctsEntryId" IS NOT NULL)),
  ADD CONSTRAINT "register_entries_actor_check"
    CHECK (("actorType" = 'USER') = ("actorUserId" IS NOT NULL)),
  ADD CONSTRAINT "register_entries_hash_check"
    CHECK ("entryHash" ~ '^[0-9a-f]{64}$' AND ("previousHash" IS NULL OR "previousHash" ~ '^[0-9a-f]{64}$'));

ALTER TABLE "register_extracts"
  ADD CONSTRAINT "register_extracts_scope_check"
    CHECK (("scope" = 'MEMBER') = ("shareholderId" IS NOT NULL)),
  ADD CONSTRAINT "register_extracts_hash_check" CHECK ("contentHash" ~ '^[0-9a-f]{64}$');

-- Append-only: no UPDATE, ever.
CREATE FUNCTION "register_reject_update"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: UPDATE of row % is not allowed', TG_TABLE_NAME, OLD."id"
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "register_entries_no_update"
  BEFORE UPDATE ON "register_entries"
  FOR EACH ROW EXECUTE FUNCTION "register_reject_update"();

CREATE TRIGGER "register_extracts_no_update"
  BEFORE UPDATE ON "register_extracts"
  FOR EACH ROW EXECUTE FUNCTION "register_reject_update"();

-- No DELETE while the coop exists. Deleting the coop itself (tenant removal)
-- cascades: by then the coop row is already gone, so the cascade is allowed.
CREATE FUNCTION "register_entries_reject_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "coops" WHERE "id" = OLD."coopId") THEN
    RAISE EXCEPTION 'register_entries is append-only: DELETE of entry % is not allowed', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER "register_entries_no_delete"
  BEFORE DELETE ON "register_entries"
  FOR EACH ROW EXECUTE FUNCTION "register_entries_reject_delete"();

-- Insert guard: tenant consistency, gap-free sequence, hash chain link, monotonic
-- recordedAt, valid correction target. Writers serialise per coop with
-- pg_advisory_xact_lock; a writer that does not gets a unique violation, not a gap.
CREATE FUNCTION "register_entries_check_insert"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  prev RECORD;
  target RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "shareholders" WHERE "id" = NEW."shareholderId" AND "coopId" = NEW."coopId") THEN
    RAISE EXCEPTION 'register entry shareholder % does not belong to coop %', NEW."shareholderId", NEW."coopId";
  END IF;
  IF NEW."counterpartyShareholderId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "shareholders" WHERE "id" = NEW."counterpartyShareholderId" AND "coopId" = NEW."coopId"
  ) THEN
    RAISE EXCEPTION 'register entry counterparty % does not belong to coop %', NEW."counterpartyShareholderId", NEW."coopId";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "share_classes" WHERE "id" = NEW."shareClassId" AND "coopId" = NEW."coopId") THEN
    RAISE EXCEPTION 'register entry share class % does not belong to coop %', NEW."shareClassId", NEW."coopId";
  END IF;

  SELECT "sequenceNumber", "entryHash", "recordedAt" INTO prev
    FROM "register_entries" WHERE "coopId" = NEW."coopId"
    ORDER BY "sequenceNumber" DESC LIMIT 1;
  IF NOT FOUND THEN
    IF NEW."sequenceNumber" <> 1 OR NEW."previousHash" IS NOT NULL THEN
      RAISE EXCEPTION 'first register entry of coop % must have sequence 1 and no previousHash', NEW."coopId";
    END IF;
  ELSE
    IF NEW."sequenceNumber" <> prev."sequenceNumber" + 1 THEN
      RAISE EXCEPTION 'register sequence % for coop % must be %', NEW."sequenceNumber", NEW."coopId", prev."sequenceNumber" + 1;
    END IF;
    IF NEW."previousHash" IS DISTINCT FROM prev."entryHash" THEN
      RAISE EXCEPTION 'register entry % of coop % does not link to the previous entryHash', NEW."sequenceNumber", NEW."coopId";
    END IF;
    IF NEW."recordedAt" < prev."recordedAt" THEN
      RAISE EXCEPTION 'register entry % of coop % is recorded before the previous entry', NEW."sequenceNumber", NEW."coopId";
    END IF;
  END IF;

  IF NEW."correctsEntryId" IS NOT NULL THEN
    SELECT "coopId", "entryType" INTO target FROM "register_entries" WHERE "id" = NEW."correctsEntryId";
    IF NOT FOUND OR target."coopId" <> NEW."coopId" THEN
      RAISE EXCEPTION 'correction target % is not an entry of coop %', NEW."correctsEntryId", NEW."coopId";
    END IF;
    IF target."entryType" = 'CORRECTION' THEN
      RAISE EXCEPTION 'a CORRECTION entry cannot itself be corrected; append a new entry instead';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "register_entries_insert_guard"
  BEFORE INSERT ON "register_entries"
  FOR EACH ROW EXECUTE FUNCTION "register_entries_check_insert"();
