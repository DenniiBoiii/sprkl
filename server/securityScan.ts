// Security centre: the scanner.
//
// The API keeps a bill of materials for the software it is actually running
// and checks every entry against the published vulnerability databases:
//
//   npm      every package in package-lock.json (the file the image was
//            installed from, so it is what is loaded right now)
//   debian   every system package in the API image (dpkg-query)
//
// Matches come from OSV, which carries the advisory plus any CVE identifiers
// attached to it. Each CVE is then read from the CVE Program's own record
// service (the one cve.org uses) for its description, score, publication
// date and CISA's known-exploitation status.
//
// What this does not do: patch the live server on its own. It explains each
// finding in sprkl's terms and prepares a fix that a person still reviews
// before the normal build, smoke test and deploy.
//
// Configuration:
//   SECURITY_SCAN_HOURS    hours between scheduled scans (default 6, 1 to 72)
//   SECURITY_ALERTS        "off" stops the email for new high-severity findings
//   SECURITY_GITHUB_TOKEN  fine-grained token, Contents + Pull requests write
//   SECURITY_GITHUB_REPO   owner/name used for fix pull requests

import { spawn } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import fsp from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Prisma } from "@prisma/client"
import type { PrismaClient } from "@prisma/client"
import { MEDIA_DIR } from "./media"
import { isMailConfigured, notifyAdmin } from "./mailer"

const ROOT = path.resolve(new URL("..", import.meta.url).pathname)
const OSV_API = "https://api.osv.dev/v1"
const CVE_API = "https://cveawg.mitre.org/api/cve"
const REQUEST_TIMEOUT_MS = 25_000
const CVE_FRESH_MS = 7 * 24 * 60 * 60 * 1000
const MAX_CVE_LOOKUPS_PER_SCAN = 80

export const SCAN_HOURS = (() => {
  const raw = Number(process.env.SECURITY_SCAN_HOURS ?? 6)
  return Number.isFinite(raw) && raw >= 1 && raw <= 72 ? raw : 6
})()

export type Layer = "SERVER" | "OS" | "NATIVE" | "WEB" | "BUILD"
export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN"
export type Exploited = "active" | "none" | "unknown"

export class ScanBusyError extends Error {}

type BillEntry = { name: string; version: string; dev?: boolean }
type OsvVuln = {
  id: string
  aliases?: string[]
  summary?: string
  details?: string
  published?: string
  severity?: Array<{ type: string; score: string }>
  database_specific?: { severity?: string; cwe_ids?: string[] }
  affected?: Array<{
    package?: { name?: string; ecosystem?: string }
    ranges?: Array<{ type?: string; events?: Array<Record<string, string>> }>
  }>
}

// ---------------------------------------------------------------------------
// Small version helpers. npm versions are semver; Debian versions follow
// dpkg's rules (epoch, upstream, revision). Both are compared well enough to
// answer one question: does the installed version fall before a fixed one.
// ---------------------------------------------------------------------------

type SemVer = { major: number; minor: number; patch: number; pre: string[] }

function parseSemver(v: string): SemVer | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim())
  if (!m) return null
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split(".") : [] }
}

function cmpSemver(a: string, b: string): number | null {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return null
  for (const key of ["major", "minor", "patch"] as const) {
    if (pa[key] !== pb[key]) return pa[key] < pb[key] ? -1 : 1
  }
  // A prerelease sorts before the release it leads up to.
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0
  if (pa.pre.length === 0) return 1
  if (pb.pre.length === 0) return -1
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const x = pa.pre[i]
    const y = pb.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xn = /^\d+$/.test(x)
    const yn = /^\d+$/.test(y)
    if (xn && yn) { if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1 }
    else if (xn !== yn) return xn ? -1 : 1
    else if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

// Debian: [epoch:]upstream[-revision]. Each part alternates between
// non-digit and digit runs. Letters compare by ASCII, "~" sorts before
// everything (Debian's marker for a pre-release), digits compare by value.
function cmpDebian(a: string, b: string): number {
  const split = (v: string) => {
    let epoch = 0
    let rest = v
    const e = /^(\d+):(.*)$/.exec(rest)
    if (e) { epoch = Number(e[1]); rest = e[2] }
    const dash = rest.lastIndexOf("-")
    return { epoch, upstream: dash > 0 ? rest.slice(0, dash) : rest, revision: dash > 0 ? rest.slice(dash + 1) : "" }
  }
  const order = (ch: string) => (ch === "~" ? -1 : /[A-Za-z]/.test(ch) ? ch.charCodeAt(0) : ch.charCodeAt(0) + 256)
  const cmpFragment = (x: string, y: string): number => {
    let i = 0
    let j = 0
    while (i < x.length || j < y.length) {
      while ((i < x.length && !/[0-9]/.test(x[i])) || (j < y.length && !/[0-9]/.test(y[j]))) {
        const ac = i < x.length ? order(x[i]) : 0
        const bc = j < y.length ? order(y[j]) : 0
        if (ac !== bc) return ac < bc ? -1 : 1
        i++; j++
      }
      let xi = i
      let yj = j
      while (xi < x.length && /[0-9]/.test(x[xi])) xi++
      while (yj < y.length && /[0-9]/.test(y[yj])) yj++
      const xn = Number(x.slice(i, xi) || "0")
      const yn = Number(y.slice(j, yj) || "0")
      if (xn !== yn) return xn < yn ? -1 : 1
      i = xi; j = yj
    }
    return 0
  }
  const pa = split(a)
  const pb = split(b)
  if (pa.epoch !== pb.epoch) return pa.epoch < pb.epoch ? -1 : 1
  const up = cmpFragment(pa.upstream, pb.upstream)
  return up || cmpFragment(pa.revision, pb.revision)
}

function compareVersions(installed: string, other: string, ecosystem: string): number | null {
  if (ecosystem.startsWith("Debian") || ecosystem.startsWith("Ubuntu")) return cmpDebian(installed, other)
  return cmpSemver(installed, other)
}

// ---------------------------------------------------------------------------
// Bill of materials
// ---------------------------------------------------------------------------

type NpmBill = { entries: BillEntry[]; direct: Set<string>; parents: Map<string, Set<string>> }

function readNpmBill(): NpmBill {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8")) as {
    packages?: Record<string, { version?: string; dev?: boolean; link?: boolean; dependencies?: Record<string, string> }>
  }
  const entries: BillEntry[] = []
  const parents = new Map<string, Set<string>>()
  for (const [lockPath, info] of Object.entries(lock.packages ?? {})) {
    if (!lockPath || info.link || !info.version) continue
    const name = lockPath.slice(lockPath.lastIndexOf("node_modules/") + "node_modules/".length)
    entries.push({ name, version: info.version, dev: info.dev === true })
    for (const dep of Object.keys(info.dependencies ?? {})) {
      if (!parents.has(dep)) parents.set(dep, new Set())
      parents.get(dep)!.add(name)
    }
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { dependencies?: Record<string, string> }
  return { entries, direct: new Set(Object.keys(pkg.dependencies ?? {})), parents }
}

// Package names imported by the API's own source. Anything imported here runs
// in the process that holds the database credentials and every session.
function readServerImports(): Set<string> {
  const names = new Set<string>()
  const dir = path.join(ROOT, "server")
  const re = /(?:from\s+|import\s*\(\s*)["']([^"']+?)["']/g
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".ts")) continue
    for (const m of fs.readFileSync(path.join(dir, file), "utf8").matchAll(re)) {
      const spec = m[1]
      if (spec.startsWith(".") || spec.startsWith("node:")) continue
      names.add(spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0])
    }
  }
  return names
}

// Only used to pick the most exposed parent when walking the dependency
// tree; system packages never appear there, but the type stays complete.
const LAYER_WEIGHT: Record<Layer, number> = { BUILD: 1, WEB: 2, NATIVE: 3, SERVER: 4, OS: 4 }

// Where does this package run? The lockfile already marks packages that are
// only reachable through devDependencies (dev: true). For the rest, walk up
// to the direct dependency that pulls them in and take the most exposed
// layer among those roots.
function classifyLayer(name: string, bill: NpmBill, serverImports: Set<string>, memo = new Map<string, Layer>()): Layer {
  const cached = memo.get(name)
  if (cached) return cached
  memo.set(name, "BUILD") // cycle guard
  let layer: Layer = "BUILD"
  const entry = bill.entries.find((e) => e.name === name)
  if (!entry?.dev) {
    if (bill.direct.has(name)) {
      layer = serverImports.has(name) ? "SERVER"
        : name === "@capacitor/cli" ? "BUILD"
        : name.startsWith("@capacitor/") ? "NATIVE"
        : "WEB"
    } else {
      let best: Layer = "BUILD"
      for (const parent of bill.parents.get(name) ?? []) {
        if (parent === name) continue
        const candidate = classifyLayer(parent, bill, serverImports, memo)
        if (LAYER_WEIGHT[candidate] > LAYER_WEIGHT[best]) best = candidate
      }
      layer = best
    }
  }
  memo.set(name, layer)
  return layer
}

function readOsEcosystem(): string | null {
  try {
    const release = fs.readFileSync("/etc/os-release", "utf8")
    const id = /^ID=(.+)$/m.exec(release)?.[1]?.replace(/"/g, "")
    const versionId = /^VERSION_ID=(.+)$/m.exec(release)?.[1]?.replace(/"/g, "")
    if (id === "debian" && versionId) return `Debian:${versionId}`
    if (id === "ubuntu" && versionId) return `Ubuntu:${versionId}`
  } catch { /* not a Debian-based image */ }
  return null
}

function listOsPackages(): Promise<BillEntry[]> {
  return new Promise((resolve, reject) => {
    const child = spawn("dpkg-query", ["-W", "-f=${Package}\t${Version}\n"], { timeout: 20_000 })
    let out = ""
    let err = ""
    child.stdout.on("data", (d) => { out += d })
    child.stderr.on("data", (d) => { err += d })
    child.on("error", reject)
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(err.trim() || `dpkg-query exited ${code}`))
      resolve(out.split("\n").map((line) => line.split("\t")).filter(([n, v]) => n && v).map(([name, version]) => ({ name, version })))
    })
  })
}

// ---------------------------------------------------------------------------
// Vulnerability databases
// ---------------------------------------------------------------------------

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { Accept: "application/json", ...init.headers } })
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
  return res.json() as Promise<T>
}

type OsvQuery = { package: { name: string; ecosystem: string }; version: string }

async function osvBatch(queries: OsvQuery[]): Promise<string[][]> {
  const results: string[][] = []
  for (let i = 0; i < queries.length; i += 500) {
    const data = await fetchJson<{ results: Array<{ vulns?: Array<{ id: string }> }> }>(`${OSV_API}/querybatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries: queries.slice(i, i + 500) }),
    })
    for (const r of data.results ?? []) results.push((r.vulns ?? []).map((v) => v.id))
  }
  return results
}

const VULN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:._-]{2,80}$/

async function osvVuln(id: string, cache: Map<string, OsvVuln | null>): Promise<OsvVuln | null> {
  if (cache.has(id)) return cache.get(id) ?? null
  if (!VULN_ID_PATTERN.test(id)) { cache.set(id, null); return null }
  try {
    const vuln = await fetchJson<OsvVuln>(`${OSV_API}/vulns/${encodeURIComponent(id)}`)
    cache.set(id, vuln)
    return vuln
  } catch {
    cache.set(id, null)
    return null
  }
}

// The fixed versions that sit at the end of the range the installed version
// belongs to. Ranges for other branches of the same package are ignored.
function fixedVersions(vuln: OsvVuln, name: string, ecosystem: string, installed: string): string[] {
  const fixed: string[] = []
  for (const affected of vuln.affected ?? []) {
    if (affected.package?.name && affected.package.name !== name) continue
    if (affected.package?.ecosystem && affected.package.ecosystem !== ecosystem) continue
    for (const range of affected.ranges ?? []) {
      if (range.type && range.type !== "SEMVER" && range.type !== "ECOSYSTEM") continue
      let introduced = "0"
      for (const event of range.events ?? []) {
        if (event.introduced !== undefined) { introduced = event.introduced; continue }
        if (event.fixed === undefined) continue
        const afterIntroduced = introduced === "0" || (compareVersions(installed, introduced, ecosystem) ?? -1) >= 0
        const beforeFixed = (compareVersions(installed, event.fixed, ecosystem) ?? 1) < 0
        if (afterIntroduced && beforeFixed) fixed.push(event.fixed)
        introduced = "0"
      }
    }
  }
  return [...new Set(fixed)].sort((a, b) => compareVersions(a, b, ecosystem) ?? 0)
}

type CveFacts = { description: string | null; score: number | null; severity: Severity; exploited: Exploited; publishedAt: string | null }
type SsvcContent = { options?: Array<Record<string, string>> }
const cveCache = new Map<string, { at: number; facts: CveFacts }>()

function severityFromScore(score: number): Severity {
  if (score >= 9) return "CRITICAL"
  if (score >= 7) return "HIGH"
  if (score >= 4) return "MEDIUM"
  return "LOW"
}

// CVSS v3 base score from a vector string. OSV ships one for most Debian
// advisories, which lets system packages be rated on the first scan instead
// of waiting for the capped CVE Program lookups. CVE Program scores still
// replace this when they arrive.
const CVSS_AV: Record<string, number> = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }
const CVSS_AC: Record<string, number> = { L: 0.77, H: 0.44 }
const CVSS_UI: Record<string, number> = { N: 0.85, R: 0.62 }
const CVSS_CIA: Record<string, number> = { H: 0.56, L: 0.22, N: 0 }

export function cvss3Score(vector: string): number | null {
  const m = /^CVSS:3\.[01]\/(.+)$/.exec(vector.trim())
  if (!m) return null
  const parts: Record<string, string> = {}
  for (const pair of m[1].split("/")) {
    const idx = pair.indexOf(":")
    if (idx > 0) parts[pair.slice(0, idx)] = pair.slice(idx + 1)
  }
  const changed = parts.S === "C"
  const av = CVSS_AV[parts.AV]
  const ac = CVSS_AC[parts.AC]
  const ui = CVSS_UI[parts.UI]
  const pr = parts.PR === "N" ? 0.85 : parts.PR === "L" ? (changed ? 0.68 : 0.62) : parts.PR === "H" ? (changed ? 0.5 : 0.27) : undefined
  const c = CVSS_CIA[parts.C]
  const i = CVSS_CIA[parts.I]
  const a = CVSS_CIA[parts.A]
  if ([av, ac, ui, pr, c, i, a].some((n) => n === undefined)) return null
  const iss = 1 - (1 - c!) * (1 - i!) * (1 - a!)
  const impact = changed ? 7.52 * (iss - 0.029) - 3.08 * Math.pow(iss - 0.02, 15) : 6.42 * iss
  if (impact <= 0) return 0
  const exploitability = 8.22 * av! * ac! * pr! * ui!
  const raw = changed ? Math.min(1.08 * (impact + exploitability), 10) : Math.min(impact + exploitability, 10)
  return Math.ceil((raw - 1e-9) * 10) / 10
}

function cvss3FromVuln(vuln: OsvVuln): { score: number | null; severity: Severity | null } {
  for (const entry of vuln.severity ?? []) {
    if (entry.type !== "CVSS_V3" && !entry.score.startsWith("CVSS:3.")) continue
    const score = cvss3Score(entry.score)
    if (score !== null) return { score, severity: severityFromScore(score) }
  }
  return { score: null, severity: null }
}

// Reads one record from the CVE Program. The score comes from the assigning
// authority (the cna container); the exploitation status comes from CISA's
// enrichment (the adp container) when it has assessed the CVE.
async function readCve(cveId: string): Promise<CveFacts | null> {
  const cached = cveCache.get(cveId)
  if (cached && Date.now() - cached.at < CVE_FRESH_MS) return cached.facts
  if (!/^CVE-\d{4}-\d{4,}$/.test(cveId)) return null
  try {
    const record = await fetchJson<{
      cveMetadata?: { datePublished?: string }
      containers?: {
        cna?: { descriptions?: Array<{ lang: string; value: string }>; metrics?: Array<Record<string, { baseScore?: number; baseSeverity?: string }>> }
        adp?: Array<{ metrics?: Array<{ other?: { type?: string; content?: SsvcContent | SsvcContent[] } }> }>
      }
    }>(`${CVE_API}/${cveId}`)
    let score: number | null = null
    let severity: Severity = "UNKNOWN"
    for (const metric of record.containers?.cna?.metrics ?? []) {
      const cvss = metric.cvssV4_0 ?? metric.cvssV3_1 ?? metric.cvssV3_0 ?? metric.cvssV2_0
      if (cvss && typeof cvss.baseScore === "number") {
        score = cvss.baseScore
        const label = String(cvss.baseSeverity ?? "").toUpperCase()
        severity = (["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).find((s) => s === label) ?? severityFromScore(score)
        break
      }
    }
    let exploited: Exploited = "unknown"
    for (const adp of record.containers?.adp ?? []) {
      for (const metric of adp.metrics ?? []) {
        if (metric.other?.type !== "ssvc") continue
        // CISA's record service stores one content object, while the CVE 5
        // schema allows an array. Accept either shape so a record with
        // exploitation data does not throw away the whole lookup.
        const contents = Array.isArray(metric.other.content) ? metric.other.content : metric.other.content ? [metric.other.content] : []
        for (const content of contents) {
          for (const option of content.options ?? []) {
            if (option.Exploitation === "active") exploited = "active"
            else if (option.Exploitation && exploited !== "active") exploited = "none"
          }
        }
      }
    }
    const description = record.containers?.cna?.descriptions?.find((d) => d.lang === "en" || d.lang?.startsWith("en"))?.value ?? null
    const facts: CveFacts = { description: description ? description.slice(0, 400) : null, score, severity, exploited, publishedAt: record.cveMetadata?.datePublished ?? null }
    cveCache.set(cveId, { at: Date.now(), facts })
    return facts
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Explaining a finding in sprkl's terms
// ---------------------------------------------------------------------------

const CWE_CATEGORY: Record<string, string> = {
  "400": "dos", "401": "dos", "674": "dos", "770": "dos", "771": "dos", "772": "dos", "835": "dos",
  "79": "xss", "80": "xss", "81": "xss", "83": "xss",
  "77": "rce", "78": "rce", "94": "rce", "95": "rce", "96": "rce", "98": "rce", "1336": "rce",
  "22": "traversal", "23": "traversal", "36": "traversal",
  "88": "injection", "89": "injection", "91": "injection", "93": "injection", "113": "injection", "117": "injection",
  "918": "ssrf", "601": "redirect", "352": "csrf", "693": "bypass", "863": "bypass", "1321": "pollution",
  "200": "disclose", "201": "disclose", "359": "disclose", "532": "disclose", "538": "disclose", "611": "disclose",
  "287": "auth", "288": "auth", "290": "auth", "294": "auth", "295": "auth", "306": "auth", "307": "auth", "384": "auth",
  "521": "auth", "613": "auth", "620": "auth", "640": "auth", "798": "auth",
}

const CATEGORY_TEXT: Record<string, string> = {
  dos: "Denial of service: it could let someone make part of sprkl slow or unavailable for everyone.",
  rce: "Code execution: it could let an attacker run their own code where the package runs, the most serious kind of flaw.",
  xss: "Script injection: it could let someone plant script that runs in another person's app.",
  traversal: "Path traversal: it could let someone reach files that should stay private.",
  injection: "Injection: it could let someone smuggle commands or data into something sprkl trusts.",
  ssrf: "Server-side request forgery: it could trick the server into contacting another machine on an attacker's behalf.",
  redirect: "Open redirect: it could send people to a look-alike site from a link that looks like sprkl.",
  csrf: "Cross-site request forgery: it could let another site make a logged-in browser do something unintended.",
  bypass: "Protection bypass: it could get around a check that is supposed to stop something.",
  pollution: "Prototype pollution: it could change shared behaviour in the app in ways that are hard to predict.",
  disclose: "Information exposure: it could reveal something that should stay private.",
  auth: "Authentication or permission flaw: it could let someone get past a login or a permission check.",
  other: "A security flaw in this package.",
}

export const LAYER_TEXT: Record<Layer, string> = {
  SERVER: "It runs inside the sprkl API, the process that holds the database connection, every live session token and the upload pipeline. Anyone who can reach the API can reach this code, so it is worth fixing first.",
  OS: "It is a system library in the server's own image, the layer underneath Node that handles uploads, decoding and network connections. No line of sprkl code calls it by name, but it runs every time those tools do.",
  NATIVE: "It is compiled into the Android and iOS apps, so it sits on every phone with sprkl installed. The server cannot fix this one. It needs a new app release.",
  WEB: "It ships in the web bundle and inside the apps. A flaw could affect the screen it is used on, but it does not run on the server, so it cannot reach other people's data on its own.",
  BUILD: "It only runs on the machine that builds sprkl (bundlers, linters, type definitions). Nobody using sprkl can trigger it. It still matters: a compromised build tool can slip something into every release, so update it before the next build.",
}

export const LAYER_LABEL: Record<Layer, string> = {
  SERVER: "Server",
  OS: "Server image",
  NATIVE: "Android and iOS apps",
  WEB: "App interface",
  BUILD: "Build tools only",
}

function categoryOf(vuln: OsvVuln): string {
  for (const cwe of vuln.database_specific?.cwe_ids ?? []) {
    const category = CWE_CATEGORY[cwe.replace(/^CWE-/, "")]
    if (category) return category
  }
  const text = `${vuln.summary ?? ""} ${vuln.details ?? ""}`.toLowerCase()
  const byKeyword: Array<[RegExp, string]> = [
    [/denial of service|\bdos\b|memory exhaustion|resource exhaustion/, "dos"],
    [/remote code execution|\brce\b|arbitrary code|code injection/, "rce"],
    [/cross-site scripting|\bxss\b/, "xss"],
    [/traversal/, "traversal"],
    [/open redirect/, "redirect"],
    [/prototype pollution/, "pollution"],
    [/request forgery/, "csrf"],
    [/\bssrf\b/, "ssrf"],
    [/injection/, "injection"],
    [/bypass/, "bypass"],
    [/authenticat|authoriz|permission|privilege/, "auth"],
    [/disclos|expos|leak|sensitive/, "disclose"],
  ]
  for (const [re, category] of byKeyword) if (re.test(text)) return category
  return "other"
}

function writeImpact(o: { layer: Layer; category: string; exploited: Exploited; fixKind: FixKind; fixVersion: string | null; source: string }): string {
  const parts = [CATEGORY_TEXT[o.category] ?? CATEGORY_TEXT.other, LAYER_TEXT[o.layer]]
  if (o.exploited === "active") parts.push("CISA lists this one as exploited in the wild, so assume someone will try it.")
  if (o.fixKind === "NONE") parts.push("No fixed version has been published yet. The centre will show the fix as soon as one appears.")
  else if (o.fixKind === "PATCH") parts.push(o.source === "debian" ? "Debian has fixed it. Rebuilding the API image picks up the corrected package." : `A fix is available in the same major version (${o.fixVersion}), so it can be installed without changing sprkl's own code.`)
  else parts.push(`The fix is in version ${o.fixVersion}, a newer major version than sprkl uses today. That is an upgrade someone has to make and test in the code, not a drop-in update.`)
  return parts.join(" ")
}

// ---------------------------------------------------------------------------
// Integrity and upload-folder checks
// ---------------------------------------------------------------------------

type Integrity = { ok: boolean; changed: string[]; added: string[]; removed: string[] }
let codeBaseline: { hashes: Map<string, string>; capturedAt: string } | null = null

function codeFiles(): string[] {
  const serverDir = path.join(ROOT, "server")
  let names: string[] = []
  try { names = fs.readdirSync(serverDir).filter((f) => f.endsWith(".ts")).map((f) => `server/${f}`) } catch { /* no server dir */ }
  return [...names, "prisma/schema.prisma"]
}

function hashCodeFiles(): Map<string, string> {
  const hashes = new Map<string, string>()
  for (const rel of codeFiles()) {
    try { hashes.set(rel, crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, rel))).digest("hex")) } catch { /* file missing */ }
  }
  return hashes
}

// Fingerprint the API's own source when the process starts. Every scan
// compares against it, so code edited while the server is running shows up.
// This is a tripwire, not a sandbox: a restart resets it, which is exactly
// what a deploy does on purpose.
export function captureCodeBaseline(): void {
  codeBaseline = { hashes: hashCodeFiles(), capturedAt: new Date().toISOString() }
}

export function checkCodeIntegrity(): Integrity & { baselineAt: string | null } {
  if (!codeBaseline) captureCodeBaseline()
  const now = hashCodeFiles()
  const base = codeBaseline!
  const changed: string[] = []
  const added: string[] = []
  const removed: string[] = []
  for (const [rel, hash] of now) {
    if (!base.hashes.has(rel)) added.push(rel)
    else if (base.hashes.get(rel) !== hash) changed.push(rel)
  }
  for (const rel of base.hashes.keys()) if (!now.has(rel)) removed.push(rel)
  return { ok: changed.length + added.length + removed.length === 0, changed, added, removed, baselineAt: base.capturedAt }
}

const SCRIPT_EXTENSIONS = new Set(["php", "phtml", "phar", "jsp", "jspx", "asp", "aspx", "sh", "py", "rb", "pl", "cgi", "exe", "dll", "bat", "cmd", "js", "mjs", "vbs", "ps1", "htaccess"])

export type Hygiene = { ok: boolean; suspicious: string[]; filesChecked: number; staleTempFiles: number }

// The upload folder should only ever hold media sprkl re-encoded itself. A
// script or executable in there is the classic sign of a dropper, so list
// anything with a file type sprkl never writes.
export function checkMediaHygiene(): Hygiene {
  const suspicious: string[] = []
  let filesChecked = 0
  let staleTempFiles = 0
  const now = Date.now()
  const tmpDir = path.join(MEDIA_DIR, "tmp")
  const walk = (dir: string, depth: number) => {
    if (depth > 2 || filesChecked > 50_000 || suspicious.length >= 25) return
    let names: string[]
    try { names = fs.readdirSync(dir) } catch { return }
    for (const name of names) {
      filesChecked += 1
      const full = path.join(dir, name)
      let stat: fs.Stats
      try { stat = fs.statSync(full) } catch { continue }
      if (stat.isDirectory()) { walk(full, depth + 1); continue }
      const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : ""
      if (SCRIPT_EXTENSIONS.has(ext) || name.startsWith(".")) suspicious.push(path.relative(MEDIA_DIR, full))
      if (dir === tmpDir && name.endsWith(".part") && now - stat.mtimeMs > 24 * 60 * 60 * 1000) staleTempFiles += 1
    }
  }
  walk(MEDIA_DIR, 0)
  return { ok: suspicious.length === 0, suspicious, filesChecked, staleTempFiles }
}

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

type FixKind = "PATCH" | "MAJOR" | "NONE"
type DraftFinding = {
  id: string
  source: "npm" | "debian"
  package: string
  version: string
  vulnId: string
  cveId: string | null
  summary: string
  severity: Severity
  cvssScore: number | null
  exploited: Exploited
  layer: Layer
  category: string
  impact: string
  fixVersion: string | null
  fixKind: FixKind
  publishedAt: Date | null
}

function normaliseSeverity(raw: string | undefined): Severity | null {
  const label = String(raw ?? "").toUpperCase()
  if (label === "CRITICAL") return "CRITICAL"
  if (label === "HIGH") return "HIGH"
  if (label === "MODERATE" || label === "MEDIUM") return "MEDIUM"
  if (label === "LOW") return "LOW"
  return null
}

async function scanNpm(): Promise<{ drafts: DraftFinding[]; checked: number }> {
  const bill = readNpmBill()
  const serverImports = readServerImports()
  const results = await osvBatch(bill.entries.map((e) => ({ package: { name: e.name, ecosystem: "npm" }, version: e.version })))
  const cache = new Map<string, OsvVuln | null>()
  const layerMemo = new Map<string, Layer>()
  const drafts: DraftFinding[] = []
  for (let i = 0; i < bill.entries.length; i++) {
    const entry = bill.entries[i]
    for (const vulnId of results[i] ?? []) {
      const vuln = await osvVuln(vulnId, cache)
      if (!vuln) continue
      const fixVersion = fixedVersions(vuln, entry.name, "npm", entry.version)[0] ?? null
      const cvss = cvss3FromVuln(vuln)
      // For 0.x versions the minor is the breaking boundary (^0.5 cannot
      // reach 0.6), so "drop-in" compares the minor there and the major
      // everywhere else. Keeps the fix button honest about what npm can do.
      const installedSemver = parseSemver(entry.version)
      const fixSemver = fixVersion ? parseSemver(fixVersion) : null
      const sameMajor = !fixVersion || !installedSemver || !fixSemver
        ? false
        : installedSemver.major === 0
          ? installedSemver.major === fixSemver.major && installedSemver.minor === fixSemver.minor
          : installedSemver.major === fixSemver.major
      drafts.push({
        id: `npm:${entry.name}@${entry.version}:${vulnId}`,
        source: "npm",
        package: entry.name,
        version: entry.version,
        vulnId,
        cveId: (vuln.aliases ?? []).find((a) => a.startsWith("CVE-")) ?? null,
        summary: vuln.summary ?? vulnId,
        severity: normaliseSeverity(vuln.database_specific?.severity) ?? cvss.severity ?? "UNKNOWN",
        cvssScore: cvss.score,
        exploited: "unknown",
        layer: classifyLayer(entry.name, bill, serverImports, layerMemo),
        category: categoryOf(vuln),
        impact: "",
        fixVersion,
        fixKind: !fixVersion ? "NONE" : sameMajor ? "PATCH" : "MAJOR",
        publishedAt: vuln.published ? new Date(vuln.published) : null,
      })
    }
  }
  return { drafts, checked: bill.entries.length }
}

async function scanOs(): Promise<{ drafts: DraftFinding[]; checked: number; scanned: boolean; note: string | null }> {
  const ecosystem = readOsEcosystem()
  if (!ecosystem) return { drafts: [], checked: 0, scanned: false, note: "System packages were not checked: this server does not run a Debian-based image." }
  let entries: BillEntry[]
  try { entries = await listOsPackages() } catch (err: any) {
    return { drafts: [], checked: 0, scanned: false, note: `System packages were not checked: ${err?.message || "the package list could not be read"}.` }
  }
  const results = await osvBatch(entries.map((e) => ({ package: { name: e.name, ecosystem }, version: e.version })))
  const cache = new Map<string, OsvVuln | null>()
  const drafts: DraftFinding[] = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    for (const vulnId of results[i] ?? []) {
      const vuln = await osvVuln(vulnId, cache)
      if (!vuln) continue
      const fixVersion = fixedVersions(vuln, entry.name, ecosystem, entry.version)[0] ?? null
      const cvss = cvss3FromVuln(vuln)
      // Debian OSV entries are named DEBIAN-CVE-YYYY-NNNN and usually have no
      // aliases array, so recover the CVE id from the id itself. Without it
      // the CVE Program is never asked for these packages.
      const cveId = (vuln.aliases ?? []).find((a) => a.startsWith("CVE-"))
        ?? /^(?:DEBIAN|UBUNTU)-(CVE-\d{4}-\d{4,})$/i.exec(vulnId)?.[1]
        ?? null
      drafts.push({
        id: `debian:${entry.name}@${entry.version}:${vulnId}`,
        source: "debian",
        package: entry.name,
        version: entry.version,
        vulnId,
        cveId,
        summary: vuln.summary || "",
        severity: cvss.severity ?? "UNKNOWN",
        cvssScore: cvss.score,
        exploited: "unknown",
        layer: "OS",
        category: categoryOf(vuln),
        impact: "",
        fixVersion,
        fixKind: fixVersion ? "PATCH" : "NONE",
        publishedAt: vuln.published ? new Date(vuln.published) : null,
      })
    }
  }
  return { drafts, checked: entries.length, scanned: true, note: null }
}

export async function runScan(prisma: PrismaClient, trigger: "boot" | "scheduled" | "manual"): Promise<{ id: string; counts: Record<string, number> }> {
  const running = await prisma.securityScan.findFirst({ where: { status: "RUNNING", startedAt: { gt: new Date(Date.now() - 10 * 60 * 1000) } } })
  if (running) throw new ScanBusyError("a scan is already running")
  const scan = await prisma.securityScan.create({ data: { trigger, status: "RUNNING", counts: {}, notes: [] } })
  const notes: string[] = []
  const started = Date.now()
  try {
    let npm = { drafts: [] as DraftFinding[], checked: 0 }
    let os = { drafts: [] as DraftFinding[], checked: 0, scanned: false, note: null as string | null }
    try { npm = await scanNpm() } catch (err: any) {
      notes.push(`App packages were not checked: ${err?.message || "the vulnerability database did not answer"}.`)
    }
    try { os = await scanOs() } catch (err: any) {
      notes.push(`System packages were not checked: ${err?.message || "the vulnerability database did not answer"}.`)
    }
    if (os.note) notes.push(os.note)

    const drafts = [...npm.drafts, ...os.drafts]
    const now = new Date()

    // Read each CVE once. A record read in the last week is reused from the
    // finding rows, so a steady state costs almost no lookups.
    const byCve = new Map<string, DraftFinding[]>()
    for (const draft of drafts) {
      if (!draft.cveId) continue
      if (!byCve.has(draft.cveId)) byCve.set(draft.cveId, [])
      byCve.get(draft.cveId)!.push(draft)
    }
    const storedRows = byCve.size
      ? await prisma.securityFinding.findMany({ where: { cveId: { in: [...byCve.keys()] } }, select: { cveId: true, cvssScore: true, severity: true, exploited: true, cveCheckedAt: true, publishedAt: true } })
      : []
    const storedByCve = new Map(storedRows.map((s) => [s.cveId!, s]))
    const lookedUpNow = new Set<string>()
    let lookups = 0
    for (const [cveId, group] of byCve) {
      const known = storedByCve.get(cveId)
      const fresh = known?.cveCheckedAt && Date.now() - known.cveCheckedAt.getTime() < CVE_FRESH_MS
      let facts: CveFacts | null = null
      if (fresh && known) {
        facts = { description: null, score: known.cvssScore, severity: known.severity as Severity, exploited: known.exploited as Exploited, publishedAt: known.publishedAt?.toISOString() ?? null }
      } else if (lookups < MAX_CVE_LOOKUPS_PER_SCAN) {
        lookups += 1
        facts = await readCve(cveId)
        if (facts) lookedUpNow.add(cveId)
        if (lookups % 5 === 0) await new Promise((r) => setTimeout(r, 150))
      }
      if (!facts) continue
      for (const draft of group) {
        if (facts.score !== null) draft.cvssScore = facts.score
        // The advisory's own rating wins for app packages. The CVE record is
        // the only rating and description system packages have.
        if (draft.severity === "UNKNOWN" && facts.severity !== "UNKNOWN") draft.severity = facts.severity
        if (!draft.summary && facts.description) draft.summary = facts.description
        draft.exploited = facts.exploited
        if (!draft.publishedAt && facts.publishedAt) draft.publishedAt = new Date(facts.publishedAt)
      }
    }
    if (lookups >= MAX_CVE_LOOKUPS_PER_SCAN) notes.push(`Only the first ${MAX_CVE_LOOKUPS_PER_SCAN} CVE records were read this time. The rest are filled in on later scans.`)

    for (const draft of drafts) {
      draft.impact = writeImpact(draft)
      const cveCheckedAt = draft.cveId && lookedUpNow.has(draft.cveId) ? now : undefined
      const fields = {
        version: draft.version, summary: draft.summary.slice(0, 500), severity: draft.severity, cvssScore: draft.cvssScore,
        exploited: draft.exploited, layer: draft.layer, category: draft.category, impact: draft.impact,
        fixVersion: draft.fixVersion, fixKind: draft.fixKind, lastSeenAt: now, scanId: scan.id,
      }
      await prisma.securityFinding.upsert({
        where: { id: draft.id },
        create: { id: draft.id, source: draft.source, package: draft.package, vulnId: draft.vulnId, cveId: draft.cveId, publishedAt: draft.publishedAt, ...fields, cveCheckedAt: cveCheckedAt ?? null },
        update: { ...fields, cveId: draft.cveId, publishedAt: draft.publishedAt ?? undefined, resolvedAt: null, ...(cveCheckedAt ? { cveCheckedAt } : {}) },
      })
    }

    // Findings from a source that was scanned this time and did not come
    // back were fixed by an update. Keep the row as history and close it.
    const scannedSources = ["npm", ...(os.scanned ? ["debian"] : [])]
    await prisma.securityFinding.updateMany({
      where: { resolvedAt: null, source: { in: scannedSources }, id: { notIn: drafts.map((d) => d.id) } },
      data: { resolvedAt: now },
    })

    const counts: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0, open: 0, server: 0, fixable: 0 }
    const open = await prisma.securityFinding.groupBy({
      by: ["severity", "layer", "fixKind"], where: { resolvedAt: null, dismissedAt: null }, _count: { _all: true },
    })
    for (const row of open) {
      counts[row.severity.toLowerCase()] = (counts[row.severity.toLowerCase()] ?? 0) + row._count._all
      counts.open += row._count._all
      if (row.layer === "SERVER" || row.layer === "OS" || row.layer === "NATIVE") counts.server += row._count._all
      if (row.fixKind === "PATCH") counts.fixable += row._count._all
    }
    const integrity = checkCodeIntegrity()
    const hygiene = checkMediaHygiene()
    if (!integrity.ok) notes.push("Server code changed while the API was running. If nobody deployed just now, treat this as a possible intrusion.")
    if (!hygiene.ok) notes.push(`${hygiene.suspicious.length} file(s) in the upload folder have a type sprkl never writes there.`)

    await prisma.securityScan.update({
      where: { id: scan.id },
      data: {
        status: "DONE", finishedAt: now, npmPackages: npm.checked, osPackages: os.checked, cvesChecked: byCve.size,
        counts, notes, integrity, hygiene,
      },
    })
    await alertOnNewFindings(prisma, scan.id)
    console.log(`[security] ${trigger} scan done in ${((Date.now() - started) / 1000).toFixed(1)}s: ${counts.open} open finding(s), ${npm.checked} app packages, ${os.checked} system packages`)
    return { id: scan.id, counts }
  } catch (err: any) {
    await prisma.securityScan.update({
      where: { id: scan.id },
      data: { status: "FAILED", finishedAt: new Date(), error: String(err?.message ?? err).slice(0, 500), notes, counts: {} },
    }).catch(() => {})
    throw err
  }
}

// One email per batch of new high-severity findings that sit where an
// attacker can reach them. Low-severity and build-only findings stay in the
// console, so the inbox remains a signal.
async function alertOnNewFindings(prisma: PrismaClient, scanId: string): Promise<void> {
  if (process.env.SECURITY_ALERTS === "off" || !isMailConfigured()) return
  const fresh = await prisma.securityFinding.findMany({
    where: { alertedAt: null, resolvedAt: null, dismissedAt: null, scanId, severity: { in: ["CRITICAL", "HIGH"] }, layer: { in: ["SERVER", "OS", "NATIVE"] } },
    orderBy: [{ severity: "desc" }, { package: "asc" }],
    take: 40,
  })
  if (fresh.length === 0) return
  const fixText = (f: { fixKind: string; fixVersion: string | null }) => (f.fixKind === "PATCH" ? `update to ${f.fixVersion}` : f.fixKind === "MAJOR" ? `upgrade to ${f.fixVersion}` : "no fix published yet")
  const lines = fresh.map((f) => `${f.severity}  ${f.package} ${f.version}${f.cveId ? ` (${f.cveId})` : ""}\n  ${f.summary}\n  Fix: ${fixText(f)}`)
  const top = fresh.some((f) => f.severity === "CRITICAL") ? "critical" : "high"
  const ok = await notifyAdmin(
    `Security centre: ${fresh.length} new ${top}-severity finding${fresh.length === 1 ? "" : "s"}`,
    `${fresh.length === 1 ? "A new finding needs attention." : `${fresh.length} new findings need attention.`}\n\n${lines.join("\n\n")}\n\nOpen the owner console, then Security, to see what each one means for sprkl and how to fix it.`,
  ).catch(() => false)
  if (ok) await prisma.securityFinding.updateMany({ where: { id: { in: fresh.map((f) => f.id) } }, data: { alertedAt: new Date() } })
}

// ---------------------------------------------------------------------------
// Preparing a fix
// ---------------------------------------------------------------------------

export function githubConnected(): boolean {
  return Boolean(process.env.SECURITY_GITHUB_TOKEN && process.env.SECURITY_GITHUB_REPO)
}

type GhFile = { content: string }

async function gh<T>(route: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${process.env.SECURITY_GITHUB_REPO}${route}`, {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${process.env.SECURITY_GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...init.headers,
    },
  })
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
  return res.json() as Promise<T>
}

// Runs npm with only a lockfile to update, never installing or running any
// package code. It moves the named packages as far as the version ranges in
// the project allow and stops there.
function runNpmLockfileUpdate(names: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("npm", ["update", ...names, "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"], {
      cwd, timeout: 180_000, env: { ...process.env, npm_config_cache: path.join(cwd, ".npm-cache"), NO_UPDATE_NOTIFIER: "1" },
    })
    let err = ""
    child.stderr.on("data", (d) => { err += d })
    child.on("error", reject)
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split("\n").pop() || `npm exited ${code}`))))
  })
}

function topLevelVersions(lock: unknown): Map<string, string> {
  const packages = (lock as { packages?: Record<string, { version?: string }> }).packages ?? {}
  const map = new Map<string, string>()
  for (const [key, info] of Object.entries(packages)) {
    if (key.startsWith("node_modules/") && info.version) map.set(key.slice("node_modules/".length), info.version)
  }
  return map
}

export type FixResult = {
  id: string
  changes: Array<{ name: string; from: string; to: string }>
  verified: string[]
  stillAffected: string[]
  pullRequest: string | null
  base: "github" | "running"
  note: string | null
}

export async function prepareFix(prisma: PrismaClient, o: { packages?: string[]; requestedBy: string }): Promise<FixResult> {
  const fixable = await prisma.securityFinding.findMany({
    where: { resolvedAt: null, dismissedAt: null, source: "npm", fixKind: "PATCH", ...(o.packages?.length ? { package: { in: o.packages } } : {}) },
    select: { package: true, fixVersion: true, cveId: true, vulnId: true },
  })
  const names = [...new Set(fixable.map((f) => f.package))]
  if (names.length === 0) throw new Error("there is no drop-in fix to prepare right now")

  // Start from the repository's current files when GitHub is connected, so
  // the pull request applies cleanly to the main branch. Otherwise start
  // from the lockfile this server is running.
  let base: FixResult["base"] = "running"
  let pkgJson = fs.readFileSync(path.join(ROOT, "package.json"), "utf8")
  let lock = fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8")
  if (githubConnected()) {
    const repo = await gh<{ default_branch: string }>("")
    const [pkgFile, lockFile] = await Promise.all([
      gh<GhFile>("/contents/package.json"), gh<GhFile>(`/contents/package-lock.json?ref=${encodeURIComponent(repo.default_branch)}`),
    ])
    pkgJson = Buffer.from(pkgFile.content, "base64").toString("utf8")
    lock = Buffer.from(lockFile.content, "base64").toString("utf8")
    base = "github"
  }

  const work = await fsp.mkdtemp(path.join(os.tmpdir(), "sprkl-fix-"))
  try {
    await fsp.writeFile(path.join(work, "package.json"), pkgJson)
    await fsp.writeFile(path.join(work, "package-lock.json"), lock)
    const before = topLevelVersions(JSON.parse(lock))
    await runNpmLockfileUpdate(names, work)
    const nextLock = await fsp.readFile(path.join(work, "package-lock.json"), "utf8")
    const after = topLevelVersions(JSON.parse(nextLock))
    const changes = names.flatMap((name) => {
      const from = before.get(name)
      const to = after.get(name)
      return from && to && from !== to ? [{ name, from, to }] : []
    })
    const pinned = names.filter((name) => !changes.some((c) => c.name === name))
    if (changes.length === 0) throw new Error("npm could not move these packages inside the version ranges the project allows. A package that depends on them needs to update first.")

    // Ask the database again for the new versions, so "fixed" is checked,
    // not assumed.
    const recheck = await osvBatch(changes.map((c) => ({ package: { name: c.name, ecosystem: "npm" }, version: c.to })))
    const verified = changes.filter((_c, i) => (recheck[i] ?? []).length === 0).map((c) => c.name)
    const stillAffected = changes.filter((_c, i) => (recheck[i] ?? []).length > 0).map((c) => c.name)
    const note = pinned.length ? `Not moved, because a package that depends on them pins them: ${pinned.join(", ")}` : null

    const fix = await prisma.securityFix.create({
      data: {
        requestedBy: o.requestedBy,
        changes: changes.map((c) => ({ ...c, advisories: fixable.filter((f) => f.package === c.name).map((f) => f.cveId ?? f.vulnId) })),
        lockfile: nextLock,
        note,
      },
    })
    let pullRequest: string | null = null
    if (base === "github") {
      pullRequest = await openPullRequest(nextLock, changes, fixable)
      await prisma.securityFix.update({ where: { id: fix.id }, data: { pullRequest } })
    }
    return { id: fix.id, changes, verified, stillAffected, pullRequest, base, note }
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

async function openPullRequest(lockfile: string, changes: Array<{ name: string; from: string; to: string }>, advisories: Array<{ package: string; cveId: string | null; vulnId: string }>): Promise<string> {
  const repo = await gh<{ default_branch: string }>("")
  const ref = await gh<{ object: { sha: string } }>(`/git/ref/heads/${encodeURIComponent(repo.default_branch)}`)
  const baseCommit = await gh<{ tree: { sha: string } }>(`/git/commits/${ref.object.sha}`)
  const blob = await gh<{ sha: string }>("/git/blobs", { method: "POST", body: JSON.stringify({ content: lockfile }) })
  const tree = await gh<{ sha: string }>("/git/trees", {
    method: "POST",
    body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree: [{ path: "package-lock.json", mode: "100644", type: "blob", sha: blob.sha }] }),
  })
  const names = changes.map((c) => c.name).join(", ")
  const lines = changes.map((c) => `- ${c.name} ${c.from} to ${c.to}`)
  const commit = await gh<{ sha: string }>("/git/commits", {
    method: "POST",
    body: JSON.stringify({ message: `security: update ${names}\n\nPrepared by the sprkl security centre.\n${lines.join("\n")}`, tree: tree.sha, parents: [ref.object.sha] }),
  })
  const head = `security/fix-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${commit.sha.slice(0, 7)}`
  await gh("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${head}`, sha: commit.sha }) })
  const cves = [...new Set(advisories.map((a) => a.cveId).filter((c): c is string => Boolean(c)))]
  const pr = await gh<{ html_url: string }>("/pulls", {
    method: "POST",
    body: JSON.stringify({
      title: `Security: update ${names}`,
      head,
      base: repo.default_branch,
      body: [
        "Prepared by the sprkl security centre from the owner console. These updates stay inside the version ranges the project already allows, so no API changes are expected.",
        "",
        ...lines,
        "",
        ...(cves.length ? [`Advisories: ${cves.map((c) => `https://www.cve.org/CVERecord?id=${c}`).join(", ")}`, ""] : []),
        "Review the diff, run the smoke tests, then deploy as usual.",
      ].join("\n"),
    }),
  })
  return pr.html_url
}
