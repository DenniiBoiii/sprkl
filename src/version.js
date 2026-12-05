// The version baked into this bundle by Vite. Native builds keep this value
// forever, which is exactly what the startup update check needs.
export const APP_VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.0.0"

const UPDATE_IGNORE_KEY = "sprkl.update.ignore"
const IGNORE_MS = 24 * 60 * 60 * 1000

export function compareVersions(a, b) {
  const left = String(a).replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0)
  const right = String(b).replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0)
    if (diff !== 0) return diff
  }
  return 0
}

export function readIgnoredUpdate() {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(UPDATE_IGNORE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed.until !== "number") return null
    return parsed
  } catch {
    return null
  }
}

export function ignoreUpdate(version) {
  const value = { version, until: Date.now() + IGNORE_MS }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(UPDATE_IGNORE_KEY, JSON.stringify(value))
    } catch {
      /* localStorage can be unavailable in private mode */
    }
  }
  return value
}

export function isUpdateSuppressed(ignored, latestVersion) {
  return Boolean(
    ignored
    && latestVersion
    && ignored.version === latestVersion
    && ignored.until > Date.now()
  )
}
