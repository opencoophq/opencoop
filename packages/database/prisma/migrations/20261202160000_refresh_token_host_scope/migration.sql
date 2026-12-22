-- CD-6 (#326): host-scoped sessions. A refresh token minted on a coop host (custom
-- domain or alias) stores the coop and host it is bound to. Additive and nullable:
-- every existing row stays an unscoped (platform) session.
ALTER TABLE "refresh_tokens"
  ADD COLUMN "scopeCoopId" TEXT,
  ADD COLUMN "scopeHost" TEXT;

ALTER TABLE "refresh_tokens"
  ADD CONSTRAINT "refresh_tokens_scope_pair"
  CHECK (("scopeCoopId" IS NULL) = ("scopeHost" IS NULL));

-- Rollback:
--   ALTER TABLE "refresh_tokens" DROP CONSTRAINT "refresh_tokens_scope_pair";
--   ALTER TABLE "refresh_tokens" DROP COLUMN "scopeCoopId", DROP COLUMN "scopeHost";
