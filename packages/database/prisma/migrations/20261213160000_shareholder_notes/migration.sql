-- Internal shareholder notes (docs/api/shareholder-notes.md). Additive: a new table, a new
-- enum and a new unique index on shareholders. No backfill.
--
-- The unique index and the composite foreign key lock "shareholders" against writes
-- while they are built. Prisma sends this file as one multi-statement script, which
-- Postgres runs as one transaction, so CREATE INDEX CONCURRENTLY cannot be used. The
-- table is small, so the build takes milliseconds. The lock timeout makes the
-- migration fail fast instead of queuing behind a long transaction and blocking every
-- shareholder write behind it (ADR 0001 uses 5s too). On a timeout the DDL rolls
-- back; mark the migration rolled back (`prisma migrate resolve --rolled-back
-- 20261213160000_shareholder_notes`) and deploy again.
SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ShareholderNoteSource" AS ENUM ('dashboard', 'mcp');

-- CreateTable
CREATE TABLE "shareholder_notes" (
    "id" TEXT NOT NULL,
    "coopId" TEXT NOT NULL,
    "shareholderId" TEXT NOT NULL,
    "authorUserId" TEXT,
    "authorLabel" TEXT NOT NULL,
    "source" "ShareholderNoteSource" NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "shareholder_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shareholder_notes_coopId_shareholderId_createdAt_idx" ON "shareholder_notes"("coopId", "shareholderId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "shareholder_notes_authorUserId_idx" ON "shareholder_notes"("authorUserId");

-- CreateIndex
CREATE UNIQUE INDEX "shareholders_coopId_id_key" ON "shareholders"("coopId", "id");

-- AddForeignKey
ALTER TABLE "shareholder_notes" ADD CONSTRAINT "shareholder_notes_coopId_fkey" FOREIGN KEY ("coopId") REFERENCES "coops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shareholder_notes" ADD CONSTRAINT "shareholder_notes_coopId_shareholderId_fkey" FOREIGN KEY ("coopId", "shareholderId") REFERENCES "shareholders"("coopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shareholder_notes" ADD CONSTRAINT "shareholder_notes_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Body rules (the API trims and checks the same): not blank, at most 4000 characters.
ALTER TABLE "shareholder_notes" ADD CONSTRAINT "shareholder_notes_body_length"
  CHECK (char_length(btrim("body")) > 0 AND char_length("body") <= 4000);

-- Forced row level security, ADR 0001 section 2.3 policy template.
-- Fail closed: without a transaction-local app.coop_id a non-exempt role reads 0 rows and
-- every write fails WITH CHECK. ShareholderNotesService binds app.coop_id in each
-- transaction (apps/api/src/common/rls/coop-context.ts).
-- Until the ADR role split, the runtime role is the bootstrap superuser, which bypasses
-- RLS, so this changes nothing in production behaviour today.
CREATE POLICY coop_isolation ON "shareholder_notes" AS PERMISSIVE FOR ALL TO PUBLIC
  USING      ("coopId" = nullif(current_setting('app.coop_id', true), ''))
  WITH CHECK ("coopId" = nullif(current_setting('app.coop_id', true), ''));

-- owner_maintenance needs the opencoop_owner role, which the ADR role split (rollout
-- step 2) creates. Where it exists, create the policy now; otherwise the role split must
-- create it for this table (listed in docs/adr/0001-forced-postgres-rls.md follow-ups).
-- No platform_read policy: notes are free text about a person and platform tools only
-- return aggregates.
DO $rls$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'opencoop_owner') THEN
    CREATE POLICY owner_maintenance ON "shareholder_notes" AS PERMISSIVE FOR ALL TO opencoop_owner
      USING (true) WITH CHECK (true);
  END IF;
END
$rls$;

ALTER TABLE "shareholder_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shareholder_notes" FORCE ROW LEVEL SECURITY;
