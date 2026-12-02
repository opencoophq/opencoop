-- CreateEnum
CREATE TYPE "VotingCapBasis" AS ENUM ('PRESENT_OR_REPRESENTED', 'ALL_VOTES');

-- CreateEnum
CREATE TYPE "VoteWeightReason" AS ENUM ('NOT_A_MEMBER', 'NO_VOTING_CLASS', 'UNPAID_CALL', 'CAPPED');

-- AlterTable
ALTER TABLE "coops" ADD COLUMN     "suspendVotesOnUnpaidCall" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "votingCapBasis" "VotingCapBasis" NOT NULL DEFAULT 'PRESENT_OR_REPRESENTED',
ADD COLUMN     "votingCapEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "votingCapIncludesProxies" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "votingCapPercent" DECIMAL(5,2) NOT NULL DEFAULT 10;

-- AlterTable
ALTER TABLE "meetings" ADD COLUMN     "recordDate" DATE;

-- AlterTable
ALTER TABLE "resolutions" ADD COLUMN     "cappedVotesAbstain" DECIMAL(18,6),
ADD COLUMN     "cappedVotesAgainst" DECIMAL(18,6),
ADD COLUMN     "cappedVotesFor" DECIMAL(18,6),
ADD COLUMN     "votingRules" JSONB,
ADD COLUMN     "weightsKnownAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "votes" ADD COLUMN     "cappedWeight" DECIMAL(18,6),
ADD COLUMN     "rawWeight" INTEGER,
ADD COLUMN     "weightReasons" "VoteWeightReason"[] DEFAULT ARRAY[]::"VoteWeightReason"[];


-- ----------------------------------------------------------------------------
-- Integrity rules Prisma cannot express. Hand-written; not part of the drift
-- check (prisma migrate diff ignores CHECK constraints).
-- ----------------------------------------------------------------------------

-- docs/meetings/voting-cap.md §2: the cap is more than 0 and at most 100 percent.
ALTER TABLE "coops"
  ADD CONSTRAINT "coops_voting_cap_percent_range_check"
    CHECK ("votingCapPercent" > 0 AND "votingCapPercent" <= 100);
