import { PrismaClient, ContentOriginality, ReportReason, FlagResolution } from "@prisma/client"

const prisma = new PrismaClient()

// Score configuration
export const SCORE_CONFIG = {
  // Starting score for new users
  INITIAL_SCORE: 500,
  // Purgatory threshold — below this, content is shadowbanned from algorithmic feeds
  PURGATORY_THRESHOLD: 100,
  // Hard floor
  MIN_SCORE: 0,
  // Cap
  MAX_SCORE: 1000,

  // Positive weights
  WEIGHT_LIKE_RECEIVED: 2,
  WEIGHT_COMMENT_RECEIVED: 5,
  WEIGHT_SHARE_RECEIVED: 10,
  WEIGHT_VIEW_RECEIVED: 0.1, // Per view (StoryView)
  WEIGHT_ORIGINAL_CONTENT_POSTED: 15,
  WEIGHT_REPOST_POSTED: 2,
  WEIGHT_FOLLOWER_GAINED: 3,

  // Negative weights (penalties)
  PENALTY_FAKE_AI_REPORT_UPHELD: 100,
  PENALTY_SPAM_REPORT_UPHELD: 50,
  PENALTY_HARASSMENT_REPORT_UPHELD: 75,
  PENALTY_NUDITY_REPORT_UPHELD: 150,
  PENALTY_HATE_SPEECH_REPORT_UPHELD: 200,
  PENALTY_VIOLENCE_REPORT_UPHELD: 200,
} as const

export type ScoreBreakdown = {
  score: number
  engagementScore: number
  originalityScore: number
  reportPenalty: number
  spamPenalty: number
  isPurgatory: boolean
}

export type ScoreEventReason =
  | "like_received"
  | "comment_received"
  | "share_received"
  | "view_received"
  | "original_content_posted"
  | "repost_posted"
  | "follower_gained"
  | "fake_ai_report_upheld"
  | "spam_report_upheld"
  | "harassment_report_upheld"
  | "nudity_report_upheld"
  | "hate_speech_report_upheld"
  | "violence_report_upheld"
  | "manual_adjustment"

function weightForReason(reason: ScoreEventReason): number {
  switch (reason) {
    case "like_received":
      return SCORE_CONFIG.WEIGHT_LIKE_RECEIVED
    case "comment_received":
      return SCORE_CONFIG.WEIGHT_COMMENT_RECEIVED
    case "share_received":
      return SCORE_CONFIG.WEIGHT_SHARE_RECEIVED
    case "view_received":
      return SCORE_CONFIG.WEIGHT_VIEW_RECEIVED
    case "original_content_posted":
      return SCORE_CONFIG.WEIGHT_ORIGINAL_CONTENT_POSTED
    case "repost_posted":
      return SCORE_CONFIG.WEIGHT_REPOST_POSTED
    case "follower_gained":
      return SCORE_CONFIG.WEIGHT_FOLLOWER_GAINED
    case "fake_ai_report_upheld":
      return -SCORE_CONFIG.PENALTY_FAKE_AI_REPORT_UPHELD
    case "spam_report_upheld":
      return -SCORE_CONFIG.PENALTY_SPAM_REPORT_UPHELD
    case "harassment_report_upheld":
      return -SCORE_CONFIG.PENALTY_HARASSMENT_REPORT_UPHELD
    case "nudity_report_upheld":
      return -SCORE_CONFIG.PENALTY_NUDITY_REPORT_UPHELD
    case "hate_speech_report_upheld":
      return -SCORE_CONFIG.PENALTY_HATE_SPEECH_REPORT_UPHELD
    case "violence_report_upheld":
      return -SCORE_CONFIG.PENALTY_VIOLENCE_REPORT_UPHELD
    default:
      return 0
  }
}

function penaltyFieldForReason(reason: ScoreEventReason): "reportPenalty" | "spamPenalty" | null {
  switch (reason) {
    case "fake_ai_report_upheld":
      return "reportPenalty"
    case "spam_report_upheld":
      return "spamPenalty"
    case "harassment_report_upheld":
    case "nudity_report_upheld":
    case "hate_speech_report_upheld":
    case "violence_report_upheld":
      return "reportPenalty"
    default:
      return null
  }
}

// Get or create a user's score record
export async function getOrCreateUserScore(userId: string) {
  let score = await prisma.userScore.findUnique({ where: { userId } })
  if (!score) {
    score = await prisma.userScore.create({
      data: {
        userId,
        score: SCORE_CONFIG.INITIAL_SCORE,
        engagementScore: 0,
        originalityScore: 0,
        reportPenalty: 0,
        spamPenalty: 0,
      },
    })
  }
  return score
}

// Apply a score delta and log the event
export async function applyScoreDelta(
  userId: string,
  reason: ScoreEventReason,
  metadata?: Record<string, unknown>
): Promise<ScoreBreakdown> {
  const delta = weightForReason(reason)
  if (delta === 0) return getScoreBreakdown(userId)

  const penaltyField = penaltyFieldForReason(reason)

  const result = await prisma.$transaction(async (tx) => {
    // Upsert score
    const score = await tx.userScore.upsert({
      where: { userId },
      create: {
        userId,
        score: Math.max(SCORE_CONFIG.MIN_SCORE, Math.min(SCORE_CONFIG.MAX_SCORE, SCORE_CONFIG.INITIAL_SCORE + delta)),
        engagementScore: delta > 0 && !penaltyField ? delta : 0,
        originalityScore: reason === "original_content_posted" || reason === "repost_posted" ? delta : 0,
        reportPenalty: penaltyField === "reportPenalty" ? -delta : 0,
        spamPenalty: penaltyField === "spamPenalty" ? -delta : 0,
      },
      update: {
        score: {
          increment: delta,
        },
        engagementScore: {
          increment: delta > 0 && !penaltyField ? delta : 0,
        },
        originalityScore: {
          increment: reason === "original_content_posted" || reason === "repost_posted" ? delta : 0,
        },
        reportPenalty: {
          increment: penaltyField === "reportPenalty" ? -delta : 0,
        },
        spamPenalty: {
          increment: penaltyField === "spamPenalty" ? -delta : 0,
        },
      },
    })

    // Clamp score
    const clampedScore = Math.max(SCORE_CONFIG.MIN_SCORE, Math.min(SCORE_CONFIG.MAX_SCORE, score.score))
    if (clampedScore !== score.score) {
      await tx.userScore.update({
        where: { userId },
        data: { score: clampedScore },
      })
    }

    // Log the event
    await tx.scoreEvent.create({
      data: {
        userId,
        delta,
        reason,
        metadata: metadata as any,
      },
    })

    return getScoreBreakdownFromRecord(score)
  })

  return result
}

// Get score breakdown for a user
export async function getScoreBreakdown(userId: string): Promise<ScoreBreakdown> {
  const score = await getOrCreateUserScore(userId)
  return getScoreBreakdownFromRecord(score)
}

function getScoreBreakdownFromRecord(score: { score: number; engagementScore: number; originalityScore: number; reportPenalty: number; spamPenalty: number }): ScoreBreakdown {
  return {
    score: score.score,
    engagementScore: score.engagementScore,
    originalityScore: score.originalityScore,
    reportPenalty: score.reportPenalty,
    spamPenalty: score.spamPenalty,
    isPurgatory: score.score < SCORE_CONFIG.PURGATORY_THRESHOLD,
  }
}

// Check if user is in purgatory
export async function isUserInPurgatory(userId: string): Promise<boolean> {
  const score = await prisma.userScore.findUnique({ where: { userId }, select: { score: true } })
  return (score?.score ?? SCORE_CONFIG.INITIAL_SCORE) < SCORE_CONFIG.PURGATORY_THRESHOLD
}

// Called when a pulse receives a like
export async function onPulseLiked(pulseId: string, likerId: string, authorId: string) {
  if (likerId === authorId) return // Self-like doesn't count
  await applyScoreDelta(authorId, "like_received", { pulseId, likerId })
}

// Called when a pulse receives a comment
export async function onPulseCommented(pulseId: string, commenterId: string, authorId: string) {
  if (commenterId === authorId) return
  await applyScoreDelta(authorId, "comment_received", { pulseId, commenterId })
}

// Called when a pulse is shared
export async function onPulseShared(pulseId: string, authorId: string) {
  await applyScoreDelta(authorId, "share_received", { pulseId })
}

// Called when a pulse/story is viewed
export async function onPulseViewed(pulseId: string, viewerId: string, authorId: string) {
  if (viewerId === authorId) return
  await applyScoreDelta(authorId, "view_received", { pulseId, viewerId })
}

// Called when a user posts a new pulse
export async function onPulseCreated(pulseId: string, authorId: string, originality: ContentOriginality) {
  if (originality === ContentOriginality.ORIGINAL) {
    await applyScoreDelta(authorId, "original_content_posted", { pulseId })
  } else if (originality === ContentOriginality.REPOST || originality === ContentOriginality.REMIX) {
    await applyScoreDelta(authorId, "repost_posted", { pulseId })
  }
  // UNKNOWN = no score change
}

// Called when a user gains a follower
export async function onFollowerGained(followerId: string, followedId: string) {
  await applyScoreDelta(followedId, "follower_gained", { followerId })
}

// Called when a report is resolved with REMOVED (upheld)
export async function onReportUpheld(flagId: string, reason: ReportReason, targetUserId: string) {
  let scoreReason: ScoreEventReason
  switch (reason) {
    case ReportReason.FAKE_AI_CONTENT:
      scoreReason = "fake_ai_report_upheld"
      break
    case ReportReason.SPAM:
      scoreReason = "spam_report_upheld"
      break
    case ReportReason.HARASSMENT_BULLYING:
      scoreReason = "harassment_report_upheld"
      break
    case ReportReason.NUDITY_SEXUAL_CONTENT:
      scoreReason = "nudity_report_upheld"
      break
    case ReportReason.HATE_SPEECH:
      scoreReason = "hate_speech_report_upheld"
      break
    case ReportReason.VIOLENCE:
      scoreReason = "violence_report_upheld"
      break
    default:
      return // Other report reasons don't affect score
  }
  await applyScoreDelta(targetUserId, scoreReason, { flagId })
}

// Recalculate a user's score from scratch (admin tool / recovery)
export async function recalculateUserScore(userId: string): Promise<ScoreBreakdown> {
  // Get all pulses by user
  const pulses = await prisma.pulse.findMany({
    where: { userId },
    select: {
      id: true,
      originality: true,
      likesCount: true,
      commentsCount: true,
      sharesCount: true,
      _count: { select: { storyViews: true } },
    },
  })

  // Get followers count
  const followersCount = await prisma.follow.count({ where: { followedId: userId } })

  // Get upheld reports against user's content
  const upheldFlags = await prisma.flag.findMany({
    where: {
      resource: "Pulse",
      resolved: true,
      resolution: FlagResolution.REMOVED,
      reporterId: { not: userId }, // Exclude self-reports
    },
    select: { reason: true, resourceId: true },
  })

  // Calculate from scratch
  let engagementScore = 0
  let originalityScore = 0
  let reportPenalty = 0
  let spamPenalty = 0

  for (const pulse of pulses) {
    engagementScore +=
      pulse.likesCount * SCORE_CONFIG.WEIGHT_LIKE_RECEIVED +
      pulse.commentsCount * SCORE_CONFIG.WEIGHT_COMMENT_RECEIVED +
      pulse.sharesCount * SCORE_CONFIG.WEIGHT_SHARE_RECEIVED +
      pulse._count.storyViews * SCORE_CONFIG.WEIGHT_VIEW_RECEIVED

    if (pulse.originality === ContentOriginality.ORIGINAL) {
      originalityScore += SCORE_CONFIG.WEIGHT_ORIGINAL_CONTENT_POSTED
    } else if (pulse.originality === ContentOriginality.REPOST || pulse.originality === ContentOriginality.REMIX) {
      originalityScore += SCORE_CONFIG.WEIGHT_REPOST_POSTED
    }
  }

  engagementScore += followersCount * SCORE_CONFIG.WEIGHT_FOLLOWER_GAINED

  for (const flag of upheldFlags) {
    switch (flag.reason) {
      case ReportReason.FAKE_AI_CONTENT:
        reportPenalty += SCORE_CONFIG.PENALTY_FAKE_AI_REPORT_UPHELD
        break
      case ReportReason.SPAM:
        spamPenalty += SCORE_CONFIG.PENALTY_SPAM_REPORT_UPHELD
        break
      case ReportReason.HARASSMENT_BULLYING:
        reportPenalty += SCORE_CONFIG.PENALTY_HARASSMENT_REPORT_UPHELD
        break
      case ReportReason.NUDITY_SEXUAL_CONTENT:
        reportPenalty += SCORE_CONFIG.PENALTY_NUDITY_REPORT_UPHELD
        break
      case ReportReason.HATE_SPEECH:
        reportPenalty += SCORE_CONFIG.PENALTY_HATE_SPEECH_REPORT_UPHELD
        break
      case ReportReason.VIOLENCE:
        reportPenalty += SCORE_CONFIG.PENALTY_VIOLENCE_REPORT_UPHELD
        break
    }
  }

  const score = Math.max(
    SCORE_CONFIG.MIN_SCORE,
    Math.min(SCORE_CONFIG.MAX_SCORE, SCORE_CONFIG.INITIAL_SCORE + engagementScore + originalityScore - reportPenalty - spamPenalty)
  )

  await prisma.userScore.upsert({
    where: { userId },
    create: { userId, score, engagementScore, originalityScore, reportPenalty, spamPenalty },
    update: { score, engagementScore, originalityScore, reportPenalty, spamPenalty },
  })

  return {
    score,
    engagementScore,
    originalityScore,
    reportPenalty,
    spamPenalty,
    isPurgatory: score < SCORE_CONFIG.PURGATORY_THRESHOLD,
  }
}

// Get recent score events for a user (for profile display)
export async function getRecentScoreEvents(userId: string, limit = 20) {
  return prisma.scoreEvent.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { delta: true, reason: true, metadata: true, createdAt: true },
  })
}