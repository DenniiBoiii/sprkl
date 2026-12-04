import type { PrismaClient } from "@prisma/client"
import { PulseStatus } from "@prisma/client"

// ---------------------------------------------------------------------------
// Circles expiry enforcement (roadmap item 5).
//
// Circle posts are *queried* behind `expiresAt > now` everywhere, so visitors
// never see an expired post even before this job runs. What's missing is the
// lifecycle itself: rows that passed their window stayed `ACTIVE` forever.
// This flips them to `EXPIRED` so the state is real (future queries that
// forget the `expiresAt` filter still get the truth) and the timestamps in
// `GET /pulses` moderation contexts stay honest. Rows are NOT deleted —
// 24h stories disappearing completely from a user's own history is a product
// choice we haven't made, and deletion would also cascade likes/comments.
// ---------------------------------------------------------------------------

export async function expireCirclePulses(prisma: PrismaClient): Promise<number> {
  const result = await prisma.pulse.updateMany({
    where: { status: PulseStatus.ACTIVE, expiresAt: { lte: new Date() } },
    data: { status: PulseStatus.EXPIRED },
  })
  return result.count
}

export function startCircleExpiryJob(prisma: PrismaClient) {
  const EXPIRY_INTERVAL_MS = Number(process.env.GLINT_EXPIRY_INTERVAL_MS ?? 60_000)

  const run = async () => {
    try {
      const marked = await expireCirclePulses(prisma)
      if (marked > 0) console.log(`[expiry] marked ${marked} circle post(s) as EXPIRED`)
    } catch (err) {
      // The job must never take the API down — log and carry on.
      console.error("[expiry] job failed:", err)
    }
  }

  // Run once at startup too, so anything that expired while the server was
  // down gets caught up without waiting a full interval.
  void run()
  const interval = setInterval(run, EXPIRY_INTERVAL_MS)
  // Don't keep the process alive just for the job; the API server does that.
  if (typeof interval.unref === "function") interval.unref()
  return interval
}