-- CreateTable
CREATE TABLE "SecurityScan" (
    "id" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "npmPackages" INTEGER NOT NULL DEFAULT 0,
    "osPackages" INTEGER NOT NULL DEFAULT 0,
    "cvesChecked" INTEGER NOT NULL DEFAULT 0,
    "counts" JSONB NOT NULL,
    "notes" JSONB NOT NULL,
    "error" TEXT,
    "integrity" JSONB,
    "hygiene" JSONB,

    CONSTRAINT "SecurityScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityFinding" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "package" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "vulnId" TEXT NOT NULL,
    "cveId" TEXT,
    "summary" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "cvssScore" DOUBLE PRECISION,
    "exploited" TEXT NOT NULL,
    "layer" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "impact" TEXT NOT NULL,
    "fixVersion" TEXT,
    "fixKind" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "cveCheckedAt" TIMESTAMP(3),
    "alertedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),
    "scanId" TEXT,

    CONSTRAINT "SecurityFinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityFix" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestedBy" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "lockfile" TEXT NOT NULL,
    "pullRequest" TEXT,
    "note" TEXT,

    CONSTRAINT "SecurityFix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityEvent" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "minute" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SecurityFinding_resolvedAt_dismissedAt_severity_idx" ON "SecurityFinding"("resolvedAt", "dismissedAt", "severity");

-- CreateIndex
CREATE INDEX "SecurityFinding_lastSeenAt_idx" ON "SecurityFinding"("lastSeenAt");

-- CreateIndex
CREATE INDEX "SecurityEvent_minute_idx" ON "SecurityEvent"("minute");

-- CreateIndex
CREATE UNIQUE INDEX "SecurityEvent_kind_network_path_minute_key" ON "SecurityEvent"("kind", "network", "path", "minute");

-- AddForeignKey
ALTER TABLE "SecurityFinding" ADD CONSTRAINT "SecurityFinding_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "SecurityScan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
