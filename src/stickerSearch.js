// GIPHY stickers. Same public API key as the GIF picker, but the v1 stickers
// endpoints. The picker asks for the safe rating and shows GIPHY attribution.
const GIPHY_API_KEY = import.meta.env.VITE_GIPHY_API_KEY
const GIPHY_BASE = "https://api.giphy.com/v1/stickers"

let trendingCache = { at: 0, items: [] }
const TRENDING_TTL = 5 * 60 * 1000

export function isStickerSearchConfigured() {
  return Boolean(GIPHY_API_KEY)
}

function mapSticker(item) {
  const images = item?.images ?? {}
  return {
    id: item?.id,
    title: item?.title ?? "Sticker",
    url: images.fixed_height?.url ?? images.original?.url,
    previewUrl: images.fixed_height_small?.url ?? images.fixed_width_small?.url ?? images.fixed_height?.url ?? images.original?.url,
  }
}

async function readStickers(url) {
  if (!GIPHY_API_KEY) {
    throw new Error("Sticker search isn't configured — add VITE_GIPHY_API_KEY to .env")
  }
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Sticker search failed: ${res.status}`)
  const data = await res.json()
  return (data.data ?? []).map(mapSticker).filter((s) => s.id && s.url)
}

export async function searchStickers(query, limit = 24) {
  const params = new URLSearchParams({
    api_key: GIPHY_API_KEY,
    q: query,
    limit: String(limit),
    rating: "pg",
    lang: "en",
  })
  return readStickers(`${GIPHY_BASE}/search?${params}`)
}

export async function trendingStickers(limit = 24) {
  if (Date.now() - trendingCache.at < TRENDING_TTL && trendingCache.items.length > 0) {
    return trendingCache.items.slice(0, limit)
  }
  const params = new URLSearchParams({
    api_key: GIPHY_API_KEY,
    limit: String(Math.max(limit, 24)),
    rating: "pg",
  })
  const items = await readStickers(`${GIPHY_BASE}/trending?${params}`)
  trendingCache = { at: Date.now(), items }
  return items.slice(0, limit)
}

export function giphyStickerUrl(content) {
  return typeof content === "string" && /^https?:\/\//i.test(content)
}
