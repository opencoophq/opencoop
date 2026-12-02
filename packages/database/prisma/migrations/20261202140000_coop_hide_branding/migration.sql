-- Hide OpenCoop branding for Pro coops (epic #316, CD-11 #325).
-- Additive only: one new column with a default. Every existing coop keeps
-- branding shown. The API applies the flag only while the plan is PROFESSIONAL.

-- AlterTable
ALTER TABLE "coops" ADD COLUMN     "hideBranding" BOOLEAN NOT NULL DEFAULT false;

-- ROLLBACK (manual; drops the stored choice):
--   ALTER TABLE "coops" DROP COLUMN "hideBranding";
