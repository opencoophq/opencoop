-- Contact page ("Plan een gesprek") reuses migration_requests; topic is null for the migration form.
ALTER TABLE "migration_requests" ADD COLUMN "topic" TEXT;
