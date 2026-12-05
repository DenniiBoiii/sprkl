-- Live streaming v1: host-only WebRTC rooms with lightweight history.

CREATE TABLE "LiveStream" (
    "id" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'LIVE',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "peakViewers" INTEGER NOT NULL DEFAULT 0,
    "totalJoins" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "LiveStream_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LiveStream_hostId_startedAt_idx" ON "LiveStream"("hostId", "startedAt");
CREATE INDEX "LiveStream_status_idx" ON "LiveStream"("status");

ALTER TABLE "LiveStream" ADD CONSTRAINT "LiveStream_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
