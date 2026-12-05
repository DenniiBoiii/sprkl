-- Track when an address opted out of activity mail from the footer link.
ALTER TABLE "User" ADD COLUMN "emailUnsubscribedAt" TIMESTAMP(3);
