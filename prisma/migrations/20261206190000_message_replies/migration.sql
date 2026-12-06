ALTER TABLE "Message" ADD COLUMN "replyToId" TEXT;
ALTER TABLE "Message" ADD COLUMN "replyPreview" TEXT;
ALTER TABLE "Message" ADD COLUMN "replyAuthor" TEXT;
ALTER TABLE "GroupMessage" ADD COLUMN "replyToId" TEXT;
ALTER TABLE "GroupMessage" ADD COLUMN "replyPreview" TEXT;
ALTER TABLE "GroupMessage" ADD COLUMN "replyAuthor" TEXT;
