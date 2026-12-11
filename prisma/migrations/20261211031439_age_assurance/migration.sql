-- AlterTable
ALTER TABLE "User" ADD COLUMN     "ageDueAt" TIMESTAMP(3),
ADD COLUMN     "ageMethod" TEXT,
ADD COLUMN     "ageRegion" TEXT,
ADD COLUMN     "ageVerifiedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AgeVerification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "region" TEXT,
    "provider" TEXT,
    "reference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgeVerification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgeVerification_userId_createdAt_idx" ON "AgeVerification"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "AgeVerification" ADD CONSTRAINT "AgeVerification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
