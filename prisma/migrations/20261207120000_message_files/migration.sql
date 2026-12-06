ALTER TABLE "Message" ADD COLUMN "fileName" TEXT;
ALTER TABLE "Message" ADD COLUMN "fileSize" INTEGER;
ALTER TABLE "Message" ADD COLUMN "fileMime" TEXT;
ALTER TABLE "GroupMessage" ADD COLUMN "fileName" TEXT;
ALTER TABLE "GroupMessage" ADD COLUMN "fileSize" INTEGER;
ALTER TABLE "GroupMessage" ADD COLUMN "fileMime" TEXT;
