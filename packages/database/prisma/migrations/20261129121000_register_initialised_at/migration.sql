-- Explicit register initialisation marker (docs/register/formal-register.md, "Write policy").
-- Additive: a nullable column, no table rewrite.
ALTER TABLE "coops" ADD COLUMN "registerInitialisedAt" TIMESTAMP(3);

-- BACKFILL
-- A coop that already has register entries was initialised by its first entry. Only dev
-- databases have entries at this point; production has none. Every other coop stays NULL
-- and still needs the operator backfill.
UPDATE "coops" AS c
SET "registerInitialisedAt" = first_entry."recordedAt"
FROM (
  SELECT "coopId", MIN("recordedAt") AS "recordedAt"
  FROM "register_entries"
  GROUP BY "coopId"
) AS first_entry
WHERE first_entry."coopId" = c."id"
  AND c."registerInitialisedAt" IS NULL;
