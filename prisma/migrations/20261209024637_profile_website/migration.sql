-- DropIndex
DROP INDEX "LiveStream_hostId_startedAt_idx";

-- DropIndex
DROP INDEX "LiveStream_status_idx";

-- DropIndex
DROP INDEX "QrLogin_expiresAt_idx";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "website" TEXT,
ADD COLUMN     "websiteUpdatedAt" TIMESTAMP(3);
