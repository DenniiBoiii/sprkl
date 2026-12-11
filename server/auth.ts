import bcrypt from "bcryptjs"
import type { PrismaClient, Topic, UserRole, FeedMode, FeedOrder } from "@prisma/client"
import type { Request, Response, NextFunction } from "express"

const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

export function hashPassword(password: string) {
  return bcrypt.hash(password, 10)
}

export function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash)
}

export function createSession(
  prisma: PrismaClient,
  userId: string,
  meta: { userAgent?: string | null; ipAddress?: string | null; pending2fa?: boolean } = {}
) {
  // Pending-2FA sessions are short-lived (5 min) and grant no access until a
  // code is verified; normal sessions last 30 days.
  const durationMs = meta.pending2fa ? 5 * 60 * 1000 : SESSION_DURATION_MS
  return prisma.session.create({
    data: {
      userId,
      expiresAt: new Date(Date.now() + durationMs),
      userAgent: meta.userAgent ?? null,
      ipAddress: meta.ipAddress ?? null,
      pending2fa: meta.pending2fa ?? false,
    },
  })
}

// Extract a human-readable client descriptor for the Active Sessions list.
export function clientMetaFromRequest(req: Request) {
  const ua = req.headers["user-agent"]
  const forwarded = req.headers["x-forwarded-for"]
  const ip = typeof forwarded === "string" ? forwarded.split(",")[0].trim() : req.socket?.remoteAddress ?? null
  return { userAgent: typeof ua === "string" ? ua : null, ipAddress: ip }
}

// Shape of a live session's user, shared so signup, login, /auth/me, profile
// edits, the HTTP middleware, and the WebSocket handshake all stay in sync.
export const SESSION_USER_SELECT = {
  id: true, username: true, displayName: true, avatarUrl: true, bio: true,
  website: true, createdAt: true,
  email: true, emailVerifiedAt: true, emailNotifications: true,
  ageVerifiedAt: true, ageMethod: true, ageRegion: true, ageDueAt: true,
  genderIdentity: true,
  quietModeUntil: true, dailyScreenTimeMinutes: true, hiddenWords: true,
  mutedTopics: true, role: true, themeGlint1: true, themeGlint2: true,
  feedMode: true, hideEngagementCounts: true, isPrivate: true,
  showOnlineStatus: true, lastSeenVisibility: true, searchableFollowLists: true,
  notificationPrefs: true, pollIntervalSeconds: true,
  fontDisplay: true, fontBody: true, frame: true, banner: true, bannerUrl: true, feedOrder: true,
  suspendedUntil: true, suspensionReason: true,
  verifiedAt: true, stampCode: true, verifiedBy: true,
  anthemTrackId: true, anthemTitle: true, anthemArtist: true, anthemArtwork: true, anthemPreview: true, anthemAddedAt: true,
  bannerFocus: true,
  bannerFocusX: true,
  bannerZoom: true,
} as const

type SessionUser = {
  id: string
  username: string
  displayName: string
  avatarUrl: string | null
  bio: string | null
  website: string | null
  createdAt: Date
  email: string | null
  emailVerifiedAt: Date | null
  emailNotifications: boolean
  ageVerifiedAt: Date | null
  ageMethod: string | null
  ageRegion: string | null
  ageDueAt: Date | null
  genderIdentity: string | null
  quietModeUntil: Date | null
  dailyScreenTimeMinutes: number | null
  hiddenWords: string[]
  mutedTopics: Topic[]
  role: UserRole
  themeGlint1: string | null
  themeGlint2: string | null
  feedMode: FeedMode
  hideEngagementCounts: boolean
  isPrivate: boolean
  showOnlineStatus: boolean
  lastSeenVisibility: string
  searchableFollowLists: boolean
  notificationPrefs: unknown
  pollIntervalSeconds: number | null
  fontDisplay: string | null
  fontBody: string | null
  frame: string
  banner: string | null
  bannerUrl: string | null
  feedOrder: FeedOrder
  suspendedUntil: Date | null
  suspensionReason: string | null
  verifiedAt: Date | null
  stampCode: string | null
  verifiedBy: string | null
  anthemTrackId: string | null
  anthemTitle: string | null
  anthemArtist: string | null
  anthemArtwork: string | null
  anthemPreview: string | null
  anthemAddedAt: Date | null
  bannerFocus: number
  bannerFocusX: number
  bannerZoom: number
}

// Extend Express's Request type so req.user / req.sessionToken are recognized
// project-wide without needing a cast at every call site.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser
      sessionToken?: string
      // True when this session was created by a login that's still waiting on
      // a TOTP code. Only the /auth/2fa/verify endpoint opts into accepting it.
      sessionPending2fa?: boolean
    }
  }
}

// Resolves a bearer token to a live, non-expired session (+ its user), or
// null. Shared by the HTTP middleware and the WebSocket handshake, which
// can't send Authorization headers and so authenticates via a query param.
export async function resolveSession(
  prisma: PrismaClient,
  token: string,
  options: { allowPending?: boolean } = {}
) {
  if (!token) return null
  const session = await prisma.session.findUnique({
    where: { token },
    include: { user: { select: SESSION_USER_SELECT } },
  })
  if (!session || session.expiresAt < new Date()) return null
  if (session.pending2fa && !options.allowPending) return null
  return session
}

/**
 * Reads `Authorization: Bearer <token>`, looks up the session, and attaches
 * `req.user` + `req.sessionToken` if valid.
 *
 * options.optional = true: proceed either way (used for endpoints like
 * GET /pulses that work for anonymous visitors but personalize when logged in).
 * options.optional = false (default): reject with 401 if there's no valid session.
 * options.allowPending = true: also accept a pending-2FA session (only the
 *   verify endpoint should), still rejecting it as unauthenticated otherwise.
 */
export function makeAuthMiddleware(
  prisma: PrismaClient,
  options: { optional?: boolean; allowPending?: boolean } = {}
) {
  return async function auth(req: Request, res: Response, next: NextFunction) {
    const header = req.headers.authorization
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined

    if (!token) {
      if (options.optional) return next()
      return res.status(401).json({ error: "Not authenticated" })
    }

    const session = await resolveSession(prisma, token, { allowPending: options.allowPending })

    if (!session) {
      if (options.optional) return next()
      return res.status(401).json({ error: "Session expired or invalid" })
    }

    // Best-effort "last seen" tracking for the Active Sessions screen. Not
    // awaited into the response path, a failed update must never break auth.
    prisma.session
      .update({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
      .catch(() => {})

    req.user = session.user
    req.sessionToken = token
    req.sessionPending2fa = session.pending2fa
    next()
  }
}

/**
 * Chain after makeAuthMiddleware(prisma) (not the optional variant), * rejects with 403 if the authenticated user isn't MODERATOR or ADMIN.
 */
export function requireModerator(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: "Not authenticated" })
  if (req.user.role !== "MODERATOR" && req.user.role !== "ADMIN") {
    return res.status(403).json({ error: "Moderator access required" })
  }
  next()
}

/**
 * Chain after makeAuthMiddleware(prisma). ADMIN only (the owner console:
 * verification, role management). Deliberately stricter than requireModerator:
 * verifying accounts and changing roles are owner decisions.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: "Not authenticated" })
  if (req.user.role !== "ADMIN") {
    return res.status(403).json({ error: "Admin access required" })
  }
  next()
}
