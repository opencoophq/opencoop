-- EE-75: additive only. Existing rows get billingMode = STRIPE and
-- planLimitsEnforced = false, which keeps their plan, trial, read-only state
-- and features exactly as before. No UPDATE of existing rows.
CREATE TYPE "BillingMode" AS ENUM ('STRIPE', 'INVOICE');

ALTER TABLE "coops" ADD COLUMN "billingMode" "BillingMode" NOT NULL DEFAULT 'STRIPE';
ALTER TABLE "coops" ADD COLUMN "planLimitsEnforced" BOOLEAN NOT NULL DEFAULT false;
