-- EU reverse charge needs a system-admin approval (#366).
-- Additive only: five nullable columns on coops, no backfill. Existing coops
-- stay unapproved, so an EU checkout outside BE pays 21% until approved.

-- AlterTable
ALTER TABLE "coops" ADD COLUMN     "reverseChargeApprovedAt" TIMESTAMP(3),
ADD COLUMN     "reverseChargeApprovedById" TEXT,
ADD COLUMN     "reverseChargeApprovedVat" TEXT,
ADD COLUMN     "reverseChargeRequestedAt" TIMESTAMP(3),
ADD COLUMN     "reverseChargeRequestedVat" TEXT;

-- ROLLBACK (manual):
--   ALTER TABLE "coops" DROP COLUMN "reverseChargeApprovedAt",
--     DROP COLUMN "reverseChargeApprovedById", DROP COLUMN "reverseChargeApprovedVat",
--     DROP COLUMN "reverseChargeRequestedAt", DROP COLUMN "reverseChargeRequestedVat";
