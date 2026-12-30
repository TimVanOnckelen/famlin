-- Trigram indexes for post search (GET /api/posts/search), so a
-- case-insensitive "contains" on post and comment text is answered from an
-- index instead of reading every row.
--
-- pg_trgm ships with PostgreSQL and is a trusted extension since version 13,
-- so the database owner can enable it. On a database where that is not
-- allowed (some managed services), the indexes are skipped with a notice and
-- search keeps working exactly as before, only without the speed-up — the
-- migration must never stop the server from starting.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS "Post_content_trgm_idx" ON "Post" USING GIN ("content" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "Post_milestoneTag_trgm_idx" ON "Post" USING GIN ("milestoneTag" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "Comment_content_trgm_idx" ON "Comment" USING GIN ("content" gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Famlin: search indexes skipped (pg_trgm unavailable): %', SQLERRM;
END
$$;
