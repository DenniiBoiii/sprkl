// Device / platform detection for the public website and the web app.
//
// The marketing site and the app share one bundle, so this runs before the
// first render and stamps the platform onto <html>. CSS and the landing page
// read those attributes to show the right download and to give phones the
// full-bleed, safe-area-aware "installed app" shape instead of the desktop
// window frame.
//
// Detection is deliberately conservative: an iPad reports a desktop Safari
// user-agent, so touch-capable Macs are treated as iOS tablets.

function ua() {
  return typeof navigator === "undefined" ? "" : navigator.userAgent || "";
}

export function isNativeApp() {
  if (typeof window === "undefined") return false;
  if (window.Capacitor?.isNativePlatform?.()) return true;
  const proto = window.location?.protocol || "";
  return proto === "capacitor:" || proto === "ionic:" || proto === "file:";
}

export function detectPlatform() {
  if (typeof navigator === "undefined") return "desktop";
  const agent = ua();
  const touchMac = /Macintosh/.test(agent) && (navigator.maxTouchPoints || 0) > 1;
  if (/iPad|iPhone|iPod/.test(agent) || touchMac) return "ios";
  if (/Android/.test(agent)) return "android";
  return "desktop";
}

export function isMobileDevice() {
  if (isNativeApp()) return true;
  if (typeof navigator === "undefined") return false;
  if (detectPlatform() !== "desktop") return true;
  // Small Windows tablets / ChromeOS convertibles also report touch. Treat
  // "phone-sized or touch-first" as mobile for layout purposes.
  return /Mobile|Tablet|IEMobile|Opera Mini/i.test(ua());
}

export function isStandalone() {
  if (typeof window === "undefined") return false;
  try {
    return window.matchMedia?.("(display-mode: standalone)").matches
      || window.matchMedia?.("(display-mode: fullscreen)").matches
      || window.navigator.standalone === true;
  } catch {
    return false;
  }
}

export function detectBrowser() {
  const agent = ua();
  if (/Edg\//.test(agent)) return "edge";
  if (/OPR\/|Opera/.test(agent)) return "opera";
  if (/Firefox\/|FxiOS/.test(agent)) return "firefox";
  if (/CriOS|Chrome\//.test(agent)) return "chrome";
  if (/Safari\//.test(agent)) return "safari";
  return "browser";
}

export function platformLabel(platform = detectPlatform()) {
  if (platform === "ios") return "iPhone / iPad";
  if (platform === "android") return "Android";
  return "Desktop";
}

// Apply the attributes once, at startup. Safe to call more than once.
export function applyPlatformAttributes() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const platform = detectPlatform();
  root.dataset.platform = platform;
  root.dataset.browser = detectBrowser();
  root.dataset.mobile = String(isMobileDevice());
  root.dataset.native = String(isNativeApp());
  root.dataset.standalone = String(isStandalone());
}

export function appPath() {
  return "/app";
}

// A feedprint/pulse/event link was written before /app existed (and native
// share sheets keep the site origin), so send those to the app route with the
// query and hash intact.
export function appDeepLink(pathname = window.location.pathname, search = window.location.search, hash = window.location.hash) {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean.startsWith("/app")) return null;
  const isFeedprint = /(?:^|[?&])feedprint=/.test(search);
  const isPulse = /^#pulse-/.test(hash);
  const isEvent = /^\/events\//.test(clean);
  if (!isFeedprint && !isPulse && !isEvent) return null;
  return `/app${search}${hash}`;
}
