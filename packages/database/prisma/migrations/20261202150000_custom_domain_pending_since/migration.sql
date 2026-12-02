-- Custom domain lifecycle (epic #316, CD-9 #327).
-- Additive only: one nullable column. It anchors the 7-day expiry of a claim
-- that never becomes ACTIVE. Existing rows get NULL.

-- AlterTable
ALTER TABLE "coops" ADD COLUMN     "customDomainPendingSince" TIMESTAMP(3);

-- ROLLBACK (manual):
--   ALTER TABLE "coops" DROP COLUMN "customDomainPendingSince";
