-- CreateTable
CREATE TABLE "GroupCall" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "type" "CallType" NOT NULL,
    "status" "CallStatus" NOT NULL DEFAULT 'RINGING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "participantCount" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "GroupCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GroupCall_callId_key" ON "GroupCall"("callId");

-- CreateIndex
CREATE INDEX "GroupCall_groupId_startedAt_idx" ON "GroupCall"("groupId", "startedAt");

-- CreateIndex
CREATE INDEX "GroupCall_hostId_startedAt_idx" ON "GroupCall"("hostId", "startedAt");

-- AddForeignKey
ALTER TABLE "GroupCall" ADD CONSTRAINT "GroupCall_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "GroupChat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupCall" ADD CONSTRAINT "GroupCall_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
