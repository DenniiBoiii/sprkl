-- CreateEnum
CREATE TYPE "EventKind" AS ENUM ('CASUAL', 'BUSINESS');

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "kind" "EventKind" NOT NULL DEFAULT 'CASUAL',
ADD COLUMN     "organizationName" TEXT;

-- CreateIndex
CREATE INDEX "Event_kind_status_startsAt_idx" ON "Event"("kind", "status", "startsAt");
