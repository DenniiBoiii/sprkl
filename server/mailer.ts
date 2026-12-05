import nodemailer from "nodemailer"
import type { Transporter } from "nodemailer"
import crypto from "node:crypto"

// Transactional email for the public server. Mailcow accepts authenticated
// submission on 587, so the API never needs port 25. Every send is best-effort:
// a mail outage must never fail a signup, a follow, or a moderation action.

const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || "https://sprkl.site").replace(/\/+$/, "")
const MAIL_FROM = process.env.MAIL_FROM || "sprkl <noreply@sprkl.site>"
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@sprkl.site"
const SMTP_HOST = process.env.SMTP_HOST || "mail.sprkl.site"
const SMTP_PORT = Number(process.env.SMTP_PORT || 587)
const SMTP_USER = process.env.SMTP_USER || "noreply@sprkl.site"
const SMTP_PASS = process.env.SMTP_PASS || ""
const SMTP_SECURE = process.env.SMTP_SECURE === "true"
// Mailcow is behind Caddy for HTTP, but its SMTP listener still uses the
// Mailcow certificate. Until that is replaced with the Let's Encrypt pair,
// set SMTP_TLS_REJECT_UNAUTHORIZED=false. Never disable this silently.
const SMTP_TLS_REJECT = process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== "false"

let transporter: Transporter | null = null
let warned = false

// Unsubscribe links are stateless HMACs of the address, so no extra table is
// needed and a changed address invalidates the old link automatically. The
// page still asks for the account password before changing anything.
const UNSUBSCRIBE_SECRET = process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.SMTP_PASS || "sprkl-email-unsubscribe"

export function unsubscribeToken(email: string) {
  return crypto.createHmac("sha256", UNSUBSCRIBE_SECRET).update(email.trim().toLowerCase()).digest("hex").slice(0, 32)
}

export function unsubscribeUrl(email: string) {
  return `${PUBLIC_BASE_URL}/api/email/unsubscribe?email=${encodeURIComponent(email.trim().toLowerCase())}&token=${unsubscribeToken(email)}`
}

export function verifyUnsubscribeToken(email: string, token: string) {
  const expected = unsubscribeToken(email)
  if (typeof token !== "string" || token.length !== expected.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token))
  } catch {
    return false
  }
}

function getTransporter(): Transporter | null {
  if (!SMTP_PASS) {
    if (!warned) {
      warned = true
      console.warn("[mail] SMTP_PASS is not set; transactional email is disabled")
    }
    return null
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      tls: { rejectUnauthorized: SMTP_TLS_REJECT },
      pool: true,
      maxConnections: 2,
      maxMessages: 50,
    })
  }
  return transporter
}

export function isMailConfigured() {
  return Boolean(SMTP_PASS)
}

export function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function layout(heading: string, body: string, cta?: { label: string; url: string }, unsub?: string | null) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#080b0a;color:#f5f7f4;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#080b0a;padding:28px 14px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#111714;border:1px solid #253129;border-radius:18px;overflow:hidden">
        <tr><td style="padding:22px 26px 0">
          <p style="margin:0;font-size:20px;font-weight:700;letter-spacing:-0.03em;color:#c2f277">sprkl</p>
          <p style="margin:4px 0 0;font-size:12px;color:#a8b2ab">small moments, bright circles.</p>
        </td></tr>
        <tr><td style="padding:22px 26px 8px">
          <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#f5f7f4">${escapeHtml(heading)}</h1>
          <div style="font-size:14px;line-height:1.65;color:#a8b2ab">${body}</div>
        </td></tr>
        ${cta ? `<tr><td style="padding:8px 26px 26px"><a href="${escapeHtml(cta.url)}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#c2f277;color:#08110c;font-size:14px;font-weight:700;text-decoration:none">${escapeHtml(cta.label)}</a></td></tr>` : ""}
        <tr><td style="padding:16px 26px 22px;border-top:1px solid #253129">
          <p style="margin:0;font-size:11px;line-height:1.5;color:#6f7d74">
            You are receiving this because you have an account on ${escapeHtml(PUBLIC_BASE_URL.replace(/^https?:\/\//, ""))}.
            If this was not you, you can ignore it.
          </p>
          ${unsub ? `<p style="margin:8px 0 0;font-size:11px;line-height:1.5;color:#6f7d74">
            <a href="${escapeHtml(unsub)}" style="color:#c2f277;text-decoration:underline">Unsubscribe from these emails</a>.
            You’ll need your account password to confirm. This link is unique to this address.
          </p>` : ""}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`
}

function plainLayout(heading: string, body: string, cta?: { label: string; url: string }, unsub?: string | null) {
  return [
    "sprkl",
    "small moments, bright circles.",
    "",
    heading,
    "",
    body.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""),
    "",
    cta ? `${cta.label}: ${cta.url}` : "",
    "",
    `You are receiving this because you have an account on ${PUBLIC_BASE_URL.replace(/^https?:\/\//, "")}.`,
    unsub ? `Unsubscribe from these emails (requires your account password): ${unsub}` : "",
  ].filter(Boolean).join("\n")
}

export async function sendMail(o: {
  to: string
  subject: string
  heading: string
  body: string
  cta?: { label: string; url: string }
  replyTo?: string
  noUnsubscribe?: boolean
}) {
  const t = getTransporter()
  if (!t) return false
  const unsub = o.noUnsubscribe || o.to.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase()
    ? null
    : unsubscribeUrl(o.to)
  try {
    await t.sendMail({
      from: MAIL_FROM,
      to: o.to,
      subject: o.subject,
      text: plainLayout(o.heading, o.body, o.cta, unsub),
      html: layout(o.heading, o.body, o.cta, unsub),
      replyTo: o.replyTo,
    })
    return true
  } catch (err) {
    console.error("[mail] send failed:", err instanceof Error ? err.message : err)
    return false
  }
}

export async function sendVerificationEmail(o: {
  to: string
  username: string
  token: string
}) {
  const url = `${PUBLIC_BASE_URL}/api/auth/verify-email?token=${encodeURIComponent(o.token)}`
  return sendMail({
    to: o.to,
    subject: "Verify your sprkl email",
    heading: `Welcome, @${o.username}`,
    body: "Confirm this email address so sprkl can send you account and activity notifications. The link expires in 24 hours.",
    cta: { label: "Verify email", url },
  })
}

export async function sendPasswordResetEmail(o: {
  to: string
  username: string
  token: string
}) {
  const url = `${PUBLIC_BASE_URL}/api/auth/reset-password?token=${encodeURIComponent(o.token)}`
  return sendMail({
    to: o.to,
    subject: "Reset your sprkl password",
    heading: "Reset your password",
    body: `A password reset was requested for @${o.username}. The link expires in one hour. If you did not request it, no action is needed and your password stays the same.`,
    cta: { label: "Choose a new password", url },
  })
}

export async function sendNotificationEmail(o: {
  to: string
  subject: string
  body: string
  url?: string
}) {
  return sendMail({
    to: o.to,
    subject: o.subject,
    heading: o.subject,
    body: escapeHtml(o.body),
    cta: o.url ? { label: "Open sprkl", url: o.url } : undefined,
  })
}

export async function notifyAdmin(subject: string, body: string) {
  if (!ADMIN_EMAIL) return false
  return sendMail({
    to: ADMIN_EMAIL,
    subject: `[sprkl] ${subject}`,
    heading: subject,
    body: escapeHtml(body).replace(/\n/g, "<br>"),
    noUnsubscribe: true,
  })
}

export { PUBLIC_BASE_URL, ADMIN_EMAIL }
