-- AlterTable
ALTER TABLE "Pulse" ADD COLUMN     "captionsAt" TIMESTAMP(3),
ADD COLUMN     "captionsLang" TEXT,
ADD COLUMN     "captionsStatus" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "captionsVtt" TEXT;
