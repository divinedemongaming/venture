-- Migration: Add Comment moderation flag
-- Lets Studio's "flag comment" action persist a flag on the real Comment
-- row (separate from PendingComment, which is pre-publish moderation).
ALTER TABLE "Comment" ADD COLUMN "isFlagged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Comment" ADD COLUMN "flaggedAt" TIMESTAMP(3);
