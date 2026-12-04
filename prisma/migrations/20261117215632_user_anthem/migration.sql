-- AlterTable
ALTER TABLE "User" ADD COLUMN     "anthemAddedAt" TIMESTAMP(3),
ADD COLUMN     "anthemArtist" TEXT,
ADD COLUMN     "anthemArtwork" TEXT,
ADD COLUMN     "anthemTitle" TEXT,
ADD COLUMN     "anthemTrackId" TEXT;
