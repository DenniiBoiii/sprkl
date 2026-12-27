import express from "express"
import type { Request, Response } from "express"
import cors from "cors"
import fs from "node:fs"
import fsp from "node:fs/promises"
import crypto from "node:crypto"
import path from "node:path"
import archiver from "archiver"
import { createServer } from "http"
import { PrismaClient, Prisma, PulseStatus, CommentType, Topic, ReportReason, FlagResolution, AppealStatus, FeedMode, FeedOrder, NotificationType, ContentOriginality, UserRole, StampDesignStatus, MediaType } from "@prisma/client"
import { hashPassword, verifyPassword, createSession, makeAuthMiddleware, requireModerator, requireAdmin, clientMetaFromRequest, SESSION_USER_SELECT } from "./auth"
import { generateTotpSecret, verifyTotp, otpauthUri, generateRecoveryCode } from "./totp"
import { take, clear as clearLimit, repeatedRecently, countLinks, countMentions, normalizeWebsite, WINDOWS } from "./limits"
import { createChallenge, verifyProof } from "./proof"
import { AGE_METHOD_IDS, ageMode, assuranceRequired, availableMethods, checkAge, methods as ageMethods, providerConfigured, requestRegion } from "./age"
import { registerDmRoutes, attachDmWebSocket, sendToUser, presenceView, getLiveViewerCounts, getLiveInfo } from "./dm"
import { sendPushToUser } from "./push"
import { startCircleExpiryJob } from "./expiry"
import {
  SPEC,
  MediaError,
  MAX_UPLOAD_BYTES,
  ensureMediaDirs,
  newTempPath,
  processUpload,
  parseEffects,
  probe,
  keyPath,
  isValidKey,
  existsKey,
  saveBanner,
  bannerExtForMime,
  MAX_BANNER_BYTES,
  saveAvatar,
  avatarExtForMime,
  MAX_AVATAR_BYTES,
  processPhoto,
  processPoster,
  photoMimeAccepted,
  MAX_PHOTO_BYTES,
  MAX_POSTER_BYTES,
  MAX_PHOTOS_PER_POST,
  scanPhoto,
  clipExtForMime,
  saveClip,
  stitchClips,
  parseTransition,
  parseClipEdits,
  parseOverlayEdits,
  parseAudioEdits,
  saveOverlay,
  audioExtForMime,
  saveAudio,
  MAX_AUDIO_BYTES,
  MAX_FILE_BYTES,
  saveStampDesign,
  saveCover,
  DEFAULT_EFFECTS,
} from "./media"
import {
  captionsAvailable,
  enqueueCaption,
  requestCaptions,
  resumePendingCaptions,
} from "./captions"
import {
  applyScoreDelta,
  onPulseLiked,
  onPulseCommented,
  onPulseShared,
  onPulseViewed,
  onPulseCreated,
  onFollowerGained,
  onReportUpheld,
  getScoreBreakdown,
  isUserInPurgatory,
  recalculateUserScore,
  getRecentScoreEvents,
  ScoreEventReason,
SCORE_CONFIG,
} from "./algorithm"
import { registerEventRoutes } from "./events"
import { sendVerificationEmail, sendPasswordResetEmail, notifyAdmin, isMailConfigured, PUBLIC_BASE_URL, verifyUnsubscribeToken, escapeHtml } from "./mailer"
import { issueEmailToken, sendActivityEmail } from "./emailNotify"
import { AI_TRAINING_AGENT, recordEvent, registerSecurityRoutes, securityObserver, startSecurityCentre } from "./security"

const prisma = new PrismaClient()
const app = express()

// The deployed server and web app share package.json. Native builds carry the
// version that was compiled into their bundle, so /config is the handshake
// that tells an old install a newer build exists.
const APP_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"))
    return typeof pkg.version === "string" ? pkg.version : "0.0.0"
  } catch {
    return process.env.APP_VERSION || "0.0.0"
  }
})()
// Caddy terminates TLS in front of this process, so the forwarded address is
// the client's. Rate limiting depends on that being right.
app.set("trust proxy", 1)

// The API is bearer-token based, not cookie based, but a browser on some other
// origin still has no business calling it. Allow the public site and the
// WebView origins the native shells use.
const ALLOWED_ORIGINS = new Set([
  PUBLIC_BASE_URL,
  "capacitor://localhost",
  "ionic://localhost",
  "http://localhost",
  "https://localhost",
  "http://localhost:5173",
  "http://localhost:4173",
])
app.use(cors({
  origin(origin, callback) {
    if (!origin || ALLOWED_ORIGINS.has(origin)) return callback(null, true)
    return callback(null, false)
  },
}))

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin")
  res.setHeader("X-Frame-Options", "DENY")
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), display-capture=(self), geolocation=()")
  next()
})

// Model training crawlers. A user agent is trivially spoofable, so this is a
// stated policy rather than a wall: robots.txt and the terms say the same
// thing, and media access still needs a live session. The same pattern also
// feeds the security centre's activity log (server/security.ts).
app.use((req, res, next) => {
  if (AI_TRAINING_AGENT.test(req.get("user-agent") || "")) {
    res.setHeader("X-Robots-Tag", "noai, noimageai")
    return res.status(403).json({ error: "automated collection for model training is not permitted" })
  }
  next()
})

app.use(express.json())
app.use(express.urlencoded({ extended: false }))

// The security centre's always-on recorder. It reads the finished response,
// counts abuse and intrusion signals per minute per network, and never adds
// anything to the request path. See server/security.ts.
app.use(securityObserver)

const requireAuth = makeAuthMiddleware(prisma)
const optionalAuth = makeAuthMiddleware(prisma, { optional: true })
// Only /auth/2fa/verify should accept a session that's still mid-2FA-challenge.
const requireAuthAllowPending = makeAuthMiddleware(prisma, { allowPending: true })

// Accounts created under a region that requires age assurance stay read-only
// until the check passes. The modal is the polite path; this is the real one.
function requireAgeAssurance(req: Request, res: Response, next: express.NextFunction) {
  if (req.user?.ageDueAt && !req.user.ageVerifiedAt) {
    return res.status(403).json({ error: "confirm your age to continue", code: "AGE_ASSURANCE_REQUIRED" })
  }
  next()
}

// Once a pulse accumulates this many unresolved reports, it stops being
// suggested to new people (excluded from GET /pulses for everyone except
// its own author) pending human review, the throttle-not-punishment half
// of the hybrid moderation model. Tunable; not a hardcoded product decision.
const REPORT_SUPPRESSION_THRESHOLD = 3

const PORT = process.env.PORT ? Number(process.env.PORT) : 3001

// Shape returned to the client for the authenticated user. Shared so signup,
// login, /auth/me, and profile edits all stay in sync.
const PUBLIC_USER_SELECT = {
  id: true, username: true, displayName: true, avatarUrl: true, bio: true, website: true,
  mutedTopics: true, role: true, themeGlint1: true, themeGlint2: true,
  feedMode: true, hideEngagementCounts: true, isPrivate: true,
  genderIdentity: true,
  quietModeUntil: true, dailyScreenTimeMinutes: true, hiddenWords: true,
  fontDisplay: true, fontBody: true, frame: true, banner: true, bannerUrl: true, feedOrder: true,
  suspendedUntil: true, suspensionReason: true,
  verifiedAt: true, stampCode: true, verifiedBy: true,
  anthemTrackId: true, anthemTitle: true, anthemArtist: true, anthemArtwork: true, anthemPreview: true, anthemAddedAt: true,
  bannerFocus: true,
  bannerFocusX: true,
  bannerZoom: true,
} as const

// Blocks writes from accounts under an active suspension, with the moderator's
// written reason in the error so the user always knows why.
function requireNotSuspended(req: Request, res: Response, next: () => void) {
  const until = req.user?.suspendedUntil
  if (until && until.getTime() > Date.now()) {
    const reason = req.user?.suspensionReason
    return res.status(403).json({ error: reason ? `Account suspended: ${reason}` : "Account suspended" })
  }
  next()
}

// ---------------------------------------------------------------------------
// Visibility helpers (Block & Mute, private accounts), shared by the feed,
// circles, search, and profile endpoints so the rules live in exactly one
// place.
// ---------------------------------------------------------------------------

// Author server-ids whose content the viewer should never see:
//  - anyone the viewer blocked OR who blocked them (blocking is symmetric),
//  - anyone the viewer muted (mutes don't tell the muted person).
async function viewerHiddenAuthorIds(viewerId?: string): Promise<string[]> {
  if (!viewerId) return []
  const [blocks, mutes] = await Promise.all([
    prisma.block.findMany({
      where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] },
      select: { blockerId: true, blockedId: true },
    }),
    prisma.mute.findMany({ where: { muterId: viewerId }, select: { mutedId: true } }),
  ])
  const hidden = new Set<string>()
  for (const b of blocks) hidden.add(b.blockerId === viewerId ? b.blockedId : b.blockerId)
  for (const m of mutes) hidden.add(m.mutedId)
  return [...hidden]
}

// Create (or re-light) one activity notification. Callers fire this after
// the action that caused it. Rules:
//   - never notify yourself,
//   - never notify across a block (either direction, including for the
//     person who created the block: they don't want pings about someone they
//     blocked any more than the blocked person wants to hear from them),
//   - dedupe via the composite key so a row is refreshed rather than
//     duplicated (like/unlike/relike, unfollow/refollow …), comments carry
//     their own commentId so every comment stays its own row.
// The row is then pushed live over the same WebSocket the DMs use, so the
// bell lights up without a poll.
async function notify(
  o: {
    recipientId: string
    actorId: string
    type: NotificationType
    pulseId?: string | null
    commentId?: string | null
  }
) {
  if (o.recipientId === o.actorId) return null
  const blocked = await prisma.block.findFirst({
    where: { OR: [{ blockerId: o.recipientId, blockedId: o.actorId }, { blockerId: o.actorId, blockedId: o.recipientId }] },
    select: { id: true },
  })
  if (blocked) return null
  const key = `${o.recipientId}:${o.type}:${o.actorId}:${o.commentId ?? o.pulseId ?? "none"}`
  const notification = await prisma.notification.upsert({
    where: { key },
    update: { isUnread: true, createdAt: new Date() },
    create: {
      recipientId: o.recipientId,
      actorId: o.actorId,
      type: o.type,
      pulseId: o.pulseId ?? null,
      commentId: o.commentId ?? null,
      key,
    },
  })
  sendToUser(o.recipientId, { kind: "notify", notification })

  // Email is a slower, opt-in channel. It never blocks the in-app notification
  // and silently no-ops when the recipient has no verified address.
  void sendActivityEmail(prisma, {
    recipientId: o.recipientId,
    actorId: o.actorId,
    type: o.type,
    pulseId: o.pulseId ?? null,
  })

  // Native push is best-effort and must never delay or fail the action that
  // created the notification. The push module no-ops when APNs/FCM creds are
  // absent, so this is safe in local development.
  const [actor, recipient] = await Promise.all([
    prisma.user.findUnique({ where: { id: o.actorId }, select: { username: true } }),
    prisma.user.findUnique({ where: { id: o.recipientId }, select: { notificationPrefs: true, quietModeUntil: true } }),
  ])
  if (actor) {
    const prefs = (recipient?.notificationPrefs as Record<string, boolean> | null) ?? {}
    const prefKey =
      o.type === NotificationType.FOLLOWED || o.type === NotificationType.FOLLOW_REQUESTED || o.type === NotificationType.FOLLOW_ACCEPTED ? "follows" :
      o.type === NotificationType.LIKED_PULSE || o.type === NotificationType.LIKED_COMMENT ? "likes" :
      o.type === NotificationType.COMMENTED_PULSE || o.type === NotificationType.MENTIONED_IN_COMMENT ? "comments" :
      null
    const quiet = recipient?.quietModeUntil && recipient.quietModeUntil.getTime() > Date.now()
    if (!quiet && (!prefKey || prefs[prefKey] !== false)) {
      const body =
        o.type === NotificationType.FOLLOWED ? `${actor.username} started following you` :
        o.type === NotificationType.FOLLOW_REQUESTED ? `${actor.username} wants to follow you` :
        o.type === NotificationType.FOLLOW_ACCEPTED ? `${actor.username} accepted your follow request` :
        o.type === NotificationType.LIKED_PULSE ? `${actor.username} liked your pulse` :
        o.type === NotificationType.LIKED_COMMENT ? `${actor.username} liked your comment` :
        o.type === NotificationType.COMMENTED_PULSE ? `${actor.username} commented on your pulse` :
        o.type === NotificationType.MENTIONED_IN_COMMENT ? `${actor.username} mentioned you in a comment` :
        `New activity from ${actor.username}`
      const data: Record<string, string> = { kind: "notification", type: o.type, notificationId: notification.id }
      if (o.pulseId) data.pulseId = o.pulseId
      if (o.commentId) data.commentId = o.commentId
      void sendPushToUser(prisma, o.recipientId, { title: "sprkl", body, data })
    }
  }
  return notification
}

const fetchFollowingIds = (userId: string) =>
  prisma.follow
    .findMany({ where: { followerId: userId }, select: { followedId: true } })
    .then((rows) => rows.map((r) => r.followedId))

// Private accounts: only the author themself and their accepted followers may
// see uploads / circle content. Expressed as one OR-group for pulse queries.
function privateVisibilityClause(viewerId: string | undefined, followingIds: string[]): Record<string, unknown> {
  if (!viewerId) return { user: { isPrivate: false } }
  return { OR: [{ user: { isPrivate: false } }, { userId: { in: [...followingIds, viewerId] } }] }
}

// ---------------------------------------------------------------------------
// Auth is now real: signup/login issue a bearer token (backed by the Session
// table), and requireAuth/optionalAuth below read `Authorization: Bearer <token>`.
// Endpoints that used to trust a client-supplied `userId` in the body/query
// now use `req.user.id` from the verified session instead.
// ---------------------------------------------------------------------------

// Usernames: lowercase letters, numbers, underscore, period, 3-20 chars.
// No "@", the UI adds that prefix itself for display, so allowing it in
// the stored value produces a doubled "@@handle".
const USERNAME_PATTERN = /^[a-z0-9_.]{3,20}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// sprkl is an 18+ platform. The floor is configurable for a self-hosted node
// that has its own legal advice, but the default and the public server are 18.
const MIN_AGE_YEARS = (() => {
  const raw = Number(process.env.MIN_AGE_YEARS ?? 18)
  return Number.isFinite(raw) && raw >= 13 && raw <= 21 ? raw : 18
})()

// Behind Caddy this is the forwarded address; on a direct connection it is the
// socket address. IPv4-mapped IPv6 is unwrapped so limit keys stay stable.
function clientIp(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || "unknown"
  return raw.replace(/^::ffff:/, "")
}

function calculateAge(dateOfBirth: Date): number {
  const dob = new Date(dateOfBirth)
  const today = new Date()
  let age = today.getFullYear() - dob.getFullYear()
  const monthDiff = today.getMonth() - dob.getMonth()
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) {
    age--
  }
  return age
}

// GET /auth/challenge, a proof-of-work puzzle for the signup form. Stateless
// clients (the web app, the native shells) fetch one, solve it locally and post
// the answer with the form. No third-party captcha is involved.
app.get("/auth/challenge", (req: Request, res: Response) => {
  const limit = take(`challenge:${clientIp(req)}`, 60, WINDOWS.HOUR)
  if (!limit.ok) {
    return res.status(429).json({ error: "too many sign-up attempts, try again later", retryAfter: limit.retryAfter })
  }
  res.setHeader("Cache-Control", "no-store")
  res.json(createChallenge())
})

app.post("/auth/signup", async (req: Request, res: Response) => {
  const { username, password, displayName, dateOfBirth, email, captcha, website } = req.body ?? {}
  const ip = clientIp(req)

  // Two windows: a short burst and an hourly ceiling, so a script cannot
  // create accounts faster than a person can read the form.
  const burst = take(`signup:${ip}:burst`, 2, 10 * 60 * 1000)
  if (!burst.ok) {
    return res.status(429).json({ error: "too many sign-up attempts, try again later", retryAfter: burst.retryAfter })
  }
  const hourly = take(`signup:${ip}:hour`, 5, WINDOWS.HOUR)
  if (!hourly.ok) {
    return res.status(429).json({ error: "too many sign-ups from this connection today", retryAfter: hourly.retryAfter })
  }

  // Honeypot: a field hidden from people, so a filled one means a form filler.
  if (typeof website === "string" && website.trim() !== "") {
    recordEvent("HONEYPOT", { ip, path: "Sign up" })
    return res.status(400).json({ error: "sign-up failed" })
  }

  // Builds before 1.2.78 never send a challenge. Say so plainly instead of
  // "malformed", because the fix is to update the app.
  if (!captcha?.challenge) {
    return res.status(426).json({ error: "this build is out of date. Update sprkl to create an account." })
  }
  const proofError = verifyProof(captcha?.challenge, captcha?.nonce)
  if (proofError) {
    // People solve this puzzle without noticing, so a failed answer is almost
    // always a script. Worth its own line in the security centre.
    recordEvent("PROOF_FAILED", { ip, path: "Sign up" })
    return res.status(400).json({ error: proofError })
  }

  if (!username || !password || !displayName || !dateOfBirth) {
    return res.status(400).json({ error: "username, password, displayName, and dateOfBirth are required" })
  }
  if (typeof password !== "string" || password.length < 8) {
    return res.status(400).json({ error: "password must be at least 8 characters" })
  }

  const normalizedUsername = String(username).trim().toLowerCase()
  if (!USERNAME_PATTERN.test(normalizedUsername)) {
    return res.status(400).json({
      error: "username must be 3-20 characters: lowercase letters, numbers, underscore, or period only (no @, no spaces)",
    })
  }

  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : ""
  if (normalizedEmail) {
    if (normalizedEmail.length > 254 || !EMAIL_PATTERN.test(normalizedEmail)) {
      return res.status(400).json({ error: "Enter a valid email address" })
    }
    const emailTaken = await prisma.user.findUnique({ where: { email: normalizedEmail }, select: { id: true } })
    if (emailTaken) return res.status(409).json({ error: "that email is already in use" })
  }

  const dob = new Date(dateOfBirth)
  if (isNaN(dob.getTime())) {
    return res.status(400).json({ error: "dateOfBirth is not a valid date" })
  }
  if (dob > new Date()) {
    return res.status(400).json({ error: "dateOfBirth cannot be in the future" })
  }
  const age = calculateAge(dob)
  if (age > 120) {
    return res.status(400).json({ error: "dateOfBirth is not a valid date" })
  }
  if (age < MIN_AGE_YEARS) {
    return res.status(403).json({ error: `you must be at least ${MIN_AGE_YEARS} to create an account` })
  }

  // A declared date of birth decades in the past is silent evidence of an
  // adult, so those accounts are recorded as inferred and never challenged.
  // The 18 to 24 band is where a region may ask for more.
  const region = requestRegion(req)
  const inferredAdult = age >= 25
  const needsAssurance = assuranceRequired(region, age)

  const existing = await prisma.user.findUnique({ where: { username: normalizedUsername } })
  if (existing) return res.status(409).json({ error: "username is already taken" })

  const passwordHash = await hashPassword(password)
  const user = await prisma.user.create({
    data: {
      username: normalizedUsername,
      passwordHash,
      displayName,
      dateOfBirth: dob,
      email: normalizedEmail || null,
      ageRegion: region || null,
      ageVerifiedAt: inferredAdult ? new Date() : null,
      ageMethod: inferredAdult ? "INFERENCE" : null,
      ageDueAt: needsAssurance ? new Date() : null,
    },
    select: SESSION_USER_SELECT,
  })

  if (normalizedEmail) {
    const token = await issueEmailToken(prisma, user.id, "VERIFY", 24 * 60 * 60 * 1000)
    void sendVerificationEmail({ to: normalizedEmail, username: user.username, token: token.token })
  }

  const session = await createSession(prisma, user.id, clientMetaFromRequest(req))
  res.status(201).json({ user, token: session.token })
})

// POST /auth/login, password step. If the account has 2FA enabled, this
// returns a short-lived pending session (twoFactorRequired: true) rather than
// a usable one; the client must then call /auth/2fa/verify.
app.post("/auth/login", async (req: Request, res: Response) => {
  const { username, password } = req.body ?? {}
  if (!username || !password) {
    return res.status(400).json({ error: "username and password are required" })
  }

  const ip = clientIp(req)
  // Per-IP is deliberately loose: carrier NAT and households share an address.
  // The per-username window is the one that stops password guessing.
  const byIp = take(`login:${ip}`, 60, 15 * 60 * 1000)
  if (!byIp.ok) {
    return res.status(429).json({ error: "too many sign-in attempts, wait a few minutes", retryAfter: byIp.retryAfter })
  }
  // The per-account counter only records failures. A correct password is
  // always allowed through, then clears the counter, so eight fumbles cannot
  // lock someone out of the right password.
  const nameKey = `login:${ip}:${String(username).trim().toLowerCase().slice(0, 80)}`
  const fail = () => {
    const attempt = take(nameKey, 8, 15 * 60 * 1000)
    if (!attempt.ok) {
      return res.status(429).json({ error: "too many sign-in attempts for this account, wait a few minutes", retryAfter: attempt.retryAfter })
    }
    return res.status(401).json({ error: "invalid username or password" })
  }

  const user = await prisma.user.findFirst({
    where: String(username).includes("@")
      ? { email: String(username).trim().toLowerCase() }
      : { username: String(username).trim().toLowerCase() },
  })
  if (!user) return fail()

  const valid = await verifyPassword(password, user.passwordHash)
  if (!valid) return fail()

  clearLimit(nameKey)

  if (user.totpEnabled) {
    const pending = await createSession(prisma, user.id, { ...clientMetaFromRequest(req), pending2fa: true })
    return res.json({ twoFactorRequired: true, token: pending.token })
  }

  const session = await createSession(prisma, user.id, clientMetaFromRequest(req))
  const publicUser = await prisma.user.findUnique({ where: { id: user.id }, select: SESSION_USER_SELECT })
  res.json({ user: publicUser, token: session.token })
})

// POST /auth/2fa/verify, second login step. Accepts the pending session's
// token plus either a live TOTP code or a one-time recovery code. On success
// the same session becomes a full 30-day session.
app.post("/auth/2fa/verify", requireAuthAllowPending, async (req: Request, res: Response) => {
  const { code } = req.body ?? {}
  if (!code || typeof code !== "string") {
    return res.status(400).json({ error: "code is required" })
  }
  const limit = take(`2fa:${clientIp(req)}`, 10, 15 * 60 * 1000)
  if (!limit.ok) {
    return res.status(429).json({ error: "too many attempts, wait a few minutes", retryAfter: limit.retryAfter })
  }

  const user = await prisma.user.findUnique({ where: { id: req.user!.id } })
  if (!user || !user.totpEnabled || !user.totpSecret) {
    return res.status(400).json({ error: "two-factor authentication is not enabled for this account" })
  }

  let accepted = verifyTotp(user.totpSecret, code.trim())

  // Fall back to a one-time recovery code if the TOTP code didn't match.
  if (!accepted) {
    const recoveryCodes = await prisma.recoveryCode.findMany({
      where: { userId: user.id, usedAt: null },
    })
    for (const rc of recoveryCodes) {
      if (await verifyPassword(code.trim().toUpperCase(), rc.codeHash)) {
        await prisma.recoveryCode.update({ where: { id: rc.id }, data: { usedAt: new Date() } })
        accepted = true
        break
      }
    }
  }

  if (!accepted) return res.status(401).json({ error: "invalid code" })

  await prisma.session.update({
    where: { token: req.sessionToken! },
    data: { pending2fa: false, expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
  })

  const publicUser = await prisma.user.findUnique({ where: { id: user.id }, select: SESSION_USER_SELECT })
  res.json({ user: publicUser, token: req.sessionToken })
})

app.post("/auth/logout", requireAuth, async (req: Request, res: Response) => {
  if (req.sessionToken) {
    await prisma.session.deleteMany({ where: { token: req.sessionToken } })
  }
  res.status(204).end()
})

app.get("/auth/me", requireAuth, async (req: Request, res: Response) => {
  res.json({ user: req.user })
})

// ---------------------------------------------------------------------------
// Device-to-device QR sign-in
//
// A signed-out desktop asks for a short code and keeps a long random verifier
// secret. Only the code goes into the QR; a logged-in phone approves it. The
// desktop polls with code + verifier and receives a real session exactly once.
// Codes expire after two minutes and are single-use.
// ---------------------------------------------------------------------------
const QR_LOGIN_TTL_MS = 2 * 60 * 1000
const QR_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

function newQrCode() {
  const bytes = crypto.randomBytes(8)
  let out = ""
  for (const byte of bytes) out += QR_CODE_ALPHABET[byte % QR_CODE_ALPHABET.length]
  return out
}

function hashQrVerifier(verifier: string) {
  return crypto.createHash("sha256").update(verifier).digest("hex")
}

// GET /auth/age, what this account needs. The client opens the sheet when
// required is true and shows the methods the server can actually answer.
app.get("/auth/age", requireAuth, async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store")
  res.json({
    required: Boolean(req.user!.ageDueAt && !req.user!.ageVerifiedAt),
    verifiedAt: req.user!.ageVerifiedAt,
    method: req.user!.ageMethod,
    region: req.user!.ageRegion,
    mode: ageMode(),
    providerConfigured: providerConfigured(),
    methods: ageMethods(),
  })
})

// POST /auth/age/verify. One method per call, rate limited. A provider returns
// a yes or no and a reference; the evidence is not stored.
app.post("/auth/age/verify", requireAuth, async (req: Request, res: Response) => {
  const raw = typeof req.body?.method === "string" ? req.body.method.toUpperCase() : ""
  if (!AGE_METHOD_IDS.includes(raw as (typeof AGE_METHOD_IDS)[number])) {
    return res.status(400).json({ error: "unknown verification method" })
  }
  const method = raw as (typeof AGE_METHOD_IDS)[number]

  const limit = take(`age:${req.user!.id}`, 10, WINDOWS.HOUR)
  if (!limit.ok) {
    return res.status(429).json({ error: "too many attempts, try again later", retryAfter: limit.retryAfter })
  }

  const result = await checkAge(method, req.body?.payload)
  if (!result.available) {
    return res.status(501).json({ error: result.message || "this check is not connected yet" })
  }

  const region = requestRegion(req) || req.user!.ageRegion || null
  await prisma.ageVerification.create({
    data: {
      userId: req.user!.id,
      method,
      status: result.verified ? "VERIFIED" : "FAILED",
      region,
      provider: result.provider || null,
      reference: result.reference || null,
    },
  })

  if (!result.verified) {
    return res.status(403).json({ error: "we could not confirm you are 18 or older" })
  }

  await prisma.user.update({
    where: { id: req.user!.id },
    data: { ageVerifiedAt: new Date(), ageMethod: method, ageRegion: region, ageDueAt: null },
  })
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: SESSION_USER_SELECT })
  res.json({ user, method })
})

app.post("/auth/qr/start", async (req: Request, res: Response) => {
  // Housekeeping: drop codes that expired more than ten minutes ago.
  await prisma.qrLogin.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 10 * 60 * 1000) } } }).catch(() => {})

  let code = newQrCode()
  for (let i = 0; i < 4; i += 1) {
    const existing = await prisma.qrLogin.findUnique({ where: { code }, select: { id: true } })
    if (!existing) break
    code = newQrCode()
  }
  const verifier = crypto.randomBytes(24).toString("hex")
  const expiresAt = new Date(Date.now() + QR_LOGIN_TTL_MS)
  const ua = req.headers["user-agent"]
  await prisma.qrLogin.create({
    data: {
      code,
      verifierHash: hashQrVerifier(verifier),
      expiresAt,
      requester: typeof ua === "string" ? ua.slice(0, 160) : null,
    },
  })
  res.status(201).json({ code, verifier, expiresAt })
})

// Called by the already-signed-in device that scanned the QR.
app.post("/auth/qr/approve", requireAuth, async (req: Request, res: Response) => {
  const code = String(req.body?.code ?? "").trim().toUpperCase()
  if (!/^[A-Z2-9]{6,12}$/.test(code)) return res.status(400).json({ error: "invalid sign-in code" })

  const row = await prisma.qrLogin.findUnique({ where: { code } })
  if (!row || row.expiresAt.getTime() < Date.now()) {
    return res.status(404).json({ error: "This sign-in code expired. Refresh the QR on the other device." })
  }
  if (row.status === "CONSUMED") return res.status(409).json({ error: "That sign-in code was already used" })
  if (row.status === "APPROVED" && row.userId !== req.user!.id) {
    return res.status(409).json({ error: "That sign-in code was already approved" })
  }
  const ua = req.headers["user-agent"]
  await prisma.qrLogin.update({
    where: { id: row.id },
    data: {
      status: "APPROVED",
      userId: req.user!.id,
      approvedAt: new Date(),
      approver: typeof ua === "string" ? ua.slice(0, 160) : null,
    },
  })
  res.json({ approved: true, username: req.user!.username })
})

// Polled by the signed-out desktop. The verifier proves this is the same
// device that asked for the code, so a photo of the QR can't mint a session.
app.get("/auth/qr/status", async (req: Request, res: Response) => {
  const code = String(req.query.code ?? "").trim().toUpperCase()
  const verifier = String(req.query.verifier ?? "")
  if (!code || !verifier) return res.status(400).json({ error: "code and verifier are required" })

  const row = await prisma.qrLogin.findUnique({ where: { code } })
  if (!row || row.verifierHash !== hashQrVerifier(verifier)) return res.status(404).json({ error: "unknown sign-in code" })

  if (row.expiresAt.getTime() < Date.now()) {
    if (row.status === "PENDING" || row.status === "APPROVED") {
      await prisma.qrLogin.update({ where: { id: row.id }, data: { status: "EXPIRED" } }).catch(() => {})
    }
    return res.json({ status: "EXPIRED" })
  }
  if (row.status === "PENDING") return res.json({ status: "PENDING" })
  if (row.status !== "APPROVED" || !row.userId) return res.json({ status: row.status })

  const user = await prisma.user.findUnique({ where: { id: row.userId }, select: SESSION_USER_SELECT })
  if (!user) return res.json({ status: "EXPIRED" })

  const session = await createSession(prisma, user.id, clientMetaFromRequest(req))
  await prisma.qrLogin.update({
    where: { id: row.id },
    data: { status: "CONSUMED", consumedAt: new Date() },
  }).catch(() => {})
  res.json({ status: "CONSUMED", token: session.token, user })
})

// ---------------------------------------------------------------------------
// Account email
//
// Addresses are optional. They are only used for verification, password
// resets, and opt-in activity mail; nothing public exposes them. SMTP is
// configured through MAIL_* env vars and every send is best-effort, so the
// account flows still work if the mail server is down.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Email unsubscribe
//
// Every activity email carries a unique HMAC link for its address. The link
// opens this small page, and changing anything requires the account password.
// "Turn off" keeps the address for recovery; "remove" unlinks it entirely.
// ---------------------------------------------------------------------------
function unsubscribePage(o: {
  email?: string
  token?: string
  message?: string
  form?: boolean
  error?: string
}) {
  const form = o.form && o.email && o.token
    ? `<form method="post" action="email/unsubscribe" style="margin-top:16px">
        <input type="hidden" name="email" value="${escapeHtml(o.email)}">
        <input type="hidden" name="token" value="${escapeHtml(o.token)}">
        <label style="display:block;font-size:12px;color:#a8b2ab;margin-bottom:6px" for="password">Account password</label>
        <input id="password" type="password" name="password" required autocomplete="current-password"
          style="width:100%;box-sizing:border-box;padding:12px 14px;border-radius:10px;border:1px solid #35433a;background:#080b0a;color:#f5f7f4;font-size:14px">
        ${o.error ? `<p style="margin:10px 0 0;font-size:12px;color:#ff8a7a">${escapeHtml(o.error)}</p>` : ""}
        <button type="submit" name="action" value="disable"
          style="width:100%;margin-top:14px;padding:12px 16px;border:0;border-radius:10px;background:#c2f277;color:#08110c;font-size:14px;font-weight:700;cursor:pointer">
          Turn off activity emails
        </button>
        <button type="submit" name="action" value="remove"
          style="width:100%;margin-top:8px;padding:11px 16px;border:1px solid #5a2a2a;border-radius:10px;background:transparent;color:#ff8a7a;font-size:13px;font-weight:700;cursor:pointer">
          Remove this email from my account
        </button>
        <p style="margin:12px 0 0;font-size:11px;line-height:1.6;color:#6f7d74">
          Removing the address also disables email password recovery. Your in-app notifications and push stay on.
        </p>
      </form>`
    : ""
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Email notifications · sprkl</title></head>
<body style="margin:0;background:#080b0a;color:#f5f7f4;font-family:Arial,Helvetica,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px">
  <main style="width:100%;max-width:440px;background:#111714;border:1px solid #253129;border-radius:18px;padding:28px">
    <p style="margin:0 0 6px;color:#c2f277;font-size:18px;font-weight:700;letter-spacing:-0.02em">sprkl</p>
    <h1 style="margin:0 0 10px;font-size:22px;line-height:1.25">Email notifications</h1>
    <div style="font-size:13px;line-height:1.65;color:#a8b2ab">${o.message ?? ""}</div>
    ${form}
    <p style="margin:18px 0 0;font-size:11px;color:#6f7d74">
      You can also change email settings inside sprkl → Settings → Notifications.
    </p>
  </main>
</body></html>`
}

app.get("/email/unsubscribe", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store")
  const email = String(req.query.email ?? "").trim().toLowerCase()
  const token = String(req.query.token ?? "")
  if (!email || !verifyUnsubscribeToken(email, token)) {
    return res.status(400).send(unsubscribePage({
      message: "This unsubscribe link is not valid. Open Settings → Notifications in sprkl to change your email preferences.",
    }))
  }
  const user = await prisma.user.findUnique({ where: { email }, select: { username: true, emailNotifications: true } })
  if (!user) {
    return res.status(404).send(unsubscribePage({
      message: "This address is not linked to a sprkl account. Nothing to change.",
    }))
  }
  if (!user.emailNotifications) {
    return res.send(unsubscribePage({
      message: `Activity emails are already off for <strong style="color:#f5f7f4">${escapeHtml(email)}</strong>. You can re-enable them in Settings → Notifications.`,
    }))
  }
  res.send(unsubscribePage({
    email,
    token,
    form: true,
    message: `Stop activity emails for <strong style="color:#f5f7f4">${escapeHtml(email)}</strong>. Enter your account password to confirm.`,
  }))
})

app.post("/email/unsubscribe", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store")
  const email = String(req.body?.email ?? "").trim().toLowerCase()
  const token = String(req.body?.token ?? "")
  const password = String(req.body?.password ?? "")
  const action = String(req.body?.action ?? "disable")
  if (!email || !verifyUnsubscribeToken(email, token)) {
    return res.status(400).send(unsubscribePage({
      message: "This unsubscribe link is not valid. Open Settings → Notifications in sprkl to change your email preferences.",
    }))
  }
  const user = await prisma.user.findFirst({ where: { email }, select: { id: true, passwordHash: true, username: true } })
  if (!user) {
    return res.status(404).send(unsubscribePage({
      message: "This address is not linked to a sprkl account. Nothing to change.",
    }))
  }
  if (!password || !(await verifyPassword(password, user.passwordHash))) {
    return res.status(401).send(unsubscribePage({
      email,
      token,
      form: true,
      error: "That password is not correct.",
      message: `Stop activity emails for <strong style="color:#f5f7f4">${escapeHtml(email)}</strong>. Enter your account password to confirm.`,
    }))
  }
  if (action === "remove") {
    await prisma.user.update({
      where: { id: user.id },
      data: { email: null, emailVerifiedAt: null, emailNotifications: false, emailUnsubscribedAt: new Date() },
    })
    return res.send(unsubscribePage({
      message: `The address <strong style="color:#f5f7f4">${escapeHtml(email)}</strong> was removed from @${escapeHtml(user.username)}. Activity emails and email password recovery are off.`,
    }))
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { emailNotifications: false, emailUnsubscribedAt: new Date() },
  })
  res.send(unsubscribePage({
    message: `Activity emails are off for <strong style="color:#f5f7f4">${escapeHtml(email)}</strong>. Your address stays on file for password recovery. Re-enable anytime in Settings → Notifications.`,
  }))
})


function emailPage(title: string, message: string, ok: boolean) {
  const accent = ok ? "#c2f277" : "#ff8a7a"
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · sprkl</title></head>
<body style="margin:0;background:#080b0a;color:#f5f7f4;font-family:Arial,Helvetica,sans-serif;display:grid;place-items:center;min-height:100vh;padding:24px">
  <main style="max-width:460px;width:100%;background:#111714;border:1px solid #253129;border-radius:18px;padding:28px">
    <p style="margin:0 0 6px;font-size:20px;font-weight:700;letter-spacing:-0.03em;color:#c2f277">sprkl</p>
    <h1 style="margin:0 0 10px;font-size:22px;color:${accent}">${title}</h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#a8b2ab">${message}</p>
    <a href="${PUBLIC_BASE_URL}/app" style="display:inline-block;padding:11px 18px;border-radius:12px;background:#c2f277;color:#08110c;font-size:14px;font-weight:700;text-decoration:none">Open sprkl</a>
  </main>
</body></html>`
}

app.get("/auth/verify-email", async (req: Request, res: Response) => {
  const token = typeof req.query.token === "string" ? req.query.token : ""
  const wantsJson = String(req.headers.accept ?? "").includes("application/json")
  if (!token) {
    if (wantsJson) return res.status(400).json({ error: "token is required" })
    return res.status(400).send(emailPage("Link missing", "This verification link is incomplete. Request a new one from your account settings.", false))
  }
  const row = await prisma.emailToken.findUnique({ where: { token } })
  if (!row || row.type !== "VERIFY" || row.usedAt || row.expiresAt < new Date()) {
    if (wantsJson) return res.status(400).json({ error: "this verification link is invalid or has expired" })
    return res.status(400).send(emailPage("Link expired", "This verification link is invalid or has expired. Open sprkl and send a fresh one.", false))
  }
  await prisma.$transaction([
    prisma.emailToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date() } }),
  ])
  if (wantsJson) return res.json({ ok: true })
  res.send(emailPage("Email verified", "Your address is confirmed. Activity notifications and password resets are now available.", true))
})

const emailSendAt = new Map<string, number>()
function emailSendCooling(userId: string) {
  const now = Date.now()
  if (now - (emailSendAt.get(userId) ?? 0) < 60_000) return false
  emailSendAt.set(userId, now)
  if (emailSendAt.size > 5000) {
    for (const [id, at] of emailSendAt) if (now - at > 60_000) emailSendAt.delete(id)
  }
  return true
}

app.patch("/me/email", requireAuth, async (req: Request, res: Response) => {
  const raw = req.body?.email
  if (typeof raw !== "string") return res.status(400).json({ error: "email is required" })
  const email = raw.trim().toLowerCase()
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return res.status(400).json({ error: "Enter a valid email address" })
  }
  const taken = await prisma.user.findFirst({
    where: { email, id: { not: req.user!.id } },
    select: { id: true },
  })
  if (taken) return res.status(409).json({ error: "that email is already in use" })

  const existing = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: { email: true, emailVerifiedAt: true },
  })
  const unchanged = existing?.email === email && existing?.emailVerifiedAt
  if (!unchanged) {
    if (!emailSendCooling(req.user!.id)) {
      return res.status(429).json({ error: "Wait a minute before sending another verification email" })
    }
    await prisma.user.update({
      where: { id: req.user!.id },
      data: { email, emailVerifiedAt: null },
    })
    const token = await issueEmailToken(prisma, req.user!.id, "VERIFY", 24 * 60 * 60 * 1000)
    void sendVerificationEmail({ to: email, username: req.user!.username, token: token.token })
  }
  res.json({ email, emailVerifiedAt: unchanged ? existing?.emailVerifiedAt ?? null : null, mailConfigured: isMailConfigured() })
})

app.delete("/me/email", requireAuth, async (req: Request, res: Response) => {
  await prisma.$transaction([
    prisma.emailToken.updateMany({ where: { userId: req.user!.id, type: "VERIFY", usedAt: null }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: req.user!.id }, data: { email: null, emailVerifiedAt: null } }),
  ])
  res.status(204).end()
})

app.post("/me/email/resend", requireAuth, async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: { email: true, emailVerifiedAt: true, username: true },
  })
  if (!user?.email) return res.status(400).json({ error: "add an email address first" })
  if (user.emailVerifiedAt) return res.status(400).json({ error: "this email is already verified" })
  if (!emailSendCooling(req.user!.id)) {
    return res.status(429).json({ error: "Wait a minute before resending" })
  }
  const token = await issueEmailToken(prisma, req.user!.id, "VERIFY", 24 * 60 * 60 * 1000)
  const sent = await sendVerificationEmail({ to: user.email, username: user.username, token: token.token })
  if (!sent) return res.status(503).json({ error: "mail is not configured on this server yet" })
  res.json({ ok: true })
})

// Always answers 200 so the endpoint can't be used to discover accounts. The
// cooldown is in-memory and only needs to stop accidental double-clicks.
const resetRequestAt = new Map<string, number>()
app.post("/auth/forgot-password", async (req: Request, res: Response) => {
  const identifier = typeof req.body?.email === "string" ? req.body.email.trim()
    : typeof req.body?.username === "string" ? req.body.username.trim()
    : ""
  if (!identifier) return res.status(400).json({ error: "email or username is required" })

  const limit = take(`forgot:${clientIp(req)}`, 10, WINDOWS.HOUR)
  if (!limit.ok) {
    return res.status(429).json({ error: "too many reset requests, try again later", retryAfter: limit.retryAfter })
  }

  const key = identifier.toLowerCase()
  const now = Date.now()
  const last = resetRequestAt.get(key) ?? 0
  if (now - last < 60_000) return res.json({ ok: true })
  resetRequestAt.set(key, now)
  if (resetRequestAt.size > 5000) {
    for (const [k, at] of resetRequestAt) if (now - at > 60_000) resetRequestAt.delete(k)
  }

  const user = await prisma.user.findFirst({
    where: key.includes("@") ? { email: key } : { username: key },
    select: { id: true, username: true, email: true, emailVerifiedAt: true },
  })
  // A recovery address does not have to be verified first. The reset link
  // itself proves control of the mailbox, and many accounts added an address
  // but never opened the verification mail. The owner can also issue a reset
  // link from the console when there is no email at all.
  if (user?.email) {
    const token = await issueEmailToken(prisma, user.id, "RESET", 60 * 60 * 1000)
    void sendPasswordResetEmail({ to: user.email, username: user.username, token: token.token })
  }
  res.json({ ok: true })
})

app.get("/auth/reset-password", async (req: Request, res: Response) => {
  const token = typeof req.query.token === "string" ? req.query.token : ""
  const form = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reset password · sprkl</title></head>
<body style="margin:0;background:#080b0a;color:#f5f7f4;font-family:Arial,Helvetica,sans-serif;display:grid;place-items:center;min-height:100vh;padding:24px">
  <main style="max-width:440px;width:100%;background:#111714;border:1px solid #253129;border-radius:18px;padding:28px">
    <p style="margin:0 0 6px;font-size:20px;font-weight:700;letter-spacing:-0.03em;color:#c2f277">sprkl</p>
    <h1 style="margin:0 0 14px;font-size:22px">Choose a new password</h1>
    <form id="f" style="display:grid;gap:10px">
      <input id="p" type="password" minlength="8" required placeholder="At least 8 characters" style="padding:12px;border-radius:10px;border:1px solid #314037;background:#0b100d;color:#f5f7f4;font-size:15px">
      <button type="submit" style="padding:12px;border:0;border-radius:10px;background:#c2f277;color:#08110c;font-size:15px;font-weight:700;cursor:pointer">Save password</button>
    </form>
    <p id="m" style="margin:14px 0 0;font-size:13px;line-height:1.5;color:#a8b2ab"></p>
  </main>
  <script>
    const token = ${JSON.stringify(token).replace(/</g, "\\u003c")};
    document.getElementById('f').addEventListener('submit', async (e) => {
      e.preventDefault();
      const m = document.getElementById('m');
      const password = document.getElementById('p').value;
      m.textContent = 'Saving...';
      const r = await fetch(window.location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) });
      const data = await r.json().catch(() => ({}));
      if (r.ok) { m.style.color = '#c2f277'; m.textContent = 'Password updated. You can open sprkl and log in.'; document.getElementById('f').remove(); }
      else { m.style.color = '#ff8a7a'; m.textContent = data.error || 'That link may have expired. Request a new one.'; }
    });
  </script>
</body></html>`
  res.send(form)
})

app.post("/auth/reset-password", async (req: Request, res: Response) => {
  const token = typeof req.body?.token === "string" ? req.body.token : ""
  const password = req.body?.password
  if (!token) return res.status(400).json({ error: "token is required" })
  if (typeof password !== "string" || password.length < 8) {
    return res.status(400).json({ error: "password must be at least 8 characters" })
  }
  const row = await prisma.emailToken.findUnique({ where: { token } })
  if (!row || row.type !== "RESET" || row.usedAt || row.expiresAt < new Date()) {
    return res.status(400).json({ error: "this reset link is invalid or has expired" })
  }
  const passwordHash = await hashPassword(password)
  const account = await prisma.user.findUnique({
    where: { id: row.userId },
    select: { email: true, emailVerifiedAt: true },
  })
  await prisma.$transaction([
    prisma.user.update({
      where: { id: row.userId },
      data: {
        passwordHash,
        // Completing a reset proves control of the recovery mailbox, so an
        // address that was added but never verified becomes verified here.
        ...(account?.email && !account.emailVerifiedAt ? { emailVerifiedAt: new Date() } : {}),
      },
    }),
    prisma.emailToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
    prisma.session.deleteMany({ where: { userId: row.userId } }),
  ])
  res.json({ ok: true })
})

// GET /users, doubles as the People-search endpoint. ?q= filters by
// username/displayName (case-insensitive substring). When authenticated,
// excludes the requester and includes isFollowingByMe so the client can
// render Follow/Following state without a second round trip.
app.get("/users", optionalAuth, async (req: Request, res: Response) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const hiddenIds = await viewerHiddenAuthorIds(req.user?.id)

  const users = await prisma.user.findMany({
    where: {
      ...(req.user ? { id: { notIn: [req.user.id, ...hiddenIds] } } : hiddenIds.length ? { id: { notIn: hiddenIds } } : {}),
      ...(q
        ? {
            OR: [
              { username: { contains: q, mode: "insensitive" } },
              { displayName: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    select: { id: true, username: true, displayName: true, avatarUrl: true, bio: true, isPrivate: true, verifiedAt: true, stampCode: true },
    orderBy: { createdAt: "asc" },
    take: 25,
  })

  if (!req.user) {
    return res.json(users.map((u) => ({ ...u, isFollowingByMe: false, hasRequestedFollow: false })))
  }

  const [myFollows, myRequests] = await Promise.all([
    prisma.follow.findMany({
      where: { followerId: req.user.id, followedId: { in: users.map((u) => u.id) } },
      select: { followedId: true },
    }),
    prisma.followRequest.findMany({
      where: { requesterId: req.user.id, targetId: { in: users.map((u) => u.id) } },
      select: { targetId: true },
    }),
  ])
  const followedIds = new Set(myFollows.map((f) => f.followedId))
  const requestedIds = new Set(myRequests.map((r) => r.targetId))

  res.json(
    users.map((u) => ({
      ...u,
      isFollowingByMe: followedIds.has(u.id),
      hasRequestedFollow: requestedIds.has(u.id),
    }))
  )
})

// ---------------------------------------------------------------------------
// Feedprints, shareable snapshots of how a feed is tuned.
// ---------------------------------------------------------------------------

const FEEDPRINT_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

function newFeedprintCode(): string {
  let out = ""
  for (let i = 0; i < 8; i += 1) out += FEEDPRINT_ALPHABET[Math.floor(Math.random() * FEEDPRINT_ALPHABET.length)]
  return out
}

export type FeedprintSnapshot = {
  version: 1
  feedMode: string
  mutedTopics: string[]
  topics: { id: string; weight: number }[]
  hashtags: { tag: string; weight: number }[]
  creators: { id: string; username: string; displayName: string; avatarUrl: string | null }[]
  likedCount: number
  savedCount: number
}

// What actually shapes this person's feed: what they engage with (likes and
// bookmarks), who they follow, and what they mute. Deliberately not their
// views, a scroll-past is not an interest statement, and exposing it would
// make the print feel like surveillance rather than a shared lens.
async function buildFeedprintSnapshot(userId: string): Promise<FeedprintSnapshot> {
  const [user, likes, bookmarks, follows] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { feedMode: true, mutedTopics: true },
    }),
    prisma.like.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { pulse: { select: { topics: true, hashtags: true } } },
    }),
    prisma.pulse.findMany({
      where: { bookmarkedBy: { some: { id: userId } } },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { topics: true, hashtags: true },
    }),
    prisma.follow.findMany({
      where: { followerId: userId },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { followed: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
    }),
  ])

  const topicCounts = new Map<string, number>()
  const hashtagCounts = new Map<string, number>()
  for (const row of [...likes.map((l) => l.pulse), ...bookmarks]) {
    for (const t of row.topics ?? []) topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1)
    for (const h of row.hashtags ?? []) hashtagCounts.set(h, (hashtagCounts.get(h) ?? 0) + 1)
  }

  return {
    version: 1,
    feedMode: user?.feedMode ?? "ALL",
    mutedTopics: user?.mutedTopics ?? [],
    topics: [...topicCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([id, weight]) => ({ id, weight })),
    hashtags: [...hashtagCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([tag, weight]) => ({ tag, weight })),
    creators: follows.map((f) => f.followed),
    likedCount: likes.length,
    savedCount: bookmarks.length,
  }
}

const feedprintPublicOwner = {
  id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true,
} as const

// Map a Pulse row into the same shape GET /pulses returns (shared by the
// profile-uploads grid so Profile and Feed render items identically).
const pulseFeedShape = (p: any, userId?: string) => ({
  id: p.id,
  user: p.user,
  mediaType: p.mediaType ?? "VIDEO",
  photoKeys: p.photoKeys ?? [],
  videoKey: p.videoKey,
  thumbnailKey: p.thumbnailKey,
  duration: p.duration,
  aspectRatio: p.aspectRatio,
  caption: p.caption,
  audioLabel: p.audioLabel,
  captionsStatus: p.captionsStatus ?? "NONE",
  hasCaptions: p.captionsStatus === "READY" && Boolean(p.captionsVtt),
  pendingReview: false,
  topics: p.topics,
  hashtags: p.hashtags ?? [],
  createdAt: p.createdAt,
  likesCount: p.likesCount,
  commentsCount: p.commentsCount,
  sharesCount: p.sharesCount,
  likedByMe: userId ? p.likes.length > 0 : undefined,
  bookmarkedByMe: userId ? p.bookmarkedBy.length > 0 : undefined,
  repostsCount: p.repostsCount,
  repostedByMe: userId ? p.reposts.length > 0 : undefined,
})

// GET /users/:id, full profile: real follower/following/upload counts plus
// the person's persistent uploads in feed shape. Works for any user
// (including your own, for rendering the profile screen uniformly).
app.get("/users/:id", optionalAuth, async (req: Request, res: Response) => {
  const { id } = req.params
  const userId = req.user?.id
  const likeFilter = userId ?? "__no_user__"

  const user = await prisma.user.findUnique({
    where: { id },
    // Theme/style fields are included so a visiting user sees the owner's
    // "vibe", their colours, fonts, frame and banner render for everyone.
    select: {
      id: true, username: true, displayName: true, bio: true, website: true, avatarUrl: true, createdAt: true, isPrivate: true,
      themeGlint1: true, themeGlint2: true, fontDisplay: true, fontBody: true,
      frame: true, banner: true, bannerUrl: true,
      bannerFocus: true, bannerFocusX: true, bannerZoom: true,
      suspendedUntil: true, suspensionReason: true, verifiedAt: true, stampCode: true,
      lastSeenAt: true, showOnlineStatus: true, lastSeenVisibility: true, searchableFollowLists: true,
      anthemTrackId: true, anthemTitle: true, anthemArtist: true, anthemArtwork: true, anthemPreview: true, anthemAddedAt: true,
    },
  })
  if (!user) return res.status(404).json({ error: "user not found" })

  // Blocked either direction → the profile is effectively unavailable (and
  // we don't leak that it exists to someone who blocked the person).
  const block = userId
    ? await prisma.block.findFirst({
        where: { OR: [{ blockerId: userId, blockedId: id }, { blockerId: id, blockedId: userId }] },
        select: { blockerId: true },
      })
    : null
  if (block) return res.status(404).json({ error: "user not found" })

  const [followersCount, followingCount, uploadsCount, uploads, myFollow, myRequest, mute, scoreBreakdown] = await Promise.all([
    prisma.follow.count({ where: { followedId: id } }),
    prisma.follow.count({ where: { followerId: id } }),
    prisma.pulse.count({ where: { userId: id, status: PulseStatus.ACTIVE, expiresAt: null } }),
    userId
      ? prisma.pulse.findMany({
          where: { userId: id, status: PulseStatus.ACTIVE, expiresAt: null },
          orderBy: { createdAt: "desc" },
          take: 30,
          include: {
            user: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true, stampCode: true } },
            likes: { where: { userId: likeFilter }, select: { id: true } },
            bookmarkedBy: { where: { id: likeFilter }, select: { id: true } },
            reposts: { where: { userId: likeFilter }, select: { id: true } },
          },
        })
      : [],
    userId ? prisma.follow.findUnique({
      where: { followerId_followedId: { followerId: userId, followedId: id } },
      select: { followedId: true },
    }) : Promise.resolve(null),
    userId ? prisma.followRequest.findUnique({
      where: { requesterId_targetId: { requesterId: userId, targetId: id } },
      select: { id: true },
    }) : Promise.resolve(null),
    userId ? prisma.mute.findUnique({
      where: { muterId_mutedId: { muterId: userId, mutedId: id } },
      select: { mutedId: true },
    }) : Promise.resolve(null),
    getScoreBreakdown(id),
  ])

  const isFollowingByMe = myFollow !== null
  // Private account content is gated to the owner + accepted followers (and
  // anonymous visitors, who have no follow state, never see private uploads).
  const canViewContent = userId === id || !user.isPrivate || isFollowingByMe
  const repostRows = canViewContent
    ? await prisma.repost.findMany({
        where: { userId: id, pulse: { status: PulseStatus.ACTIVE, expiresAt: null } },
        orderBy: { createdAt: "desc" },
        take: 30,
        include: {
          pulse: {
            include: {
              user: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true, stampCode: true } },
              likes: { where: { userId: likeFilter }, select: { id: true } },
              bookmarkedBy: { where: { id: likeFilter }, select: { id: true } },
              reposts: { where: { userId: likeFilter }, select: { id: true } },
            },
          },
        },
      })
    : []

  res.json({
    ...user,
    ...presenceView(user),
    followersCount,
    followingCount,
    uploadsCount,
    isFollowingByMe,
    hasRequestedFollow: myRequest !== null,
    isMutedByMe: mute !== null,
    canViewContent,
    isMe: userId === id,
    uploads: canViewContent ? uploads.map((p) => pulseFeedShape(p, userId)) : [],
    reposts: repostRows.map((r) => pulseFeedShape(r.pulse, userId)),
    // Algorithm: reputation score (visible to everyone)
    score: scoreBreakdown.score,
    isPurgatory: scoreBreakdown.isPurgatory,
  })
})

// Shared shape for follower/following lists: user cards with the viewer's
// follow state so the list can render Follow/Following buttons directly.
async function followListUsers(ids: string[], viewerId?: string) {
  const listUsers = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, username: true, displayName: true, avatarUrl: true, bio: true, verifiedAt: true, stampCode: true },
  })
  const viewerFollows = viewerId
    ? await prisma.follow.findMany({
        where: { followerId: viewerId, followedId: { in: ids } },
        select: { followedId: true },
      })
    : []
  const followedSet = new Set(viewerFollows.map((f) => f.followedId))
  return listUsers.map((u) => ({ ...u, isFollowingByMe: followedSet.has(u.id) }))
}

// GET /users/:id/followers, who follows this person
app.get("/users/:id/followers", optionalAuth, async (req: Request, res: Response) => {
  const { id } = req.params
  const exists = await prisma.user.findUnique({ where: { id }, select: { id: true } })
  if (!exists) return res.status(404).json({ error: "user not found" })

  const rows = await prisma.follow.findMany({ where: { followedId: id }, select: { followerId: true } })
  res.json(await followListUsers(rows.map((r) => r.followerId), req.user?.id))
})

// GET /users/:id/following, who this person follows
app.get("/users/:id/following", optionalAuth, async (req: Request, res: Response) => {
  const { id } = req.params
  const exists = await prisma.user.findUnique({ where: { id }, select: { id: true } })
  if (!exists) return res.status(404).json({ error: "user not found" })

  const rows = await prisma.follow.findMany({ where: { followerId: id }, select: { followedId: true } })
  res.json(await followListUsers(rows.map((r) => r.followedId), req.user?.id))
})

// POST /follows, follow a user, or request to follow when their account is
// private. Idempotent: re-following / re-requesting no-ops.
app.post("/follows", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const followLimit = take(`follow:${req.user!.id}`, 60, WINDOWS.HOUR)
  if (!followLimit.ok) {
    return res.status(429).json({ error: `that’s a lot of follows at once, try again in ${Math.ceil(followLimit.retryAfter / 60)} minutes` })
  }
  const { followedId } = req.body ?? {}
  if (!followedId) return res.status(400).json({ error: "followedId is required" })
  if (followedId === req.user!.id) return res.status(400).json({ error: "you can't follow yourself" })

  const [target, block, existingFollow, existingRequest] = await Promise.all([
    prisma.user.findUnique({ where: { id: followedId } }),
    prisma.block.findFirst({
      where: { OR: [{ blockerId: req.user!.id, blockedId: followedId }, { blockerId: followedId, blockedId: req.user!.id }] },
      select: { id: true },
    }),
    prisma.follow.findUnique({ where: { followerId_followedId: { followerId: req.user!.id, followedId } } }),
    prisma.followRequest.findUnique({ where: { requesterId_targetId: { requesterId: req.user!.id, targetId: followedId } } }),
  ])
  if (!target) return res.status(404).json({ error: "user not found" })
  if (block) return res.status(403).json({ error: "you can't follow this user" })

  // Private target you don't already follow → create/keep a pending request.
  if (target.isPrivate && !existingFollow) {
    if (!existingRequest) {
      await prisma.followRequest.create({ data: { requesterId: req.user!.id, targetId: followedId } })
      await notify({ recipientId: followedId, actorId: req.user!.id, type: NotificationType.FOLLOW_REQUESTED })
    }
    return res.status(201).json({ requested: true, following: false })
  }

  await prisma.follow.upsert({
    where: { followerId_followedId: { followerId: req.user!.id, followedId } },
    update: {},
    create: { followerId: req.user!.id, followedId },
  })
  // Accepting a follow invalidates any stale request (e.g. the target went
  // public after requesting).
  if (existingRequest) {
    await prisma.followRequest.delete({ where: { id: existingRequest.id } })
  }
  await notify({ recipientId: followedId, actorId: req.user!.id, type: NotificationType.FOLLOWED })
  await onFollowerGained(req.user!.id, followedId)

  res.status(201).json({ following: true, requested: false })
})

// DELETE /follows/:followedId, unfollow, or withdraw a pending follow
// request. Also idempotent.
app.delete("/follows/:followedId", requireAuth, async (req: Request, res: Response) => {
  const { followedId } = req.params
  await prisma.$transaction([
    prisma.follow.deleteMany({ where: { followerId: req.user!.id, followedId } }),
    prisma.followRequest.deleteMany({ where: { requesterId: req.user!.id, targetId: followedId } }),
  ])
  res.status(200).json({ following: false, requested: false })
})

// ---------------------------------------------------------------------------
// Follow requests (private accounts) + Block & Mute management
// ---------------------------------------------------------------------------

// GET /me/follow-requests, pending requests for MY account, newest first.
app.get("/me/follow-requests", requireAuth, async (req: Request, res: Response) => {
  const requests = await prisma.followRequest.findMany({
    where: { targetId: req.user!.id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      createdAt: true,
      requester: { select: { id: true, username: true, displayName: true, avatarUrl: true, bio: true, verifiedAt: true, stampCode: true } },
    },
  })
  res.json(requests.map((r) => ({ id: r.id, createdAt: r.createdAt, user: r.requester })))
})

// POST /me/follow-requests/:id/accept, approve a request: creates the
// follow and removes the request. Re-checks blocking in case the person was
// blocked since they asked.
app.post("/me/follow-requests/:id/accept", requireAuth, async (req: Request, res: Response) => {
  const { id } = req.params
  const request = await prisma.followRequest.findUnique({ where: { id } })
  if (!request || request.targetId !== req.user!.id) {
    return res.status(404).json({ error: "request not found" })
  }

  const blocked = await prisma.block.findFirst({
    where: { OR: [{ blockerId: request.requesterId, blockedId: req.user!.id }, { blockerId: req.user!.id, blockedId: request.requesterId }] },
    select: { id: true },
  })
  if (blocked) {
    await prisma.followRequest.delete({ where: { id } })
    return res.json({ accepted: false, rejected: true })
  }

  const requesterId = request.requesterId
  await prisma.$transaction([
    prisma.follow.upsert({
      where: { followerId_followedId: { followerId: requesterId, followedId: req.user!.id } },
      update: {},
      create: { followerId: requesterId, followedId: req.user!.id },
    }),
    prisma.followRequest.delete({ where: { id } }),
  ])
  await notify({ recipientId: requesterId, actorId: req.user!.id, type: NotificationType.FOLLOW_ACCEPTED })
  await onFollowerGained(requesterId, req.user!.id)
  res.json({ accepted: true, requesterId })
})

// POST /me/follow-requests/:id/reject, decline a request.
app.post("/me/follow-requests/:id/reject", requireAuth, async (req: Request, res: Response) => {
  const { id } = req.params
  const request = await prisma.followRequest.findUnique({ where: { id } })
  if (!request || request.targetId !== req.user!.id) {
    return res.status(404).json({ error: "request not found" })
  }
  await prisma.followRequest.delete({ where: { id } })
  res.json({ rejected: true })
})

// GET /me/blocks, users I've blocked, for the settings list.
app.get("/me/blocks", requireAuth, async (req: Request, res: Response) => {
  const rows = await prisma.block.findMany({
    where: { blockerId: req.user!.id },
    orderBy: { createdAt: "desc" },
    select: { blocked: { select: { id: true, username: true, displayName: true, avatarUrl: true, bio: true, verifiedAt: true, stampCode: true } } },
  })
  res.json(rows.map((r) => r.blocked))
})

// POST /me/blocks, block someone. Symmetric in effect: tears down follows
// and pending follow requests in BOTH directions, and also removes any mute
// (blocking already covers "I never want to see them").
app.post("/me/blocks", requireAuth, async (req: Request, res: Response) => {
  const { blockedId } = req.body ?? {}
  if (!blockedId || typeof blockedId !== "string") {
    return res.status(400).json({ error: "blockedId is required" })
  }
  if (blockedId === req.user!.id) return res.status(400).json({ error: "you can't block yourself" })
  const target = await prisma.user.findUnique({ where: { id: blockedId }, select: { id: true } })
  if (!target) return res.status(404).json({ error: "user not found" })

  await prisma.$transaction([
    prisma.block.upsert({
      where: { blockerId_blockedId: { blockerId: req.user!.id, blockedId } },
      update: {},
      create: { blockerId: req.user!.id, blockedId },
    }),
    prisma.follow.deleteMany({
      where: { OR: [{ followerId: req.user!.id, followedId: blockedId }, { followerId: blockedId, followedId: req.user!.id }] },
    }),
    prisma.followRequest.deleteMany({
      where: { OR: [{ requesterId: req.user!.id, targetId: blockedId }, { requesterId: blockedId, targetId: req.user!.id }] },
    }),
    prisma.mute.deleteMany({ where: { muterId: req.user!.id, mutedId: blockedId } }),
  ])
  res.status(201).json({ blocking: true })
})

// DELETE /me/blocks/:userId, unblock.
app.delete("/me/blocks/:userId", requireAuth, async (req: Request, res: Response) => {
  const { userId } = req.params
  await prisma.block.deleteMany({ where: { blockerId: req.user!.id, blockedId: userId } })
  res.json({ blocking: false })
})

// GET /me/mutes, users I've muted, for the settings list.
app.get("/me/mutes", requireAuth, async (req: Request, res: Response) => {
  const rows = await prisma.mute.findMany({
    where: { muterId: req.user!.id },
    orderBy: { createdAt: "desc" },
    select: { muted: { select: { id: true, username: true, displayName: true, avatarUrl: true, bio: true, verifiedAt: true, stampCode: true } } },
  })
  res.json(rows.map((r) => r.muted))
})

// POST /me/mutes, mute someone (hides their content from you; they don't
// know). Doesn't touch the follow graph.
app.post("/me/mutes", requireAuth, async (req: Request, res: Response) => {
  const { mutedId } = req.body ?? {}
  if (!mutedId || typeof mutedId !== "string") {
    return res.status(400).json({ error: "mutedId is required" })
  }
  if (mutedId === req.user!.id) return res.status(400).json({ error: "you can't mute yourself" })
  const target = await prisma.user.findUnique({ where: { id: mutedId }, select: { id: true } })
  if (!target) return res.status(404).json({ error: "user not found" })

  // Muting someone you've blocked is redundant; a block already hides them.
  const blocked = await prisma.block.findUnique({
    where: { blockerId_blockedId: { blockerId: req.user!.id, blockedId: mutedId } },
    select: { id: true },
  })
  if (!blocked) {
    await prisma.mute.upsert({
      where: { muterId_mutedId: { muterId: req.user!.id, mutedId } },
      update: {},
      create: { muterId: req.user!.id, mutedId },
    })
  }
  res.status(201).json({ muting: true })
})

// DELETE /me/mutes/:userId, unmute.
app.delete("/me/mutes/:userId", requireAuth, async (req: Request, res: Response) => {
  const { userId } = req.params
  await prisma.mute.deleteMany({ where: { muterId: req.user!.id, mutedId: userId } })
  res.json({ muting: false })
})

// ---------------------------------------------------------------------------
// Data export & account deletion
// ---------------------------------------------------------------------------

// GET /me/export, the full personal-data bundle, as JSON. Deliberately
// includes everything Glint stores about this person except the password hash
// and the live TOTP secret (totpEnabled is included, the secret is not, it's
// derived to one-time recovery value, not personal data).
app.get("/me/export", requireAuth, async (req: Request, res: Response) => {
  const userId = req.user!.id
  const [user, uploads, comments, likes, bookmarks, following, followers, requestsSent, requestsReceived, blocks, mutes, storyViews] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        username: true, displayName: true, bio: true, avatarUrl: true, dateOfBirth: true,
        createdAt: true, role: true, mutedTopics: true, feedMode: true, hideEngagementCounts: true,
        isPrivate: true, themeGlint1: true, themeGlint2: true, totpEnabled: true,
        frame: true, banner: true, bannerUrl: true, bannerFocus: true, bannerFocusX: true, bannerZoom: true,
      },
    }),
    prisma.pulse.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { id: true, caption: true, topics: true, duration: true, aspectRatio: true, audioLabel: true, status: true, createdAt: true, expiresAt: true, likesCount: true, commentsCount: true, sharesCount: true },
    }),
    prisma.comment.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { id: true, pulseId: true, type: true, content: true, createdAt: true, removed: true },
    }),
    prisma.like.findMany({ where: { userId }, select: { pulseId: true, createdAt: true } }),
    prisma.pulse.findMany({ where: { bookmarkedBy: { some: { id: userId } } }, select: { id: true } }),
    prisma.follow.findMany({ where: { followerId: userId }, select: { followedId: true, createdAt: true } }),
    prisma.follow.findMany({ where: { followedId: userId }, select: { followerId: true, createdAt: true } }),
    prisma.followRequest.findMany({ where: { requesterId: userId }, select: { targetId: true, createdAt: true } }),
    prisma.followRequest.findMany({ where: { targetId: userId }, select: { requesterId: true, createdAt: true } }),
    prisma.block.findMany({ where: { blockerId: userId }, select: { blockedId: true, createdAt: true } }),
    prisma.mute.findMany({ where: { muterId: userId }, select: { mutedId: true, createdAt: true } }),
    prisma.storyView.count({ where: { userId } }),
  ])

  res.json({
    exportedAt: new Date().toISOString(),
    app: "Sprkl",
    user,
    uploads,
    commentsGiven: comments,
    likesGiven: likes,
    bookmarks: bookmarks.map((b) => b.id),
    following: following,
    followers,
    followRequestsSent: requestsSent,
    followRequestsReceived: requestsReceived,
    blocksCreated: blocks,
    mutesCreated: mutes,
    storyPostsWatched: storyViews,
  })
})

// POST /me/export/media, mint a short-lived, single-use token for a ZIP of
// the user's videos and photos. The token keeps the 30-day session out of a
// download URL while still letting the browser stream a large archive.
const mediaExportTokens = new Map<string, { userId: string; expiresAt: number }>()

app.post("/me/export/media", requireAuth, async (req: Request, res: Response) => {
  const now = Date.now()
  for (const [key, value] of mediaExportTokens) {
    if (value.expiresAt < now) mediaExportTokens.delete(key)
  }
  const token = crypto.randomBytes(24).toString("hex")
  const expiresAt = now + 5 * 60 * 1000
  mediaExportTokens.set(token, { userId: req.user!.id, expiresAt })
  res.status(201).json({ token, expiresAt: new Date(expiresAt).toISOString() })
})

app.get("/me/export/media", async (req: Request, res: Response) => {
  const token = String(req.query.token ?? "")
  const entry = mediaExportTokens.get(token)
  if (!entry || entry.expiresAt < Date.now()) {
    return res.status(401).json({ error: "This media export link expired. Request a new one from Settings." })
  }
  // Single use: consuming it here means a leaked URL can't be replayed.
  mediaExportTokens.delete(token)

  const user = await prisma.user.findUnique({
    where: { id: entry.userId },
    select: { username: true, avatarUrl: true, bannerUrl: true },
  })
  if (!user) return res.status(404).json({ error: "user not found" })

  const pulses = await prisma.pulse.findMany({
    where: { userId: entry.userId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, caption: true, mediaType: true, createdAt: true, status: true,
      videoKey: true, photoKeys: true, thumbnailKey: true,
    },
  })

  res.setHeader("Content-Type", "application/zip")
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="sprkl-media-${user.username}-${new Date().toISOString().slice(0, 10)}.zip"`,
  )

  const archive = archiver("zip", { zlib: { level: 9 } })
  archive.on("warning", (err: Error) => console.warn("media export warning:", err))
  archive.on("error", (err: Error) => {
    console.error("media export failed:", err)
    if (!res.headersSent) res.status(500).end()
    else res.destroy(err)
  })
  archive.pipe(res)

  const manifest: { exportedAt: string; username: string; profile: Record<string, string>; posts: Array<Record<string, unknown>> } = {
    exportedAt: new Date().toISOString(),
    username: user.username,
    profile: {},
    posts: [],
  }

  const addKey = (key: string | null | undefined, name: string): boolean => {
    if (!key || !isValidKey(key)) return false
    const filePath = keyPath(key)
    if (!fs.existsSync(filePath)) return false
    archive.file(filePath, { name })
    return true
  }

  const extOf = (key: string) => key.split(".").pop() ?? "bin"

  if (user.avatarUrl && addKey(user.avatarUrl, `profile/avatar.${extOf(user.avatarUrl)}`)) {
    manifest.profile.avatar = `profile/avatar.${extOf(user.avatarUrl)}`
  }
  if (user.bannerUrl && addKey(user.bannerUrl, `profile/banner.${extOf(user.bannerUrl)}`)) {
    manifest.profile.banner = `profile/banner.${extOf(user.bannerUrl)}`
  }

  for (const pulse of pulses) {
    const folder = `posts/${pulse.createdAt.toISOString().slice(0, 10)}-${pulse.id}`
    const files: Record<string, string> = {}
    if (pulse.videoKey) {
      const name = `${folder}/video.${extOf(pulse.videoKey)}`
      if (addKey(pulse.videoKey, name)) files.video = name
    }
    (pulse.photoKeys ?? []).forEach((key, index) => {
      const name = `${folder}/photo-${String(index + 1).padStart(2, "0")}.${extOf(key)}`
      if (addKey(key, name)) files[`photo${index + 1}`] = name
    })
    if (pulse.thumbnailKey) {
      const name = `${folder}/thumbnail.${extOf(pulse.thumbnailKey)}`
      if (addKey(pulse.thumbnailKey, name)) files.thumbnail = name
    }
    manifest.posts.push({
      id: pulse.id,
      caption: pulse.caption,
      mediaType: pulse.mediaType,
      status: pulse.status,
      createdAt: pulse.createdAt,
      files,
    })
  }

  archive.append(JSON.stringify(manifest, null, 2), { name: "manifest.json" })
  void archive.finalize()
})

// DELETE /me, permanent account deletion. Requires the account password so a
// stolen session alone can't destroy someone's account. Counters on pulses the
// user interacted with are recomputed from the join tables *before* the user
// row goes away (the relations cascade on delete), so the feed never shows
// stale like/comment numbers after deletion.
app.delete("/me", requireAuth, async (req: Request, res: Response) => {
  const { password } = req.body ?? {}
  if (!password || typeof password !== "string") {
    return res.status(400).json({ error: "password is required to delete your account" })
  }
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } })
  if (!user) return res.status(404).json({ error: "user not found" })
  if (!(await verifyPassword(password, user.passwordHash))) {
    return res.status(401).json({ error: "incorrect password" })
  }

  const userId = user.id
  const [likes, comments] = await Promise.all([
    prisma.like.findMany({ where: { userId }, select: { pulseId: true } }),
    prisma.comment.findMany({ where: { userId }, select: { pulseId: true } }),
  ])
  const likeCounts = new Map<string, number>()
  for (const l of likes) likeCounts.set(l.pulseId, (likeCounts.get(l.pulseId) ?? 0) + 1)
  const commentCounts = new Map<string, number>()
  for (const c of comments) commentCounts.set(c.pulseId, (commentCounts.get(c.pulseId) ?? 0) + 1)

  const affectedPulseIds = [...new Set([...likeCounts.keys(), ...commentCounts.keys()])]
  const affectedPulses = affectedPulseIds.length
    ? await prisma.pulse.findMany({
        where: { id: { in: affectedPulseIds } },
        select: { id: true, likesCount: true, commentsCount: true },
      })
    : []

  await prisma.$transaction([
    // Subtract this user's contribution from the stored counter, floored at 0,
    // matching how every other code path maintains these denormalized columns
    // (increments/decrements, never a wholesale recompute, which would clobber
    // the seed's intentionally-large engagement numbers).
    ...affectedPulses.map((p) =>
      prisma.pulse.update({
        where: { id: p.id },
        data: {
          likesCount: Math.max(0, p.likesCount - (likeCounts.get(p.id) ?? 0)),
          commentsCount: Math.max(0, p.commentsCount - (commentCounts.get(p.id) ?? 0)),
        },
      })
    ),
    prisma.user.delete({ where: { id: userId } }),
  ])

  res.json({ deleted: true })
})

// GET /me/score, the authenticated user's algorithm reputation score breakdown
app.get("/me/score", requireAuth, async (req: Request, res: Response) => {
  const breakdown = await getScoreBreakdown(req.user!.id)
  const recentEvents = await getRecentScoreEvents(req.user!.id, 20)
  res.json({ ...breakdown, recentEvents })
})

// GET /me/score/events, paginated score event history
app.get("/me/score/events", requireAuth, async (req: Request, res: Response) => {
  const cursor = typeof req.query.cursor === "string" ? req.query.cursor : undefined
  const limit = Math.min(Number(req.query.limit) || 50, 100)
  const events = await prisma.scoreEvent.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    cursor: cursor ? { id: cursor } : undefined,
    select: { id: true, delta: true, reason: true, metadata: true, createdAt: true },
  })
  let nextCursor: string | undefined
  if (events.length > limit) {
    const next = events.pop()
    nextCursor = next?.id
  }
  res.json({ events, nextCursor })
})

// POST /me/score/recalculate, admin/self-service full recalculation (rate-limited in practice)
app.post("/me/score/recalculate", requireAuth, async (req: Request, res: Response) => {
  const breakdown = await recalculateUserScore(req.user!.id)
  res.json(breakdown)
})

// GET /sounds/pulses?audio=..., every public pulse that uses one exact sound
// label. Backs the sound page: tap the audio on a video and see the rest of the
// posts built on it. Circles are included (ACTIVE or EXPIRED) because their
// sound was genuinely published, even though the post itself may no longer be
// in the main feed.
app.get("/sounds/pulses", optionalAuth, async (req: Request, res: Response) => {
  const audio = String(req.query.audio ?? "").trim()
  if (!audio) return res.status(400).json({ error: "audio is required" })
  const userId = req.user?.id
  const likeFilter = userId ?? "__no_user__"
  const followingIds = userId ? await fetchFollowingIds(userId) : []
  const hiddenIds = await viewerHiddenAuthorIds(userId)
  const pulses = await prisma.pulse.findMany({
    where: {
      audioLabel: audio,
      status: { in: [PulseStatus.ACTIVE, PulseStatus.EXPIRED] },
      ...privateVisibilityClause(userId, followingIds),
      ...(hiddenIds.length > 0 ? { NOT: { userId: { in: hiddenIds } } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 60,
    include: {
      user: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true, stampCode: true } },
      likes: { where: { userId: likeFilter }, select: { id: true } },
      bookmarkedBy: { where: { id: likeFilter }, select: { id: true } },
      reposts: { where: { userId: likeFilter }, select: { id: true } },
    },
  })
  res.json({
    audio,
    pulses: pulses.map((p) => ({
      id: p.id,
      user: p.user,
      mediaType: p.mediaType,
      photoKeys: p.photoKeys ?? [],
      videoKey: p.videoKey,
      thumbnailKey: p.thumbnailKey,
      duration: p.duration,
      aspectRatio: p.aspectRatio,
      caption: p.caption,
      audioLabel: p.audioLabel,
      captionsStatus: p.captionsStatus ?? "NONE",
      hasCaptions: p.captionsStatus === "READY" && Boolean(p.captionsVtt),
      topics: p.topics,
      hashtags: p.hashtags ?? [],
      createdAt: p.createdAt,
      likesCount: p.likesCount,
      commentsCount: p.commentsCount,
      sharesCount: p.sharesCount,
      likedByMe: userId ? p.likes.length > 0 : undefined,
      bookmarkedByMe: userId ? p.bookmarkedBy.length > 0 : undefined,
      repostsCount: p.repostsCount,
      repostedByMe: userId ? p.reposts.length > 0 : undefined,
    })),
  })
})

// GET /sounds. Glint's sound library. There is no licensed catalogue: the
// "music library" is genuinely every distinct sound people have already posted
// with, most-used first, so the create editor's music search is backed by real
// platform content rather than invented track names. `?q=` is a
// case-insensitive substring match. Removed / held-for-review pulses aren't
// part of the library; expired ones (past 24h circle posts) still are, since
// their sound was genuinely published.
app.get("/sounds", optionalAuth, async (req: Request, res: Response) => {
  const q = String(req.query.q ?? "").trim()
  try {
    const grouped = await prisma.pulse.groupBy({
      by: ["audioLabel"],
      where: {
        status: { in: [PulseStatus.ACTIVE, PulseStatus.EXPIRED] },
        audioLabel: q ? { contains: q, mode: "insensitive" } : { not: null },
      },
      _count: { _all: true },
      orderBy: { _count: { audioLabel: "desc" } },
      take: 50,
    })
    const sounds = grouped
      .filter((g) => typeof g.audioLabel === "string" && g.audioLabel.trim() !== "")
      .map((g) => ({ audio: g.audioLabel as string, count: g._count._all }))
    res.json({ sounds })
  } catch (err) {
    console.error("GET /sounds failed:", err)
    res.status(500).json({ error: "couldn't load sounds" })
  }
})

// GET /pulses, list evergreen Pulse-feed content (expiresAt: null)
// Works for anonymous visitors; personalizes likedByMe/bookmarkedByMe when
// a valid session is present.
app.get("/pulses", optionalAuth, async (req: Request, res: Response) => {
  const userId = req.user?.id
  // Sentinel that can never match a real uuid, keeps the include shape constant
  // (always an object, never a ternary true/false) which is friendlier to
  // Prisma's generated types than a conditionally-typed include.
  const likeFilter = userId ?? "__no_user__"
  // A feedprint lens (see GET /feedprints/:code) re-ranks discovery the way the
  // shared feed is tuned. It never widens what the viewer is allowed to see, // every existing visibility/mute/block rule still applies, it only changes
  // the order within that pool, plus the owner's muted topics are hidden too.
  let lens: FeedprintSnapshot | null = null
  const lensCode = typeof req.query.feedprint === "string" ? req.query.feedprint.trim().toUpperCase() : null
  if (lensCode) {
    const row = await prisma.feedprint.findUnique({
      where: { code: lensCode },
      select: { snapshot: true, revokedAt: true },
    })
    if (row && !row.revokedAt) lens = row.snapshot as unknown as FeedprintSnapshot
  }
  const mutedTopics = [...new Set([...(req.user?.mutedTopics ?? []), ...(lens?.mutedTopics ?? [])])] as Topic[]
  const isModerator = req.user?.role === "MODERATOR" || req.user?.role === "ADMIN"

  // Flag has no real relation to Pulse (resource/resourceId is generic, so
  // it can also point at a Comment), compute suppression via a grouped
  // count instead of trying to express it as a single Prisma where clause.
  let suppressedIds: string[] = []
  if (!isModerator) {
    const counts = await prisma.flag.groupBy({
      by: ["resourceId"],
      where: { resource: "Pulse", resolved: false },
      _count: true,
    })
    suppressedIds = counts.filter((c) => c._count >= REPORT_SUPPRESSION_THRESHOLD).map((c) => c.resourceId)
  }

  // FOLLOWING_ONLY: there is no ranking algorithm in Glint to actually
  // disable (see PROGRESS.md), this is the honest, real equivalent of
  // that request: strictly chronological content from people you follow,
  // no wider discovery mixed in.
  let followingOnlyIds: string[] | null = null
  let viewerFollowingIds: string[] = []
  if (userId) {
    viewerFollowingIds = await fetchFollowingIds(userId)
    if (req.user?.feedMode === FeedMode.FOLLOWING_ONLY) {
      followingOnlyIds = viewerFollowingIds
    }
  }
  const hiddenIds = await viewerHiddenAuthorIds(userId)
  const visibility = [
    hiddenIds.length > 0 ? { NOT: { userId: { in: hiddenIds } } } : {},
    privateVisibilityClause(userId, viewerFollowingIds),
  ]

  // Status filter: ACTIVE by default. Authors see their own PENDING_REVIEW;
  // moderators see all PENDING_REVIEW. Everyone else sees only ACTIVE.
  const baseWhere = {
    expiresAt: null,
    ...(isModerator
      ? { status: { in: [PulseStatus.ACTIVE, PulseStatus.PENDING_REVIEW] } }
      : userId
        ? {
            OR: [
              { status: PulseStatus.ACTIVE },
              { AND: [{ status: PulseStatus.PENDING_REVIEW }, { userId }] },
            ],
          }
        : { status: PulseStatus.ACTIVE }),
    ...visibility[0],
    ...visibility[1],
  }

  // Algorithm: In ALL feed mode, only show algorithm-eligible content from non-purgatory users.
  // In FOLLOWING_ONLY mode, show everything from followed users (honest chronological).
  // Purgatory users' content is always visible to their direct followers and themselves.
  const algorithmFilter = followingOnlyIds === null
    ? {
        AND: [
          { algorithmEligible: true },
          {
            OR: [
              { user: { userScore: { score: { gte: SCORE_CONFIG.PURGATORY_THRESHOLD } } } },
              // No UserScore row yet => neutral, NOT purgatory. This matches
              // isUserInPurgatory() (which falls back to INITIAL_SCORE), without
              // this branch, anyone who has never had a score row created is
              // wrongly excluded from discovery (e.g. every seeded creator).
              { user: { userScore: { is: null } } },
              { userId: userId ?? "__no_user__" },
              { userId: { in: viewerFollowingIds.length ? viewerFollowingIds : ["__no_user__"] } },
            ],
          },
        ],
      }
    : {}

  const pulses = await prisma.pulse.findMany({
    where: {
      AND: [
        baseWhere,
        mutedTopics.length > 0 ? { NOT: { topics: { hasSome: mutedTopics } } } : {},
        // Suppressed pulses stay visible to their own author (so it never
        // just silently vanishes on them) and to moderators, everyone
        // else just doesn't see it while it's pending review.
        suppressedIds.length > 0
          ? { OR: [{ userId: userId ?? "__no_user__" }, { NOT: { id: { in: suppressedIds } } }] }
          : {},
        followingOnlyIds !== null ? { userId: { in: followingOnlyIds } } : {},
        algorithmFilter,
      ],
    },
    // feedOrder intent: RECOMMENDED is reserved for the future ranking engine;
    // both values currently sort newest-first, which is exactly the honest
    // chronological behaviour CHRONOLOGICAL promises. A feedprint lens ranks
    // below; the database order is just the candidate pool.
    orderBy: { createdAt: "desc" },
    take: lens ? 240 : undefined,
    include: {
      user: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true, stampCode: true } },
      likes: { where: { userId: likeFilter }, select: { id: true } },
      bookmarkedBy: { where: { id: likeFilter }, select: { id: true } },
      reposts: { where: { userId: likeFilter }, select: { id: true } },
    },
  })

  // Apply the lens as a stable re-rank: creators they follow first, then the
  // topics/hashtags they actually engage with, with a light engagement term so
  // a dead feed doesn't outrank a lively one at equal relevance.
  if (lens) {
    const topicWeight = new Map(lens.topics.map((t) => [t.id, t.weight]))
    const tags = new Set(lens.hashtags.map((h) => h.tag))
    const creators = new Set(lens.creators.map((c) => c.id))
    const score = (p: (typeof pulses)[number]) => {
      let s = 0
      if (creators.has(p.userId)) s += 6
      for (const t of p.topics) s += Math.min(3, topicWeight.get(t) ?? 0) * 0.5
      for (const h of p.hashtags ?? []) if (tags.has(h)) s += 1
      s += Math.min(2, Math.log10(1 + p.likesCount + p.commentsCount))
      return s
    }
    const scored = pulses.map((p) => ({ p, s: score(p) }))
    scored.sort((a, b) => b.s - a.s || b.p.createdAt.getTime() - a.p.createdAt.getTime())
    pulses.splice(0, pulses.length, ...scored.map((x) => x.p))
  }

  res.json(
    pulses.map((p) => ({
      id: p.id,
      user: p.user,
      mediaType: p.mediaType,
      photoKeys: p.photoKeys ?? [],
      videoKey: p.videoKey,
      thumbnailKey: p.thumbnailKey,
      duration: p.duration,
      aspectRatio: p.aspectRatio,
      caption: p.caption,
      audioLabel: p.audioLabel,
      captionsStatus: p.captionsStatus ?? "NONE",
      hasCaptions: p.captionsStatus === "READY" && Boolean(p.captionsVtt),
      pendingReview: suppressedIds.includes(p.id) || p.status === PulseStatus.PENDING_REVIEW,
      topics: p.topics,
      hashtags: p.hashtags ?? [],
      createdAt: p.createdAt,
      likesCount: p.likesCount,
      commentsCount: p.commentsCount,
      sharesCount: p.sharesCount,
      likedByMe: userId ? p.likes.length > 0 : undefined,
      bookmarkedByMe: userId ? p.bookmarkedBy.length > 0 : undefined,
      repostsCount: p.repostsCount,
      repostedByMe: userId ? p.reposts.length > 0 : undefined,
    }))
  )
})

// GET /me/feedprint/preview, the card the owner sees before sharing. Built
// live so it reflects their current habits; nothing is stored until they
// explicitly create a link.
app.get("/me/feedprint/preview", requireAuth, async (req: Request, res: Response) => {
  const snapshot = await buildFeedprintSnapshot(req.user!.id)
  res.json({ snapshot })
})

// ---------------------------------------------------------------------------
// Chat folders. Server-backed so a folder made on the phone appears on the
// laptop; device-local folders are migrated by the client on first load.
// ---------------------------------------------------------------------------
const MAX_CHAT_FOLDERS = 8

app.get("/me/chat-folders", requireAuth, async (req: Request, res: Response) => {
  const folders = await prisma.chatFolder.findMany({
    where: { userId: req.user!.id },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: { items: { select: { kind: true, targetId: true } } },
  })
  res.json({ folders })
})

app.post("/me/chat-folders", requireAuth, async (req: Request, res: Response) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 24) : ""
  if (!name) return res.status(400).json({ error: "folder name is required" })
  const count = await prisma.chatFolder.count({ where: { userId: req.user!.id } })
  if (count >= MAX_CHAT_FOLDERS) return res.status(400).json({ error: "up to eight folders" })
  const createLimit = take(`folder-create:${req.user!.id}`, 20, WINDOWS.HOUR)
  if (!createLimit.ok) return res.status(429).json({ error: "that’s a lot of folders for one hour" })
  try {
    const folder = await prisma.chatFolder.create({
      data: { userId: req.user!.id, name, position: count },
      include: { items: true },
    })
    res.status(201).json(folder)
  } catch (err: any) {
    if (err?.code === "P2002") return res.status(409).json({ error: "that folder already exists" })
    throw err
  }
})

app.patch("/me/chat-folders/:id", requireAuth, async (req: Request, res: Response) => {
  const folder = await prisma.chatFolder.findFirst({ where: { id: req.params.id, userId: req.user!.id } })
  if (!folder) return res.status(404).json({ error: "folder not found" })
  const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 24) : ""
  if (!name) return res.status(400).json({ error: "folder name is required" })
  try {
    const updated = await prisma.chatFolder.update({ where: { id: folder.id }, data: { name }, include: { items: true } })
    res.json(updated)
  } catch (err: any) {
    if (err?.code === "P2002") return res.status(409).json({ error: "that folder already exists" })
    throw err
  }
})

app.delete("/me/chat-folders/:id", requireAuth, async (req: Request, res: Response) => {
  const folder = await prisma.chatFolder.findFirst({ where: { id: req.params.id, userId: req.user!.id } })
  if (!folder) return res.status(404).json({ error: "folder not found" })
  await prisma.chatFolder.delete({ where: { id: folder.id } })
  res.json({ deleted: true })
})

// One target (a person or a group) lives in one folder per account. Passing
// folderId: null removes it from whatever folder it was in.
app.post("/me/chat-folders/assign", requireAuth, async (req: Request, res: Response) => {
  const kind = req.body?.kind === "group" ? "group" : req.body?.kind === "user" ? "user" : null
  const targetId = typeof req.body?.targetId === "string" ? req.body.targetId : ""
  const folderId = req.body?.folderId === null || req.body?.folderId === undefined ? null : String(req.body.folderId)
  if (!kind || !targetId) return res.status(400).json({ error: "kind and targetId are required" })
  const assignLimit = take(`folder-assign:${req.user!.id}`, 180, WINDOWS.HOUR)
  if (!assignLimit.ok) return res.status(429).json({ error: "too many folder moves in one hour" })

  if (folderId === null) {
    await prisma.chatFolderItem.deleteMany({ where: { userId: req.user!.id, kind, targetId } })
    return res.json({ ok: true, folderId: null })
  }
  const folder = await prisma.chatFolder.findFirst({ where: { id: folderId, userId: req.user!.id } })
  if (!folder) return res.status(404).json({ error: "folder not found" })

  await prisma.chatFolderItem.upsert({
    where: { userId_kind_targetId: { userId: req.user!.id, kind, targetId } },
    update: { folderId },
    create: { userId: req.user!.id, folderId, kind, targetId },
  })
  res.json({ ok: true, folderId })
})

// GET /me/feedprints, links this person has shared (active ones only; revoked
// codes stay reserved in the table so they can never be reassigned).
app.get("/me/feedprints", requireAuth, async (req: Request, res: Response) => {
  const rows = await prisma.feedprint.findMany({
    where: { ownerId: req.user!.id, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: { code: true, createdAt: true, views: true, applies: true, snapshot: true },
  })
  res.json({ feedprints: rows })
})

// POST /me/feedprints, freeze the current snapshot under a short code.
app.post("/me/feedprints", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const snapshot = await buildFeedprintSnapshot(req.user!.id)
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newFeedprintCode()
    try {
      const created = await prisma.feedprint.create({
        data: { code, ownerId: req.user!.id, snapshot: snapshot as unknown as Prisma.InputJsonValue },
        select: { code: true, createdAt: true, views: true, applies: true },
      })
      return res.status(201).json({ ...created, snapshot })
    } catch (err) {
      // Unique collision, vanishingly unlikely, but retrying is trivial.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") throw err
    }
  }
  return res.status(503).json({ error: "couldn't allocate a feedprint code, try again" })
})

// GET /feedprints/:code, open someone's shared feedprint.
app.get("/feedprints/:code", optionalAuth, async (req: Request, res: Response) => {
  const code = String(req.params.code ?? "").trim().toUpperCase()
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return res.status(404).json({ error: "feedprint not found" })
  const row = await prisma.feedprint.findUnique({
    where: { code },
    include: { owner: { select: feedprintPublicOwner } },
  })
  if (!row || row.revokedAt) return res.status(404).json({ error: "feedprint not found" })

  await prisma.feedprint.update({ where: { id: row.id }, data: { views: { increment: 1 } } }).catch(() => {})

  res.json({
    code: row.code,
    owner: row.owner,
    snapshot: row.snapshot,
    views: row.views + 1,
    applies: row.applies,
    createdAt: row.createdAt,
    isMine: req.user?.id === row.ownerId,
  })
})

// POST /feedprints/:code/apply. "browse their feed". Counts the use; the
// actual lens is a query param on GET /pulses, so leaving the feed restores
// your own mix with no server state to clean up.
app.post("/feedprints/:code/apply", requireAuth, async (req: Request, res: Response) => {
  const code = String(req.params.code ?? "").trim().toUpperCase()
  const row = await prisma.feedprint.findUnique({
    where: { code },
    include: { owner: { select: feedprintPublicOwner } },
  })
  if (!row || row.revokedAt) return res.status(404).json({ error: "feedprint not found" })

  const updated = await prisma.feedprint.update({
    where: { id: row.id },
    data: { applies: { increment: 1 } },
    select: { applies: true },
  })
  res.json({ code: row.code, owner: row.owner, snapshot: row.snapshot, applies: updated.applies })
})

// DELETE /me/feedprints/:code, revoke a link. Existing opens start 404ing.
app.delete("/me/feedprints/:code", requireAuth, async (req: Request, res: Response) => {
  const code = String(req.params.code ?? "").trim().toUpperCase()
  const row = await prisma.feedprint.findUnique({ where: { code }, select: { id: true, ownerId: true } })
  if (!row || row.ownerId !== req.user!.id) return res.status(404).json({ error: "feedprint not found" })
  await prisma.feedprint.update({ where: { id: row.id }, data: { revokedAt: new Date() } })
  res.status(204).end()
})

// GET /me/settings, the authenticated user's content preferences
app.get("/me/settings", requireAuth, async (req: Request, res: Response) => {
  res.json({
    mutedTopics: req.user!.mutedTopics,
    themeGlint1: req.user!.themeGlint1,
    themeGlint2: req.user!.themeGlint2,
    feedMode: req.user!.feedMode,
    hideEngagementCounts: req.user!.hideEngagementCounts,
    fontDisplay: req.user!.fontDisplay,
    fontBody: req.user!.fontBody,
    frame: req.user!.frame,
    banner: req.user!.banner,
    bannerUrl: req.user!.bannerUrl,
    feedOrder: req.user!.feedOrder,
    quietModeUntil: req.user!.quietModeUntil,
    dailyScreenTimeMinutes: req.user!.dailyScreenTimeMinutes,
    hiddenWords: req.user!.hiddenWords,
  })
})

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/

// PATCH /me/settings, partial update across every personal-control
// field. Each field is optional and only validated/applied if present, so
// the topic-mute Save button and the instant-apply theme picker can both
// call this without stomping on fields the other one owns.
app.patch("/me/settings", requireAuth, async (req: Request, res: Response) => {
  const { mutedTopics, themeGlint1, themeGlint2, feedMode, feedOrder, hideEngagementCounts, isPrivate, showOnlineStatus, lastSeenVisibility, searchableFollowLists, fontDisplay, fontBody, frame, banner, bannerUrl, bannerFocus, bannerFocusX, bannerZoom, notificationPrefs, pollIntervalSeconds, emailNotifications, genderIdentity, quietModeUntil, dailyScreenTimeMinutes, hiddenWords } = req.body ?? {}
  const data: Record<string, unknown> = {}

  if (mutedTopics !== undefined) {
    if (!Array.isArray(mutedTopics)) {
      return res.status(400).json({ error: "mutedTopics must be an array" })
    }
    const validTopics = Object.values(Topic)
    const invalid = mutedTopics.filter((t: unknown) => !validTopics.includes(t as Topic))
    if (invalid.length > 0) {
      return res.status(400).json({ error: `invalid topic(s): ${invalid.join(", ")}` })
    }
    data.mutedTopics = mutedTopics
  }

  for (const [key, value] of [["themeGlint1", themeGlint1], ["themeGlint2", themeGlint2]] as const) {
    if (value !== undefined) {
      if (value !== null && !HEX_COLOR_PATTERN.test(value)) {
        return res.status(400).json({ error: `${key} must be a 6-digit hex color (e.g. #A7DF70) or null` })
      }
      data[key] = value
    }
  }

  if (feedMode !== undefined) {
    if (!Object.values(FeedMode).includes(feedMode)) {
      return res.status(400).json({ error: `feedMode must be one of: ${Object.values(FeedMode).join(", ")}` })
    }
    data.feedMode = feedMode
  }

  if (feedOrder !== undefined) {
    if (!Object.values(FeedOrder).includes(feedOrder)) {
      return res.status(400).json({ error: `feedOrder must be one of: ${Object.values(FeedOrder).join(", ")}` })
    }
    data.feedOrder = feedOrder
  }

  if (hideEngagementCounts !== undefined) {
    if (typeof hideEngagementCounts !== "boolean") {
      return res.status(400).json({ error: "hideEngagementCounts must be a boolean" })
    }
    data.hideEngagementCounts = hideEngagementCounts
  }

  if (isPrivate !== undefined) {
    if (typeof isPrivate !== "boolean") {
      return res.status(400).json({ error: "isPrivate must be a boolean" })
    }
    data.isPrivate = isPrivate
  }

  if (emailNotifications !== undefined) {
    if (typeof emailNotifications !== "boolean") {
      return res.status(400).json({ error: "emailNotifications must be a boolean" })
    }
    data.emailNotifications = emailNotifications
    if (emailNotifications) data.emailUnsubscribedAt = null
  }

  // Optional, private, and only used for aggregate creator analytics. Free
  // text so people can describe themselves; never exposed on the profile.
  if (genderIdentity !== undefined) {
    if (genderIdentity !== null && (typeof genderIdentity !== "string" || genderIdentity.length > 40)) {
      return res.status(400).json({ error: "genderIdentity must be a string of at most 40 characters (or null)" })
    }
    data.genderIdentity = typeof genderIdentity === "string" && genderIdentity.trim() !== "" ? genderIdentity.trim() : null
  }

  if (quietModeUntil !== undefined) {
    if (quietModeUntil !== null) {
      const when = new Date(quietModeUntil)
      if (Number.isNaN(when.getTime())) return res.status(400).json({ error: "quietModeUntil must be an ISO date or null" })
      data.quietModeUntil = when
    } else {
      data.quietModeUntil = null
    }
  }

  if (dailyScreenTimeMinutes !== undefined) {
    if (dailyScreenTimeMinutes !== null && (!Number.isInteger(dailyScreenTimeMinutes) || dailyScreenTimeMinutes < 0 || dailyScreenTimeMinutes > 1440)) {
      return res.status(400).json({ error: "dailyScreenTimeMinutes must be 0-1440 or null" })
    }
    data.dailyScreenTimeMinutes = dailyScreenTimeMinutes
  }

  if (hiddenWords !== undefined) {
    if (!Array.isArray(hiddenWords) || hiddenWords.length > 20) {
      return res.status(400).json({ error: "hiddenWords must be an array of at most 20 words" })
    }
    const clean = hiddenWords
      .filter((word: unknown) => typeof word === "string")
      .map((word: string) => word.trim().slice(0, 40))
      .filter((word: string) => word.length > 0)
    data.hiddenWords = Array.from(new Set(clean))
  }

  // Presence privacy. `showOnlineStatus` hides the live dot; last-seen can be
  // NOW (only while online), RECENT (timestamp when offline), or HIDDEN.
  if (showOnlineStatus !== undefined) {
    if (typeof showOnlineStatus !== "boolean") {
      return res.status(400).json({ error: "showOnlineStatus must be a boolean" })
    }
    data.showOnlineStatus = showOnlineStatus
  }
  if (lastSeenVisibility !== undefined) {
    if (!["NOW", "RECENT", "HIDDEN"].includes(lastSeenVisibility)) {
      return res.status(400).json({ error: "lastSeenVisibility must be NOW, RECENT, or HIDDEN" })
    }
    data.lastSeenVisibility = lastSeenVisibility
  }

  if (searchableFollowLists !== undefined) {
    if (typeof searchableFollowLists !== "boolean") {
      return res.status(400).json({ error: "searchableFollowLists must be a boolean" })
    }
    data.searchableFollowLists = searchableFollowLists
  }

  // Push notification preferences. Only the known kinds are accepted; the
  // client sends the full object so toggling one kind can't silently drop the
  // others. In-app activity notifications are unaffected.
  if (notificationPrefs !== undefined) {
    if (notificationPrefs === null || typeof notificationPrefs !== "object" || Array.isArray(notificationPrefs)) {
      return res.status(400).json({ error: "notificationPrefs must be an object" })
    }
    const allowed = new Set(["follows", "likes", "comments", "messages"])
    const unknown = Object.keys(notificationPrefs).filter((key) => !allowed.has(key))
    if (unknown.length > 0) {
      return res.status(400).json({ error: `unknown notification preference(s): ${unknown.join(", ")}` })
    }
    const clean: Record<string, boolean> = {}
    for (const key of allowed) {
      const value = (notificationPrefs as Record<string, unknown>)[key]
      if (value !== undefined) {
        if (typeof value !== "boolean") {
          return res.status(400).json({ error: `notificationPrefs.${key} must be a boolean` })
        }
        clean[key] = value
      }
    }
    data.notificationPrefs = clean
  }

  // Per-user polling override; null clears it and inherits the owner default.
  if (pollIntervalSeconds !== undefined) {
    if (pollIntervalSeconds !== null && (!Number.isInteger(pollIntervalSeconds) || pollIntervalSeconds < 5 || pollIntervalSeconds > 120)) {
      return res.status(400).json({ error: "pollIntervalSeconds must be null or an integer between 5 and 120" })
    }
    data.pollIntervalSeconds = pollIntervalSeconds
  }

  // Font pair fields, stored as CSS font-family strings
  if (fontDisplay !== undefined) {
    if (fontDisplay !== null && typeof fontDisplay !== "string") {
      return res.status(400).json({ error: "fontDisplay must be a string or null" })
    }
    data.fontDisplay = fontDisplay
  }
  if (fontBody !== undefined) {
    if (fontBody !== null && typeof fontBody !== "string") {
      return res.status(400).json({ error: "fontBody must be a string or null" })
    }
    data.fontBody = fontBody
  }

  // Profile customisation, frame is a client-known preset id (cat/dog ears
  // were retired); banner is a preset id or null to clear. Rejecting unknown
  // frames here stops old/removed ids from being written back to the profile.
  const FRAME_IDS = ["circle", "rounded", "heart", "star", "diamond"]
  if (frame !== undefined) {
    if (typeof frame !== "string" || !FRAME_IDS.includes(frame)) {
      return res.status(400).json({ error: "frame must be one of: " + FRAME_IDS.join(", ") })
    }
    data.frame = frame
  }
  if (banner !== undefined) {
    if (banner !== null && (typeof banner !== "string" || banner.length > 40)) {
      return res.status(400).json({ error: "banner must be a string of at most 40 characters (or null)" })
    }
    data.banner = banner
  }
  if (bannerUrl !== undefined) {
    if (bannerUrl !== null && (typeof bannerUrl !== "string" || !isValidKey(bannerUrl))) {
      return res.status(400).json({ error: "bannerUrl must be a valid banner media key (or null)" })
    }
    data.bannerUrl = bannerUrl
  }
  // Where the uploaded banner's crop sits (0 to 100 integers). Exactly one axis
  // has crop room under "cover", wide art crops left to right, tall art crops
  // top to bottom, and the client's slider controls whichever has room.
  if (bannerFocus !== undefined) {
    if (typeof bannerFocus !== "number" || !Number.isInteger(bannerFocus) || bannerFocus < 0 || bannerFocus > 100) {
      return res.status(400).json({ error: "bannerFocus must be an integer between 0 and 100" })
    }
    data.bannerFocus = bannerFocus
  }
  if (bannerFocusX !== undefined) {
    if (typeof bannerFocusX !== "number" || !Number.isInteger(bannerFocusX) || bannerFocusX < 0 || bannerFocusX > 100) {
      return res.status(400).json({ error: "bannerFocusX must be an integer between 0 and 100" })
    }
    data.bannerFocusX = bannerFocusX
  }
  // Banner zoom, percent of the cover fit (50 = half size, 200 = double).
  if (bannerZoom !== undefined) {
    if (typeof bannerZoom !== "number" || !Number.isInteger(bannerZoom) || bannerZoom < 50 || bannerZoom > 200) {
      return res.status(400).json({ error: "bannerZoom must be an integer between 50 and 200" })
    }
    data.bannerZoom = bannerZoom
  }

  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data,
    select: { mutedTopics: true, themeGlint1: true, themeGlint2: true, feedMode: true, feedOrder: true, hideEngagementCounts: true, isPrivate: true, showOnlineStatus: true, lastSeenVisibility: true, searchableFollowLists: true, notificationPrefs: true, pollIntervalSeconds: true, fontDisplay: true, fontBody: true, frame: true, banner: true, bannerUrl: true, bannerFocus: true, bannerFocusX: true, bannerZoom: true, emailNotifications: true },
  })

  res.json(updated)
})

// PATCH /me, edit own profile basics. Returned in the same shape as the
// auth user object so the client can replace its current user wholesale.
// Push tokens, one row per device. The client re-registers on every launch
// (tokens rotate); upserting by the unique token keeps the table clean.
app.post("/me/push-token", requireAuth, async (req: Request, res: Response) => {
  const { token, platform } = req.body ?? {}
  if (typeof token !== "string" || token.trim().length < 8) {
    return res.status(400).json({ error: "token is required" })
  }
  if (platform !== "ios" && platform !== "android") {
    return res.status(400).json({ error: "platform must be ios or android" })
  }
  const row = await prisma.pushToken.upsert({
    where: { token: token.trim() },
    update: { userId: req.user!.id, platform },
    create: { userId: req.user!.id, token: token.trim(), platform },
  })
  res.status(201).json({ ok: true, id: row.id })
})

app.delete("/me/push-token", requireAuth, async (req: Request, res: Response) => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : ""
  if (!token) return res.status(400).json({ error: "token is required" })
  await prisma.pushToken.deleteMany({ where: { token, userId: req.user!.id } })
  res.status(204).end()
})

// Custom circles: named subsets of the people you follow. A circle post with
// an audienceId is visible only to those members (plus you).
const AUDIENCE_MEMBER_SHAPE = {
  members: {
    include: {
      user: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true } },
    },
  },
}

app.get("/me/audiences", requireAuth, async (req: Request, res: Response) => {
  const audiences = await prisma.audience.findMany({
    where: { ownerId: req.user!.id },
    orderBy: { createdAt: "asc" },
    include: AUDIENCE_MEMBER_SHAPE,
  })
  res.json({ audiences })
})

app.post("/me/audiences", requireAuth, async (req: Request, res: Response) => {
  const { name, memberIds } = req.body ?? {}
  if (typeof name !== "string" || name.trim() === "" || name.length > 40) {
    return res.status(400).json({ error: "name must be 1-40 characters" })
  }
  if (!Array.isArray(memberIds)) return res.status(400).json({ error: "memberIds must be an array" })
  const requested = [...new Set(memberIds.filter((id: unknown): id is string => typeof id === "string"))]
  const follows = await prisma.follow.findMany({
    where: { followerId: req.user!.id, followedId: { in: requested } },
    select: { followedId: true },
  })
  const allowed = new Set(follows.map((f) => f.followedId))
  const clean = requested.filter((id) => allowed.has(id))
  try {
    const audience = await prisma.audience.create({
      data: {
        ownerId: req.user!.id,
        name: name.trim(),
        members: { create: clean.map((userId) => ({ userId })) },
      },
      include: AUDIENCE_MEMBER_SHAPE,
    })
    res.status(201).json(audience)
  } catch (err) {
    if ((err as { code?: string })?.code === "P2002") {
      return res.status(409).json({ error: "you already have a circle with that name" })
    }
    throw err
  }
})

app.delete("/me/audiences/:id", requireAuth, async (req: Request, res: Response) => {
  await prisma.audience.deleteMany({ where: { id: req.params.id, ownerId: req.user!.id } })
  res.status(204).end()
})

app.patch("/me", requireAuth, async (req: Request, res: Response) => {
  const { displayName, bio, avatarUrl } = req.body ?? {}
  const data: Record<string, unknown> = {}

  if (displayName !== undefined) {
    if (typeof displayName !== "string" || displayName.trim() === "" || displayName.length > 50) {
      return res.status(400).json({ error: "displayName must be 1-50 characters" })
    }
    data.displayName = displayName.trim()
  }
  if (bio !== undefined) {
    if (bio !== null && (typeof bio !== "string" || bio.length > 200)) {
      return res.status(400).json({ error: "bio must be a string of at most 200 characters (or null)" })
    }
    data.bio = typeof bio === "string" && bio.trim() !== "" ? bio.trim() : null
  }
  if (avatarUrl !== undefined) {
    if (avatarUrl !== null && (typeof avatarUrl !== "string" || !isValidKey(avatarUrl) || !avatarUrl.startsWith("avatars/"))) {
      return res.status(400).json({ error: "avatarUrl must be an uploaded avatar image key (or null)" })
    }
    data.avatarUrl = avatarUrl
  }

  // One profile link. Rate-limited because link swaps are the cheapest way to
  // turn a dormant account into a scam redirect; the client still warns before
  // anyone leaves sprkl, and the link is never treated as verified.
  if (req.body?.website !== undefined) {
    const normalized = normalizeWebsite(req.body.website)
    if ("error" in normalized) return res.status(400).json({ error: normalized.error })
    const limit = take(`website:${req.user!.id}`, 5, WINDOWS.DAY)
    if (!limit.ok) {
      return res.status(429).json({ error: `that link changed too often, try again in ${Math.ceil(limit.retryAfter / 60)} minutes` })
    }
    data.website = normalized.url
    data.websiteUpdatedAt = new Date()
  }

  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data,
    select: { id: true, username: true, displayName: true, avatarUrl: true, bio: true, website: true, mutedTopics: true, role: true, themeGlint1: true, themeGlint2: true, feedMode: true, hideEngagementCounts: true },
  })

  res.json(updated)
})

// ---------------------------------------------------------------------------
// Profile anthem, a MySpace-style profile song with a 2026 spine. The track
// comes from a pasted Spotify link; metadata is snapshotted once (below) from
// Spotify's public oEmbed endpoint + embed page, both keyless and unaffected
// by the 2026-02 Web API restrictions. Playback happens in Spotify's embed
// player on the profile.
// ---------------------------------------------------------------------------

const SPOTIFY_TRACK_ID = /^[A-Za-z0-9]{22}$/

// Accepts open.spotify.com/track/<id> (with or without query params),
// spotify:track:<id>, or a bare 22-character track id.
function parseSpotifyTrackId(input: string): string | null {
  const value = input.trim()
  if (SPOTIFY_TRACK_ID.test(value)) return value
  const urlMatch = value.match(/^https?:\/\/(?:open|play)\.spotify\.com\/(?:intl-[a-z]+\/)?track\/([A-Za-z0-9]{22})/)
  if (urlMatch) return urlMatch[1]
  const uriMatch = value.match(/^spotify:track:([A-Za-z0-9]{22})$/)
  if (uriMatch) return uriMatch[1]
  return null
}

// Spotify's oEmbed gives title + artwork but no artist; the artist lives in
// the public embed page's data blob, so that is fetched once too and parsed
// defensively, a missing artist never blocks saving the anthem.
async function fetchSpotifyTrackMeta(trackId: string): Promise<{ title: string | null; artist: string | null; artwork: string | null; preview: string | null }> {
  const oembed = await fetch(`https://open.spotify.com/oembed?url=https://open.spotify.com/track/${trackId}`)
  if (!oembed.ok) throw new Error(`spotify oembed ${oembed.status}`)
  const meta = (await oembed.json()) as { title?: string; thumbnail_url?: string }
  let artist: string | null = null
  let preview: string | null = null
  try {
    const embedPage = await fetch(`https://open.spotify.com/embed/track/${trackId}`, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; GlintAnthems/1.0)" },
    })
    if (embedPage.ok) {
      const html = await embedPage.text()
      const match = html.match(/"artists":\[\{"name":"((?:[^"\\]|\\.)*)"/)
      if (match) artist = JSON.parse(`"${match[1]}"`) as string
      // 30-second preview MP3 for our own player. Spotify bakes it into the
      // embed page's bootstrap JSON as audioPreview.url; a track without a
      // preview simply omits the field and the anthem still saves.
      const previewMatch = html.match(/"audioPreview":\{"url":"(https:\/\/[^"]+)"/)
      if (previewMatch) preview = JSON.parse(`"${previewMatch[1]}"`) as string
    }
  } catch {
    // Artist + preview are nice-to-haves; the anthem still saves without them.
  }
  return { title: meta.title ?? null, artist, artwork: meta.thumbnail_url ?? null, preview }
}

const ANTHEM_SELECT = {
  anthemTrackId: true, anthemTitle: true, anthemArtist: true, anthemArtwork: true, anthemPreview: true, anthemAddedAt: true,
} as const

// One-time (startup) backfill: anthems saved before anthemPreview existed, // or before Spotify published a preview for that track, get their MP3 URL
// filled in here. View-time never hits Spotify; this runs once per stale row.
async function backfillAnthemPreviews() {
  const stale = await prisma.user.findMany({
    where: { anthemTrackId: { not: null }, anthemPreview: null },
    select: { id: true, anthemTrackId: true },
  })
  for (const user of stale) {
    if (!user.anthemTrackId) continue
    try {
      const page = await fetch(`https://open.spotify.com/embed/track/${user.anthemTrackId}`, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; GlintAnthems/1.0)" },
      })
      if (!page.ok) continue
      const html = await page.text()
      const match = html.match(/"audioPreview":\{"url":"(https:\/\/[^"]+)"/)
      if (!match) continue
      const preview = JSON.parse(`"${match[1]}"`) as string
      await prisma.user.update({ where: { id: user.id }, data: { anthemPreview: preview } })
      console.log(`[anthem] backfilled preview for @${user.anthemTrackId}`)
    } catch (err) {
      console.warn(`[anthem] couldn't backfill ${user.anthemTrackId}:`, err)
    }
  }
}
backfillAnthemPreviews().catch((err) => console.warn("[anthem] backfill failed:", err))

// PATCH /me/anthem, set ({ url }) or clear ({ clear: true }) the caller's
// anthem. Setting requires a link Spotify recognises; the snapshot happens
// here so profiles never hit Spotify at view time.
app.patch("/me/anthem", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const { url, clear } = req.body ?? {}

  if (clear) {
    const updated = await prisma.user.update({
      where: { id: req.user!.id },
      data: { anthemTrackId: null, anthemTitle: null, anthemArtist: null, anthemArtwork: null, anthemPreview: null, anthemAddedAt: null },
      select: ANTHEM_SELECT,
    })
    return res.json({ anthem: null })
  }

  if (typeof url !== "string" || url.trim() === "") {
    return res.status(400).json({ error: "url is required (a Spotify track link), or clear: true to remove" })
  }
  const trackId = parseSpotifyTrackId(url)
  if (!trackId) {
    return res.status(400).json({ error: "that doesn't look like a Spotify track link, paste an open.spotify.com/track/… link" })
  }

  let meta: { title: string | null; artist: string | null; artwork: string | null; preview: string | null }
  try {
    meta = await fetchSpotifyTrackMeta(trackId)
  } catch {
    return res.status(502).json({ error: "Spotify didn't recognise that track, double-check the link and try again" })
  }
  if (!meta.title) {
    return res.status(502).json({ error: "Spotify didn't return details for that track" })
  }

  await prisma.user.update({
    where: { id: req.user!.id },
    data: {
      anthemTrackId: trackId,
      anthemTitle: meta.title.slice(0, 200),
      anthemArtist: meta.artist?.slice(0, 200) ?? null,
      anthemArtwork: meta.artwork ?? null,
      anthemPreview: meta.preview,
      anthemAddedAt: new Date(),
    },
    select: ANTHEM_SELECT,
  })
  res.json({ anthem: { trackId, title: meta.title, artist: meta.artist, artwork: meta.artwork, preview: meta.preview } })
})

// ---------------------------------------------------------------------------
// Two-factor authentication (TOTP), see server/totp.ts
// ---------------------------------------------------------------------------

// GET /me/2fa, status for the Settings screen
app.get("/me/2fa", requireAuth, async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { totpEnabled: true } })
  const remaining = await prisma.recoveryCode.count({ where: { userId: req.user!.id, usedAt: null } })
  res.json({ enabled: !!user?.totpEnabled, recoveryCodesRemaining: remaining })
})

// POST /me/2fa/setup, generate a secret and return it + the otpauth URI.
// Does NOT enable 2FA yet; /me/2fa/enable must confirm a real code first, so a
// half-finished setup can never lock someone out of their account.
app.post("/me/2fa/setup", requireAuth, async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { totpEnabled: true, username: true } })
  if (!user) return res.status(404).json({ error: "user not found" })
  if (user.totpEnabled) {
    return res.status(400).json({ error: "two-factor is already enabled, disable it first to set up again" })
  }
  const secret = generateTotpSecret()
  await prisma.user.update({ where: { id: req.user!.id }, data: { totpSecret: secret } })
  res.json({ secret, otpauthUri: otpauthUri(secret, user.username) })
})

const RECOVERY_CODE_COUNT = 8

// POST /me/2fa/enable, confirm a TOTP code, turn 2FA on, and hand back
// one-time recovery codes (the only time they're ever returned in plaintext).
app.post("/me/2fa/enable", requireAuth, async (req: Request, res: Response) => {
  const { code } = req.body ?? {}
  if (!code || typeof code !== "string") return res.status(400).json({ error: "code is required" })

  const user = await prisma.user.findUnique({ where: { id: req.user!.id } })
  if (!user?.totpSecret) return res.status(400).json({ error: "start 2FA setup first" })
  if (!verifyTotp(user.totpSecret, code.trim())) {
    return res.status(401).json({ error: "invalid code, check your authenticator app and try again" })
  }

  const plaintextCodes = Array.from({ length: RECOVERY_CODE_COUNT }, () => generateRecoveryCode())
  const hashedCodes = await Promise.all(plaintextCodes.map((c) => hashPassword(c)))

  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
    prisma.recoveryCode.createMany({ data: hashedCodes.map((h) => ({ userId: user.id, codeHash: h })) }),
    prisma.user.update({ where: { id: user.id }, data: { totpEnabled: true } }),
  ])

  res.json({ enabled: true, recoveryCodes: plaintextCodes })
})

// POST /me/2fa/disable, requires the account password (a stolen logged-in
// session alone shouldn't be able to strip 2FA off).
app.post("/me/2fa/disable", requireAuth, async (req: Request, res: Response) => {
  const { password } = req.body ?? {}
  if (!password || typeof password !== "string") {
    return res.status(400).json({ error: "password is required to disable 2FA" })
  }
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } })
  if (!user) return res.status(404).json({ error: "user not found" })
  if (!(await verifyPassword(password, user.passwordHash))) {
    return res.status(401).json({ error: "incorrect password" })
  }

  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
    prisma.user.update({ where: { id: user.id }, data: { totpEnabled: false, totpSecret: null } }),
  ])
  res.json({ enabled: false })
})

// ---------------------------------------------------------------------------
// Active Sessions Manager
// ---------------------------------------------------------------------------

// GET /me/sessions, every live session for this account, with the current
// one flagged so the UI can label it and refuse to mistake it for a stranger.
app.get("/me/sessions", requireAuth, async (req: Request, res: Response) => {
  const sessions = await prisma.session.findMany({
    where: { userId: req.user!.id, expiresAt: { gt: new Date() }, pending2fa: false },
    orderBy: { lastUsedAt: "desc" },
    select: { id: true, userAgent: true, ipAddress: true, createdAt: true, lastUsedAt: true, expiresAt: true, token: true },
  })
  res.json(
    sessions.map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      ipAddress: s.ipAddress,
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      expiresAt: s.expiresAt,
      isCurrent: s.token === req.sessionToken,
    }))
  )
})

// DELETE /me/sessions/:id, revoke one session (e.g. a device you don't
// recognise). Revoking your own current session is allowed; the client then
// drops to the login screen.
app.delete("/me/sessions/:id", requireAuth, async (req: Request, res: Response) => {
  const { id } = req.params
  const session = await prisma.session.findUnique({ where: { id } })
  if (!session || session.userId !== req.user!.id) {
    return res.status(404).json({ error: "session not found" })
  }
  await prisma.session.delete({ where: { id } })
  res.json({ revoked: true, wasCurrent: session.token === req.sessionToken })
})

// DELETE /me/sessions. "log out everywhere else": revoke all other sessions,
// keep the current one.
app.delete("/me/sessions", requireAuth, async (req: Request, res: Response) => {
  const result = await prisma.session.deleteMany({
    where: { userId: req.user!.id, token: { not: req.sessionToken! } },
  })
  res.json({ revokedCount: result.count })
})

// ---------------------------------------------------------------------------
// Media pipeline (roadmap item 3): upload → transcode to spec → serve.
//
// Upload is a RAW body stream, not multipart, no multipart dependency, and it
// streams straight to a temp file instead of buffering a 200MB video in memory.
// The client POSTs the file bytes with a `video/...` content type and an
// `Authorization` header, gets back stored video/thumbnail keys plus the
// probe-derived duration/aspect ratio, then creates the Pulse with those keys.
//
// Editor effects ride along as query params (?lens=vivid&speed=1.5&flip=1&
// start=2.4&end=9.1) and are applied in the same ffmpeg pass that brings the
// file to spec, baking them in means posted pulses are plain videos with no
// client-side re-encode and no playback special-casing.
// See server/media.ts for the transcoding/storage internals.
// ---------------------------------------------------------------------------

const uploadTooLargeError = () =>
  `videos must be under ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))}MB`

app.post("/media/upload", requireAuth, (req: Request, res: Response) => {
  const contentType = String(req.headers["content-type"] ?? "")
  // express.json() only parses application/json, so a video body streams
  // through untouched. Guard the parsed types explicitly so a mis-sent request
  // gets a clear error rather than an empty-file mystery.
  if (
    contentType.startsWith("application/json") ||
    contentType.startsWith("multipart/form-data") ||
    contentType.startsWith("application/x-www-form-urlencoded")
  ) {
    return res.status(415).json({
      error: "send the raw video bytes as the request body with a video/… content type",
    })
  }
  if (req.readableEnded) {
    return res.status(400).json({ error: "no upload data received" })
  }
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    return res.status(413).json({ error: uploadTooLargeError() })
  }

  // Editor effects arrive as query params (lens/speed/flip/start/end). Validate
  // them BEFORE a single byte is written to disk so a malformed request fails
  // instantly instead of after a 200MB upload.
  let effects
  try {
    effects = parseEffects(req.query as Record<string, unknown>)
  } catch (err) {
    if (err instanceof MediaError) return res.status(err.status).json({ error: err.message })
    throw err
  }

  ensureMediaDirs()
  const tmpFile = newTempPath()
  const out = fs.createWriteStream(tmpFile)
  let size = 0
  let aborted = false

  const discardTemp = () => fs.rmSync(tmpFile, { force: true })
  const fail = (status: number, error: string) => {
    if (aborted) return
    aborted = true
    discardTemp()
    req.unpipe(out)
    req.destroy()
    if (!res.headersSent) res.status(status).json({ error })
  }

  req.on("data", (chunk: Buffer) => {
    size += chunk.length
    if (size > MAX_UPLOAD_BYTES) fail(413, uploadTooLargeError())
  })
  req.on("aborted", () => {
    aborted = true
    discardTemp()
  })
  out.on("error", () => fail(500, "couldn't save the upload"))

  out.on("finish", async () => {
    if (aborted) return
    if (size === 0) {
      discardTemp()
      return res.status(400).json({ error: "the upload was empty" })
    }
    try {
      const processed = await processUpload(tmpFile, effects)
      res.status(201).json({ ...processed, sizeBytes: size })
    } catch (err) {
      if (err instanceof MediaError) {
        res.status(err.status).json({ error: err.message })
      } else {
        console.error("media upload failed:", err)
        res.status(500).json({ error: "couldn't process that video, try again" })
      }
    } finally {
      discardTemp()
    }
  })

  req.pipe(out)
})

// POST /media/banner, upload a profile banner image (GIF/JPEG/PNG/WebP).
// Streams the raw bytes like /media/upload, but the only processing is a size +
// mime check before writing into banners/. Returns the storage key so the
// client can PATCH /me/settings { bannerUrl: key }.
app.post("/media/banner", requireAuth, (req: Request, res: Response) => {
  const contentType = String(req.headers["content-type"] ?? "")
  const ext = bannerExtForMime(contentType.split(";")[0].trim())
  if (!ext) {
    return res.status(415).json({ error: "send a GIF, JPEG, PNG, or WebP image with its image/… content type" })
  }
  if (req.readableEnded) {
    return res.status(400).json({ error: "no upload data received" })
  }
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > MAX_BANNER_BYTES) {
    return res.status(413).json({ error: "banner images must be under 8MB" })
  }

  const chunks: Buffer[] = []
  let size = 0
  let aborted = false
  req.on("data", (chunk: Buffer) => {
    size += chunk.length
    if (size > MAX_BANNER_BYTES) {
      aborted = true
      req.unpipe()
      req.destroy()
      if (!res.headersSent) res.status(413).json({ error: "banner images must be under 8MB" })
      return
    }
    chunks.push(chunk)
  })
  req.on("end", () => {
    if (aborted) return
    if (size === 0) return res.status(400).json({ error: "the upload was empty" })
    const key = saveBanner(Buffer.concat(chunks), ext)
    res.status(201).json({ bannerKey: key, sizeBytes: size })
  })
  req.on("error", () => {
    aborted = true
    if (!res.headersSent) res.status(500).json({ error: "couldn't save the banner" })
  })
})

// POST /media/avatar, upload a profile photo (GIF/JPEG/PNG/WebP). Returns the
// storage key; the client stores it via PATCH /me { avatarUrl: key }.
app.post("/media/avatar", requireAuth, (req: Request, res: Response) => {
  const contentType = String(req.headers["content-type"] ?? "")
  const ext = avatarExtForMime(contentType.split(";")[0].trim())
  if (!ext) {
    return res.status(415).json({ error: "send a GIF, JPEG, PNG, or WebP image with its image/… content type" })
  }
  if (req.readableEnded) return res.status(400).json({ error: "no upload data received" })
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > MAX_AVATAR_BYTES) {
    return res.status(413).json({ error: "profile photos must be under 5MB" })
  }
  const chunks: Buffer[] = []
  let size = 0
  let aborted = false
  req.on("data", (chunk: Buffer) => {
    size += chunk.length
    if (size > MAX_AVATAR_BYTES) {
      aborted = true
      req.unpipe()
      req.destroy()
      if (!res.headersSent) res.status(413).json({ error: "profile photos must be under 5MB" })
      return
    }
    chunks.push(chunk)
  })
  req.on("end", () => {
    if (aborted) return
    if (size === 0) return res.status(400).json({ error: "the upload was empty" })
    res.status(201).json({ avatarKey: saveAvatar(Buffer.concat(chunks), ext), sizeBytes: size })
  })
  req.on("error", () => {
    aborted = true
    if (!res.headersSent) res.status(500).json({ error: "couldn't save the profile photo" })
  })
})

// POST /media/photo, one still for a photo post. Raw image bytes in, stored
// JPEG + 9:16 thumbnail out (see processPhoto). The client uploads each slide
// individually so a 10-photo carousel shows real progress per image and a
// failure can be retried without re-sending the rest.
app.post("/media/photo", requireAuth, (req: Request, res: Response) => {
  const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim()
  if (!photoMimeAccepted(contentType)) {
    return res.status(415).json({ error: "send a JPEG, PNG, or WebP photo with its image/… content type" })
  }
  if (req.readableEnded) return res.status(400).json({ error: "no upload data received" })
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > MAX_PHOTO_BYTES) {
    return res.status(413).json({ error: "photos must be under 25MB each" })
  }
  const chunks: Buffer[] = []
  let size = 0
  let aborted = false
  req.on("data", (chunk: Buffer) => {
    size += chunk.length
    if (size > MAX_PHOTO_BYTES) {
      aborted = true
      req.unpipe()
      req.destroy()
      if (!res.headersSent) res.status(413).json({ error: "photos must be under 25MB each" })
      return
    }
    chunks.push(chunk)
  })
  req.on("end", async () => {
    if (aborted) return
    if (size === 0) return res.status(400).json({ error: "the upload was empty" })
    const tmpFile = newTempPath()
    try {
      await fsp.writeFile(tmpFile, Buffer.concat(chunks))
      const processed = await processPhoto(tmpFile)
      res.status(201).json({ ...processed, sizeBytes: size })
    } catch (err) {
      if (err instanceof MediaError) res.status(err.status).json({ error: err.message })
      else {
        console.error("photo upload failed:", err)
        res.status(500).json({ error: "couldn't process that photo, try again" })
      }
    } finally {
      await fsp.rm(tmpFile, { force: true }).catch(() => {})
    }
  })
  req.on("error", () => {
    aborted = true
    if (!res.headersSent) res.status(500).json({ error: "couldn't save the photo" })
  })
})

// POST /media/poster, an event flyer. Cropped to 4:5 and re-encoded so the
// stored file is predictable, with EXIF/GPS stripped like every other photo.
app.post("/media/poster", requireAuth, (req: Request, res: Response) => {
  const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim()
  if (!photoMimeAccepted(contentType)) {
    return res.status(415).json({ error: "send a JPEG, PNG, or WebP poster with its image/… content type" })
  }
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > MAX_POSTER_BYTES) {
    return res.status(413).json({ error: "posters must be under 15MB" })
  }
  const chunks: Buffer[] = []
  let size = 0
  let aborted = false
  req.on("data", (chunk: Buffer) => {
    size += chunk.length
    if (size > MAX_POSTER_BYTES) {
      aborted = true
      req.unpipe()
      req.destroy()
      if (!res.headersSent) res.status(413).json({ error: "posters must be under 15MB" })
      return
    }
    chunks.push(chunk)
  })
  req.on("end", async () => {
    if (aborted) return
    if (size === 0) return res.status(400).json({ error: "the upload was empty" })
    const tmpFile = newTempPath()
    try {
      await fsp.writeFile(tmpFile, Buffer.concat(chunks))
      const processed = await processPoster(tmpFile)
      res.status(201).json({ ...processed, sizeBytes: size })
    } catch (err) {
      if (err instanceof MediaError) res.status(err.status).json({ error: err.message })
      else {
        console.error("poster upload failed:", err)
        res.status(500).json({ error: "couldn't process that poster, try again" })
      }
    } finally {
      await fsp.rm(tmpFile, { force: true }).catch(() => {})
    }
  })
  req.on("error", () => {
    aborted = true
    if (!res.headersSent) res.status(500).json({ error: "couldn't save the poster" })
  })
})

// POST /media/file, a generic chat attachment. Raw bytes in, stored as-is
// under files/ with the original name in the message row. No transcoding: a
// PDF or ZIP should come back byte-for-byte.
app.post("/media/file", requireAuth, (req: Request, res: Response) => {
  let rawName = String(req.headers["x-file-name"] ?? "file")
  try { rawName = decodeURIComponent(rawName) } catch { /* keep raw */ }
  const name = rawName.slice(0, 140).replace(/[^\w.\- ]+/g, "_") || "file"
  const mime = String(req.headers["x-file-mime"] ?? req.headers["content-type"] ?? "application/octet-stream").slice(0, 120)
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > MAX_FILE_BYTES) {
    return res.status(413).json({ error: "files must be under 50MB" })
  }
  const chunks: Buffer[] = []
  let size = 0
  let aborted = false
  req.on("data", (chunk: Buffer) => {
    size += chunk.length
    if (size > MAX_FILE_BYTES) {
      aborted = true
      req.unpipe()
      req.destroy()
      if (!res.headersSent) res.status(413).json({ error: "files must be under 50MB" })
      return
    }
    chunks.push(chunk)
  })
  req.on("end", async () => {
    if (aborted) return
    if (size === 0) return res.status(400).json({ error: "the upload was empty" })
    try {
      const id = crypto.randomUUID().replace(/-/g, "")
      const extMatch = /\.([A-Za-z0-9]{1,10})$/.exec(name)
      const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ""
      const key = `files/${id}${ext}`
      await fsp.mkdir(path.dirname(keyPath(key)), { recursive: true })
      await fsp.writeFile(keyPath(key), Buffer.concat(chunks))
      res.status(201).json({ fileKey: key, name, size, mime })
    } catch (err) {
      console.error("file upload failed:", err)
      res.status(500).json({ error: "couldn't save that file" })
    }
  })
  req.on("error", () => {
    aborted = true
    if (!res.headersSent) res.status(500).json({ error: "couldn't save that file" })
  })
})

// POST /media/clip, store one raw recorded segment for the multi-clip
// editor. No transcode here: the stitch step does one bake for the whole deck.
app.post("/media/clip", requireAuth, (req: Request, res: Response) => {
  const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim()
  const ext = clipExtForMime(contentType)
  if (!ext) return res.status(415).json({ error: "send an MP4 or WebM video clip" })
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    return res.status(413).json({ error: "that clip is over the 500MB upload limit" })
  }
  const chunks: Buffer[] = []
  let size = 0
  let aborted = false
  req.on("data", (chunk: Buffer) => {
    size += chunk.length
    if (size > MAX_UPLOAD_BYTES) {
      aborted = true
      req.unpipe(); req.destroy()
      if (!res.headersSent) res.status(413).json({ error: "that clip is over the 500MB upload limit" })
      return
    }
    chunks.push(chunk)
  })
  req.on("end", () => {
    if (aborted) return
    if (size === 0) return res.status(400).json({ error: "the clip was empty" })
    res.status(201).json({ clipKey: saveClip(Buffer.concat(chunks), ext), sizeBytes: size })
  })
  req.on("error", () => { aborted = true; if (!res.headersSent) res.status(500).json({ error: "couldn't save that clip" }) })
})

// POST /media/audio, a music file or recorded voiceover for the stitch.
app.post("/media/audio", requireAuth, (req: Request, res: Response) => {
  const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim()
  const ext = audioExtForMime(contentType)
  if (!ext) return res.status(415).json({ error: "send an MP3, WAV, M4A, AAC or OGG audio file" })
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > MAX_AUDIO_BYTES) {
    return res.status(413).json({ error: "audio files must be under 20MB" })
  }
  const chunks: Buffer[] = []
  let size = 0
  req.on("data", (chunk: Buffer) => { size += chunk.length; chunks.push(chunk) })
  req.on("end", () => {
    if (size === 0) return res.status(400).json({ error: "the audio file was empty" })
    res.status(201).json({ audioKey: saveAudio(Buffer.concat(chunks), ext) })
  })
  req.on("error", () => { if (!res.headersSent) res.status(500).json({ error: "couldn't save that audio" }) })
})

// POST /media/overlay, a full-frame transparent PNG with text/stickers baked
// at their final pixel positions. Composited onto the stitched video for the
// layer's time window.
app.post("/media/overlay", requireAuth, (req: Request, res: Response) => {
  const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim()
  if (contentType !== "image/png") return res.status(415).json({ error: "send a PNG overlay" })
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > 8 * 1024 * 1024) {
    return res.status(413).json({ error: "overlay images must be under 8MB" })
  }
  const chunks: Buffer[] = []
  let size = 0
  req.on("data", (chunk: Buffer) => {
    size += chunk.length
    chunks.push(chunk)
  })
  req.on("end", () => {
    if (size === 0) return res.status(400).json({ error: "the overlay was empty" })
    res.status(201).json({ overlayKey: saveOverlay(Buffer.concat(chunks)) })
  })
  req.on("error", () => { if (!res.headersSent) res.status(500).json({ error: "couldn't save that overlay" }) })
})

// POST /media/stitch, bake a timeline of clips into one final video. Each
// entry is a validated storage key + trim/speed/grade numbers; the raw inputs
// are deleted after the bake whether it succeeds or fails.
app.post("/media/stitch", requireAuth, async (req: Request, res: Response) => {
  let edits
  let overlays
  let audioTracks
  let transition
  try {
    edits = parseClipEdits(req.body?.clips)
    overlays = parseOverlayEdits(req.body?.overlays)
    audioTracks = parseAudioEdits(req.body?.audio)
    transition = parseTransition(req.body?.transition)
  } catch (err: any) {
    return res.status(err instanceof MediaError ? err.status : 400).json({ error: err.message ?? "invalid timeline" })
  }
  const baked = `${newTempPath()}.mp4`
  try {
    await stitchClips(edits, baked, overlays, audioTracks, transition)
    const processed = await processUpload(baked, DEFAULT_EFFECTS)
    res.status(201).json({ ...processed, sizeBytes: fs.statSync(baked).size })
  } catch (err: any) {
    console.error("stitch failed:", err)
    res.status(err instanceof MediaError ? err.status : 500).json({ error: err.message || "couldn't stitch those clips" })
  } finally {
    await Promise.all([
      fsp.rm(baked, { force: true }).catch(() => {}),
      ...edits.map((e) => fsp.rm(keyPath(e.key), { force: true }).catch(() => {})),
      ...overlays.map((o) => fsp.rm(keyPath(o.key), { force: true }).catch(() => {})),
      ...audioTracks.map((a) => fsp.rm(keyPath(a.key), { force: true }).catch(() => {})),
    ])
  }
})

// GET /media/*, serve a stored asset. Keys are unguessable 32-hex ids and are
// validated against the exact key shape, so this cannot be walked out of the
// media directory. sendFile gives Range support (video seeking) for free.
app.get("/media/*", (req: Request, res: Response) => {
  const key = (req.params as Record<string, string>)[0]
  if (!isValidKey(key) || !existsKey(key)) {
    return res.status(404).json({ error: "not found" })
  }
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable")
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("X-Robots-Tag", "noai, noimageai")
  res.sendFile(keyPath(key), { dotfiles: "deny" }, (err) => {
    if (err && !res.headersSent) res.status(404).end()
  })
})

// POST /pulses, create a pulse from an already-uploaded, spec-conformant
// video. Media keys must exist in storage (the client can't invent keys), and
// duration/aspect ratio are read back from the stored file rather than trusted
// from the request. `topics` are validated against the Topic enum (max 3 tags).
// `circle: true` publishes to Circles instead of the feed: the post gets a 24h
// expiry, the same lifetime every other circle post has, instead of
// expiresAt: null.
// If the upload was AI-flagged (aiScan.flagged), the pulse is created with
// status PENDING_REVIEW and held from the feed until a moderator clears it.
app.post("/pulses", requireAuth, requireNotSuspended, requireAgeAssurance, async (req: Request, res: Response) => {
  const { videoKey, thumbnailKey, caption, audioLabel, topics, hashtags, circle, aiScan, mediaType, photos, audienceId } = req.body ?? {}

  const posterAgeHours = (Date.now() - new Date(req.user!.createdAt ?? 0).getTime()) / 3600000
  const newPoster = posterAgeHours < 24
  if (typeof caption === "string" && countLinks(caption) > (newPoster ? 1 : 3)) {
    return res.status(400).json({ error: newPoster ? "new accounts can include one link in a post" : "posts can include up to three links" })
  }
  const postBurst = take(`post:${req.user!.id}:m`, 3, WINDOWS.FIVE_MIN)
  if (!postBurst.ok) return res.status(429).json({ error: `that’s a fast posting run, try again in ${postBurst.retryAfter}s` })
  const postHour = take(`post:${req.user!.id}:h`, newPoster ? 3 : 12, WINDOWS.HOUR)
  if (!postHour.ok) {
    return res.status(429).json({ error: newPoster
      ? "new accounts can post three times an hour. Your next post unlocks shortly."
      : "you’ve posted a lot this hour, take a pause." })
  }

  // Photo carousels arrive as [{ key, thumbnailKey }, …] from /media/photo.
  // The first slide doubles as the pulse's poster (videoKey/thumbnailKey), so
  // every existing consumer keeps working without knowing about carousels.
  const isPhoto = mediaType === "PHOTO"
  let resolvedVideoKey = videoKey
  let resolvedThumbnailKey = thumbnailKey
  let photoKeys: string[] = []

  if (isPhoto) {
    if (!Array.isArray(photos) || photos.length === 0) {
      return res.status(400).json({ error: "add at least one photo, upload it first (POST /media/photo)" })
    }
    if (photos.length > MAX_PHOTOS_PER_POST) {
      return res.status(400).json({ error: `photo posts can have up to ${MAX_PHOTOS_PER_POST} photos` })
    }
    for (const p of photos) {
      if (typeof p?.key !== "string" || !p.key.startsWith("photos/") || !existsKey(p.key)) {
        return res.status(400).json({ error: "one of those photos wasn't uploaded to this server" })
      }
      if (typeof p?.thumbnailKey !== "string" || !p.thumbnailKey.startsWith("thumbs/") || !existsKey(p.thumbnailKey)) {
        return res.status(400).json({ error: "one of those photos has no thumbnail" })
      }
    }
    photoKeys = photos.map((p: any) => p.key)
    resolvedVideoKey = photoKeys[0]
    resolvedThumbnailKey = photos[0].thumbnailKey
  } else {
    if (!videoKey || !thumbnailKey) {
      return res.status(400).json({ error: "videoKey and thumbnailKey are required, upload the video first" })
    }
    if (!existsKey(videoKey) || !existsKey(thumbnailKey)) {
      return res.status(400).json({
        error: "those media keys don't exist, upload the video first (POST /media/upload)",
      })
    }
  }
  if (caption !== undefined && caption !== null && (typeof caption !== "string" || caption.length > 300)) {
    return res.status(400).json({ error: "captions are limited to 300 characters" })
  }

  let validatedTopics: Topic[] = []
  if (topics !== undefined) {
    if (!Array.isArray(topics)) return res.status(400).json({ error: "topics must be an array" })
    if (topics.length > 3) return res.status(400).json({ error: "you can tag up to 3 topics" })
    const invalid = topics.filter((t: unknown) => !Object.values(Topic).includes(t as Topic))
    if (invalid.length > 0) return res.status(400).json({ error: `invalid topic(s): ${invalid.join(", ")}` })
    validatedTopics = topics
  }

  // Free-form hashtags: stripped of "#", lowercased, deduped, max 5, and each
  // must look like a single tag (letters/digits/underscore, 1-30 chars).
  let validatedHashtags: string[] = []
  if (hashtags !== undefined) {
    if (!Array.isArray(hashtags)) return res.status(400).json({ error: "hashtags must be an array" })
    if (hashtags.length > 5) return res.status(400).json({ error: "you can add up to 5 hashtags" })
    const normalized = [...new Set(hashtags.map((h: unknown) => String(h).trim().replace(/^#+/, "").toLowerCase()))]
    const invalid = normalized.filter((h) => !/^[a-z0-9_]{1,30}$/.test(h))
    if (invalid.length > 0) return res.status(400).json({ error: `invalid hashtag(s): ${invalid.join(", ")}` })
    validatedHashtags = normalized.filter((h) => h !== "")
  }
  if (circle !== undefined && typeof circle !== "boolean") {
    return res.status(400).json({ error: "circle must be a boolean" })
  }

  // Optional custom audience for a circle post. Null/omitted = every follower.
  let resolvedAudienceId: string | null = null
  if (audienceId !== undefined && audienceId !== null) {
    if (!circle) return res.status(400).json({ error: "audienceId only applies to circle posts" })
    if (typeof audienceId !== "string") return res.status(400).json({ error: "audienceId must be a string" })
    const audience = await prisma.audience.findFirst({
      where: { id: audienceId, ownerId: req.user!.id },
      select: { id: true },
    })
    if (!audience) return res.status(400).json({ error: "that circle doesn't exist" })
    resolvedAudienceId = audience.id
  }

  // The stored file is already the locked spec (see processUpload), but read
  // the real duration back so the value on the row matches the bytes. Photos
  // have no duration; the feed uses that as the "stills" signal too.
  let duration = 0
  let photoScan: any = null
  if (isPhoto) {
    // Scan server-side rather than trusting the client's upload response, a
    // photo post must not be able to skip moderation by omitting aiScan.
    photoScan = await scanPhoto(keyPath(photoKeys[0]))
  } else {
    try {
      const info = await probe(keyPath(resolvedVideoKey!))
      duration = Math.min(info.duration, SPEC.maxDurationSeconds)
    } catch {
      return res.status(400).json({ error: "the uploaded video couldn't be read" })
    }
  }

  // Determine initial status: if AI scan flagged it, hold for review.
  const scan = isPhoto ? photoScan : aiScan
  const isFlagged = scan?.flagged === true
  const initialStatus = isFlagged ? PulseStatus.PENDING_REVIEW : PulseStatus.ACTIVE
  // New uploads are assumed original; moderation can reclassify later
  const originality = ContentOriginality.ORIGINAL
  // Purgatory users get algorithmEligible = false
  const inPurgatory = await isUserInPurgatory(req.user!.id)
  const algorithmEligible = !inPurgatory && !isFlagged
  // Videos with speech get a self-hosted caption track as soon as they land.
  // Photos have nothing to transcribe, and a server without whisper simply
  // leaves NONE so the owner can request captions later.
  const captionsStatus: string = !isPhoto && captionsAvailable() ? "PENDING" : "NONE"

  const pulse = await prisma.pulse.create({
    data: {
      userId: req.user!.id,
      mediaType: isPhoto ? MediaType.PHOTO : MediaType.VIDEO,
      photoKeys,
      videoKey: resolvedVideoKey!,
      thumbnailKey: resolvedThumbnailKey!,
      duration,
      aspectRatio: isPhoto ? "9:16" : SPEC.aspectRatio,
      caption: caption ?? null,
      audioLabel: audioLabel ?? null,
      captionsStatus,
      topics: validatedTopics,
      hashtags: validatedHashtags,
      expiresAt: circle ? new Date(Date.now() + 24 * 60 * 60 * 1000) : null,
      audienceId: resolvedAudienceId,
      status: initialStatus,
      aiScanStatus: isFlagged ? "FLAGGED" : scan ? "CLEAR" : null,
      aiScanResult: scan ?? null,
      aiScannedAt: scan ? new Date() : null,
      originality,
      algorithmEligible,
    },
  })

  await onPulseCreated(pulse.id, req.user!.id, originality)
  if (captionsStatus === "PENDING") enqueueCaption(pulse.id)

  res.status(201).json({ ...pulse, hasCaptions: false })
})

// GET /pulses/:id/captions, the WebVTT track for a video pulse. Same privacy
// rules as the feed: private authors, blocks, mutes and held review posts stay
// unreadable to everyone else.
app.get("/pulses/:id/captions", optionalAuth, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const viewerId = req.user?.id
  const isModerator = req.user?.role === "MODERATOR" || req.user?.role === "ADMIN"
  const pulse = await prisma.pulse.findUnique({
    where: { id: pulseId },
    select: {
      id: true, userId: true, mediaType: true, status: true, expiresAt: true,
      captionsStatus: true, captionsVtt: true, captionsLang: true,
      user: { select: { isPrivate: true } },
    },
  })
  if (!pulse || pulse.mediaType !== "VIDEO") return res.status(404).json({ error: "pulse not found" })
  const isOwner = Boolean(viewerId && pulse.userId === viewerId)
  if (!isOwner && !isModerator) {
    if (pulse.status !== PulseStatus.ACTIVE) return res.status(404).json({ error: "pulse not found" })
    if (pulse.user?.isPrivate) {
      const following = viewerId ? await fetchFollowingIds(viewerId) : []
      if (!viewerId || !following.includes(pulse.userId)) return res.status(404).json({ error: "pulse not found" })
    }
    const hidden = await viewerHiddenAuthorIds(viewerId)
    if (hidden.includes(pulse.userId)) return res.status(404).json({ error: "pulse not found" })
  }
  const ready = pulse.captionsStatus === "READY" && Boolean(pulse.captionsVtt)
  res.setHeader("Cache-Control", "private, max-age=30")
  res.json({
    status: pulse.captionsStatus ?? "NONE",
    lang: pulse.captionsLang ?? null,
    vtt: ready ? pulse.captionsVtt : null,
  })
})

// POST /pulses/:id/captions, the author (or an admin) asks for captions on an
// existing video, for example a replay posted before the server had whisper.
app.post("/pulses/:id/captions", requireAuth, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const pulse = await prisma.pulse.findUnique({
    where: { id: pulseId },
    select: { id: true, userId: true, mediaType: true },
  })
  if (!pulse || pulse.mediaType !== "VIDEO") return res.status(404).json({ error: "pulse not found" })
  const isAdmin = req.user!.role === "ADMIN" || req.user!.role === "MODERATOR"
  if (pulse.userId !== req.user!.id && !isAdmin) return res.status(403).json({ error: "only the author can add captions to this post" })
  if (!captionsAvailable()) return res.status(503).json({ error: "captions are not available on this server" })
  const limit = take(`captions-req:${req.user!.id}`, 20, WINDOWS.HOUR)
  if (!limit.ok) return res.status(429).json({ error: `caption requests are limited, try again in ${limit.retryAfter}s` })
  const status = await requestCaptions(pulse.id)
  res.status(202).json({ status })
})

// POST /pulses/:id/share, counts a share. The actual link copying / native
// share sheet happens client-side; this endpoint just records the action so
// the share count on the post is real.
app.post("/pulses/:id/share", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const pulse = await prisma.pulse.findUnique({ where: { id: pulseId } })
  if (!pulse) return res.status(404).json({ error: "pulse not found" })

  const updated = await prisma.pulse.update({
    where: { id: pulseId },
    data: { sharesCount: { increment: 1 } },
    select: { sharesCount: true },
  })
  await onPulseShared(pulseId, pulse.userId)
  res.json(updated)
})

// PATCH /pulses/:id/repost, toggle a repost. Only active, non-circle pulses
// can be reposted, and a private author's pulse needs an accepted follower.
app.patch("/pulses/:id/repost", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const userId = req.user!.id

  const pulse = await prisma.pulse.findUnique({
    where: { id: pulseId },
    include: { user: { select: { isPrivate: true } } },
  })
  if (!pulse || pulse.status !== PulseStatus.ACTIVE || pulse.expiresAt) {
    return res.status(404).json({ error: "pulse not found" })
  }
  if (pulse.userId !== userId && pulse.user.isPrivate) {
    const follow = await prisma.follow.findUnique({
      where: { followerId_followedId: { followerId: userId, followedId: pulse.userId } },
    })
    if (!follow) return res.status(404).json({ error: "pulse not found" })
  }

  const existing = await prisma.repost.findUnique({ where: { userId_pulseId: { userId, pulseId } } })
  if (existing) {
    await prisma.$transaction([
      prisma.repost.delete({ where: { id: existing.id } }),
      prisma.pulse.update({ where: { id: pulseId }, data: { repostsCount: { decrement: 1 } } }),
    ])
  } else {
    await prisma.$transaction([
      prisma.repost.create({ data: { userId, pulseId } }),
      prisma.pulse.update({ where: { id: pulseId }, data: { repostsCount: { increment: 1 } } }),
    ])
  }

  const updated = await prisma.pulse.findUnique({ where: { id: pulseId }, select: { repostsCount: true } })
  res.json({ reposted: !existing, repostsCount: updated?.repostsCount ?? 0 })
})

// POST /pulses/:id/seen, marks a Circle post as watched. Idempotent; also
// refreshes viewedAt if watched again (ring logic is driven by "all posts
// seen", so re-watching an old post while a new one exists keeps the ring lit).
app.post("/pulses/:id/seen", requireAuth, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const pulse = await prisma.pulse.findUnique({ where: { id: pulseId } })
  if (!pulse) return res.status(404).json({ error: "pulse not found" })

  await prisma.storyView.upsert({
    where: { userId_pulseId: { userId: req.user!.id, pulseId } },
    update: { viewedAt: new Date() },
    create: { userId: req.user!.id, pulseId },
  })
  if (pulse.userId !== req.user!.id) {
    await onPulseViewed(pulseId, req.user!.id, pulse.userId)
  }
  res.json({ seen: true })
})

// POST /pulses/:id/view, first-party view row for creator analytics. Country
// and local hour are sent by the client (derived from locale, not an IP
// lookup), and a re-watch never inflates the count. Self-views are ignored.
app.post("/pulses/:id/view", requireAuth, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const { country, localHour } = req.body ?? {}
  const viewerId = req.user!.id

  const pulse = await prisma.pulse.findUnique({
    where: { id: pulseId },
    select: { id: true, userId: true, status: true, expiresAt: true },
  })
  if (!pulse || pulse.status !== PulseStatus.ACTIVE || pulse.expiresAt) {
    return res.status(404).json({ error: "pulse not found" })
  }
  if (pulse.userId === viewerId) return res.json({ recorded: false, self: true })

  const normalizedCountry = typeof country === "string" && /^[A-Za-z]{2}$/.test(country)
    ? country.toUpperCase()
    : null
  const hour = Number.isInteger(localHour) && localHour >= 0 && localHour <= 23 ? localHour : null

  const created = await prisma.pulseView.createMany({
    data: [{ viewerId, pulseId, country: normalizedCountry, localHour: hour }],
    skipDuplicates: true,
  })
  res.json({ recorded: created.count > 0 })
})

// PATCH /pulses/:id/like, toggle like for the authenticated user, via the Like join table
app.patch("/pulses/:id/like", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const userId = req.user!.id

  const pulse = await prisma.pulse.findUnique({ where: { id: pulseId } })
  if (!pulse) return res.status(404).json({ error: "pulse not found" })

  const existing = await prisma.like.findUnique({
    where: { userId_pulseId: { userId, pulseId } },
  })

  if (existing) {
    await prisma.$transaction([
      prisma.like.delete({ where: { id: existing.id } }),
      prisma.pulse.update({ where: { id: pulseId }, data: { likesCount: { decrement: 1 } } }),
    ])
    const updated = await prisma.pulse.findUnique({ where: { id: pulseId } })
    return res.json({ liked: false, likesCount: updated?.likesCount ?? 0 })
  }

  await prisma.$transaction([
    prisma.like.create({ data: { userId, pulseId } }),
    prisma.pulse.update({ where: { id: pulseId }, data: { likesCount: { increment: 1 } } }),
  ])
  if (pulse.userId !== userId) {
    await notify({ recipientId: pulse.userId, actorId: userId, type: NotificationType.LIKED_PULSE, pulseId })
    await onPulseLiked(pulseId, userId, pulse.userId)
  }
  const updated = await prisma.pulse.findUnique({ where: { id: pulseId } })
  res.json({ liked: true, likesCount: updated?.likesCount ?? 0 })
})

// PATCH /pulses/:id/bookmark, toggle bookmark for the authenticated user
app.patch("/pulses/:id/bookmark", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const userId = req.user!.id

  const pulse = await prisma.pulse.findUnique({
    where: { id: pulseId },
    include: { bookmarkedBy: { where: { id: userId }, select: { id: true } } },
  })
  if (!pulse) return res.status(404).json({ error: "pulse not found" })

  const alreadyBookmarked = pulse.bookmarkedBy.length > 0

  await prisma.pulse.update({
    where: { id: pulseId },
    data: {
      bookmarkedBy: alreadyBookmarked
        ? { disconnect: { id: userId } }
        : { connect: { id: userId } },
    },
  })

  res.json({ bookmarked: !alreadyBookmarked })
})

const MAX_TEXT_COMMENT_LENGTH = 300

// GET /pulses/:id/comments, chronological, oldest first (matches how a
// comment thread reads top to bottom)
app.get("/pulses/:id/comments", optionalAuth, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const viewerId = req.user?.id ?? "__no_user__"
  const comments = await prisma.comment.findMany({
    where: { pulseId, removed: false },
    orderBy: { createdAt: "asc" },
    include: {
      user: { select: { id: true, username: true, avatarUrl: true, verifiedAt: true, stampCode: true } },
      likes: { where: { userId: viewerId }, select: { id: true } },
      _count: { select: { likes: true } },
    },
  })
  res.json(comments.map(({ likes, _count, ...comment }) => ({
    ...comment,
    likesCount: _count.likes,
    likedByMe: likes.length > 0,
  })))
})

// POST /pulses/:id/comments, text, GIF (content = the GIF's URL), or
// sticker (content = one of our own fixed sticker ids, never externally
// hosted, so there's nothing to fetch or validate against a remote
// service, just a string the client already knows how to render).
// Usernames mentioned in a comment. The lookahead prevents matching the
// local part of an email address, and trailing sentence periods are trimmed.
function extractMentionedUsernames(content: string) {
  const found = new Set<string>()
  const re = /(^|[^a-z0-9_.])@([a-z0-9_.]{3,20})(?![a-z0-9_.])/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(content)) && found.size < 10) {
    const username = match[2].toLowerCase().replace(/\.+$/, "")
    if (username.length >= 3) found.add(username)
  }
  return [...found]
}

app.post("/pulses/:id/comments", requireAuth, requireNotSuspended, requireAgeAssurance, async (req: Request, res: Response) => {
  const { id: pulseId } = req.params
  const { content, type, parentId } = req.body ?? {}

  const commentType: CommentType = type ?? CommentType.TEXT
  if (!Object.values(CommentType).includes(commentType)) {
    return res.status(400).json({ error: "type must be TEXT, GIF, or STICKER" })
  }
  if (!content || typeof content !== "string" || content.trim() === "") {
    return res.status(400).json({ error: "content is required" })
  }
  if (commentType === CommentType.TEXT && content.length > MAX_TEXT_COMMENT_LENGTH) {
    return res.status(400).json({ error: `comments are limited to ${MAX_TEXT_COMMENT_LENGTH} characters` })
  }
  if (commentType === CommentType.GIF) {
    try {
      new URL(content)
    } catch {
      return res.status(400).json({ error: "GIF content must be a valid URL" })
    }
  }
  if (commentType === CommentType.STICKER) {
    if (/^https?:\/\//i.test(content)) {
      try {
        new URL(content)
      } catch {
        return res.status(400).json({ error: "sticker content must be a valid URL" })
      }
    } else if (!/^[a-z0-9-]{1,40}$/.test(content)) {
      return res.status(400).json({ error: "sticker content must be a sticker URL or id" })
    }
  }

  const commenter = req.user!
  const ageHours = (Date.now() - new Date(commenter.createdAt ?? 0).getTime()) / 3600000
  const fresh = ageHours < 24

  if (commentType === CommentType.TEXT) {
    // Links in comments are capped; accounts younger than a day can't post one
    // at all. This is the single most effective anti-spam gate we can ship
    // without reading people's messages.
    const linkCap = fresh ? 0 : 1
    if (countLinks(content) > linkCap) {
      return res.status(400).json({ error: fresh
        ? "new accounts can’t post links in comments yet, link after your first day"
        : "comments can include one link" })
    }
    if (countMentions(content) > 5) {
      return res.status(400).json({ error: "comments can mention up to five people" })
    }
    if (repeatedRecently(commenter.id, content)) {
      return res.status(429).json({ error: "you just posted that, say something new" })
    }
  }

  const burst = take(`comment:${commenter.id}`, fresh ? 8 : 20, WINDOWS.FIVE_MIN)
  if (!burst.ok) {
    return res.status(429).json({ error: `you’re commenting quickly, try again in ${burst.retryAfter}s` })
  }
  const hourly = take(`comment-hour:${commenter.id}`, fresh ? 30 : 120, WINDOWS.HOUR)
  if (!hourly.ok) {
    return res.status(429).json({ error: "that’s a lot of comments for one hour. Take a breath and come back." })
  }
  // Per-thread slow mode, so one person can't fill a comment section in a
  // minute. Replies count against the same thread.
  const slow = take(`comment-thread:${commenter.id}:${pulseId}`, 1, 4000)
  if (!slow.ok) {
    return res.status(429).json({ error: `one comment every few seconds in a thread, wait ${slow.retryAfter}s` })
  }

  const pulse = await prisma.pulse.findUnique({ where: { id: pulseId } })
  if (!pulse) return res.status(404).json({ error: "pulse not found" })

  // Replies are one level deep: replying to a reply attaches to its top-level
  // parent instead of nesting forever.
  let resolvedParentId: string | null = null
  let parentAuthorId: string | null = null
  if (parentId !== undefined && parentId !== null) {
    if (typeof parentId !== "string") return res.status(400).json({ error: "parentId must be a string" })
    const parent = await prisma.comment.findUnique({
      where: { id: parentId },
      select: { id: true, pulseId: true, parentId: true, userId: true, removed: true },
    })
    if (!parent || parent.pulseId !== pulseId || parent.removed) {
      return res.status(400).json({ error: "that comment isn't available to reply to" })
    }
    resolvedParentId = parent.parentId ?? parent.id
    parentAuthorId = parent.userId
  }

  const [comment] = await prisma.$transaction([
    prisma.comment.create({
      data: { pulseId, userId: req.user!.id, type: commentType, content, parentId: resolvedParentId },
      include: { user: { select: { id: true, username: true, avatarUrl: true, verifiedAt: true, stampCode: true } } },
    }),
    prisma.pulse.update({ where: { id: pulseId }, data: { commentsCount: { increment: 1 } } }),
  ])

  if (pulse.userId !== req.user!.id) {
    await notify({
      recipientId: pulse.userId,
      actorId: req.user!.id,
      type: NotificationType.COMMENTED_PULSE,
      pulseId,
      commentId: comment.id,
    })
    await onPulseCommented(pulseId, req.user!.id, pulse.userId)
  }
  if (parentAuthorId && parentAuthorId !== req.user!.id && parentAuthorId !== pulse.userId) {
    await notify({
      recipientId: parentAuthorId,
      actorId: req.user!.id,
      type: NotificationType.COMMENTED_PULSE,
      pulseId,
      commentId: comment.id,
    })
  }

  // @mentions in text comments notify each tagged account once. The post
  // author and the parent comment author already received a comment
  // notification above, so they are not duplicated here.
  if (commentType === CommentType.TEXT) {
    const mentioned = extractMentionedUsernames(content)
    if (mentioned.length > 0) {
      const tagged = await prisma.user.findMany({
        where: { username: { in: mentioned } },
        select: { id: true },
      })
      const excluded = new Set<string>([req.user!.id, pulse.userId])
      if (parentAuthorId) excluded.add(parentAuthorId)
      for (const taggedUser of tagged) {
        if (excluded.has(taggedUser.id)) continue
        await notify({
          recipientId: taggedUser.id,
          actorId: req.user!.id,
          type: NotificationType.MENTIONED_IN_COMMENT,
          pulseId,
          commentId: comment.id,
        })
      }
    }
  }

  res.status(201).json({ ...comment, likesCount: 0, likedByMe: false })
})

// PATCH /comments/:id/like, toggle a like on one comment. The count is
// derived from the join table, so unlike is always exact.
app.patch("/comments/:id/like", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const comment = await prisma.comment.findUnique({
    where: { id: req.params.id },
    select: { id: true, userId: true, pulseId: true, removed: true },
  })
  if (!comment || comment.removed) return res.status(404).json({ error: "comment not found" })

  const key = { commentId_userId: { commentId: comment.id, userId: req.user!.id } }
  const existing = await prisma.commentLike.findUnique({ where: key, select: { id: true } })

  if (existing) {
    await prisma.commentLike.delete({ where: { id: existing.id } })
    const likesCount = await prisma.commentLike.count({ where: { commentId: comment.id } })
    return res.json({ liked: false, likesCount })
  }

  await prisma.commentLike.create({ data: { commentId: comment.id, userId: req.user!.id } }).catch((err: any) => {
    if (err?.code !== "P2002") throw err
  })
  if (comment.userId !== req.user!.id) {
    await notify({
      recipientId: comment.userId,
      actorId: req.user!.id,
      type: NotificationType.LIKED_COMMENT,
      pulseId: comment.pulseId,
      commentId: comment.id,
    })
  }
  const likesCount = await prisma.commentLike.count({ where: { commentId: comment.id } })
  res.json({ liked: true, likesCount })
})

// DELETE /comments/:id, only the comment's own author can remove it
app.delete("/comments/:id", requireAuth, async (req: Request, res: Response) => {
  const { id } = req.params
  const comment = await prisma.comment.findUnique({ where: { id } })
  if (!comment) return res.status(404).json({ error: "comment not found" })
  if (comment.userId !== req.user!.id) return res.status(403).json({ error: "you can only delete your own comments" })

  const replies = await prisma.comment.count({ where: { parentId: id } })

  await prisma.$transaction([
    prisma.comment.delete({ where: { id } }),
    prisma.pulse.update({ where: { id: comment.pulseId }, data: { commentsCount: { decrement: 1 + replies } } }),
  ])

  res.status(204).end()
})

// GET /circles, for the authenticated user, list followed users and ALL of
// their currently unexpired posts (not just the most recent), so the client
// can support tap-through navigation across multiple story posts per user.
// The viewer's own story is always shown at the front of the bar.
app.get("/circles", requireAuth, async (req: Request, res: Response) => {
  const userId = req.user!.id

  const [follows, hiddenIds] = await Promise.all([
    prisma.follow.findMany({
      where: { followerId: userId },
      select: { followedId: true },
    }),
    viewerHiddenAuthorIds(userId),
  ])
  const hiddenSet = new Set(hiddenIds)
  // Circles only ever shows people the viewer already follows (accepted), so
  // private-account gating is inherently satisfied here, blocked/muted
  // however still need filtering out.
  const followedIds = follows.map((f) => f.followedId).filter((id) => !hiddenSet.has(id))

  const now = new Date()

  const activeStories = await prisma.pulse.findMany({
    where: {
      userId: { in: followedIds },
      expiresAt: { not: null, gt: now },
      status: PulseStatus.ACTIVE,
      // Custom-circle posts only reach their members; public circle posts
      // (audienceId null) keep reaching every follower.
      OR: [
        { audienceId: null },
        { audience: { members: { some: { userId } } } },
      ],
    },
    // oldest first within each user, so posts navigate in the order they were posted
    orderBy: { createdAt: "asc" },
    include: {
      user: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true, stampCode: true } },
      audience: { select: { id: true, name: true } },
    },
  })

  // Which of these posts has the viewer already watched? Drives both the
  // per-post progress state and the author's ring (watched = all seen).
  const views = await prisma.storyView.findMany({
    where: { userId, pulseId: { in: activeStories.map((s) => s.id) } },
    select: { pulseId: true },
  })
  const seenIds = new Set(views.map((v) => v.pulseId))

  // Group by user, keeping every active post (not just the latest)
  const byUser = new Map<
    string,
    {
      user: (typeof activeStories)[number]["user"]
      circleName: string | null
      hoursLeft: number
      watched: boolean
      posts: { pulseId: string; caption: string | null; mediaType: string; photoKeys: string[]; videoKey: string; thumbnailKey: string; createdAt: Date; expiresAt: Date; seen: boolean; audience: { id: string; name: string } | null }[]
    }
  >()

  for (const story of activeStories) {
    const hoursLeft = Math.max(0, Math.round((story.expiresAt!.getTime() - now.getTime()) / 3600000))
    const entry = byUser.get(story.userId)
    const post = { pulseId: story.id, caption: story.caption, mediaType: story.mediaType, photoKeys: story.photoKeys ?? [], videoKey: story.videoKey, thumbnailKey: story.thumbnailKey, createdAt: story.createdAt, expiresAt: story.expiresAt!, seen: seenIds.has(story.id), audience: story.audience ?? null }

    if (entry) {
      entry.posts.push(post)
      // The ring is labelled with the circle the poster chose for their most
      // recent post, so the top row matches what they set.
      entry.circleName = story.audience?.name ?? null
      // surface the soonest-expiring post's hoursLeft for the avatar countdown
      entry.hoursLeft = Math.min(entry.hoursLeft, hoursLeft)
      entry.watched = entry.watched && post.seen
    } else {
      byUser.set(story.userId, { user: story.user, circleName: story.audience?.name ?? null, hoursLeft, watched: post.seen, posts: [post] })
    }
  }

  // Also include the current user's own story at the front of the circles bar.
  // Wrapped so a failure in this optional extra can never take the whole API
  // down, followed circles still load if the own-story lookup fails.
  let ownEntries: any[] = []
  try {
    const myStories = await prisma.pulse.findMany({
      where: {
        userId,
        expiresAt: { not: null, gt: now },
        status: PulseStatus.ACTIVE,
      },
      orderBy: { createdAt: "asc" },
      include: {
        user: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true, stampCode: true } },
        audience: { select: { id: true, name: true } },
      },
    })
    if (myStories.length > 0) {
      const myStoriesIds = myStories.map((s) => s.id)
      const mySeenIds = new Set(
        (await prisma.storyView.findMany({
          where: { userId, pulseId: { in: myStoriesIds } },
          select: { pulseId: true },
        })).map((v) => v.pulseId),
      )
      ownEntries = myStories.map((story) => {
        const hoursLeft = Math.max(0, Math.round((story.expiresAt!.getTime() - now.getTime()) / 3600000))
        const post = { pulseId: story.id, caption: story.caption, mediaType: story.mediaType, photoKeys: story.photoKeys ?? [], videoKey: story.videoKey, thumbnailKey: story.thumbnailKey, createdAt: story.createdAt, expiresAt: story.expiresAt!, seen: mySeenIds.has(story.id), audience: story.audience ?? null }
        return { user: story.user, circleName: story.audience?.name ?? null, hoursLeft, watched: post.seen, posts: [post] }
      })
    }
  } catch (err) {
    console.error("Circles own-story lookup failed:", err)
  }

  res.json([...ownEntries, ...Array.from(byUser.values())])
})

// GET /circles/:pulseId/analytics, owner-only view count + viewer list for
// one circle post. This is what the swipe-up sheet renders.
app.get("/circles/:pulseId/analytics", requireAuth, async (req: Request, res: Response) => {
  const pulse = await prisma.pulse.findUnique({
    where: { id: req.params.pulseId },
    select: { id: true, userId: true, caption: true, createdAt: true, expiresAt: true, mediaType: true, photoKeys: true, thumbnailKey: true },
  })
  if (!pulse) return res.status(404).json({ error: "circle post not found" })
  if (pulse.userId !== req.user!.id) return res.status(403).json({ error: "only the author can see analytics" })
  const views = await prisma.storyView.findMany({
    where: { pulseId: pulse.id },
    orderBy: { viewedAt: "desc" },
    include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true } } },
  })
  res.json({ pulse, views, total: views.length })
})

// GET /me/analytics?days=30, first-party creator analytics for the signed-in
// user: views, engagement, top pulses, viewer countries, age/gender buckets,
// and the most active viewer hours. Demographics are only returned when there
// are enough distinct viewers, and small buckets are suppressed so a chart can
// never point back at one person.
app.get("/me/analytics", requireAuth, async (req: Request, res: Response) => {
  const days = Math.min(90, Math.max(7, Number(req.query.days) || 30))
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const me = req.user!.id
  const MIN_COHORT = 5
  const MIN_BUCKET = 3

  const [pulses, followers, views] = await Promise.all([
    prisma.pulse.findMany({
      where: { userId: me, status: { not: PulseStatus.REMOVED } },
      select: {
        id: true, caption: true, mediaType: true, thumbnailKey: true, photoKeys: true,
        createdAt: true, likesCount: true, commentsCount: true, sharesCount: true,
        repostsCount: true, status: true, expiresAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.follow.count({ where: { followedId: me } }),
    prisma.pulseView.findMany({
      where: { pulse: { userId: me }, viewerId: { not: me }, viewedAt: { gte: since } },
      select: { pulseId: true, viewerId: true, country: true, localHour: true, viewedAt: true },
      orderBy: { viewedAt: "asc" },
    }),
  ])

  const inWindow = pulses.filter((p) => p.createdAt >= since)
  const uniqueViewers = new Set(views.map((v) => v.viewerId)).size

  const totals = {
    views: views.length,
    uniqueViewers,
    likes: inWindow.reduce((n, p) => n + p.likesCount, 0),
    comments: inWindow.reduce((n, p) => n + p.commentsCount, 0),
    shares: inWindow.reduce((n, p) => n + p.sharesCount, 0),
    reposts: inWindow.reduce((n, p) => n + p.repostsCount, 0),
    followers,
    pulses: inWindow.length,
  }

  // Dense day series so the sparkline has no gaps.
  const viewsByDay = new Map<string, number>()
  for (const v of views) {
    const key = v.viewedAt.toISOString().slice(0, 10)
    viewsByDay.set(key, (viewsByDay.get(key) ?? 0) + 1)
  }
  const series = Array.from({ length: days }, (_, i) => {
    const date = new Date(Date.now() - (days - 1 - i) * 24 * 60 * 60 * 1000)
    const key = date.toISOString().slice(0, 10)
    return { date: key, views: viewsByDay.get(key) ?? 0 }
  })

  const viewsByPulse = new Map<string, number>()
  for (const v of views) viewsByPulse.set(v.pulseId, (viewsByPulse.get(v.pulseId) ?? 0) + 1)
  const topPulses = pulses
    .map((p) => ({ ...p, views: viewsByPulse.get(p.id) ?? 0 }))
    .sort((a, b) => b.views - a.views || b.likesCount - a.likesCount)
    .slice(0, 5)

  const byCountry = new Map<string, number>()
  for (const v of views) {
    const code = v.country ?? "UNKNOWN"
    byCountry.set(code, (byCountry.get(code) ?? 0) + 1)
  }
  const locations = Array.from(byCountry, ([country, count]) => ({ country, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)

  const activeHours = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }))
  for (const v of views) {
    if (v.localHour !== null && v.localHour >= 0 && v.localHour <= 23) activeHours[v.localHour].count += 1
  }

  const demographicsSuppressed = uniqueViewers < MIN_COHORT
  let age: Array<{ bucket: string; count: number }> = []
  let gender: Array<{ bucket: string; count: number }> = []

  if (!demographicsSuppressed) {
    const viewerIds = [...new Set(views.map((v) => v.viewerId))]
    const viewers = await prisma.user.findMany({
      where: { id: { in: viewerIds } },
      select: { dateOfBirth: true, genderIdentity: true },
    })

    const ageBuckets = new Map<string, number>([
      ["13-17", 0], ["18-24", 0], ["25-34", 0], ["35-44", 0], ["45-54", 0], ["55+", 0],
    ])
    const genderBuckets = new Map<string, number>([
      ["Women", 0], ["Men", 0], ["Non-binary / other", 0], ["Not shared", 0],
    ])

    const now = new Date()
    for (const viewer of viewers) {
      const dob = viewer.dateOfBirth
      let ageYears = now.getFullYear() - dob.getFullYear()
      const beforeBirthday = now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate())
      if (beforeBirthday) ageYears -= 1
      const bucket = ageYears < 18 ? "13-17" : ageYears < 25 ? "18-24" : ageYears < 35 ? "25-34" : ageYears < 45 ? "35-44" : ageYears < 55 ? "45-54" : "55+"
      ageBuckets.set(bucket, (ageBuckets.get(bucket) ?? 0) + 1)

      const identity = (viewer.genderIdentity ?? "").trim().toLowerCase()
      let genderBucket = "Not shared"
      if (identity) {
        if (["woman", "female", "women", "girl", "cis woman", "trans woman"].includes(identity)) genderBucket = "Women"
        else if (["man", "male", "men", "boy", "cis man", "trans man"].includes(identity)) genderBucket = "Men"
        else if (["prefer not to say", "prefer not to answer", "private"].includes(identity)) genderBucket = "Not shared"
        else genderBucket = "Non-binary / other"
      }
      genderBuckets.set(genderBucket, (genderBuckets.get(genderBucket) ?? 0) + 1)
    }

    age = Array.from(ageBuckets, ([bucket, count]) => ({ bucket, count })).filter((b) => b.count >= MIN_BUCKET)
    gender = Array.from(genderBuckets, ([bucket, count]) => ({ bucket, count })).filter((b) => b.count >= MIN_BUCKET)
  }

  res.json({
    days,
    totals,
    series,
    topPulses,
    locations,
    activeHours,
    age,
    gender,
    demographicsSuppressed,
    minCohort: MIN_COHORT,
    minBucket: MIN_BUCKET,
  })
})

// GET /me/reports, the reports the signed-in user has submitted (not the
// reports against their content; that is /me/moderation). Powers the Care
// Centre's "Your reports" tab so people can follow up on what they flagged.
app.get("/me/reports", requireAuth, async (req: Request, res: Response) => {
  const flags = await prisma.flag.findMany({
    where: { reporterId: req.user!.id },
    orderBy: { createdAt: "desc" },
    take: 100,
  })
  const items = await Promise.all(flags.map(async (f) => {
    const target = await getResourcePreview(f.resource, f.resourceId)
    return {
      id: f.id,
      resource: f.resource,
      resourceId: f.resourceId,
      reason: f.reason,
      details: f.details,
      createdAt: f.createdAt,
      resolved: f.resolved,
      resolution: f.resolution,
      resolvedAt: f.resolvedAt,
      preview: target?.preview ?? null,
      authorUsername: target?.authorUsername ?? null,
      status: f.resolved ? (f.resolution === FlagResolution.REMOVED ? "REMOVED" : "NO_ACTION") : "PENDING",
    }
  }))
  res.json(items)
})

// GET /live, active live rooms from people you follow plus your own. The
// media path is peer-to-peer; this endpoint only advertises the room and the
// in-memory viewer count.
app.get("/live", requireAuth, async (req: Request, res: Response) => {
  const me = req.user!.id
  const follows = await prisma.follow.findMany({ where: { followerId: me }, select: { followedId: true } })
  const hostIds = [me, ...follows.map((f) => f.followedId)]
  const rows = await prisma.liveStream.findMany({
    where: { status: "LIVE", hostId: { in: hostIds } },
    orderBy: { startedAt: "desc" },
    select: {
      id: true, title: true, coverKey: true, startedAt: true,
      host: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true } },
    },
  })
  const counts = getLiveViewerCounts()
  res.json(rows.map((row) => ({ ...row, viewerCount: counts[row.id] ?? 0 })))
})

// POST /live/:id/report, a host flags a viewer's live-chat message. Live chat
// is ephemeral, so the message text rides along in the moderator email rather
// than a reversible content row.
app.post("/live/:id/report", requireAuth, async (req: Request, res: Response) => {
  const live = getLiveInfo(req.params.id)
  if (!live) return res.status(404).json({ error: "live not found" })
  const isModerator = req.user!.role === "MODERATOR" || req.user!.role === "ADMIN"
  const isLiveModerator = Array.isArray((live as any).moderators) && (live as any).moderators.includes(req.user!.id)
  if (live.hostId !== req.user!.id && !isModerator && !isLiveModerator) {
    return res.status(403).json({ error: "only the host can report someone in this live" })
  }
  const { userId, message } = req.body ?? {}
  if (!userId || typeof userId !== "string") return res.status(400).json({ error: "userId is required" })
  if (!message || typeof message !== "string" || message.trim() === "") {
    return res.status(400).json({ error: "message is required" })
  }
  const reported = await prisma.user.findUnique({ where: { id: userId }, select: { username: true, displayName: true } })
  if (!reported) return res.status(404).json({ error: "user not found" })
  void notifyAdmin(
    "Live abuse report",
    `Live: ${live.title} (${live.id})\nHost: @${req.user!.username}\nReported: @${reported.username} (${reported.displayName})\nMessage: ${message.trim().slice(0, 500)}`,
  )
  res.status(201).json({ reported: true })
})

// GET /me/live, the signed-in user's live history.
app.get("/me/live", requireAuth, async (req: Request, res: Response) => {
  const rows = await prisma.liveStream.findMany({
    where: { hostId: req.user!.id },
    orderBy: { startedAt: "desc" },
    take: 20,
  })
  res.json(rows)
})

// ---------------------------------------------------------------------------
// Reports, moderation queue, and appeals, the hybrid model: reports queue
// for human review and suppress a pulse from discovery past a threshold;
// nothing gets auto-removed by report count alone. AI-based scanning (e.g.
// for nudity) is NOT implemented here, it depends on a real media
// pipeline existing first, which it doesn't yet (see PROGRESS.md).
// ---------------------------------------------------------------------------

// Fetches just enough of the underlying Pulse or Comment to show in a
// report/queue/appeal context. Flag/Appeal use a generic resource+resourceId
// pair rather than a real relation (the same content can be a Pulse or a
// Comment), so this can't be a simple Prisma include.
async function getResourcePreview(resource: string, resourceId: string) {
  if (resource === "Pulse") {
    const pulse = await prisma.pulse.findUnique({
      where: { id: resourceId },
      select: { id: true, caption: true, status: true, userId: true, thumbnailKey: true, createdAt: true, user: { select: { username: true } } },
    })
    return pulse ? { resource, id: pulse.id, preview: pulse.caption, status: pulse.status, authorId: pulse.userId, authorUsername: pulse.user.username, thumbnailKey: pulse.thumbnailKey, createdAt: pulse.createdAt } : null
  }
  if (resource === "Comment") {
    const comment = await prisma.comment.findUnique({
      where: { id: resourceId },
      select: { id: true, content: true, type: true, removed: true, userId: true, createdAt: true, user: { select: { username: true } } },
    })
    return comment
      ? { resource, id: comment.id, preview: comment.type === "TEXT" ? comment.content : `[${comment.type.toLowerCase()}]`, status: comment.removed ? "REMOVED" : "ACTIVE", authorId: comment.userId, authorUsername: comment.user.username, thumbnailKey: null, createdAt: comment.createdAt }
      : null
  }
  if (resource === "User") {
    const user = await prisma.user.findUnique({
      where: { id: resourceId },
      select: { id: true, username: true, displayName: true, avatarUrl: true, createdAt: true },
    })
    return user
      ? { resource, id: user.id, preview: `@${user.username} · ${user.displayName}`, status: "ACTIVE", authorId: user.id, authorUsername: user.username, thumbnailKey: null, avatarUrl: user.avatarUrl, createdAt: user.createdAt }
      : null
  }
  return null
}

// POST /reports, report a Pulse or Comment. Idempotent per reporter+content
// via the schema's unique constraint.
app.post("/reports", requireAuth, async (req: Request, res: Response) => {
  const { resource, resourceId, reason, details } = req.body ?? {}

  // Reports are useful; report flooding is a weapon. Cap the volume, and the
  // suppression threshold below still needs a handful of *distinct* reporters.
  const reportLimit = take(`report:${req.user!.id}`, 20, WINDOWS.HOUR)
  if (!reportLimit.ok) {
    return res.status(429).json({ error: "you’ve sent a lot of reports this hour, the queue has them." })
  }

  if (resource !== "Pulse" && resource !== "Comment" && resource !== "User") {
    return res.status(400).json({ error: "resource must be Pulse, Comment or User" })
  }
  if (!Object.values(ReportReason).includes(reason)) {
    return res.status(400).json({ error: `reason must be one of: ${Object.values(ReportReason).join(", ")}` })
  }

  const target = await getResourcePreview(resource, resourceId)
  if (!target) return res.status(404).json({ error: `${resource} not found` })
  if (target.authorId === req.user!.id) return res.status(400).json({ error: "you can't report your own content" })

  try {
    await prisma.flag.create({
      data: { reporterId: req.user!.id, resource, resourceId, reason, details: details || null },
    })
  } catch (err: any) {
    if (err?.code === "P2002") return res.status(200).json({ alreadyReported: true })
    throw err
  }

  res.status(201).json({ reported: true })
})

// GET /me/moderation, transparency for the author: every report and
// appeal against their own content, with the real reason and (once
// resolved) the moderator's actual reasoning, not a vague notice.
app.get("/me/moderation", requireAuth, async (req: Request, res: Response) => {
  const myPulseIds = (await prisma.pulse.findMany({ where: { userId: req.user!.id }, select: { id: true } })).map((p) => p.id)
  const myCommentIds = (await prisma.comment.findMany({ where: { userId: req.user!.id }, select: { id: true } })).map((c) => c.id)

  const flags = await prisma.flag.findMany({
    where: {
      OR: [
        { resource: "Pulse", resourceId: { in: myPulseIds } },
        { resource: "Comment", resourceId: { in: myCommentIds } },
        { resource: "User", resourceId: req.user!.id },
      ],
    },
    orderBy: { createdAt: "desc" },
    include: { appeal: true },
  })

  const withPreviews = await Promise.all(
    flags.map(async (f) => ({
      id: f.id,
      resource: f.resource,
      resourceId: f.resourceId,
      reason: f.reason,
      createdAt: f.createdAt,
      resolved: f.resolved,
      resolution: f.resolution,
      note: f.note,
      resolvedAt: f.resolvedAt,
      preview: (await getResourcePreview(f.resource, f.resourceId))?.preview ?? null,
      appeal: f.appeal,
    }))
  )

  res.json(withPreviews)
})

// POST /appeals, only the content's own author can appeal, and only
// against a flag that actually resulted in removal.
app.post("/appeals", requireAuth, async (req: Request, res: Response) => {
  const { flagId, message } = req.body ?? {}
  if (!flagId || !message || typeof message !== "string" || message.trim() === "") {
    return res.status(400).json({ error: "flagId and message are required" })
  }

  const flag = await prisma.flag.findUnique({ where: { id: flagId } })
  if (!flag) return res.status(404).json({ error: "report not found" })
  if (flag.resolution !== FlagResolution.REMOVED) {
    return res.status(400).json({ error: "only removed content can be appealed" })
  }

  const target = await getResourcePreview(flag.resource, flag.resourceId)
  if (!target || target.authorId !== req.user!.id) {
    return res.status(403).json({ error: "you can only appeal actions taken on your own content" })
  }

  try {
    const appeal = await prisma.appeal.create({
      data: { flagId, submittedById: req.user!.id, message: message.trim() },
    })
    res.status(201).json(appeal)
  } catch (err: any) {
    if (err?.code === "P2002") return res.status(409).json({ error: "you've already appealed this" })
    throw err
  }
})

// GET /moderation/queue, grouped by content, so a moderator resolves one
// pulse/comment once rather than once per individual report against it.
// Also includes AI-flagged posts (status PENDING_REVIEW) that have no user reports yet.
app.get("/moderation/queue", requireAuth, requireModerator, async (_req: Request, res: Response) => {
  const flags = await prisma.flag.findMany({ where: { resolved: false }, orderBy: { createdAt: "asc" } })

  const grouped = new Map<string, { resource: string; resourceId: string; reasons: string[]; flagIds: string[]; earliestReport: Date }>()
  for (const f of flags) {
    const key = `${f.resource}:${f.resourceId}`
    const entry = grouped.get(key)
    if (entry) {
      entry.reasons.push(f.reason)
      entry.flagIds.push(f.id)
    } else {
      grouped.set(key, { resource: f.resource, resourceId: f.resourceId, reasons: [f.reason], flagIds: [f.id], earliestReport: f.createdAt })
    }
  }

  // Also include AI-flagged pulses (PENDING_REVIEW) that aren't already in the queue via user reports.
  const aiFlaggedPulses = await prisma.pulse.findMany({
    where: { status: PulseStatus.PENDING_REVIEW },
    select: { id: true, createdAt: true },
  })
  for (const p of aiFlaggedPulses) {
    const key = `Pulse:${p.id}`
    if (!grouped.has(key)) {
      grouped.set(key, { resource: "Pulse", resourceId: p.id, reasons: ["AI_CONTENT_SCAN"], flagIds: [], earliestReport: p.createdAt })
    }
  }

  const queue = await Promise.all(
    Array.from(grouped.values()).map(async (g) => ({
      ...g,
      reportCount: g.flagIds.length,
      content: await getResourcePreview(g.resource, g.resourceId),
    }))
  )

  res.json(queue)
})

// POST /moderation/flags/:id/resolve, resolves EVERY unresolved flag
// against the same piece of content at once (multiple people may have
// reported the same thing), and applies the actual removal if decided.
app.post("/moderation/flags/:id/resolve", requireAuth, requireModerator, async (req: Request, res: Response) => {
  const { id } = req.params
  const { resolution, note } = req.body ?? {}

  if (!Object.values(FlagResolution).includes(resolution)) {
    return res.status(400).json({ error: `resolution must be one of: ${Object.values(FlagResolution).join(", ")}` })
  }
  const trimmedNote = typeof note === "string" ? note.trim() : ""
  if (resolution === FlagResolution.REMOVED && trimmedNote === "") {
    return res.status(400).json({ error: "a note is required when removing content, the author sees it" })
  }

  const flag = await prisma.flag.findUnique({ where: { id } })
  if (!flag) return res.status(404).json({ error: "report not found" })

  const relatedFlags = await prisma.flag.findMany({
    where: { resource: flag.resource, resourceId: flag.resourceId, resolved: false },
  })

  await prisma.flag.updateMany({
    where: { id: { in: relatedFlags.map((f) => f.id) } },
    data: { resolved: true, resolution, note: trimmedNote || null, resolvedById: req.user!.id, resolvedAt: new Date() },
  })

  let targetUserId: string | null = null
  if (resolution === FlagResolution.REMOVED) {
    if (flag.resource === "Pulse") {
      const pulse = await prisma.pulse.findUnique({ where: { id: flag.resourceId }, select: { userId: true } })
      if (pulse) targetUserId = pulse.userId
      await prisma.pulse.update({ where: { id: flag.resourceId }, data: { status: PulseStatus.REMOVED } })
    } else if (flag.resource === "Comment") {
      const comment = await prisma.comment.findUnique({ where: { id: flag.resourceId }, select: { userId: true } })
      if (comment) targetUserId = comment.userId
      await prisma.comment.update({ where: { id: flag.resourceId }, data: { removed: true } })
    } else if (flag.resource === "User") {
      // A report against a person has no piece of content to remove. It still
      // counts against the account's score, and the moderator can suspend the
      // account from the queue's account tools.
      const target = await prisma.user.findUnique({ where: { id: flag.resourceId }, select: { id: true } })
      if (target) targetUserId = target.id
    }
    // Apply score penalty to the content author
    if (targetUserId) {
      await onReportUpheld(flag.id, flag.reason, targetUserId)
    }
  }

  res.json({ resolved: true, resolution, affectedReports: relatedFlags.length, note: note || null })
})

// POST /moderation/ai-flag/:pulseId/resolve, moderator action on an AI-flagged
// pulse (status PENDING_REVIEW). action: "approve" → ACTIVE, "remove" → REMOVED.
// No Flag row exists for AI flags, so this is a separate endpoint.
app.post("/moderation/ai-flag/:pulseId/resolve", requireAuth, requireModerator, async (req: Request, res: Response) => {
  const { pulseId } = req.params
  const { action } = req.body ?? {}

  if (action !== "approve" && action !== "remove") {
    return res.status(400).json({ error: "action must be 'approve' or 'remove'" })
  }

  const pulse = await prisma.pulse.findUnique({ where: { id: pulseId } })
  if (!pulse) return res.status(404).json({ error: "pulse not found" })
  if (pulse.status !== PulseStatus.PENDING_REVIEW) {
    return res.status(400).json({ error: "pulse is not pending AI review" })
  }

  const newStatus = action === "approve" ? PulseStatus.ACTIVE : PulseStatus.REMOVED
  await prisma.pulse.update({
    where: { id: pulseId },
    data: { status: newStatus },
  })

  res.json({ resolved: true, action, newStatus })
})

// POST /moderation/users/:id/suspend, suspend an account for N days with a
// required, user-visible reason. Moderators can't suspend themselves or other
// staff.
app.post("/moderation/users/:id/suspend", requireAuth, requireModerator, async (req: Request, res: Response) => {
  const { id } = req.params
  const { reason, days } = req.body ?? {}
  if (typeof reason !== "string" || reason.trim() === "") {
    return res.status(400).json({ error: "reason is required, the suspended user sees it" })
  }
  if (id === req.user!.id) return res.status(400).json({ error: "you can't suspend yourself" })

  const target = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true } })
  if (!target) return res.status(404).json({ error: "user not found" })
  if (target.role === UserRole.ADMIN || target.role === UserRole.MODERATOR) {
    return res.status(400).json({ error: "you can't suspend another moderator" })
  }

  const durationDays = Math.max(0, Math.min(Number(days) || 0, 365))
  const suspendedUntil = durationDays === 0 ? null : new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000)

  await prisma.user.update({
    where: { id },
    data: { suspendedUntil, suspensionReason: reason.trim(), suspendedById: req.user!.id },
  })

  res.json({ suspended: true, suspendedUntil, reason: reason.trim() })
})

// POST /moderation/users/:id/unsuspend, lift a suspension immediately.
app.post("/moderation/users/:id/unsuspend", requireAuth, requireModerator, async (req: Request, res: Response) => {
  const { id } = req.params
  await prisma.user.updateMany({
    where: { id },
    data: { suspendedUntil: null, suspensionReason: null, suspendedById: null },
  })
  res.json({ suspended: false })
})

// GET /moderation/appeals, pending appeals, with the original report's
// content for context.
app.get("/moderation/appeals", requireAuth, requireModerator, async (_req: Request, res: Response) => {
  const appeals = await prisma.appeal.findMany({
    where: { status: AppealStatus.PENDING },
    orderBy: { createdAt: "asc" },
    include: { flag: true, submittedBy: { select: { id: true, username: true } } },
  })

  const withPreviews = await Promise.all(
    appeals.map(async (a) => ({ ...a, content: await getResourcePreview(a.flag.resource, a.flag.resourceId) }))
  )

  res.json(withPreviews)
})

// POST /moderation/appeals/:id/resolve. OVERTURNED restores the content;
// UPHELD leaves it removed. decisionNote is required either way, the
// author always gets real reasoning, not just a status change.
app.post("/moderation/appeals/:id/resolve", requireAuth, requireModerator, async (req: Request, res: Response) => {
  const { id } = req.params
  const { status, decisionNote } = req.body ?? {}

  if (status !== AppealStatus.UPHELD && status !== AppealStatus.OVERTURNED) {
    return res.status(400).json({ error: "status must be UPHELD or OVERTURNED" })
  }
  if (!decisionNote || typeof decisionNote !== "string" || decisionNote.trim() === "") {
    return res.status(400).json({ error: "decisionNote is required so the author gets real reasoning" })
  }

  const appeal = await prisma.appeal.findUnique({ where: { id }, include: { flag: true } })
  if (!appeal) return res.status(404).json({ error: "appeal not found" })

  await prisma.appeal.update({
    where: { id },
    data: { status, decisionNote: decisionNote.trim(), resolvedById: req.user!.id, resolvedAt: new Date() },
  })

  if (status === AppealStatus.OVERTURNED) {
    if (appeal.flag.resource === "Pulse") {
      await prisma.pulse.update({ where: { id: appeal.flag.resourceId }, data: { status: PulseStatus.ACTIVE } })
    } else if (appeal.flag.resource === "Comment") {
      await prisma.comment.update({ where: { id: appeal.flag.resourceId }, data: { removed: false } })
    }
  }

  res.json({ status, decisionNote })
})

// ---------------------------------------------------------------------------
// Moderation dashboard, counts + a moderator-level user browser. The
// console UI uses these to show the state of the whole system at a glance,
// instead of only the raw report queue.
// ---------------------------------------------------------------------------

// GET /moderation/stats, one round-trip of counts for the overview cards.
app.get("/moderation/stats", requireAuth, requireModerator, async (_req: Request, res: Response) => {
  const [openReports, flaggedContent, pendingReview, openAppeals, suspendedUsers, verifiedUsers, resolvedToday] = await Promise.all([
    prisma.flag.count({ where: { resolved: false } }),
    prisma.flag.findMany({ where: { resolved: false }, select: { resource: true, resourceId: true } }),
    prisma.pulse.count({ where: { status: PulseStatus.PENDING_REVIEW } }),
    prisma.appeal.count({ where: { status: AppealStatus.PENDING } }),
    prisma.user.count({ where: { suspendedUntil: { gt: new Date() } } }),
    prisma.user.count({ where: { verifiedAt: { not: null } } }),
    prisma.flag.count({ where: { resolved: true, resolvedAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } } }),
  ])
  res.json({
    openReports,
    flaggedContent: new Set(flaggedContent.map((f) => `${f.resource}:${f.resourceId}`)).size,
    pendingReview,
    openAppeals,
    suspendedUsers,
    verifiedUsers,
    resolvedToday,
  })
})

// GET /moderation/users, searchable user browser for moderators. Verification
// stays admin-only (it's in the owner console); this is for suspensions and
// for understanding who is posting what's being reported.
app.get("/moderation/users", requireAuth, requireModerator, async (req: Request, res: Response) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const users = await prisma.user.findMany({
    where: q
      ? { OR: [{ username: { contains: q, mode: "insensitive" as const } }, { displayName: { contains: q, mode: "insensitive" as const } }] }
      : {},
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true, username: true, displayName: true, avatarUrl: true, role: true,
      suspendedUntil: true, suspensionReason: true, verifiedAt: true, stampCode: true, createdAt: true,
    },
  })
  res.json(users)
})

// ---------------------------------------------------------------------------
// Owner console. ADMIN-only user administration. Verification is the start;
// role management + a full user browser follow in the console UI.
// ---------------------------------------------------------------------------

// GET /admin/analytics?days=7|30|90, app-wide first-party metrics for the
// owner console. Everything here is counted from our own tables; nothing is
// estimated. Vanity totals are separated from signal (shares/saves/comments,
// engagement per pulse) and safety health (backlog, resolution time).
app.get("/admin/analytics", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30
  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  const daily = async (table: string) => {
    // `table` is one of our own fixed literals below, never user input.
    return prisma.$queryRaw<Array<{ day: Date; count: bigint }>>(Prisma.sql`
      SELECT date_trunc('day', "createdAt") AS day, count(*)::bigint AS count
      FROM ${Prisma.raw(table)}
      WHERE "createdAt" >= ${from}
      GROUP BY 1 ORDER BY 1
    `)
  }

  const [totals, period, userSeries, pulseSeries, likeSeries, followSeries, reasonCounts, resolvedFlags, topPulses] = await Promise.all([
    Promise.all([
      prisma.user.count(),
      prisma.pulse.count({ where: { status: PulseStatus.ACTIVE } }),
      prisma.comment.count({ where: { removed: false } }),
      prisma.like.count(),
      prisma.repost.count(),
      prisma.follow.count(),
      prisma.user.count({ where: { verifiedAt: { not: null } } }),
      prisma.pulse.count({ where: { status: PulseStatus.PENDING_REVIEW } }),
    ]),
    Promise.all([
      prisma.user.count({ where: { createdAt: { gte: from } } }),
      prisma.pulse.count({ where: { createdAt: { gte: from }, status: PulseStatus.ACTIVE } }),
      prisma.comment.count({ where: { createdAt: { gte: from }, removed: false } }),
      prisma.like.count({ where: { createdAt: { gte: from } } }),
      prisma.repost.count({ where: { createdAt: { gte: from } } }),
      prisma.follow.count({ where: { createdAt: { gte: from } } }),
      prisma.flag.count({ where: { createdAt: { gte: from } } }),
      prisma.flag.count({ where: { resolved: false } }),
      prisma.appeal.count({ where: { status: AppealStatus.PENDING } }),
    ]),
    daily('"User"'), daily('"Pulse"'), daily('"Like"'), daily('"Follow"'),
    prisma.flag.groupBy({ by: ["reason"], where: { createdAt: { gte: from } }, _count: { _all: true } }),
    prisma.flag.findMany({
      where: { resolved: true, resolvedAt: { gte: from } },
      select: { createdAt: true, resolvedAt: true },
    }),
    prisma.pulse.findMany({
      where: { createdAt: { gte: from }, status: PulseStatus.ACTIVE },
      select: { id: true, caption: true, userId: true, likesCount: true, commentsCount: true, sharesCount: true, repostsCount: true },
      orderBy: { sharesCount: "desc" },
      take: 5,
    }),
  ])

  const [users, pulses, comments, likes, reposts, follows, verified, pendingReview] = totals
  const [newUsers, newPulses, newComments, newLikes, newReposts, newFollows, reportsInPeriod, openReports, openAppeals] = period

  // Bookmarks are a many-to-many with no timestamp: sum the real join counts
  // and label it all-time, rather than pretending it's a period metric.
  const bookmarkRows = await prisma.pulse.findMany({ select: { _count: { select: { bookmarkedBy: true } } } })
  const totalBookmarks = bookmarkRows.reduce((sum, p) => sum + p._count.bookmarkedBy, 0)

  const series = (rows: Array<{ day: Date; count: bigint }>) => rows.map((r) => ({ day: r.day.toISOString().slice(0, 10), count: Number(r.count) }))
  const resolutions = resolvedFlags
    .filter((f) => f.resolvedAt)
    .map((f) => (f.resolvedAt!.getTime() - f.createdAt.getTime()) / 60000)
    .sort((a, b) => a - b)
  const medianMinutes = resolutions.length ? Math.round(resolutions[Math.floor(resolutions.length / 2)]) : null

  res.json({
    days,
    totals: { users, pulses, comments, likes, reposts, follows, verified, pendingReview, bookmarks: totalBookmarks },
    period: {
      newUsers, newPulses, newComments, newLikes, newReposts, newFollows,
      reports: reportsInPeriod, openReports, openAppeals, resolved: resolvedFlags.length, medianResolutionMinutes: medianMinutes,
    },
    engagementPerPulse: newPulses ? Number(((newLikes + newComments + newReposts) / newPulses).toFixed(2)) : 0,
    series: { users: series(userSeries), pulses: series(pulseSeries), likes: series(likeSeries), follows: series(followSeries) },
    reportReasons: reasonCounts.map((r) => ({ reason: r.reason, count: r._count._all })).sort((a, b) => b.count - a.count),
    topPulses,
  })
})

// POST /admin/users/:id/verify, grant ({}) or revoke ({ revoke: true }) the
// checkmark. verifiedBy is the granting admin (accountability); a revoke
// clears both fields so a re-grant reads as fresh.
app.post("/admin/users/:id/verify", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params
  const { revoke } = req.body ?? {}
  const target = await prisma.user.findUnique({ where: { id }, select: { id: true, username: true, verifiedAt: true, stampCode: true } })
  if (!target) return res.status(404).json({ error: "user not found" })

  if (revoke) {
    if (!target.verifiedAt) return res.json({ verified: false, alreadyRevoked: true })
    await prisma.user.update({ where: { id }, data: { verifiedAt: null, verifiedBy: null } })
    return res.json({ verified: false })
  }

  if (target.verifiedAt) return res.json({ verified: true, alreadyVerified: true, verifiedAt: target.verifiedAt })
  const verifiedAt = new Date()
  await prisma.user.update({ where: { id }, data: { verifiedAt, verifiedBy: req.user!.id } })
  res.json({ verified: true, verifiedAt })
})

// GET /admin/users, the console's user browser: search by username/display
// name, newest first, with the fields the console acts on (role, suspension,
// verification). Paginated (100/page) rather than unbounded.
app.get("/admin/users", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const page = Math.max(0, Number(req.query.page) || 0)
  const take = 100
  const where = q
    ? { OR: [{ username: { contains: q, mode: "insensitive" as const } }, { displayName: { contains: q, mode: "insensitive" as const } }] }
    : {}
  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: page * take,
      take: take + 1, // one extra to detect a next page without a count round-trip
      select: {
        id: true, username: true, displayName: true, avatarUrl: true, role: true,
        createdAt: true, suspendedUntil: true, suspensionReason: true,
        verifiedAt: true, stampCode: true, email: true, emailVerifiedAt: true,
      },
    }),
    prisma.user.count({ where }),
  ])
  const hasMore = users.length > take
  res.json({ users: users.slice(0, take), total, page, hasMore })
})

// POST /admin/users/:id/reset-link, owner-issued password recovery. Works
// even when the account has no email: the owner copies the one-time link and
// sends it to the person directly. If an address is on file, it is emailed as
// well. Issuing a new link invalidates any previous unused reset link.
app.post("/admin/users/:id/reset-link", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: req.params.id },
    select: { id: true, username: true, email: true },
  })
  if (!user) return res.status(404).json({ error: "user not found" })

  const token = await issueEmailToken(prisma, user.id, "RESET", 60 * 60 * 1000)
  const url = `${PUBLIC_BASE_URL}/api/auth/reset-password?token=${encodeURIComponent(token.token)}`
  const emailSent = user.email
    ? await sendPasswordResetEmail({ to: user.email, username: user.username, token: token.token })
    : false

  res.json({
    username: user.username,
    url,
    expiresAt: token.expiresAt,
    email: user.email,
    emailSent,
  })
})

// GET /admin/business-applications, owner review list, newest first.
app.get("/admin/business-applications", requireAuth, requireAdmin, async (_req: Request, res: Response) => {
  const applications = await prisma.businessApplication.findMany({
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 200,
  })
  res.json({ applications })
})

// PATCH /admin/business-applications/:id, approve or decline. Approval only
// marks the application; the account is created through the normal invite flow.
app.patch("/admin/business-applications/:id", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const status = req.body?.status
  if (status !== "APPROVED" && status !== "DECLINED" && status !== "PENDING") {
    return res.status(400).json({ error: "status must be APPROVED, DECLINED, or PENDING" })
  }
  const application = await prisma.businessApplication.findUnique({ where: { id: req.params.id } })
  if (!application) return res.status(404).json({ error: "application not found" })
  const updated = await prisma.businessApplication.update({
    where: { id: req.params.id },
    data: { status, reviewedAt: status === "PENDING" ? null : new Date() },
  })
  res.json(updated)
})

// POST /admin/users/:id/role, promote/demote between USER / MODERATOR.
// Role can't be set to ADMIN here (there's exactly one owner; changing that
// is a database decision, not an API one), and the owner can't demote
// themselves into a broken state.
app.post("/admin/users/:id/role", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params
  const { role } = req.body ?? {}
  if (role !== "USER" && role !== "MODERATOR") {
    return res.status(400).json({ error: "role must be USER or MODERATOR" })
  }
  if (id === req.user!.id) return res.status(400).json({ error: "you can't change your own role" })
  const target = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true } })
  if (!target) return res.status(404).json({ error: "user not found" })
  if (target.role === UserRole.ADMIN) return res.status(400).json({ error: "the owner account's role can't be changed from the console" })
  await prisma.user.update({ where: { id }, data: { role } })
  res.json({ role })
})

// POST /media/cover, a frame chosen as the post's cover image.
app.post("/media/cover", requireAuth, (req: Request, res: Response) => {
  if (String(req.headers["content-type"] ?? "").split(";")[0].trim() !== "image/png") {
    return res.status(415).json({ error: "send a PNG cover frame" })
  }
  const chunks: Buffer[] = []
  let size = 0
  req.on("data", (chunk: Buffer) => { size += chunk.length; chunks.push(chunk) })
  req.on("end", () => {
    if (size === 0) return res.status(400).json({ error: "the cover was empty" })
    res.status(201).json({ coverKey: saveCover(Buffer.concat(chunks)) })
  })
  req.on("error", () => { if (!res.headersSent) res.status(500).json({ error: "couldn't save that cover" }) })
})

// POST /media/stamp-design, upload artwork for a community stamp design.
app.post("/media/stamp-design", requireAuth, (req: Request, res: Response) => {
  const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim()
  if (contentType !== "image/png") return res.status(415).json({ error: "send a PNG stamp design" })
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > 8 * 1024 * 1024) {
    return res.status(413).json({ error: "stamp designs must be under 8MB" })
  }
  const chunks: Buffer[] = []
  let size = 0
  req.on("data", (chunk: Buffer) => { size += chunk.length; chunks.push(chunk) })
  req.on("end", () => {
    if (size === 0) return res.status(400).json({ error: "the design was empty" })
    res.status(201).json({ imageKey: saveStampDesign(Buffer.concat(chunks)) })
  })
  req.on("error", () => { if (!res.headersSent) res.status(500).json({ error: "couldn't save that design" }) })
})

// GET /stamps/designs, approved designs available to use as profile stamps.
app.get("/stamps/designs", requireAuth, async (_req: Request, res: Response) => {
  const designs = await prisma.stampDesign.findMany({
    where: { status: StampDesignStatus.APPROVED },
    orderBy: { createdAt: "asc" },
    select: { code: true, name: true, imageKey: true },
  })
  res.json({ designs: designs.map((d) => ({ ...d, imageUrl: `/media/${d.imageKey}` })) })
})

// POST /stamps/designs/submit, a user sends in artwork for admin review.
app.post("/stamps/designs/submit", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const { name, code, imageKey } = req.body ?? {}
  if (typeof name !== "string" || name.trim() === "" || name.length > 60) {
    return res.status(400).json({ error: "name must be 1-60 characters" })
  }
  if (typeof code !== "string" || !/^[a-z0-9_-]{1,24}$/.test(code)) {
    return res.status(400).json({ error: "code must be 1-24 lowercase letters, numbers, _ or -" })
  }
  if (typeof imageKey !== "string" || !isValidKey(imageKey) || !imageKey.startsWith("stamps/")) {
    return res.status(400).json({ error: "upload the design image first" })
  }
  try {
    const design = await prisma.stampDesign.create({
      data: { name: name.trim(), code, imageKey, submittedById: req.user!.id },
    })
    res.status(201).json(design)
  } catch (err: any) {
    if (err?.code === "P2002") return res.status(409).json({ error: "that code is already taken" })
    throw err
  }
})

// GET /admin/stamp-designs, every submitted design for the owner console.
app.get("/admin/stamp-designs", requireAuth, requireAdmin, async (_req: Request, res: Response) => {
  const designs = await prisma.stampDesign.findMany({
    orderBy: { createdAt: "desc" },
    include: { submitter: { select: { id: true, username: true } } },
  })
  res.json({
    designs: designs.map((d) => ({ ...d, imageUrl: `/media/${d.imageKey}` })),
  })
})

// POST /admin/stamp-designs/:id/review, approve or reject a submission.
app.post("/admin/stamp-designs/:id/review", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const { status } = req.body ?? {}
  if (status !== StampDesignStatus.APPROVED && status !== StampDesignStatus.REJECTED) {
    return res.status(400).json({ error: "status must be APPROVED or REJECTED" })
  }
  const design = await prisma.stampDesign.update({
    where: { id: req.params.id },
    data: { status, reviewedById: req.user!.id },
  })
  res.json(design)
})

// ---------------------------------------------------------------------------
// Passport stamps, collectible postcard stamps offered by selected profiles.
// ---------------------------------------------------------------------------

// GET /stamps, the caller's passport: every collected stamp and the profile
// it came from. No stamp is fabricated; only real rows are returned.
app.get("/stamps", requireAuth, async (req: Request, res: Response) => {
  const stamps = await prisma.passportStamp.findMany({
    where: { collectorId: req.user!.id },
    orderBy: { collectedAt: "desc" },
    select: {
      code: true, collectedAt: true, targetId: true,
      target: { select: { id: true, username: true, displayName: true, avatarUrl: true, stampCode: true } },
    },
  })
  res.json({ stamps })
})

// POST /stamps/:targetId/collect, tap a stamp on someone's profile to add it.
// Idempotent: the unique (collector, target) pair means a double tap is safe.
app.post("/stamps/:targetId/collect", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const { targetId } = req.params
  if (targetId === req.user!.id) return res.status(400).json({ error: "you can't collect your own stamp" })
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, username: true, stampCode: true } })
  if (!target) return res.status(404).json({ error: "profile not found" })
  if (!target.stampCode) return res.status(400).json({ error: "this profile doesn't offer a stamp" })

  const existing = await prisma.passportStamp.findUnique({
    where: { collectorId_targetId: { collectorId: req.user!.id, targetId } },
    select: { code: true, collectedAt: true, targetId: true },
  })
  if (existing) return res.json({ alreadyCollected: true, stamp: existing })

  const stamp = await prisma.passportStamp.create({
    data: { collectorId: req.user!.id, targetId, code: target.stampCode },
  })
  res.status(201).json({ stamp })
})

// POST /admin/users/:id/stamp, owner console: make a profile a stamp stop.
app.post("/admin/users/:id/stamp", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const { enabled, code } = req.body ?? {}
  let value: string | null = null
  if (enabled === true) {
    if (typeof code !== "string" || !/^[a-z0-9_-]{1,24}$/.test(code)) {
      return res.status(400).json({ error: "choose a valid stamp design code" })
    }
    const design = await prisma.stampDesign.findUnique({ where: { code } })
    if (!design || design.status !== StampDesignStatus.APPROVED) {
      return res.status(400).json({ error: "that stamp design isn't approved" })
    }
    value = code
  }
  const updated = await prisma.user.update({
    where: { id: req.params.id },
    data: { stampCode: value },
    select: { id: true, username: true, stampCode: true },
  })
  res.json(updated)
})

app.get("/health", (_req: Request, res: Response) => {
  res.json({ ok: true })
})

// Identity for this sprkl instance. The marketing site and any future node /
// repeater can use this to show topology and health without auth.
app.get("/node/info", (_req: Request, res: Response) => {
  res.json({
    name: process.env.NODE_NAME || "sprkl-primary",
    role: process.env.NODE_ROLE || "primary",
    region: process.env.NODE_REGION || "eu",
    version: process.env.SPRKL_VERSION || "1.2.3",
    primary: process.env.NODE_PRIMARY_URL || "https://sprkl.site",
    mediaBase: "/media",
    features: ["auth", "pulses", "circles", "events", "dm", "groups", "calls", "media", "push"],
    serverTime: new Date().toISOString(),
  })
})

// Public waitlist for the self-host / node release. Deliberately simple: a
// normalized, unique email and the platform the visitor was on. Five requests
// per IP per minute is enough to stop a stray loop without needing Redis.
const hostingInterestHits = new Map<string, number[]>()
app.post("/hosting-interest", async (req: Request, res: Response) => {
  const ip = (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() || req.ip || "unknown"
  const now = Date.now()
  const hits = (hostingInterestHits.get(ip) ?? []).filter((t) => now - t < 60_000)
  if (hits.length >= 5) {
    return res.status(429).json({ error: "Too many requests, try again in a minute" })
  }
  hits.push(now)
  hostingInterestHits.set(ip, hits)
  if (hostingInterestHits.size > 5000) hostingInterestHits.clear()

  const rawEmail = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : ""
  if (!rawEmail || rawEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    return res.status(400).json({ error: "Enter a valid email address" })
  }
  const platform = ["ios", "android", "desktop"].includes(req.body?.platform) ? req.body.platform : null
  const source = typeof req.body?.source === "string" ? req.body.source.slice(0, 40) : "landing"

  try {
    const existing = await prisma.hostingInterest.findUnique({ where: { email: rawEmail }, select: { id: true } })
    await prisma.hostingInterest.upsert({
      where: { email: rawEmail },
      create: { email: rawEmail, platform, source },
      update: {},
    })
    if (!existing) {
      void notifyAdmin(
        "New hosting interest",
        `${rawEmail}\nPlatform: ${platform ?? "unknown"}\nSource: ${source}`
      )
    }
    res.status(201).json({ ok: true })
  } catch (err) {
    console.error("hosting-interest failed", err)
    res.status(500).json({ error: "Could not save that right now" })
  }
})

// Public application for a business / team account. Kept separate from normal
// signup because an owner reviews it first. Three per IP per minute.
const businessHits = new Map<string, number[]>()
app.post("/business-applications", async (req: Request, res: Response) => {
  const ip = (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() || req.ip || "unknown"
  const now = Date.now()
  const hits = (businessHits.get(ip) ?? []).filter((t) => now - t < 60_000)
  if (hits.length >= 3) return res.status(429).json({ error: "Too many applications, try again in a minute" })
  hits.push(now)
  businessHits.set(ip, hits)
  if (businessHits.size > 5000) businessHits.clear()

  const businessName = typeof req.body?.businessName === "string" ? req.body.businessName.trim() : ""
  const contactName = typeof req.body?.contactName === "string" ? req.body.contactName.trim() : ""
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : ""
  const category = typeof req.body?.category === "string" ? req.body.category.trim().slice(0, 60) : null
  const website = typeof req.body?.website === "string" ? req.body.website.trim().slice(0, 200) : null
  const social = typeof req.body?.social === "string" ? req.body.social.trim().slice(0, 200) : null
  const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 1200) : null
  const desiredUsername = typeof req.body?.desiredUsername === "string"
    ? req.body.desiredUsername.trim().toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 20)
    : null
  if (!businessName || businessName.length > 80) return res.status(400).json({ error: "Add the business or brand name" })
  if (!contactName || contactName.length > 80) return res.status(400).json({ error: "Add a contact name" })
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid email address" })
  }
  try {
    const application = await prisma.businessApplication.create({
      data: { businessName, contactName, email, category, website, social, note, desiredUsername: desiredUsername || null },
    })
    void notifyAdmin(
      `New business application: ${businessName}`,
      `Contact: ${contactName} <${email}>\nCategory: ${category ?? "not set"}\nWebsite: ${website ?? "not set"}\nSocial: ${social ?? "not set"}\nUsername: ${desiredUsername || "not set"}\n\n${note ?? "No note."}`
    )
    res.status(201).json({ ok: true, id: application.id })
  } catch (err) {
    console.error("business application failed", err)
    res.status(500).json({ error: "Could not save that application" })
  }
})

// Owner-controlled app defaults. `pollIntervalSeconds` is the global default
// for message/notification polling; users can override it in Settings.
const DEFAULT_POLL_SECONDS = 20
app.get("/config", async (_req: Request, res: Response) => {
  const row = await prisma.appSetting.findUnique({ where: { key: "pollIntervalSeconds" } })
  const value = Number(row?.value)
  const stun = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }]
  const turnUrls = String(process.env.TURN_URL ?? "").split(",").map((url) => url.trim()).filter(Boolean)
  const iceServers = turnUrls.length
    ? [...stun, { urls: turnUrls, username: process.env.TURN_USERNAME ?? "", credential: process.env.TURN_CREDENTIAL ?? "" }]
    : [
        ...stun,
        { urls: "turn:openrelay.metered.ca:80", username: "openrelayproject", credential: "openrelayproject" },
        { urls: "turn:openrelay.metered.ca:443", username: "openrelayproject", credential: "openrelayproject" },
        { urls: "turns:openrelay.metered.ca:443", username: "openrelayproject", credential: "openrelayproject" },
      ]
  res.json({
    pollIntervalSeconds: Number.isInteger(value) && value >= 5 && value <= 120 ? value : DEFAULT_POLL_SECONDS,
    mailConfigured: isMailConfigured(),
    latestVersion: APP_VERSION,
    updateUrl: `${PUBLIC_BASE_URL}/#download`,
    releaseNotesUrl: `${PUBLIC_BASE_URL}/#changelog`,
    androidUrl: `${PUBLIC_BASE_URL}/downloads/sprkl-android-latest.apk`,
    iosUrl: `${PUBLIC_BASE_URL}/downloads/sprkl-ios-latest.ipa`,
    iceServers,
  })
})

app.patch("/admin/config", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const { pollIntervalSeconds } = req.body ?? {}
  if (!Number.isInteger(pollIntervalSeconds) || pollIntervalSeconds < 5 || pollIntervalSeconds > 120) {
    return res.status(400).json({ error: "pollIntervalSeconds must be an integer between 5 and 120" })
  }
  await prisma.appSetting.upsert({
    where: { key: "pollIntervalSeconds" },
    update: { value: String(pollIntervalSeconds) },
    create: { key: "pollIntervalSeconds", value: String(pollIntervalSeconds) },
  })
  res.json({ pollIntervalSeconds })
})

// ---------------------------------------------------------------------------
// Notifications, the in-app activity feed. Events are created by the
// notify() helper inside the like/comment/follow/request/accept handlers
// above and pushed live over the shared WebSocket. These routes only read
// the feed and flip the unread flag.
// ---------------------------------------------------------------------------

const NOTIFICATION_LIST_SHAPE = {
  id: true,
  type: true,
  isUnread: true,
  createdAt: true,
  actor: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
  pulse: { select: { id: true, caption: true } },
  comment: { select: { id: true, content: true, type: true } },
} as const

// GET /notifications, the feed, newest first, with unread count. Hidden
// authors (blocked either way, or muted) are excluded just like the feed
// filters them, so pings from people you've hidden never resurface.
app.get("/notifications", requireAuth, async (req: Request, res: Response) => {
  const me = req.user!.id
  const hidden = await viewerHiddenAuthorIds(me)
  const actorFilter = hidden.length > 0 ? { notIn: hidden } : undefined
  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { recipientId: me, actorId: actorFilter },
      orderBy: { createdAt: "desc" },
      take: 60,
      select: NOTIFICATION_LIST_SHAPE,
    }),
    prisma.notification.count({ where: { recipientId: me, isUnread: true, actorId: actorFilter } }),
  ])
  res.json({ notifications, unreadCount })
})

// POST /notifications/read, mark everything read (opening the feed auto-
// reads, like every mainstream activity feed).
app.post("/notifications/read", requireAuth, async (req: Request, res: Response) => {
  await prisma.notification.updateMany({
    where: { recipientId: req.user!.id, isUnread: true },
    data: { isUnread: false },
  })
  res.json({ unreadCount: 0 })
})

// POST /notifications/:id/read, mark a single one read (tapping a row).
app.post("/notifications/:id/read", requireAuth, async (req: Request, res: Response) => {
  const notification = await prisma.notification.findUnique({ where: { id: req.params.id } })
  if (!notification || notification.recipientId !== req.user!.id) {
    return res.status(404).json({ error: "notification not found" })
  }
  await prisma.notification.update({ where: { id: notification.id }, data: { isUnread: false } })
  res.json({ ok: true })
})

// DMs live on the same HTTP server, the WebSocket shares the :3001 port
// (path /ws), so there's no second origin to configure in the frontend.
// Sending/read-marking go over the socket; history/inbox come from the HTTP
// routes above. See server/dm.ts for the full protocol.
registerEventRoutes(app)
const server = createServer(app)
registerDmRoutes(app, prisma, requireAuth, requireNotSuspended)
attachDmWebSocket(server, prisma)
startCircleExpiryJob(prisma)

// The security centre: admin-only routes under /admin/security, the activity
// recorder's store, and the scheduled vulnerability scan of everything this
// server runs on.
registerSecurityRoutes(app, prisma, requireAuth, requireAdmin)
startSecurityCentre(prisma)

// Make sure the media directories exist before the first request so an upload
// never races the mkdir.
ensureMediaDirs()

server.listen(PORT, () => {
  console.log(`Glint API listening on http://localhost:${PORT}`)
  // Captions queued before a restart keep going; nothing is lost to a deploy.
  resumePendingCaptions()
    .then((n) => { if (n > 0) console.log(`[captions] resumed ${n} pending job(s)`) })
    .catch((err) => console.error("[captions] resume failed:", err?.message || err))
})
