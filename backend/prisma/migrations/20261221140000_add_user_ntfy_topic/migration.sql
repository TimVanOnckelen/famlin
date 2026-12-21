-- ntfy notification channel: the member's own topic (null = not subscribed).
ALTER TABLE "User" ADD COLUMN "ntfyTopic" TEXT;
