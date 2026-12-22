// One-off backfill: transcribe existing video pulses that have no captions,
// newest first. Run inside the API container (it has ffmpeg, whisper-cli and
// the model) or on any host with a whisper install:
//
//   npm run captions:backfill            # up to 20 videos
//   npm run captions:backfill -- 60      # up to 60 videos
//
// This is deliberately explicit: a VPS should not start transcribing a whole
// back catalogue on every deploy. New videos are queued automatically.
import { PrismaClient } from "@prisma/client"
import { captionsAvailable, generateCaptions } from "../server/captions"

const prisma = new PrismaClient()

async function main() {
  const limit = Math.max(1, Math.min(500, Number(process.argv[2] || 20)))
  if (!captionsAvailable()) {
    console.error("whisper is not available on this host; check WHISPER_BIN and WHISPER_MODEL")
    process.exitCode = 1
    return
  }
  const rows = await prisma.pulse.findMany({
    where: { mediaType: "VIDEO", captionsStatus: "NONE" },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, caption: true, createdAt: true },
  })
  console.log(`backfilling captions for ${rows.length} video(s)`)
  let ready = 0
  for (const row of rows) {
    const started = Date.now()
    try {
      const status = await generateCaptions(row.id)
      if (status === "READY") ready += 1
      console.log(`${row.id} ${status} in ${((Date.now() - started) / 1000).toFixed(1)}s`)
    } catch (err: any) {
      console.error(`${row.id} FAILED: ${err?.message || err}`)
    }
  }
  console.log(`done: ${ready}/${rows.length} captioned`)
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
