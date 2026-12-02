-- Coop country (epic #316, CD-2 #318 follow-up).
-- Additive only: one NOT NULL column with a default. Every existing coop gets
-- 'BE'. Nothing is read from coopAddress.country: that field is free text.
-- cnameTargetFor uses this column to pick the alias zone (BE -> opencoop.be,
-- any other code -> opencoop.eu).

-- AlterTable
ALTER TABLE "coops" ADD COLUMN     "country" TEXT NOT NULL DEFAULT 'BE';

-- ISO 3166-1 alpha-2 shape, upper-case. The API also checks the code against
-- the assigned list (@opencoop/shared COUNTRY_CODES).
ALTER TABLE "coops"
  ADD CONSTRAINT "coops_country_iso_alpha2" CHECK ("country" ~ '^[A-Z]{2}$');

-- ROLLBACK (manual):
--   ALTER TABLE "coops" DROP CONSTRAINT "coops_country_iso_alpha2";
--   ALTER TABLE "coops" DROP COLUMN "country";
