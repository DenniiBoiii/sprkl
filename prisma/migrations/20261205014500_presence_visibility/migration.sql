-- AlterTable
ALTER TABLE "User" ADD COLUMN     "showOnlineStatus" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastSeenVisibility" TEXT NOT NULL DEFAULT 'RECENT';
