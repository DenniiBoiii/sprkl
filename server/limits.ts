// Shared abuse limits and content heuristics.
//
// The deployment is a single API container (deploy/docker-compose.yml), so a
// process-local sliding window is enough. If we ever run more than one API
// replica this becomes a Postgres or Redis counter, the call sites do not
// change.
//
// The rules here follow the failures of older networks rather than copying
// their moderators:
//   • throttle actions, not ideas (rate, duplicates, links, mentions)
//   • new accounts get friction, not a silent shadowban
//   • every rejection carries a sentence a person can understand
//   • reports move content to review; they never delete it automatically

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

type Entry = { at: number };
const buckets = new Map<string, number[]>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 5 * 60 * 1000) return;
  lastSweep = now;
  for (const [key, times] of buckets) {
    const kept = times.filter((t) => now - t < DAY);
    if (kept.length === 0) buckets.delete(key);
    else buckets.set(key, kept);
  }
}

/** Forget one bucket, e.g. after a successful sign-in. */
export function clear(key: string) {
  buckets.delete(key)
}

export type LimitOk = { ok: true };
export type LimitRejected = { ok: false; retryAfter: number };
export type LimitResult = LimitOk | LimitRejected;

/** Record one action, or reject it with the seconds until a slot frees up. */
export function take(key: string, limit: number, windowMs: number): LimitResult {
  const now = Date.now();
  sweep(now);
  const times = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (times.length >= limit) {
    const retryAfter = Math.max(1, Math.ceil((times[0] + windowMs - now) / 1000));
    buckets.set(key, times);
    return { ok: false, retryAfter };
  }
  times.push(now);
  buckets.set(key, times);
  return { ok: true };
}

/** Read-only check (no slot consumed), handy for tests and preflight UI. */
export function remaining(key: string, limit: number, windowMs: number): number {
  const now = Date.now();
  const times = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  return Math.max(0, limit - times.length);
}

export const WINDOWS = { HOUR, DAY, MINUTE: 60 * 1000, FIVE_MIN: 5 * 60 * 1000 };

// ---------------------------------------------------------------------------
// Content heuristics
// ---------------------------------------------------------------------------

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const MENTION_RE = /(^|[\s(])@[a-z0-9_]{1,30}\b/gi;

export function countLinks(text: string): number {
  return (text.match(URL_RE) ?? []).length;
}

export function countMentions(text: string): number {
  return (text.match(MENTION_RE) ?? []).length;
}

/**
 * Collapse a comment to the part that carries meaning. Links and punctuation
 * are dropped so "🔥🔥🔥" repeated, or the same line with a different link,
 * still counts as a duplicate.
 */
export function fingerprint(text: string): string {
  return text
    .toLowerCase()
    .replace(URL_RE, " ")
    .replace(/[^a-z0-9]+/g, "");
}

const recent = new Map<string, { hash: string; at: number }[]>();

/**
 * True when the same account posted the same thing more than `max` times in
 * the window. This is the blunt but effective anti-spam signal: it does not
 * care what the words mean, only that a person is pasting them everywhere.
 */
export function repeatedRecently(userId: string, text: string, windowMs = 10 * 60 * 1000, max = 2): boolean {
  const hash = fingerprint(text);
  if (!hash) return false;
  const now = Date.now();
  const list = (recent.get(userId) ?? []).filter((item) => now - item.at < windowMs);
  const count = list.filter((item) => item.hash === hash).length;
  list.push({ hash, at: now });
  recent.set(userId, list.slice(-40));
  return count >= max;
}

// Link shorteners hide the destination and are the default vehicle for scam
// spam. Profile links must point at the real host.
const SHORTENERS = new Set([
  "bit.ly", "bitly.com", "t.co", "tinyurl.com", "goo.gl", "is.gd", "v.gd",
  "cutt.ly", "shorturl.at", "rb.gy", "tiny.cc", "ow.ly", "buff.ly", "rebrand.ly",
  "s.id", "lnkd.in", "t.ly", "short.link", "shorte.st", "adf.ly",
]);

export function isShortener(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  return SHORTENERS.has(host) || [...SHORTENERS].some((short) => host.endsWith(`.${short}`));
}

export type WebsiteResult = { url: string | null } | { error: string };

/**
 * Normalize a profile link. Only http(s), no credentials, a real hostname, and
 * no shorteners. The client still shows an interstitial before leaving.
 */
export function normalizeWebsite(input: unknown): WebsiteResult {
  if (input === null || input === undefined || input === "") return { url: null };
  if (typeof input !== "string") return { error: "website must be a URL string (or null)" };
  let value = input.trim();
  if (!value) return { url: null };
  if (value.length > 200) return { error: "website must be 200 characters or fewer" };
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { error: "that doesn’t look like a web address" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { error: "only http and https links are allowed" };
  }
  if (parsed.username || parsed.password) {
    return { error: "links can’t include a username or password" };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host.includes(".") || host.length < 4 || host.startsWith(".") || host.endsWith(".")) {
    return { error: "that link needs a full domain, like yourname.com" };
  }
  if (host === "localhost" || host.endsWith(".local")) {
    return { error: "local addresses can’t be used as a profile link" };
  }
  if (isShortener(host)) {
    return { error: "use the full link instead of a shortener, shorteners hide where the link goes" };
  }
  // Strip fragments: they only ever point at a section of a page and are a
  // common way to smuggle extra characters past a visual check.
  parsed.hash = "";
  return { url: parsed.toString() };
}
