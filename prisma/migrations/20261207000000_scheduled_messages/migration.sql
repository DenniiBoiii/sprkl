CREATE TABLE "ScheduledMessage" (
  "id" TEXT NOT NULL,
  "senderId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "mediaKey" TEXT,
  "mediaType" TEXT,
  "scheduledAt" TIMESTAMP(3) NOT NULL,
  "sentAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ScheduledMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ScheduledMessage_scheduledAt_idx" ON "ScheduledMessage"("scheduledAt");
CREATE INDEX "ScheduledMessage_senderId_sentAt_idx" ON "ScheduledMessage"("senderId", "sentAt");
