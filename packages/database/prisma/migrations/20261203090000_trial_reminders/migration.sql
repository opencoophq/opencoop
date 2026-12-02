-- Trial reminder emails (#353).
-- Additive only: one new enum and one new table. No existing column changes.
-- One row per (coop, kind) sent; the unique index keeps each reminder to once.

-- CreateEnum
CREATE TYPE "TrialReminderKind" AS ENUM ('DAYS_7', 'DAYS_1', 'ENDED');

-- CreateTable
CREATE TABLE "trial_reminders" (
    "id" TEXT NOT NULL,
    "coopId" TEXT NOT NULL,
    "kind" "TrialReminderKind" NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trial_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "trial_reminders_coopId_kind_key" ON "trial_reminders"("coopId", "kind");

-- AddForeignKey
ALTER TABLE "trial_reminders" ADD CONSTRAINT "trial_reminders_coopId_fkey" FOREIGN KEY ("coopId") REFERENCES "coops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ROLLBACK (manual):
--   DROP TABLE "trial_reminders";
--   DROP TYPE "TrialReminderKind";
