-- Read-only API tokens and a "via ..." label on what a token writes
-- (issue #665). Existing tokens keep write access; existing posts and
-- comments stay unlabelled, since what made them was never recorded.
ALTER TABLE "ApiToken" ADD COLUMN "readOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ApiToken" ADD COLUMN "publicName" TEXT;

ALTER TABLE "Post" ADD COLUMN "viaIntegration" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Post" ADD COLUMN "viaIntegrationName" TEXT;

ALTER TABLE "Comment" ADD COLUMN "viaIntegration" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Comment" ADD COLUMN "viaIntegrationName" TEXT;
