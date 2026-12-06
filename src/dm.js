import { getToken } from "./api";
import { activeServer } from "./servers";

// Tiny event-bus wrapper around the DM WebSocket (server/dm.ts protocol).
// One connection for the whole app lifetime while logged in — the inbox
// badge, the conversation list, and an open thread all key off this single
// socket, so a message lighting up your phone arrives wherever the app hangs.

// Live DM socket, resolved like the API base (see src/servers.js).
const WS_BASE = activeServer().ws;

let ws = null;
let reconnectTimer = null;
let reconnectDelay = 1500;
// Signals (live/call offer, answer, ICE) sent before the socket opens used to
// vanish. Queue them and flush on connect so a deep-linked live or a fast
// accept still negotiates.
let pendingSignals = [];

const listeners = new Map();

function emit(type, payload) {
  const set = listeners.get(type);
  if (!set) return;
  set.forEach((fn) => {
    try {
      fn(payload);
    } catch {
      /* a bad listener must never break delivery */
    }
  });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    open();
  }, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, 15000);
}

function open() {
  const token = getToken();
  if (!token) return;
  ws = new WebSocket(`${WS_BASE}?token=${encodeURIComponent(token)}`);

  ws.onopen = () => {
    reconnectDelay = 1500;
    emit("open", null);
    const queued = pendingSignals;
    pendingSignals = [];
    for (const payload of queued) {
      try { ws?.send(JSON.stringify(payload)); } catch { /* socket closed again */ }
    }
  };

  ws.onmessage = (e) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (msg.kind === "sent") emit("sent", { tempId: msg.tempId, message: msg.message });
    else if (msg.kind === "dm") emit("message", msg.message);
    else if (msg.kind === "read") emit("read", msg);
    else if (msg.kind === "error") emit("error", { tempId: msg.tempId, message: msg.message });
    else if (msg.kind === "group-message") emit("group-message", msg);
    else if (typeof msg.kind === "string" && (msg.kind.startsWith("message-request") || msg.kind.startsWith("group-call-") || msg.kind.startsWith("live-"))) emit(msg.kind, msg);
    else if (typeof msg.kind === "string" && ["message-edited", "message-deleted", "group-message-edited", "group-message-deleted", "typing", "group-typing", "group-pinned", "chat-pinned", "scheduled-sent"].includes(msg.kind)) emit(msg.kind, msg);
    else if (typeof msg.kind === "string" && msg.kind.startsWith("call-")) emit(msg.kind, msg);
  };

  ws.onclose = () => {
    ws = null;
    scheduleReconnect();
  };

  ws.onerror = () => {
    try {
      ws && ws.close();
    } catch {
      /* closing already */
    }
  };
}

export function dmConnect() {
  const token = getToken();
  if (!token) return;
  dmDisconnect();
  open();
}

export function dmDisconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ws) {
    try {
      ws.close();
    } catch {
      /* already closing */
    }
    ws = null;
  }
}

export const dm = {
  on(type, fn) {
    let set = listeners.get(type);
    if (!set) {
      set = new Set();
      listeners.set(type, set);
    }
    set.add(fn);
  },

  off(type, fn) {
    listeners.get(type)?.delete(fn);
  },

  send(to, content, tempId, extra = {}) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ kind: "send", to, content, tempId, ...extra }));
    } else {
      emit("error", { tempId, message: "Not connected — the message didn't send. Give it a moment." });
    }
  },

  read(withUserId) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ kind: "read", with: withUserId }));
    }
  },

  // WebRTC signalling relay (offer/answer/ICE/end/reject) over the same
  // authenticated socket as messages.
  signal(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    } else {
      pendingSignals.push(payload);
      if (pendingSignals.length > 60) pendingSignals.shift();
    }
  },
};