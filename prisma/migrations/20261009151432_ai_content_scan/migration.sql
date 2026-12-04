-- AlterEnum
ALTER TYPE "PulseStatus" ADD VALUE 'PENDING_REVIEW';

-- AlterTable
ALTER TABLE "Pulse" ADD COLUMN     "aiScanResult" JSONB,
ADD COLUMN     "aiScanStatus" TEXT,
ADD COLUMN     "aiScannedAt" TIMESTAMP(3);
