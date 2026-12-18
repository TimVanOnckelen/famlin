-- CreateIndex
CREATE INDEX "ChatMessage_refPostId_idx" ON "ChatMessage"("refPostId");

-- CreateIndex
CREATE INDEX "Comment_parentId_idx" ON "Comment"("parentId");

-- CreateIndex
CREATE INDEX "Comment_authorId_idx" ON "Comment"("authorId");

-- CreateIndex
CREATE INDEX "Notification_relatedPostId_idx" ON "Notification"("relatedPostId");

-- CreateIndex
CREATE INDEX "Notification_relatedStoryId_idx" ON "Notification"("relatedStoryId");

-- CreateIndex
CREATE INDEX "Notification_relatedChatConversationId_idx" ON "Notification"("relatedChatConversationId");

-- CreateIndex
CREATE INDEX "Notification_createdAt_idx" ON "Notification"("createdAt");

-- CreateIndex
CREATE INDEX "Post_authorId_idx" ON "Post"("authorId");

-- CreateIndex
CREATE INDEX "Story_authorId_idx" ON "Story"("authorId");

