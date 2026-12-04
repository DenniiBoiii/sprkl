-- AlterTable
ALTER TABLE "Pulse" ADD COLUMN     "hashtags" TEXT[] DEFAULT ARRAY[]::TEXT[];
