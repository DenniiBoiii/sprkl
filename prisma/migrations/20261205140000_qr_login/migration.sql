-- Device-to-device QR sign-in: short-lived codes approved by a logged-in device.

CREATE TABLE "QrLogin" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "verifierHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),
    "requester" TEXT,
    "approver" TEXT,

    CONSTRAINT "QrLogin_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "QrLogin_code_key" ON "QrLogin"("code");
CREATE INDEX "QrLogin_expiresAt_idx" ON "QrLogin"("expiresAt");

ALTER TABLE "QrLogin" ADD CONSTRAINT "QrLogin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
