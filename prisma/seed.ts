import { PrismaClient, Topic, UserRole, NotificationType } from "@prisma/client"
import crypto from "node:crypto"
import bcrypt from "bcryptjs"
import { ensureMediaDirs, existsKey, ffmpegAvailable, generateDemoClip } from "../server/media"

const prisma = new PrismaClient()

// Demo users share one password for local testing. Supply it explicitly with
// SEED_PASSWORD when you seed a database you care about. Without it, a random
// password is generated and printed once, so no working credential is checked
// into the repository.
const DEMO_PASSWORD = process.env.SEED_PASSWORD || crypto.randomBytes(12).toString("base64url")
if (!process.env.SEED_PASSWORD) {
  console.log(`[seed] generated demo password: ${DEMO_PASSWORD}`)
}

// ---------------------------------------------------------------------------
// Demo media
//
// Until the media pipeline existed, every seeded pulse carried
// videoKey/thumbnailKey "placeholder" and rendered as a gradient. Now the seed
// generates real, playable 720x1280/9:16 H.264-High clips (8s, brand-colored
// moving gradients) with ffmpeg — so a fresh seed shows actual video in the
// feed, not placeholders. If ffmpeg isn't installed, it silently falls back to
// the placeholder keys and the gradient rendering, exactly as before.
//
// Keys are deterministic (a fixed id per clip) so re-seeding doesn't leave
// orphaned files: the generator skips any clip that already exists on disk.
// ---------------------------------------------------------------------------

const demoId = (n: number) => `5eed${String(n).padStart(28, "0")}`

const DEMO_CLIPS = [
  { key: demoId(1), seconds: 8, seed: 11, colors: ["#A7DF70", "#2F5C3E", "#4FBF8B", "#1F4A3A"] },
  { key: demoId(2), seconds: 7, seed: 23, colors: ["#325B4B", "#8FBF6B", "#C4DE6E", "#556B2F"] },
  { key: demoId(3), seconds: 9, seed: 37, colors: ["#6FE0A8", "#0A100C", "#4FBF8B", "#325B4B"] },
].map((c) => ({
  ...c,
  videoKey: `videos/${c.key}.mp4`,
  thumbnailKey: `thumbs/${c.key}.jpg`,
}))

async function ensureDemoClips(): Promise<void> {
  if (!(await ffmpegAvailable())) {
    console.warn("ffmpeg not found — seeding placeholder media (gradient placeholders) instead")
    return
  }
  ensureMediaDirs()
  for (const clip of DEMO_CLIPS) {
    if (existsKey(clip.videoKey) && existsKey(clip.thumbnailKey)) continue
    try {
      await generateDemoClip(clip.videoKey, clip.thumbnailKey, {
        durationSeconds: clip.seconds,
        colors: clip.colors,
        seed: clip.seed,
      })
    } catch (err) {
      console.warn(`couldn't generate demo clip ${clip.key}:`, err)
    }
  }
}

// Media fields for the nth seeded pulse — the real clip if it's on disk, else
// the legacy placeholder that renders as a gradient.
function demoMedia(i: number) {
  const clip = DEMO_CLIPS[i % DEMO_CLIPS.length]
  if (existsKey(clip.videoKey) && existsKey(clip.thumbnailKey)) {
    return { videoKey: clip.videoKey, thumbnailKey: clip.thumbnailKey, duration: clip.seconds, aspectRatio: "9:16" }
  }
  return { videoKey: "placeholder", thumbnailKey: "placeholder", duration: clip.seconds, aspectRatio: "9:16" }
}

async function main() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10)
  await ensureDemoClips()

  // --- Users (kept across re-seeds) ---
  const user1 = await prisma.user.upsert({
    where: { username: "nocturnal_kit" },
    update: {},
    create: {
      username: "nocturnal_kit",
      passwordHash,
      displayName: "nocturnal.kit",
      dateOfBirth: new Date("1999-03-14"),
      avatarUrl: "/avatars/nocturnal_kit.jpg",
      bio: "3am kitchen chemistry enthusiast",
      // Seeded as ADMIN so a fresh database can open the owner console
      // without a manual promotion. (The real owner account is @kbhole.)
      role: UserRole.ADMIN,
    },
  })

  const user2 = await prisma.user.upsert({
    where: { username: "wrenlow" },
    update: {},
    create: {
      username: "wrenlow",
      passwordHash,
      displayName: "wrenlow",
      dateOfBirth: new Date("1997-11-02"),
      avatarUrl: "/avatars/wrenlow.jpg",
      bio: "trickster and content creator",
      // Seeded as MODERATOR (arbitrary pick) so there's a testable account
      // for the moderation queue without needing to manually promote
      // someone via Prisma Studio first.
      role: UserRole.MODERATOR,
    },
  })

  const user3 = await prisma.user.upsert({
    where: { username: "ferro_static" },
    update: {},
    create: {
      username: "ferro_static",
      passwordHash,
      displayName: "ferro.static",
      dateOfBirth: new Date("2001-06-21"),
      avatarUrl: "/avatars/ferro_static.jpg",
      bio: "printer whisperer",
    },
  })

  const user4 = await prisma.user.upsert({
    where: { username: "plainsight" },
    update: {},
    create: {
      username: "plainsight",
      passwordHash,
      displayName: "plainsight",
      dateOfBirth: new Date("1995-09-08"),
      avatarUrl: "/avatars/plainsight.jpg",
      bio: "gas station snack connoisseur",
    },
  })

  const user5 = await prisma.user.upsert({
    where: { username: "half_moon_diner" },
    update: {},
    create: {
      username: "half_moon_diner",
      passwordHash,
      displayName: "half moon diner",
      dateOfBirth: new Date("1993-01-30"),
      avatarUrl: "/avatars/half_moon_diner.jpg",
      bio: "closing time playlist curator",
    },
  })

  // --- Wipe all content + the social graph, then recreate it ---
  // This is what makes the seed idempotent: running it twice used to
  // duplicate every pulse/comment/like (the feed showed each post twice).
  // Accounts above survive; everything below is derived seed content and
  // is rebuilt fresh every run. Circles posts in particular MUST be
  // recreated on each run — they expire 24h after seeding, so an old seed
  // leaves Circles completely empty.
  await prisma.$transaction([
    prisma.appeal.deleteMany(),
    prisma.flag.deleteMany(),
    prisma.comment.deleteMany(),
    prisma.like.deleteMany(),
    prisma.notification.deleteMany(),
    prisma.message.deleteMany(),
    prisma.follow.deleteMany(),
    prisma.pulse.deleteMany(),
  ])

  // --- Pulse feed content (evergreen — expiresAt stays null) ---
  // Individual creates so we capture real UUIDs to reference below,
  // rather than hardcoding ids the schema doesn't actually use.
  const pulse1 = await prisma.pulse.create({
    data: {
      userId: user1.id,
      ...demoMedia(0),
      caption: "3am kitchen chemistry, do not ask questions",
      audioLabel: "original sound — nocturnal.kit",
      topics: [Topic.FOOD, Topic.COMEDY],
      createdAt: new Date("2024-01-15T03:00:00Z"),
      expiresAt: null,
      likesCount: 284000,
      commentsCount: 1892,
      sharesCount: 5400,
    },
  })

  const pulse2 = await prisma.pulse.create({
    data: {
      userId: user2.id,
      ...demoMedia(1),
      caption: "this trick took 47 tries, only showing the last one",
      audioLabel: "sped up + reverb — sunburst",
      topics: [Topic.DIY, Topic.COMEDY],
      createdAt: new Date("2024-01-15T05:00:00Z"),
      expiresAt: null,
      likesCount: 91200,
      commentsCount: 640,
      sharesCount: 1200,
    },
  })

  const pulse3 = await prisma.pulse.create({
    data: {
      userId: user3.id,
      ...demoMedia(2),
      caption: "POV: the printer finally forgives you",
      audioLabel: "original sound — ferro.static",
      topics: [Topic.TECH, Topic.COMEDY],
      createdAt: new Date("2024-01-15T07:00:00Z"),
      expiresAt: null,
      likesCount: 12400,
      commentsCount: 203,
      sharesCount: 88,
    },
  })

  const pulse4 = await prisma.pulse.create({
    data: {
      userId: user4.id,
      ...demoMedia(0),
      caption: "rating gas station snacks until my shift ends",
      audioLabel: "lo-fi loop 02 — plainsight",
      topics: [Topic.FOOD, Topic.LIFESTYLE],
      createdAt: new Date("2024-01-15T09:00:00Z"),
      expiresAt: null,
      likesCount: 452000,
      commentsCount: 9800,
      sharesCount: 22100,
    },
  })

  const pulse5 = await prisma.pulse.create({
    data: {
      userId: user5.id,
      ...demoMedia(1),
      caption: "closing time, one more song before the lights go up",
      audioLabel: "slowed — half moon diner",
      topics: [Topic.MUSIC, Topic.LIFESTYLE],
      createdAt: new Date("2024-01-15T22:00:00Z"),
      expiresAt: null,
      likesCount: 67300,
      commentsCount: 410,
      sharesCount: 990,
    },
  })

  // --- Follow graph (Circles network) ---
  await prisma.follow.createMany({
    data: [
      { followerId: user1.id, followedId: user2.id },
      { followerId: user1.id, followedId: user3.id },
      { followerId: user2.id, followedId: user4.id },
      { followerId: user3.id, followedId: user5.id },
      { followerId: user4.id, followedId: user1.id },
    ],
    skipDuplicates: true,
  })

  // --- Circles content: separate posts that DO expire, one (or more) per followed user ---
  // These are what GET /circles will actually return. Expiry is always
  // computed relative to "now" at seed time so Circles has live content
  // no matter when the seed runs.
  const now = Date.now()
  await prisma.pulse.create({
    data: {
      userId: user2.id,
      ...demoMedia(2),
      caption: "workshop mess, send help",
      createdAt: new Date(now - 2 * 60 * 60 * 1000), // 2h ago
      expiresAt: new Date(now + 21 * 60 * 60 * 1000), // 21h left, matches prototype mock
    },
  })

  // ferro.static gets two posts, to exercise multi-post story navigation end-to-end
  await prisma.pulse.create({
    data: {
      userId: user3.id,
      ...demoMedia(0),
      caption: "the printer and I have made peace",
      createdAt: new Date(now - 6 * 60 * 60 * 1000), // 6h ago
      expiresAt: new Date(now + 6 * 60 * 60 * 1000), // 6h left
    },
  })
  await prisma.pulse.create({
    data: {
      userId: user3.id,
      ...demoMedia(1),
      caption: "peace was temporary",
      createdAt: new Date(now - 5 * 60 * 60 * 1000), // 5h ago
      expiresAt: new Date(now + 7 * 60 * 60 * 1000), // 7h left
    },
  })

  await prisma.pulse.create({
    data: {
      userId: user4.id,
      ...demoMedia(2),
      caption: "shift snacks, ranked live",
      createdAt: new Date(now - 10 * 60 * 60 * 1000), // 10h ago
      expiresAt: new Date(now + 14 * 60 * 60 * 1000), // 14h left
    },
  })

  // --- Likes on the pulse-feed content ---
  await prisma.like.createMany({
    data: [
      { userId: user2.id, pulseId: pulse1.id },
      { userId: user3.id, pulseId: pulse1.id },
      { userId: user4.id, pulseId: pulse2.id },
      { userId: user5.id, pulseId: pulse3.id },
      { userId: user1.id, pulseId: pulse4.id },
    ],
    skipDuplicates: true,
  })

  // --- Comments ---
  await prisma.comment.createMany({
    data: [
      { pulseId: pulse1.id, userId: user2.id, content: "that trick nearly took my finger off lol" },
      { pulseId: pulse1.id, userId: user3.id, content: "the printer and I have made peace" },
      { pulseId: pulse2.id, userId: user5.id, content: "saved you a seat tonight" },
    ],
  })

  // --- DMs ---
  // Seeded so the Messages screen isn't empty on first login. The demo
  // account is user1 (nocturnal_kit), so most of these are directed at them.
  // createdAt is deliberately recent (not 2024 like the evergreen pulses) so
  // the inbox reads as "today". All wiped and rebuilt each run along with the
  // rest of the derived content.
  await prisma.message.createMany({
    data: [
      { senderId: user2.id, recipientId: user1.id, content: "that trick nearly took my finger off lol", readByRecipient: false, createdAt: new Date(now - 2 * 60 * 60 * 1000) },
      { senderId: user3.id, recipientId: user1.id, content: "the printer asked about you", readByRecipient: false, createdAt: new Date(now - 5 * 60 * 60 * 1000) },
      { senderId: user4.id, recipientId: user1.id, content: "shift starts at 9, you coming?", readByRecipient: false, createdAt: new Date(now - 26 * 60 * 60 * 1000) },
      { senderId: user1.id, recipientId: user5.id, content: "saved you a seat tonight", readByRecipient: true, createdAt: new Date(now - 20 * 60 * 60 * 1000) },
      { senderId: user2.id, recipientId: user4.id, content: "see you both at the diner after", readByRecipient: true, createdAt: new Date(now - 50 * 60 * 60 * 1000) },
    ],
  })

  // One dedicated comment so the COMMENTED_PULSE notification below can point
  // at a real, captured comment id (createMany doesn't return the ids it
  // creates).
  const commentForNotif = await prisma.comment.create({
    data: {
      pulseId: pulse1.id,
      userId: user4.id,
      content: "okay but HOW",
      createdAt: new Date(now - 26 * 60 * 60 * 1000),
    },
  })

  // --- Notifications ---
  // So the bell isn't empty on first login and the demo feed demonstrates
  // both read and unread states. Recipient is the demo account (user1).
  // Keys mirror notify() in server/index.ts: "{recipient}:{type}:{actor}:{ref}".
  await prisma.notification.createMany({
    data: [
      {
        recipientId: user1.id, actorId: user2.id, type: NotificationType.FOLLOWED,
        isUnread: true, createdAt: new Date(now - 2 * 60 * 60 * 1000),
        key: `${user1.id}:${NotificationType.FOLLOWED}:${user2.id}:none`,
      },
      {
        recipientId: user1.id, actorId: user3.id, type: NotificationType.FOLLOWED,
        isUnread: true, createdAt: new Date(now - 5 * 60 * 60 * 1000),
        key: `${user1.id}:${NotificationType.FOLLOWED}:${user3.id}:none`,
      },
      {
        recipientId: user1.id, actorId: user5.id, type: NotificationType.LIKED_PULSE,
        pulseId: pulse1.id, isUnread: false, createdAt: new Date(now - 8 * 60 * 60 * 1000),
        key: `${user1.id}:${NotificationType.LIKED_PULSE}:${user5.id}:${pulse1.id}`,
      },
      {
        recipientId: user1.id, actorId: user4.id, type: NotificationType.COMMENTED_PULSE,
        pulseId: pulse1.id, commentId: commentForNotif.id, isUnread: false,
        createdAt: new Date(now - 26 * 60 * 60 * 1000),
        key: `${user1.id}:${NotificationType.COMMENTED_PULSE}:${user4.id}:${commentForNotif.id}`,
      },
    ],
  })

  const [users, pulses, follows, likes, comments, messages, notifications] = await Promise.all([
    prisma.user.count(),
    prisma.pulse.count(),
    prisma.follow.count(),
    prisma.like.count(),
    prisma.comment.count(),
    prisma.message.count(),
    prisma.notification.count(),
  ])
  console.log(
    `Seed data inserted successfully — ${users} users, ${pulses} pulses (feed + live circles), ${follows} follows, ${likes} likes, ${comments} comments, ${messages} DMs, ${notifications} notifications`
  )
}

main()
  .then(async () => {
    await prisma.$disconnect()
  })
  .catch(async (e) => {
    console.error("Error seeding data:", e)
    await prisma.$disconnect()
    process.exit(1)
  })
