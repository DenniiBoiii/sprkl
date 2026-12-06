CREATE TABLE "ChatPin" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "partnerId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChatPin_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ChatPin_userId_partnerId_key" ON "ChatPin"("userId", "partnerId");
CREATE INDEX "ChatPin_userId_idx" ON "ChatPin"("userId");
ALTER TABLE "ChatPin" ADD CONSTRAINT "ChatPin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ChatPreference" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "partnerId" TEXT NOT NULL,
  "mutedUntil" TIMESTAMP(3),
  "archived" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ChatPreference_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ChatPreference_userId_partnerId_key" ON "ChatPreference"("userId", "partnerId");
CREATE INDEX "ChatPreference_userId_idx" ON "ChatPreference"("userId");
ALTER TABLE "ChatPreference" ADD CONSTRAINT "ChatPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "GroupChat" ADD COLUMN "pinnedMessageId" TEXT;
