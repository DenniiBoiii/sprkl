-- CreateTable
CREATE TABLE "HostingInterest" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "platform" TEXT,
    "source" TEXT NOT NULL DEFAULT 'landing',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HostingInterest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HostingInterest_email_key" ON "HostingInterest"("email");

-- CreateIndex
CREATE INDEX "HostingInterest_createdAt_idx" ON "HostingInterest"("createdAt");
