// Self-hosted captions, client side. The server stores one WebVTT track per
// captioned video pulse; this module parses it into cues the feed can render
// with sprkl's own type instead of the browser's unstyled <track> box.
import * as api from "./api";

const PREF_KEY = "sprkl_captions_on";

// Captions start on. The feed autoplays muted, so the words are often the only
// way to follow a replay until someone taps for sound. The CC pill turns them
// off, and the choice sticks on this device.
export function captionsOnPref() {
  try {
    const saved = localStorage.getItem(PREF_KEY);
    return saved === null ? true : saved === "1";
  } catch {
    return true;
  }
}

export function setCaptionsOnPref(on) {
  try {
    localStorage.setItem(PREF_KEY, on ? "1" : "0");
  } catch { /* storage can be off; the toggle still works for this screen */ }
}

// "00:01.250" or "01:02:03.400" → seconds. Comma decimals are accepted too.
export function parseVttTimestamp(value) {
  const m = String(value || "").trim().match(/^(?:(\d+):)?(\d{2}):(\d{2})(?:[.,](\d{1,3}))?$/);
  if (!m) return null;
  const hours = Number(m[1] || 0);
  const minutes = Number(m[2]);
  const seconds = Number(m[3]);
  const frac = m[4] ? Number(m[4].padEnd(3, "0")) / 1000 : 0;
  return hours * 3600 + minutes * 60 + seconds + frac;
}

// Parse a WebVTT track into sorted cues. Tolerates cue identifiers, NOTE
// blocks, per-cue settings after the end timestamp, and multiline text.
export function parseVtt(raw) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  const lines = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const cues = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const arrow = line.indexOf("-->");
    if (arrow === -1) { i++; continue; }
    const start = parseVttTimestamp(line.slice(0, arrow));
    const after = line.slice(arrow + 3).trim();
    const endToken = after.split(/\s+/)[0];
    const end = parseVttTimestamp(endToken);
    i++;
    const textLines = [];
    while (i < lines.length && lines[i].trim() !== "") {
      if (lines[i].includes("-->")) break;
      textLines.push(lines[i].trim());
      i++;
    }
    const text = textLines.join(" ").replace(/<[^>]+>/g, "").trim();
    if (start !== null && end !== null && end > start && text) {
      cues.push({ start, end, text });
    }
  }
  cues.sort((a, b) => a.start - b.start);
  return cues;
}

// Which cue is showing at time t. A small grace window keeps a line on screen
// through the gap between two spoken sentences instead of flickering out.
export function cueAt(cues, t, grace = 0.35) {
  if (!Array.isArray(cues) || cues.length === 0) return null;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (t >= c.start && t < c.end + grace) return c;
    if (c.start > t) break;
  }
  return null;
}

const cache = new Map();
const inflight = new Map();

// One request per pulse per app session. Returns the cues, or null when the
// track is not ready (the caller decides whether to retry later).
export function loadCaptions(pulseId) {
  if (!pulseId) return Promise.resolve(null);
  if (cache.has(pulseId)) return Promise.resolve(cache.get(pulseId));
  if (inflight.has(pulseId)) return inflight.get(pulseId);
  const job = api.getPulseCaptions(pulseId)
    .then((res) => {
      if (res?.status === "READY" && res.vtt) {
        const cues = parseVtt(res.vtt);
        if (cues.length > 0) cache.set(pulseId, cues);
        return cues.length > 0 ? cues : null;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => { inflight.delete(pulseId); });
  inflight.set(pulseId, job);
  return job;
}

export function clearCaptionsCache() {
  cache.clear();
  inflight.clear();
}
