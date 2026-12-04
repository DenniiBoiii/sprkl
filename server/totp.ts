import crypto from "crypto"

// A small, dependency-free TOTP (RFC 6238) + base32 (RFC 4648) implementation.
// Written by hand rather than pulling in `otplib`/`speakeasy`: it's ~80 lines of
// well-specified crypto, it keeps the supply chain tiny, and it works with no
// network. Compatible with Google Authenticator / Authy / 1Password defaults
// (HMAC-SHA1, 6 digits, 30-second step).

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
const TOTP_PERIOD_SECONDS = 30
const TOTP_DIGITS = 6

export function base32Encode(buf: Buffer): string {
  let bits = 0
  let value = 0
  let out = ""
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(input: string): Buffer {
  const clean = input.replace(/[\s=]/g, "").toUpperCase()
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch)
    if (idx === -1) throw new Error("invalid base32 character")
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

/** 20 random bytes, base32-encoded — the standard authenticator-app secret size. */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20))
}

/** The 6-digit code for a given unix time (seconds). */
export function totpCode(secret: string, unixSeconds: number): string {
  const counter = Math.floor(unixSeconds / TOTP_PERIOD_SECONDS)
  const counterBuf = Buffer.alloc(8)
  counterBuf.writeBigUInt64BE(BigInt(counter))

  const hmac = crypto.createHmac("sha1", base32Decode(secret)).update(counterBuf).digest()
  const offset = hmac[hmac.length - 1] & 0x0f
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff)
  const otp = binary % 10 ** TOTP_DIGITS
  return otp.toString().padStart(TOTP_DIGITS, "0")
}

/**
 * Verifies a submitted code against the current time, allowing `window`
 * steps of clock drift either side (default ±1 = ±30s), which is the usual
 * tolerance so a slightly-off device clock doesn't lock someone out.
 */
export function verifyTotp(secret: string, token: string, window = 1): boolean {
  if (!/^\d{6}$/.test(token)) return false
  const now = Math.floor(Date.now() / 1000)
  let valid = false
  // Compare every candidate (not short-circuit) to keep timing uniform.
  for (let step = -window; step <= window; step++) {
    const candidate = totpCode(secret, now + step * TOTP_PERIOD_SECONDS)
    if (
      candidate.length === token.length &&
      crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(token))
    ) {
      valid = true
    }
  }
  return valid
}

/** otpauth:// URI for the authenticator app to scan/enter. */
export function otpauthUri(secret: string, accountName: string, issuer = "Glint"): string {
  const label = encodeURIComponent(`${issuer}:${accountName}`)
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  })
  return `otpauth://totp/${label}?${params.toString()}`
}

/** Human-friendly one-time recovery code, e.g. "K4F2-9QZP". */
export function generateRecoveryCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no ambiguous 0/O/1/I
  const pick = () => alphabet[crypto.randomInt(0, alphabet.length)]
  const part = () => Array.from({ length: 4 }, pick).join("")
  return `${part()}-${part()}`
}
