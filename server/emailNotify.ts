import type { PrismaClient } from "@prisma/client"
import { sendMail, PUBLIC_BASE_URL, escapeHtml } from "./mailer"

// Activity email is deliberately quiet: one message per recipient/kind every
// ten minutes, and only for people who added and verified an address. Push
// already covers the instant case, so email is the "you were away" layer.

const COOLDOWN_MS = 10 * 60 * 1000
const lastSent = new Map<string, number>()

const PREF_BY_TYPE: Record<string, string | null> = {
  FOLLOWED: "follows",
  FOLLOW_REQUESTED: "follows",
  FOLLOW_ACCEPTED: "follows",
  LIKED_PULSE: "likes",
  LIKED_COMMENT: "likes",
  COMMENTED_PULSE: "comments",
  MENTIONED_IN_COMMENT: "comments",
}

function cooled(key: string) {
  const now = Date.now()
  const previous = lastSent.get(key) ?? 0
  if (now - previous < COOLDOWN_MS) return false
  lastSent.set(key, now)
  // Keep the map small without a timer; a few hundred entries is plenty.
  if (lastSent.size > 5000) {
    for (const [k, at] of lastSent) {
      if (now - at > COOLDOWN_MS) lastSent.delete(k)
    }
  }
  return true
}

export async function issueEmailToken(
  prisma: PrismaClient,
  userId: string,
  type: "VERIFY" | "RESET",
  expiresInMs: number
) {
  await prisma.emailToken.updateMany({
    where: { userId, type, usedAt: null },
    data: { usedAt: new Date() },
  })
  return prisma.emailToken.create({
    data: { userId, type, expiresAt: new Date(Date.now() + expiresInMs) },
  })
}

export async function sendActivityEmail(
  prisma: PrismaClient,
  o: {
    recipientId: string
    actorId: string
    type: string
    pulseId?: string | null
  }
) {
  const prefKey = PREF_BY_TYPE[o.type]
  if (!prefKey) return false

  const [recipient, actor] = await Promise.all([
    prisma.user.findUnique({
      where: { id: o.recipientId },
      select: { email: true, emailVerifiedAt: true, emailNotifications: true, notificationPrefs: true, username: true, quietModeUntil: true },
    }),
    prisma.user.findUnique({ where: { id: o.actorId }, select: { username: true, displayName: true } }),
  ])
  if (!recipient?.email || !recipient.emailVerifiedAt || !recipient.emailNotifications) return false
  if (recipient.quietModeUntil && recipient.quietModeUntil.getTime() > Date.now()) return false
  const prefs = (recipient.notificationPrefs as Record<string, boolean> | null) ?? {}
  if (prefs[prefKey] === false) return false
  if (!cooled(`${o.recipientId}:${o.type}`)) return false

  const who = actor?.displayName?.trim() || (actor?.username ? `@${actor.username}` : "Someone")
  const handle = actor?.username ? `@${actor.username}` : "someone"
  const lines: Record<string, { subject: string; body: string }> = {
    FOLLOWED: { subject: `${who} started following you`, body: `${handle} started following you on sprkl.` },
    FOLLOW_REQUESTED: { subject: `${who} wants to follow you`, body: `${handle} sent you a follow request. Open sprkl to accept or decline it.` },
    FOLLOW_ACCEPTED: { subject: `${who} accepted your follow request`, body: `${handle} accepted your follow request.` },
    LIKED_PULSE: { subject: `${who} liked your pulse`, body: `${handle} liked one of your pulses.` },
    LIKED_COMMENT: { subject: `${who} liked your comment`, body: `${handle} liked one of your comments.` },
    COMMENTED_PULSE: { subject: `${who} commented on your pulse`, body: `${handle} commented on one of your pulses.` },
    MENTIONED_IN_COMMENT: { subject: `${who} mentioned you in a comment`, body: `${handle} tagged you in a comment.` },
  }

  const copy = lines[o.type]
  if (!copy) return false

  return sendMail({
    to: recipient.email,
    subject: copy.subject,
    heading: copy.subject,
    body: escapeHtml(copy.body),
    cta: { label: "Open sprkl", url: `${PUBLIC_BASE_URL}/app` },
  })
}

export async function sendDirectMessageEmail(
  prisma: PrismaClient,
  o: {
    recipientId: string
    senderId: string
    preview: string
    requested?: boolean
  }
) {
  const [recipient, sender] = await Promise.all([
    prisma.user.findUnique({
      where: { id: o.recipientId },
      select: { email: true, emailVerifiedAt: true, emailNotifications: true, notificationPrefs: true, quietModeUntil: true },
    }),
    prisma.user.findUnique({ where: { id: o.senderId }, select: { username: true, displayName: true } }),
  ])
  if (!recipient?.email || !recipient.emailVerifiedAt || !recipient.emailNotifications) return false
  if (recipient.quietModeUntil && recipient.quietModeUntil.getTime() > Date.now()) return false
  const prefs = (recipient.notificationPrefs as Record<string, boolean> | null) ?? {}
  if (prefs.messages === false) return false
  if (!cooled(`${o.recipientId}:MESSAGE`)) return false

  const who = sender?.displayName?.trim() || (sender?.username ? `@${sender.username}` : "Someone")
  const heading = o.requested ? `${who} sent you a message request` : `New message from ${who}`
  // Never put the message body in an email. The notification is a nudge to
  // open the app, not a copy of the conversation.
  return sendMail({
    to: recipient.email,
    subject: heading,
    heading,
    body: "Open sprkl to read it.",
    cta: { label: "Open sprkl", url: `${PUBLIC_BASE_URL}/app` },
  })
}
