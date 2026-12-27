// Security centre: the always-on half.
//
// While the scanner (securityScan.ts) watches the software sprkl runs on,
// this file watches what happens to sprkl: failed sign-ins, throttled
// requests, signup puzzles that were answered wrong, scanners probing for
// files that should not exist, and every owner-console action.
//
// Signals are counted per minute per source network. The source is stored as
// a network prefix (IPv4 /24, IPv6 /48), never a full address, and every
// label is from a fixed vocabulary. That keeps the table small under a flood
// and keeps it free of anything that identifies a person.
//
// Privacy note for the operator: a prefix narrows a connection down to a
// home or office network, not a device. It is enough to see that one place
// is responsible for a burst and to block a range, and no more than that.

import fs from "node:fs"
import type { Express, Request, Response, NextFunction, RequestHandler } from "express"
import { Prisma } from "@prisma/client"
import type { PrismaClient } from "@prisma/client"
import { take } from "./limits"
import { PUBLIC_BASE_URL, isMailConfigured } from "./mailer"
import {
  SCAN_HOURS, ScanBusyError, captureCodeBaseline, checkCodeIntegrity, githubConnected, prepareFix, runScan,
  LAYER_LABEL, type Exploited, type Hygiene, type Layer, type Severity,
} from "./securityScan"

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const EVENT_RETENTION_DAYS = 90
const SCAN_RETENTION_DAYS = 90
const FIX_RETENTION_DAYS = 30
const MAX_BUFFER_KEYS = 5000

export type EventKind =
  | "LOGIN_FAILED" | "LOGIN_LOCKED" | "TWO_FACTOR_FAILED" | "TOKEN_REJECTED"
  | "PROOF_FAILED" | "HONEYPOT" | "SIGNUP_THROTTLED" | "THROTTLED" | "FORBIDDEN"
  | "AI_CRAWLER_BLOCKED" | "SCANNER" | "SCRIPT_CLIENT" | "PATH_PROBE" | "PRIVILEGE_PROBE"
  | "ADMIN_ACTION"

export type EventGroup = "signin" | "bots" | "probing" | "limits" | "audit"

// How each signal is described in the owner console. `group` decides which
// tile it feeds; `blurb` is the one-sentence explanation shown with it.
export const EVENT_INFO: Record<EventKind, { label: string; group: EventGroup; blurb: string }> = {
  LOGIN_FAILED: { label: "Wrong passwords", group: "signin", blurb: "Sign-in attempts with a password that did not match. A few are typos. Many for one account is password guessing." },
  LOGIN_LOCKED: { label: "Sign-in lockouts", group: "signin", blurb: "Sign-in attempts refused because the same connection or account had already failed too often." },
  TWO_FACTOR_FAILED: { label: "Wrong two-factor codes", group: "signin", blurb: "Second-step codes that did not match. Someone with a password but not the authenticator lands here." },
  TOKEN_REJECTED: { label: "Rejected tokens", group: "signin", blurb: "Requests carrying a sign-in token that no longer matches a live session. A few are normal after an update or a logout elsewhere. A burst is someone testing stolen or made-up tokens." },
  PROOF_FAILED: { label: "Failed signup puzzles", group: "bots", blurb: "Sign-ups whose proof-of-work answer was wrong. People solve this without noticing, so a failure is almost always a script." },
  HONEYPOT: { label: "Signup honeypot hits", group: "bots", blurb: "Sign-up forms that filled a field only an automated form filler can see." },
  SIGNUP_THROTTLED: { label: "Throttled sign-ups", group: "bots", blurb: "Account creation refused for coming too fast from one connection." },
  AI_CRAWLER_BLOCKED: { label: "AI crawlers refused", group: "bots", blurb: "Requests from crawlers that collect content for model training, which sprkl's terms do not allow." },
  SCANNER: { label: "Attack tools", group: "probing", blurb: "Requests identifying themselves as a known scanning or attack tool." },
  PATH_PROBE: { label: "File probes", group: "probing", blurb: "Requests for files and admin pages that sprkl has never had, such as WordPress login pages or environment files." },
  PRIVILEGE_PROBE: { label: "Owner console attempts", group: "probing", blurb: "Requests to owner-only or moderator-only endpoints from an account that is not allowed there." },
  SCRIPT_CLIENT: { label: "Scripted clients", group: "probing", blurb: "Failed requests from command-line tools and HTTP libraries rather than an app or a browser." },
  THROTTLED: { label: "Rate limits hit", group: "limits", blurb: "Requests refused for exceeding a limit on posting, commenting, following, reporting or requesting captions." },
  FORBIDDEN: { label: "Refused writes", group: "limits", blurb: "Actions refused for a suspended account, an account still confirming its age, or content that is not theirs." },
  ADMIN_ACTION: { label: "Owner actions", group: "audit", blurb: "Everything done from the owner console: roles, checkmarks, reset links, suspensions, settings, security actions." },
}

// ---------------------------------------------------------------------------
// Source networks
// ---------------------------------------------------------------------------

// Narrows an address to its network: the first three octets for IPv4, the
// first four groups for IPv6. Something that is not an address becomes
// "unknown" rather than an error, so recording never fails a request.
export function networkOf(ip: string | null | undefined): string {
  if (!ip) return "unknown"
  const clean = ip.replace(/^::ffff:/, "")
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(clean)) {
    const [a, b, c] = clean.split(".")
    return `${a}.${b}.${c}.0/24`
  }
  if (clean.includes(":")) {
    const [head, tail] = clean.split("::")
    const headGroups = head ? head.split(":") : []
    const tailGroups = tail ? tail.split(":") : []
    const full = [...headGroups, ...Array(Math.max(0, 8 - headGroups.length - tailGroups.length)).fill("0"), ...tailGroups]
    // /48 is the first three groups: a single ISP or organisation block.
    return `${full.slice(0, 3).join(":")}::/48`
  }
  return "unknown"
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

type Pending = { kind: EventKind; network: string; path: string; minute: Date; count: number }
const buffer = new Map<string, Pending>()
let store: PrismaClient | null = null
let flushing = false

export function attachEventStore(prisma: PrismaClient): void {
  store = prisma
  setInterval(() => { void flushEvents() }, 5_000).unref()
  // Docker sends SIGTERM on stop. Flush what is buffered before the process
  // goes away, bounded so a slow database cannot hold up a deploy.
  process.once("SIGTERM", () => {
    flushEvents().finally(() => process.exit(0))
    setTimeout(() => process.exit(0), 3000).unref()
  })
}

/** Count one signal. Never throws and never slows the request down. */
export function recordEvent(kind: EventKind, o: { ip?: string | null; path?: string } = {}): void {
  try {
    const path = (o.path ?? "general").slice(0, 80)
    const minute = new Date(Math.floor(Date.now() / 60_000) * 60_000)
    const key = `${kind}|${networkOf(o.ip)}|${path}|${minute.getTime()}`
    const existing = buffer.get(key)
    if (existing) existing.count += 1
    else if (buffer.size < MAX_BUFFER_KEYS) buffer.set(key, { kind, network: networkOf(o.ip), path, minute, count: 1 })
  } catch { /* recording must never break a request */ }
}

export async function flushEvents(): Promise<void> {
  if (!store || flushing || buffer.size === 0) return
  flushing = true
  const pending = [...buffer.values()]
  buffer.clear()
  try {
    for (let i = 0; i < pending.length; i += 40) {
      const chunk = pending.slice(i, i + 40)
      await Promise.allSettled(chunk.map((p) => store!.securityEvent.upsert({
        where: { kind_network_path_minute: { kind: p.kind, network: p.network, path: p.path, minute: p.minute } },
        create: { kind: p.kind, network: p.network, path: p.path, minute: p.minute, count: p.count },
        update: { count: { increment: p.count } },
      })))
    }
  } catch (err) {
    console.error("[security] could not save activity:", err instanceof Error ? err.message : err)
  } finally {
    flushing = false
  }
}

// Owner-console actions are an audit trail, so they carry a readable label
// of what was done rather than a route name.
export function recordAdmin(req: Request, action: string): void {
  recordEvent("ADMIN_ACTION", { ip: req.ip, path: action.slice(0, 80) })
}

// ---------------------------------------------------------------------------
// Reading requests
// ---------------------------------------------------------------------------

// Model training crawlers. A user agent is trivially spoofable, so refusing
// them is a stated policy rather than a wall: robots.txt and the terms say
// the same thing, and media access still needs a live session. index.ts uses
// this same pattern so the refusal and the record always agree.
export const AI_TRAINING_AGENT = /(gptbot|chatgpt-user|oai-searchbot|claudebot|anthropic-ai|claude-web|ccbot|google-extended|perplexitybot|bytespider|amazonbot|applebot-extended|meta-externalagent|facebookbot|diffbot|cohere-ai|ai2bot|imagesiftbot|omgilibot|timpibot|youbot)/i

const ATTACK_TOOLS: Array<[RegExp, string]> = [
  [/sqlmap/i, "sqlmap"], [/nikto/i, "nikto"], [/nuclei/i, "nuclei"], [/masscan/i, "masscan"], [/zgrab/i, "zgrab"],
  [/\bnmap\b/i, "nmap"], [/dirbuster|dirb\b|gobuster/i, "dirbuster"], [/wfuzz|ffuf/i, "fuzzer"],
  [/acunetix|netsparker/i, "acunetix"], [/burp/i, "burp"], [/metasploit/i, "metasploit"], [/hydra/i, "hydra"],
  [/wpscan/i, "wpscan"], [/arachni|skipfish|w3af/i, "web scanner"], [/openvas|greenbone/i, "openvas"], [/\bzap\b/i, "zap"],
]
const SCRIPT_CLIENTS = /(python-requests|python-urllib|aiohttp|curl\/|wget|go-http-client|java\/|libwww-perl|okhttp|apache-httpclient|scrapy|node-fetch|httpx)/i
const PROBES: Array<[RegExp, string]> = [
  [/^\/(?:api\/)?\.env/i, "environment file"],
  [/\.git(\/|$)|\.hg(\/|$)|\.svn(\/|$)/i, "source control files"],
  [/wp-(?:login|admin|content|includes)|xmlrpc\.php|wordpress/i, "WordPress"],
  [/phpmyadmin|adminer|\/pma\//i, "database tools"],
  [/\.aws\/|\.ssh\/|id_rsa|\.npmrc|credentials/i, "cloud key files"],
  [/vendor\/phpunit|cgi-bin\/|php\.ini|\.config\.php|eval-stdin/i, "PHP"],
  [/actuator|\/solr|jenkins|kibana|elasticsearch|\/_search|portainer/i, "admin panels"],
  [/\.ds_store|\.bak$|\.sql$|\.dump$|backup/i, "backup files"],
]

// The matched route's pattern ("/pulses/:id"), or a trimmed path for
// requests that matched nothing. Both come from a bounded set in practice.
function routeLabel(req: Request): string {
  const route = (req as Request & { route?: { path?: string | string[] } }).route?.path
  if (typeof route === "string") return `${req.method} ${route}`.slice(0, 80)
  if (Array.isArray(route)) return `${req.method} ${route[0]}`.slice(0, 80)
  return req.path.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{9,}/gi, ":id").replace(/\d+/g, ":n").slice(0, 80)
}

function classify(req: Request, res: Response): void {
  const status = res.statusCode
  const path = req.path
  const ua = String(req.headers["user-agent"] ?? "")
  const ip = req.ip
  const hasToken = typeof req.headers.authorization === "string" && req.headers.authorization.length > 0

  if (AI_TRAINING_AGENT.test(ua)) return recordEvent("AI_CRAWLER_BLOCKED", { ip, path: "AI training crawler" })
  for (const [re, name] of ATTACK_TOOLS) if (re.test(ua)) return recordEvent("SCANNER", { ip, path: name })

  if (status === 404) {
    for (const [re, label] of PROBES) if (re.test(path)) return recordEvent("PATH_PROBE", { ip, path: label })
    if (SCRIPT_CLIENTS.test(ua)) return recordEvent("SCRIPT_CLIENT", { ip, path: "missing route" })
    return
  }
  if (SCRIPT_CLIENTS.test(ua) && status >= 400) {
    return recordEvent("SCRIPT_CLIENT", { ip, path: routeLabel(req) })
  }

  if (path === "/auth/login" || path === "/api/auth/login") {
    if (status === 401) return recordEvent("LOGIN_FAILED", { ip, path: "Sign in" })
    if (status === 429) return recordEvent("LOGIN_LOCKED", { ip, path: "Sign in" })
  }
  if ((path === "/auth/2fa/verify" || path === "/api/auth/2fa/verify") && status === 401) {
    return recordEvent("TWO_FACTOR_FAILED", { ip, path: "Two-factor code" })
  }
  if ((path === "/auth/signup" || path === "/auth/challenge" || path === "/api/auth/signup" || path === "/api/auth/challenge") && status === 429) {
    return recordEvent("SIGNUP_THROTTLED", { ip, path: "Sign up" })
  }
  if (status === 403 && (path.startsWith("/admin") || path.startsWith("/api/admin"))) {
    return recordEvent("PRIVILEGE_PROBE", { ip, path: "Owner console" })
  }
  if (status === 403 && (path.startsWith("/moderation") || path.startsWith("/api/moderation"))) {
    return recordEvent("PRIVILEGE_PROBE", { ip, path: "Moderation" })
  }
  if (status === 401 && hasToken) return recordEvent("TOKEN_REJECTED", { ip, path: routeLabel(req) })
  if (status === 429) return recordEvent("THROTTLED", { ip, path: routeLabel(req) })
  if (status === 403) return recordEvent("FORBIDDEN", { ip, path: routeLabel(req) })
}

/** Register before every route. Reads the outcome after the response is sent. */
export function securityObserver(req: Request, res: Response, next: NextFunction): void {
  res.on("finish", () => { try { classify(req, res) } catch { /* never break a response */ } })
  next()
}

// ---------------------------------------------------------------------------
// Posture checks
// ---------------------------------------------------------------------------

export type Posture = { id: string; status: "pass" | "warn" | "fail" | "info"; title: string; detail: string; fix: string | null }

let hstsCheck: { at: number; ok: boolean | null; detail: string } | null = null

// Asks the public site for its own headers, the same way a browser would.
// Cached because the console can be opened repeatedly.
async function publicHeaders(): Promise<{ at: number; ok: boolean | null; detail: string }> {
  if (hstsCheck && Date.now() - hstsCheck.at < 10 * 60_000) return hstsCheck
  try {
    const res = await fetch(PUBLIC_BASE_URL, { method: "HEAD", signal: AbortSignal.timeout(8_000), redirect: "manual" })
    const hsts = res.headers.get("strict-transport-security")
    const type = res.headers.get("content-type") ?? ""
    const result = {
      at: Date.now(),
      ok: hsts ? /max-age=\d{5,}/i.test(hsts) : null,
      detail: hsts ? `Strict-Transport-Security is sent: ${hsts.slice(0, 120)}` : `The public site answered ${res.status} without a Strict-Transport-Security header.`,
    }
    if (!type.includes("text/html") && !hsts) result.ok = null
    hstsCheck = result
    return result
  } catch (err) {
    hstsCheck = { at: Date.now(), ok: null, detail: `The server could not check its own public address (${err instanceof Error ? err.message : "network error"}).` }
    return hstsCheck
  }
}

function ageModeLabel(): string {
  const mode = String(process.env.AGE_ASSURANCE ?? "declaration")
  const provider = String(process.env.AGE_PROVIDER ?? "")
  if (provider === "dev" && process.env.NODE_ENV === "production") return "dev provider in production"
  if (provider === "dev" && process.env.AGE_ASSURANCE_ALLOW_DEV === "1") return "dev provider allowed"
  return mode
}

export async function computePosture(prisma: PrismaClient): Promise<Posture[]> {
  const posture: Posture[] = []

  const mailTlsOff = process.env.SMTP_TLS_REJECT_UNAUTHORIZED === "false"
  posture.push({
    id: "mail_tls",
    status: mailTlsOff ? "warn" : "pass",
    title: "Mail connection checks the mail server's certificate",
    detail: mailTlsOff
      ? "It does not right now. The password reset link is sent through a connection that accepts any certificate, so someone between sprkl and the mail server could read it."
      : "Password reset and verification mail is only sent through a connection whose certificate is trusted.",
    fix: mailTlsOff ? "Ask the mail host for a trusted certificate on the submission port, then set SMTP_TLS_REJECT_UNAUTHORIZED=true and restart the API." : null,
  })

  posture.push({
    id: "unsubscribe_secret",
    status: process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.SMTP_PASS ? "pass" : "warn",
    title: "Email links are signed with a private secret",
    detail: process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.SMTP_PASS
      ? "Unsubscribe links carry a signature only this server can produce."
      : "No secret is configured, so unsubscribe links fall back to a public default and can be forged.",
    fix: !process.env.EMAIL_UNSUBSCRIBE_SECRET && !process.env.SMTP_PASS ? "Set EMAIL_UNSUBSCRIBE_SECRET to a long random value and restart the API." : null,
  })

  const ageLabel = ageModeLabel()
  const ageDev = ageLabel.startsWith("dev")
  posture.push({
    id: "age_provider",
    status: ageDev ? "fail" : ageLabel === "au" ? "pass" : "info",
    title: "Age assurance is set up for this server",
    detail: ageDev
      ? "The development age provider is allowed on a public server. It accepts anything. Switch it off before anyone outside the team signs up."
      : ageLabel === "au"
        ? "Australian sign-ups in the 18 to 24 band are asked to confirm their age with a real provider."
        : "Age is self-declared on this server (declaration mode). Nobody is asked for more, and no identity documents are ever stored.",
    fix: ageDev ? "Remove AGE_PROVIDER=dev and AGE_ASSURANCE_ALLOW_DEV, then restart the API." : null,
  })

  const staff = await prisma.user.findMany({ where: { role: { in: ["ADMIN", "MODERATOR"] } }, select: { username: true, role: true, totpEnabled: true } })
  const unprotected = staff.filter((u) => !u.totpEnabled)
  posture.push({
    id: "staff_2fa",
    status: staff.length === 0 ? "warn" : unprotected.length === 0 ? "pass" : "fail",
    title: "Every owner and moderator account has two-factor authentication",
    detail: staff.length === 0
      ? "There is no owner or moderator account on this server."
      : unprotected.length === 0
        ? `All ${staff.length} staff account${staff.length === 1 ? "" : "s"} require a code from an authenticator app.`
        : `${unprotected.length} of ${staff.length} staff account${staff.length === 1 ? "" : "s"} can be opened with a password alone.`,
    fix: unprotected.length ? `Turn on two-factor authentication for: ${unprotected.map((u) => `@${u.username}`).join(", ")}.` : null,
  })

  posture.push({
    id: "password_hashing",
    status: "pass",
    title: "Passwords are hashed with bcrypt",
    detail: "Passwords are never stored or logged in plain text. Each one is hashed with a per-password salt before it is saved.",
    fix: null,
  })

  const hsts = await publicHeaders()
  posture.push({
    id: "hsts",
    status: hsts.ok === null ? "info" : hsts.ok ? "pass" : "warn",
    title: "Browsers are told to use HTTPS only",
    detail: hsts.detail,
    fix: hsts.ok === false ? "Add a Strict-Transport-Security header to the public site in Caddy." : null,
  })

  const turnShared = !process.env.TURN_URL
  posture.push({
    id: "turn_relay",
    status: turnShared ? "info" : "pass",
    title: "Call relay is under sprkl's control",
    detail: turnShared
      ? "Calls fall back to a public TURN relay with shared, published credentials. Call media is still encrypted end to end between the devices on a call, but relay capacity is not guaranteed and the relay operator can see connection metadata."
      : "Calls use a TURN relay with sprkl's own credentials.",
    fix: turnShared ? "Set TURN_URL, TURN_USERNAME and TURN_CREDENTIAL to a relay you control." : null,
  })

  posture.push({
    id: "alerts",
    status: isMailConfigured() ? "pass" : "info",
    title: "Security email alerts can be delivered",
    detail: isMailConfigured()
      ? (process.env.SECURITY_ALERTS === "off" ? "Mail is configured, but security alerts are switched off with SECURITY_ALERTS=off." : "New high-severity findings are emailed to the owner as soon as a scan finds them.")
      : "Mail is not configured on this server, so findings are only shown here in the console.",
    fix: null,
  })

  posture.push({
    id: "fix_delivery",
    status: githubConnected() ? "pass" : "info",
    title: "Fixes can be delivered as pull requests",
    detail: githubConnected()
      ? "Drop-in fixes are opened as pull requests on the project's repository, ready to review."
      : "Drop-in fixes are prepared as a lockfile to download. Connect a GitHub token (SECURITY_GITHUB_TOKEN and SECURITY_GITHUB_REPO) to have them opened as pull requests instead.",
    fix: null,
  })

  return posture
}

// ---------------------------------------------------------------------------
// Activity summaries
// ---------------------------------------------------------------------------

export async function threatSummary(prisma: PrismaClient, hours = 24) {
  const since = new Date(Date.now() - hours * HOUR)
  const since7d = new Date(Date.now() - 7 * DAY - HOUR)

  const [totalsRaw, dailyRaw, topRaw, adminActions] = await Promise.all([
    prisma.securityEvent.groupBy({ by: ["kind"], where: { minute: { gte: since } }, _sum: { count: true } }),
    prisma.$queryRaw<Array<{ kind: string; day: Date; count: bigint }>>(Prisma.sql`
      SELECT "kind", date_trunc('day', "minute") AS day, sum("count")::bigint AS count
      FROM "SecurityEvent"
      WHERE "kind" <> 'ADMIN_ACTION' AND "minute" >= ${since7d}
      GROUP BY 1, 2 ORDER BY 2
    `),
    prisma.$queryRaw<Array<{ network: string; total: bigint; kinds: string[] }>>(Prisma.sql`
      SELECT "network", sum("count")::bigint AS total, array_agg(DISTINCT "kind") AS kinds
      FROM "SecurityEvent"
      WHERE "minute" >= ${since} AND "network" <> 'unknown' AND "kind" NOT IN ('ADMIN_ACTION', 'TOKEN_REJECTED', 'FORBIDDEN')
      GROUP BY 1 ORDER BY 2 DESC LIMIT 6
    `),
    prisma.securityEvent.findMany({ where: { kind: "ADMIN_ACTION", minute: { gte: since } }, orderBy: { minute: "desc" }, take: 20 }),
  ])

  const totals: Record<string, number> = {}
  for (const row of totalsRaw) totals[row.kind] = Number(row._sum.count ?? 0)

  // One line per signal group per day, so the activity chart stays readable
  // even when several kinds of noise arrive together.
  const series: Record<string, Array<{ day: string; count: number }>> = {}
  for (const row of dailyRaw) {
    const day = new Date(row.day).toISOString().slice(0, 10)
    const group = (EVENT_INFO[row.kind as EventKind] ?? { group: "limits" }).group
    if (!series[group]) series[group] = []
    const existing = series[group].find((d) => d.day === day)
    if (existing) existing.count += Number(row.count)
    else series[group].push({ day, count: Number(row.count) })
  }
  for (const list of Object.values(series)) list.sort((a, b) => a.day.localeCompare(b.day))

  return {
    hours,
    totals,
    series,
    topNetworks: topRaw.map((r) => ({ network: r.network, count: Number(r.total), kinds: r.kinds })),
    adminActions: adminActions.map((a) => ({ path: a.path, count: a.count, minute: a.minute.toISOString() })),
    signals: EVENT_INFO,
  }
}

// ---------------------------------------------------------------------------
// Admin routes
// ---------------------------------------------------------------------------

const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, UNKNOWN: 4 }
const LAYER_RANK: Record<Layer, number> = { SERVER: 0, OS: 1, NATIVE: 2, WEB: 3, BUILD: 4 }

function findingShape(f: {
  id: string; source: string; package: string; version: string; vulnId: string; cveId: string | null; summary: string;
  severity: string; cvssScore: number | null; exploited: string; layer: string; category: string; impact: string;
  fixVersion: string | null; fixKind: string; firstSeenAt: Date; publishedAt: Date | null; resolvedAt: Date | null;
}) {
  return {
    id: f.id, source: f.source, package: f.package, version: f.version, vulnId: f.vulnId, cveId: f.cveId,
    summary: f.summary, severity: f.severity as Severity, cvssScore: f.cvssScore, exploited: f.exploited as Exploited,
    layer: f.layer as Layer, category: f.category, impact: f.impact, fixVersion: f.fixVersion, fixKind: f.fixKind,
    firstSeenAt: f.firstSeenAt.toISOString(), publishedAt: f.publishedAt?.toISOString() ?? null, resolvedAt: f.resolvedAt?.toISOString() ?? null,
    advisoryUrl: f.cveId ? `https://www.cve.org/CVERecord?id=${f.cveId}` : f.vulnId.startsWith("GHSA-") ? `https://github.com/advisories/${f.vulnId}` : `https://osv.dev/vulnerability/${f.vulnId}`,
  }
}

export async function securitySummary(prisma: PrismaClient, adminId: string) {
  const scan = await prisma.securityScan.findFirst({ orderBy: { startedAt: "desc" } })
  const running = scan?.status === "RUNNING" && Date.now() - scan.startedAt.getTime() < 10 * 60 * 1000
  const lastDone = scan?.status === "DONE" ? scan : await prisma.securityScan.findFirst({ where: { status: "DONE" }, orderBy: { startedAt: "desc" } })
  const rows = await prisma.securityFinding.findMany({ where: { resolvedAt: null }, orderBy: { lastSeenAt: "desc" }, take: 600 })
  const open = rows.filter((f) => !f.dismissedAt)
  const dismissed = rows.filter((f) => f.dismissedAt)
  open.sort((a, b) => (SEVERITY_RANK[a.severity as Severity] - SEVERITY_RANK[b.severity as Severity]) || (LAYER_RANK[a.layer as Layer] - LAYER_RANK[b.layer as Layer]) || a.package.localeCompare(b.package))
  const fixedRecently = await prisma.securityFinding.findMany({ where: { resolvedAt: { gte: new Date(Date.now() - 30 * DAY) } }, orderBy: { resolvedAt: "desc" }, take: 8 })
  const [threats, posture, me] = await Promise.all([
    threatSummary(prisma),
    computePosture(prisma),
    prisma.session.groupBy({ by: ["ipAddress"], where: { userId: adminId, expiresAt: { gt: new Date() } } }).then((rows) => rows.length),
  ])
  const integrity = checkCodeIntegrity()
  const hygiene: Hygiene | null = (lastDone?.hygiene as unknown as Hygiene | null) ?? null
  return {
    scan: lastDone ? {
      id: lastDone.id, trigger: lastDone.trigger, startedAt: lastDone.startedAt.toISOString(), finishedAt: lastDone.finishedAt?.toISOString() ?? null,
      npmPackages: lastDone.npmPackages, osPackages: lastDone.osPackages, cvesChecked: lastDone.cvesChecked,
      counts: lastDone.counts, notes: lastDone.notes, integrity: lastDone.integrity, hygiene: lastDone.hygiene,
    } : null,
    running,
    nextScanAt: lastDone?.finishedAt ? new Date(lastDone.finishedAt.getTime() + SCAN_HOURS * HOUR).toISOString() : null,
    scanHours: SCAN_HOURS,
    findings: open.slice(0, 200).map(findingShape),
    findingTotal: open.length,
    dismissed: dismissed.map(findingShape),
    fixedRecently: fixedRecently.map(findingShape),
    threats,
    posture,
    integrityNow: integrity,
    account: { activeNetworks: me },
    config: { githubConnected: githubConnected(), mailConfigured: isMailConfigured(), osName: osReleaseName(), layerLabels: LAYER_LABEL },
  }
}

function osReleaseName(): string {
  try {
    return /^PRETTY_NAME=(.+)$/m.exec(fs.readFileSync("/etc/os-release", "utf8"))?.[1]?.replace(/"/g, "") ?? "unknown"
  } catch { return "not a Linux image" }
}

export function registerSecurityRoutes(app: Express, prisma: PrismaClient, requireAuth: RequestHandler, requireAdmin: RequestHandler): void {
  app.get("/admin/security", requireAuth, requireAdmin, async (req: Request, res: Response) => {
    try { res.json(await securitySummary(prisma, req.user!.id)) } catch (err) {
      console.error("[security] summary failed", err)
      res.status(500).json({ error: "The security centre could not be read" })
    }
  })

  app.post("/admin/security/scan", requireAuth, requireAdmin, (req: Request, res: Response) => {
    const limit = take(`security-scan:${req.user!.id}`, 2, 10 * 60_000)
    if (!limit.ok) return res.status(429).json({ error: "A scan was started a moment ago. Give it a minute.", retryAfter: limit.retryAfter })
    recordAdmin(req, "Started a security scan")
    void runScan(prisma, "manual")
      .catch((err) => console.error("[security] manual scan failed:", err instanceof Error ? err.message : err))
    res.status(202).json({ started: true })
  })

  app.post("/admin/security/findings/:id/dismiss", requireAuth, requireAdmin, async (req: Request, res: Response) => {
    const finding = await prisma.securityFinding.findUnique({ where: { id: req.params.id }, select: { id: true, package: true } })
    if (!finding || finding.id !== req.params.id) return res.status(404).json({ error: "Finding not found" })
    await prisma.securityFinding.update({ where: { id: finding.id }, data: { dismissedAt: new Date() } })
    recordAdmin(req, `Dismissed a security finding (${finding.package})`)
    res.json({ ok: true })
  })

  app.post("/admin/security/findings/:id/restore", requireAuth, requireAdmin, async (req: Request, res: Response) => {
    const finding = await prisma.securityFinding.findUnique({ where: { id: req.params.id }, select: { id: true, package: true } })
    if (!finding) return res.status(404).json({ error: "Finding not found" })
    await prisma.securityFinding.update({ where: { id: finding.id }, data: { dismissedAt: null } })
    recordAdmin(req, `Restored a security finding (${finding.package})`)
    res.json({ ok: true })
  })

  app.post("/admin/security/fix", requireAuth, requireAdmin, async (req: Request, res: Response) => {
    const packages = Array.isArray(req.body?.packages) ? req.body.packages.filter((p: unknown): p is string => typeof p === "string" && /^@?[a-z0-9@/._-]{1,80}$/.test(p)).slice(0, 20) : []
    try {
      const result = await prepareFix(prisma, { packages, requestedBy: req.user!.id })
      recordAdmin(req, `Prepared a security fix (${result.changes.map((c) => c.name).join(", ")})`)
      res.json(result)
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "The fix could not be prepared" })
    }
  })

  app.get("/admin/security/fixes/:id/lockfile", requireAuth, requireAdmin, async (req: Request, res: Response) => {
    const fix = await prisma.securityFix.findUnique({ where: { id: req.params.id }, select: { lockfile: true } })
    if (!fix) return res.status(404).json({ error: "Fix not found" })
    res.setHeader("Content-Type", "text/plain; charset=utf-8")
    res.setHeader("Content-Disposition", 'attachment; filename="package-lock.json"')
    res.send(fix.lockfile)
  })

  app.get("/admin/security/history", requireAuth, requireAdmin, async (_req: Request, res: Response) => {
    const scans = await prisma.securityScan.findMany({ orderBy: { startedAt: "desc" }, take: 20, select: { id: true, trigger: true, status: true, startedAt: true, finishedAt: true, npmPackages: true, osPackages: true, counts: true, error: true } })
    res.json({ scans: scans.map((s) => ({ ...s, startedAt: s.startedAt.toISOString(), finishedAt: s.finishedAt?.toISOString() ?? null })) })
  })

  app.get("/admin/security/events.csv", requireAuth, requireAdmin, async (req: Request, res: Response) => {
    const hours = Math.min(24 * EVENT_RETENTION_DAYS, Math.max(1, Number(req.query.hours) || 24 * 30))
    const rows = await prisma.securityEvent.findMany({ where: { minute: { gte: new Date(Date.now() - hours * HOUR) } }, orderBy: { minute: "desc" }, take: 20_000 })
    const cell = (v: string) => `"${v.replace(/"/g, "\"\"")}"`
    const lines = ["minute,signal,network,label,count", ...rows.map((r) => [r.minute.toISOString(), r.kind, r.network, cell(r.path), r.count].join(","))]
    res.setHeader("Content-Type", "text/csv; charset=utf-8")
    res.setHeader("Content-Disposition", `attachment; filename="sprkl-security-activity.csv"`)
    res.send(lines.join("\n"))
  })
}

// ---------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------

let tickRunning = false

async function tick(prisma: PrismaClient, trigger: "boot" | "scheduled"): Promise<void> {
  if (tickRunning) return
  tickRunning = true
  try {
    const last = await prisma.securityScan.findFirst({ where: { status: { in: ["DONE", "FAILED"] } }, orderBy: { startedAt: "desc" } })
    const due = !last || Date.now() - last.startedAt.getTime() >= SCAN_HOURS * HOUR
    if (due) {
      try { await runScan(prisma, trigger) } catch (err) {
        if (!(err instanceof ScanBusyError)) console.error("[security] scheduled scan failed:", err instanceof Error ? err.message : err)
      }
    }
    await prisma.securityEvent.deleteMany({ where: { minute: { lt: new Date(Date.now() - EVENT_RETENTION_DAYS * DAY) } } })
    await prisma.securityScan.deleteMany({ where: { startedAt: { lt: new Date(Date.now() - SCAN_RETENTION_DAYS * DAY) } } })
    await prisma.securityFix.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - FIX_RETENTION_DAYS * DAY) } } })
  } finally {
    tickRunning = false
  }
}

export function startSecurityCentre(prisma: PrismaClient): void {
  // Fingerprint the API's own source now; each scan compares against it.
  captureCodeBaseline()
  attachEventStore(prisma)
  // Give the server a moment to settle before the first scan of a new build.
  setTimeout(() => { void tick(prisma, "boot") }, 20_000).unref()
  setInterval(() => { void tick(prisma, "scheduled") }, HOUR).unref()
}
