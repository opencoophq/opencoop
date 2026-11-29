-- Additive only. Constant defaults are catalog changes in PostgreSQL 11+,
-- so no table is rewritten. Both coop flags default to off.
ALTER TABLE "coops" ADD COLUMN "dividendCapEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "coops" ADD COLUMN "dividendCapRate" DECIMAL(5,4) NOT NULL DEFAULT 0.06;
ALTER TABLE "coops" ADD COLUMN "dividendSepaExportEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "dividend_periods" ADD COLUMN "capRate" DECIMAL(5,4);
ALTER TABLE "dividend_periods" ADD COLUMN "capRegisterSequenceNumber" INTEGER;

ALTER TABLE "dividend_payouts" ADD COLUMN "uncappedGrossAmount" DECIMAL(12,2);
ALTER TABLE "dividend_payouts" ADD COLUMN "paidInCapital" DECIMAL(12,2);
ALTER TABLE "dividend_payouts" ADD COLUMN "capAmount" DECIMAL(12,2);
ALTER TABLE "dividend_payouts" ADD COLUMN "capDetails" JSONB;
