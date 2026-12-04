// Which Glint server this app talks to.
//
// Precedence: a server the user picked on the connect screen (saved in
// localStorage, so a custom connection survives restarts) → VITE_API_BASE /
// VITE_WS_BASE from .env (used when bundling the app for a specific server,
// e.g. the hosted Glint build) → this machine's dev server.
//
// The value is read once at module load; the connect screen reloads the page
// after saving a different server so every module picks it up.

const SERVER_KEY = "glint.server";
const CONNECTED_KEY = "glint.connected";

// When the app is loaded from another device (e.g. a phone opening
// http://192.168.1.170:5173), "localhost" would point at that device, not this
// machine. So fall back to whatever host served the page, keeping the API on
// :3001. Local dev on localhost still resolves to localhost.
function lanBase(proto) {
  if (typeof window === "undefined") return null;
  const { hostname, protocol } = window.location;
  if (!hostname || hostname === "localhost" || hostname === "127.0.0.1") return null;
  // Capacitor's Android WebView serves the app from https://localhost, so the
  // hostname check above already covers it. Skip non-http(s) schemes too.
  if (!/^https?:$/.test(protocol)) return null;
  const httpProto = proto === "ws" ? (protocol === "https:" ? "wss:" : "ws:") : protocol;
  return `${httpProto}//${hostname}:3001`;
}

export function defaultServer() {
  return {
    api: import.meta.env.VITE_API_BASE || lanBase("http") || "http://localhost:3001",
    ws: import.meta.env.VITE_WS_BASE || lanBase("ws") || "ws://localhost:3001/ws",
    name: "Glint",
  };
}

export function readSavedServer() {
  try {
    const saved = JSON.parse(localStorage.getItem(SERVER_KEY) || "null");
    if (saved && typeof saved.api === "string" && typeof saved.ws === "string") return saved;
  } catch {
    // Corrupted entry → fall through to the default.
  }
  return null;
}

export function activeServer() {
  return readSavedServer() ?? defaultServer();
}

// Saves a custom server and marks the connect step done. The caller reloads
// the page afterwards (module-level API_BASE/WS_BASE are captured at import).
export function saveCustomServer(apiUrl) {
  const trimmed = apiUrl.trim().replace(/\/+$/, "");
  const wsUrl = trimmed.replace(/^http/, "ws") + "/ws";
  let name = "Custom server";
  try {
    name = new URL(trimmed).hostname;
  } catch {
    // Keep the fallback label if the URL doesn't parse.
  }
  localStorage.setItem(SERVER_KEY, JSON.stringify({ api: trimmed, ws: wsUrl, name }));
  localStorage.setItem(CONNECTED_KEY, "1");
}

// Marks the connect step done for the default server (no override saved).
export function markConnected() {
  localStorage.setItem(CONNECTED_KEY, "1");
}

export function isConnected() {
  return localStorage.getItem(CONNECTED_KEY) === "1";
}

// Go back to the connect screen (e.g. from the login screen) so the server
// choice can be changed without a reload.
export function clearConnected() {
  localStorage.removeItem(CONNECTED_KEY);
}
