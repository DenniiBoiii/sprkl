-- Creator analytics: optional gender identity for aggregate demographics, and
-- a first-party per-view row that powers views, viewer countries, age/gender
-- buckets, and the most-active-time chart.

ALTER TABLE "User" ADD COLUMN "genderIdentity" TEXT;

CREATE TABLE "PulseView" (
    "id" TEXT NOT NULL,
    "pulseId" TEXT NOT NULL,
    "viewerId" TEXT NOT NULL,
    "country" TEXT,
    "localHour" INTEGER,
    "viewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PulseView_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PulseView_viewerId_pulseId_key" ON "PulseView"("viewerId", "pulseId");
CREATE INDEX "PulseView_pulseId_viewedAt_idx" ON "PulseView"("pulseId", "viewedAt");
CREATE INDEX "PulseView_viewerId_idx" ON "PulseView"("viewerId");

ALTER TABLE "PulseView" ADD CONSTRAINT "PulseView_pulseId_fkey" FOREIGN KEY ("pulseId") REFERENCES "Pulse"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PulseView" ADD CONSTRAINT "PulseView_viewerId_fkey" FOREIGN KEY ("viewerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
