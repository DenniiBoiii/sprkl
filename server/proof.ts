import crypto from "node:crypto"

// Signup proof of work.
//
// The server hands out a random challenge. The client finds a nonce whose
// SHA-256 hash starts with N zero bits. One person solves it in well under a
// second, an account farm pays that cost per account, and nothing leaves our
// own infrastructure: no reCAPTCHA, no hCaptcha, no CDN script, so the store
// builds stay self-contained and the privacy page stays true.
//
// Challenges are single use, expire after five minutes and tolerate a few
// wrong answers before they are burned.

const TTL_MS = 5 * 60 * 1000
const MAX_ATTEMPTS = 4
const MAX_OPEN_CHALLENGES = 20_000
const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/
const NONCE_PATTERN = /^\d{1,15}$/

type OpenChallenge = {
  difficulty: number
  expiresAt: number
  attempts: number
}

const open = new Map<string, OpenChallenge>()

function prune(now: number) {
  if (open.size < MAX_OPEN_CHALLENGES) return
  for (const [key, value] of open) {
    if (value.expiresAt <= now) open.delete(key)
  }
  // Still full after pruning: drop the oldest insertions. Map preserves order.
  while (open.size >= MAX_OPEN_CHALLENGES) {
    const oldest = open.keys().next()
    if (oldest.done) break
    open.delete(oldest.value)
  }
}

export function leadingZeroBits(hash: Buffer): number {
  let bits = 0
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8
      continue
    }
    bits += Math.clz32(byte) - 24
    break
  }
  return bits
}

export function createChallenge(difficulty = 17) {
  const now = Date.now()
  prune(now)
  const challenge = crypto.randomBytes(18).toString("base64url")
  open.set(challenge, { difficulty, expiresAt: now + TTL_MS, attempts: 0 })
  return { challenge, difficulty, expiresAt: now + TTL_MS }
}

// Returns null when the proof is good, or a short message when it is not.
export function verifyProof(challenge: unknown, nonce: unknown): string | null {
  if (typeof challenge !== "string" || !CHALLENGE_PATTERN.test(challenge)) {
    return "captcha challenge is missing or malformed"
  }
  if (typeof nonce !== "string" || !NONCE_PATTERN.test(nonce)) {
    return "captcha answer is missing or malformed"
  }

  const entry = open.get(challenge)
  if (!entry) return "captcha expired, reload the page"
  if (entry.expiresAt <= Date.now()) {
    open.delete(challenge)
    return "captcha expired, reload the page"
  }

  entry.attempts += 1
  if (entry.attempts > MAX_ATTEMPTS) {
    open.delete(challenge)
    return "captcha failed, reload the page"
  }

  const digest = crypto.createHash("sha256").update(`${challenge}:${nonce}`).digest()
  if (leadingZeroBits(digest) < entry.difficulty) {
    return "captcha answer is wrong"
  }

  open.delete(challenge)
  return null
}

export function openChallengeCount(): number {
  return open.size
}
