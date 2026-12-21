-- AlterTable
ALTER TABLE "Post" ADD COLUMN "idempotencyKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Post_authorId_idempotencyKey_groupId_key" ON "Post"("authorId", "idempotencyKey", "groupId");
