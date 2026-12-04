// GIF search via GIPHY's Tenor-compatibility layer. Google fully shut down
// the public Tenor API on 2026-06-30 (new key signups were frozen back in
// January) — this is not a workaround, it's GIPHY's own purpose-built
// migration endpoint: https://developers.giphy.com/docs/api/tenor-migration/
//
// The compatibility layer intentionally mirrors Tenor's v2 shape (same
// `/v2/search` and `/v2/featured` paths, same `key`/`client_key`/
// `media_filter` params, same `results[].media_formats` response shape),
// so the only real change from the old Tenor integration is the hostname
// and the key itself — Tenor keys do NOT work here, a new GIPHY key is
// required: https://developers.giphy.com/dashboard/?create=true
//
// Note: beta GIPHY keys are rate-limited to 100 requests/hour. If that's
// too tight, GIPHY's dashboard has an option to apply for a production
// key, or Klipy (klipy.com) is another near-identical Tenor replacement
// worth knowing about if this becomes a real bottleneck.
//
// Still not tested against a live key in this environment — same caveat
// as before, this needs a real run to confirm it behaves as documented.

const GIPHY_API_KEY = import.meta.env.VITE_GIPHY_API_KEY;
const GIPHY_BASE = "https://api.giphy.com/v2";

export function isGifSearchConfigured() {
  return Boolean(GIPHY_API_KEY);
}

export async function searchGifs(query, limit = 20) {
  if (!GIPHY_API_KEY) {
    throw new Error("GIF search isn't configured — add VITE_GIPHY_API_KEY to .env");
  }
  const params = new URLSearchParams({
    q: query,
    key: GIPHY_API_KEY,
    client_key: "glint_app",
    limit: String(limit),
    media_filter: "gif",
  });
  const res = await fetch(`${GIPHY_BASE}/search?${params}`);
  if (!res.ok) throw new Error(`GIF search failed: ${res.status}`);
  const data = await res.json();
  return (data.results ?? []).map((r) => ({
    id: r.id,
    url: r.media_formats?.gif?.url,
    previewUrl: r.media_formats?.tinygif?.url ?? r.media_formats?.gif?.url,
  })).filter((g) => g.url);
}

export async function trendingGifs(limit = 20) {
  if (!GIPHY_API_KEY) {
    throw new Error("GIF search isn't configured — add VITE_GIPHY_API_KEY to .env");
  }
  const params = new URLSearchParams({
    key: GIPHY_API_KEY,
    client_key: "glint_app",
    limit: String(limit),
    media_filter: "gif",
  });
  const res = await fetch(`${GIPHY_BASE}/featured?${params}`);
  if (!res.ok) throw new Error(`Trending GIFs failed: ${res.status}`);
  const data = await res.json();
  return (data.results ?? []).map((r) => ({
    id: r.id,
    url: r.media_formats?.gif?.url,
    previewUrl: r.media_formats?.tinygif?.url ?? r.media_formats?.gif?.url,
  })).filter((g) => g.url);
}
