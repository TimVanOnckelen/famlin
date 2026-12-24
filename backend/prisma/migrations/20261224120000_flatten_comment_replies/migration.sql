-- Threading is one level deep: clients render only top-level comments and
-- their direct replies, so replies to replies were invisible (issue #664).
-- Move each of them onto its thread's top-level comment. Data only.
-- The walk starts at top-level comments, so it cannot enter a cycle, and it
-- begins at depth 2, so clean data yields no rows to recurse on or update.
WITH RECURSIVE "deep" ("id", "rootId") AS (
  SELECT "child"."id", "root"."id"
  FROM "Comment" "root"
  JOIN "Comment" "reply" ON "reply"."parentId" = "root"."id"
  JOIN "Comment" "child" ON "child"."parentId" = "reply"."id"
  WHERE "root"."parentId" IS NULL
  UNION ALL
  SELECT "child"."id", "deep"."rootId"
  FROM "deep"
  JOIN "Comment" "child" ON "child"."parentId" = "deep"."id"
)
UPDATE "Comment"
SET "parentId" = "deep"."rootId"
FROM "deep"
WHERE "Comment"."id" = "deep"."id";
