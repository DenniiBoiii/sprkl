// Where the API lives, resolved once at startup by src/servers.js (connect
// screen choice → VITE_API_BASE → this machine's dev server).
import { activeServer } from "./servers";

const API_BASE = activeServer().api;
const TOKEN_KEY = "glint_token";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

async function request(path, options = {}) {
  const token = getToken();
  const headers = { "Content-Type": "application/json", ...options.headers };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(body.error || `Request to ${path} failed: ${res.status}`);
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

// --- Auth ---

export async function signup({ username, password, displayName, dateOfBirth, email, captcha, website }) {
  const result = await request("/auth/signup", {
    method: "POST",
    body: JSON.stringify({ username, password, displayName, dateOfBirth, email, captcha, website }),
  });
  setToken(result.token);
  return result.user;
}

export async function getAgeStatus() {
  return request("/auth/age");
}

export async function verifyAge(method, payload) {
  return request("/auth/age/verify", {
    method: "POST",
    body: JSON.stringify({ method, payload }),
  });
}

// Proof-of-work puzzle for the signup form. Solved in the browser; see
// src/proofOfWork.js.
export async function getSignupChallenge() {
  return request("/auth/challenge");
}

export async function login({ username, password }) {
  const result = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  // With 2FA on, the server returns a short-lived pending session and no user
  // yet. Store the token so the follow-up verify call can use it, and tell the
  // caller to collect a code.
  setToken(result.token);
  if (result.twoFactorRequired) return { twoFactorRequired: true };
  return { user: result.user };
}

export async function verifyTwoFactor(code) {
  const result = await request("/auth/2fa/verify", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
  setToken(result.token);
  return result.user;
}

// --- Device-to-device QR sign-in ---

export function startQrLogin() {
  return request("/auth/qr/start", { method: "POST" });
}

export function getQrLoginStatus(code, verifier) {
  return request(`/auth/qr/status?code=${encodeURIComponent(code)}&verifier=${encodeURIComponent(verifier)}`);
}

export function approveQrLogin(code) {
  return request("/auth/qr/approve", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

export async function logout() {
  try {
    await request("/auth/logout", { method: "POST" });
  } finally {
    clearToken();
  }
}

export async function getMe() {
  const result = await request("/auth/me");
  return result.user;
}

// --- App data ---

export function getSounds(query) {
  const qs = query ? `?q=${encodeURIComponent(query)}` : "";
  return request(`/sounds${qs}`).then((result) => result.sounds ?? []);
}

export function getSoundPulses(audio) {
  return request(`/sounds/pulses?audio=${encodeURIComponent(audio)}`).then((result) => result.pulses ?? []);
}

export function getPulses(feedprintCode) {
  // An optional feedprint code re-ranks the same pool through someone's shared
  // lens (see GET /feedprints/:code). No code = your own feed.
  const qs = feedprintCode ? `?feedprint=${encodeURIComponent(feedprintCode)}` : "";
  return request(`/pulses${qs}`);
}

// Captions for a video pulse. GET returns { status, lang, vtt }; POST asks
// the server to transcribe an existing video (owner only).
export function getPulseCaptions(pulseId) {
  return request(`/pulses/${pulseId}/captions`);
}

export function requestPulseCaptions(pulseId) {
  return request(`/pulses/${pulseId}/captions`, { method: "POST" });
}

export function getCircles() {
  return request("/circles");
}

export function getCircleAnalytics(pulseId) {
  return request(`/circles/${pulseId}/analytics`);
}

// Creator analytics for the signed-in user. Country/local hour are derived on
// the device; the server stores only aggregate-friendly fields.
export function getMyAnalytics(days = 30) {
  return request(`/me/analytics?days=${days}`);
}

// Live rooms. Media is peer-to-peer over the DM socket's signalling relay;
// these endpoints only advertise active rooms and history.
export function getLiveRooms() {
  return request("/live");
}

export function getMyLiveHistory() {
  return request("/me/live");
}

export function reportLiveUser(liveId, userId, message) {
  return request(`/live/${liveId}/report`, {
    method: "POST",
    body: JSON.stringify({ userId, message }),
  });
}

export function recordPulseView(pulseId, { country, localHour } = {}) {
  return request(`/pulses/${pulseId}/view`, {
    method: "POST",
    body: JSON.stringify({ country, localHour }),
  });
}

export function getAudiences() {
  return request("/me/audiences");
}

export function createAudience({ name, memberIds }) {
  return request("/me/audiences", {
    method: "POST",
    body: JSON.stringify({ name, memberIds }),
  });
}

export function deleteAudience(id) {
  return request(`/me/audiences/${id}`, { method: "DELETE" });
}

export function toggleLike(pulseId) {
  return request(`/pulses/${pulseId}/like`, { method: "PATCH" });
}

export function toggleBookmark(pulseId) {
  return request(`/pulses/${pulseId}/bookmark`, { method: "PATCH" });
}

export function toggleRepost(pulseId) {
  return request(`/pulses/${pulseId}/repost`, { method: "PATCH" });
}

export function getUsers(query) {
  const qs = query ? `?q=${encodeURIComponent(query)}` : "";
  return request(`/users${qs}`);
}

export function getUserProfile(userId) {
  return request(`/users/${userId}`);
}

export function getFollowers(userId) {
  return request(`/users/${userId}/followers`);
}

export function getFollowing(userId) {
  return request(`/users/${userId}/following`);
}

// Native push registration (Android FCM / iOS APNs). The client re-registers
// on every launch because tokens rotate.
export function registerPushToken({ token, platform }) {
  return request("/me/push-token", {
    method: "POST",
    body: JSON.stringify({ token, platform }),
  });
}

export function unregisterPushToken(token) {
  return request("/me/push-token", {
    method: "DELETE",
    body: JSON.stringify({ token }),
  });
}

export function updateMe(partial) {
  return request("/me", {
    method: "PATCH",
    body: JSON.stringify(partial),
  });
}

// Profile anthem: set from a pasted Spotify track link (the server snapshots
// title/artist/artwork from Spotify's public oEmbed), or clear. Resolves to
// { anthem }, null when cleared.
export function setAnthem(url) {
  return request("/me/anthem", {
    method: "PATCH",
    body: JSON.stringify({ url }),
  });
}

export function clearAnthem() {
  return request("/me/anthem", {
    method: "PATCH",
    body: JSON.stringify({ clear: true }),
  });
}

export function followUser(userId) {
  return request("/follows", {
    method: "POST",
    body: JSON.stringify({ followedId: userId }),
  });
}

export function unfollowUser(userId) {
  return request(`/follows/${userId}`, { method: "DELETE" });
}

// --- Create / share / circles ---

// Absolute URL for a stored media key. `videoKey`/`thumbnailKey` come back from
// the feed/circles/upload endpoints; "placeholder" is the legacy seed value
// (rendered as a gradient) and has no file behind it.
export function mediaUrl(key) {
  if (!key || key === "placeholder") return null;
  return `${API_BASE}/media/${key}`;
}

// Raw segment upload for the multi-clip editor. Returns { clipKey }.
export function uploadClip(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/media/clip`);
    const token = getToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", file.type || "video/webm");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new Error(body.error || "Couldn’t upload that clip"));
    };
    xhr.onerror = () => reject(new Error("Upload failed, check your connection"));
    xhr.send(file);
  });
}

// Bake a timeline of clip edits into one final spec-compliant video.
// Upload a full-frame transparent PNG (text/sticker layer) for the stitch.
export function uploadOverlay(file) {
  const token = getToken();
  return fetch(`${API_BASE}/media/overlay`, {
    method: "POST",
    headers: { "Content-Type": "image/png", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Couldn’t upload that layer");
    return body;
  });
}

export function stitchClips(clips, overlays = [], audio = [], transition = "none") {
  return request("/media/stitch", {
    method: "POST",
    body: JSON.stringify({ clips, overlays, audio, transition }),
  });
}

// Upload a music file or recorded voiceover for the stitch bake.
export function uploadAudio(file) {
  const token = getToken();
  return fetch(`${API_BASE}/media/audio`, {
    method: "POST",
    headers: { "Content-Type": file.type || "audio/mpeg", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Couldn’t upload that audio");
    return body;
  });
}

// Upload a video file to the media pipeline. Uses XHR (not fetch) purely so the
// browser reports real upload progress. The server transcodes synchronously and
// responds with the stored keys + the probe-derived duration/aspect ratio; the
// caller then posts the Pulse with those keys.
//
// `effects` are the composer's editor choices (lens/speed/flip/trim window).
// They ride along as query params and get baked into the file during the same
// transcode, so what plays back is a plain video, no playback special-casing.
// Only non-default values are sent, which keeps the URL (and the server's
// parsing) trivially readable in the network log.
export function uploadVideo(file, { onProgress, effects } = {}) {
  const params = new URLSearchParams();
  if (effects) {
    if (effects.lens && effects.lens !== "none") params.set("lens", effects.lens);
    if (effects.speed && effects.speed !== 1) params.set("speed", String(effects.speed));
    if (effects.flip) params.set("flip", "1");
    if (Number.isFinite(effects.start) && effects.start > 0) params.set("start", String(effects.start));
    if (Number.isFinite(effects.end)) params.set("end", String(effects.end));
    for (const key of ["brightness", "contrast", "saturation", "warmth"]) {
      if (Number.isFinite(effects[key]) && effects[key] !== 0) params.set(key, String(effects[key]));
    }
  }
  const query = params.toString();

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/media/upload${query ? `?${query}` : ""}`);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    const token = getToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };

    xhr.onload = () => {
      let body = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // non-JSON error body, fall through to the generic message below
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      const err = new Error(body.error || `Upload failed (${xhr.status})`);
      err.status = xhr.status;
      reject(err);
    };
    xhr.onerror = () => reject(new Error("Upload failed, is the server running?"));
    xhr.onabort = () => reject(new Error("Upload cancelled"));

    xhr.send(file);
  });
}

export function createPulse({ videoKey, thumbnailKey, caption, audioLabel, topics, hashtags, circle, aiScan, mediaType, photos, audienceId }) {
  return request("/pulses", {
    method: "POST",
    body: JSON.stringify({
      videoKey,
      thumbnailKey,
      caption,
      audioLabel,
      topics,
      hashtags,
      circle,
      aiScan,
      mediaType,
      photos,
      audienceId,
    }),
  });
}

export function sharePulse(pulseId) {
  return request(`/pulses/${pulseId}/share`, { method: "POST" });
}

// Upload one slide of a photo post. Same XHR progress pattern as uploadVideo;
// the server returns { photoKey, thumbnailKey, width, height } after re-encoding.
export function uploadPhoto(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/media/photo`);
    xhr.setRequestHeader("Content-Type", file.type || "image/jpeg");
    const token = getToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      const err = new Error(body.error || `Upload failed (${xhr.status})`);
      err.status = xhr.status;
      reject(err);
    };
    xhr.onerror = () => reject(new Error("Upload failed, check your connection"));
    xhr.onabort = () => reject(new Error("Upload cancelled"));
    xhr.send(file);
  });
}

// Upload an event poster. The server crops it to 4:5 (1080×1350) and strips
// location metadata, so the client only has to send the image.
export function uploadPoster(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/media/poster`);
    xhr.setRequestHeader("Content-Type", file.type || "image/jpeg");
    const token = getToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      const err = new Error(body.error || `Upload failed (${xhr.status})`);
      err.status = xhr.status;
      reject(err);
    };
    xhr.onerror = () => reject(new Error("Upload failed, check your connection"));
    xhr.onabort = () => reject(new Error("Upload cancelled"));
    xhr.send(file);
  });
}

// --- Feedprints (shareable feed-tuning snapshots) ---

export function getFeedprintPreview() {
  return request("/me/feedprint/preview").then((r) => r.snapshot);
}

export function createFeedprint() {
  return request("/me/feedprints", { method: "POST" });
}

export function getMyFeedprints() {
  return request("/me/feedprints").then((r) => r.feedprints ?? []);
}

export function getFeedprint(code) {
  return request(`/feedprints/${encodeURIComponent(code)}`);
}

export function applyFeedprint(code) {
  return request(`/feedprints/${encodeURIComponent(code)}/apply`, { method: "POST" });
}

export function revokeFeedprint(code) {
  return request(`/me/feedprints/${encodeURIComponent(code)}`, { method: "DELETE" });
}


// Upload a profile photo (GIF/JPEG/PNG/WebP). Returns { avatarKey }.
export async function uploadAvatar(file) {
  const token = getToken();
  const res = await fetch(`${API_BASE}/media/avatar`, {
    method: "POST",
    headers: { "Content-Type": file.type || "image/*", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Couldn't upload that photo");
  }
  return res.json();
}

// Upload a profile banner image (GIF/JPEG/PNG/WebP). Returns { bannerKey }.
export async function uploadBanner(file) {
  const token = getToken();
  const res = await fetch(`${API_BASE}/media/banner`, {
    method: "POST",
    headers: { "Content-Type": file.type || "image/*", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Banner upload failed");
  }
  return res.json();
}

export function markSeen(pulseId) {
  return request(`/pulses/${pulseId}/seen`, { method: "POST" });
}

// --- Comments ---

export function getComments(pulseId) {
  return request(`/pulses/${pulseId}/comments`);
}

export function postComment(pulseId, { content, type = "TEXT", parentId = null }) {
  return request(`/pulses/${pulseId}/comments`, {
    method: "POST",
    body: JSON.stringify({ content, type, parentId }),
  });
}

export function deleteComment(commentId) {
  return request(`/comments/${commentId}`, { method: "DELETE" });
}

export function toggleCommentLike(commentId) {
  return request(`/comments/${commentId}/like`, { method: "PATCH" });
}

// --- Settings (personal content controls) ---

export function getSettings() {
  return request("/me/settings");
}

export function updateSettings(partial) {
  return request("/me/settings", {
    method: "PATCH",
    body: JSON.stringify(partial),
  });
}

// --- Account email ---

export function setEmail(email) {
  return request("/me/email", {
    method: "PATCH",
    body: JSON.stringify({ email }),
  });
}

export function removeEmail() {
  return request("/me/email", { method: "DELETE" });
}

export function resendEmailVerification() {
  return request("/me/email/resend", { method: "POST" });
}

export function forgotPassword(identifier) {
  return request("/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify(identifier.includes("@") ? { email: identifier } : { username: identifier }),
  });
}

export function resetPassword(token, password) {
  return request("/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  });
}

// --- Security: two-factor auth + active sessions ---

export function getTwoFactorStatus() {
  return request("/me/2fa");
}

export function setupTwoFactor() {
  return request("/me/2fa/setup", { method: "POST" });
}

export function enableTwoFactor(code) {
  return request("/me/2fa/enable", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

export function disableTwoFactor(password) {
  return request("/me/2fa/disable", {
    method: "POST",
    body: JSON.stringify({ password }),
  });
}

export function getSessions() {
  return request("/me/sessions");
}

export function revokeSession(id) {
  return request(`/me/sessions/${id}`, { method: "DELETE" });
}

export function revokeOtherSessions() {
  return request("/me/sessions", { method: "DELETE" });
}

// --- Privacy: follow requests, block, mute ---

export function getFollowRequests() {
  return request("/me/follow-requests");
}

export function acceptFollowRequest(id) {
  return request(`/me/follow-requests/${id}/accept`, { method: "POST" });
}

export function rejectFollowRequest(id) {
  return request(`/me/follow-requests/${id}/reject`, { method: "POST" });
}

export function getBlocks() {
  return request("/me/blocks");
}

export function blockUser(blockedId) {
  return request("/me/blocks", {
    method: "POST",
    body: JSON.stringify({ blockedId }),
  });
}

export function unblockUser(userId) {
  return request(`/me/blocks/${userId}`, { method: "DELETE" });
}

export function getMutes() {
  return request("/me/mutes");
}

export function muteUser(mutedId) {
  return request("/me/mutes", {
    method: "POST",
    body: JSON.stringify({ mutedId }),
  });
}

export function unmuteUser(userId) {
  return request(`/me/mutes/${userId}`, { method: "DELETE" });
}

// --- Data export & account deletion ---

export function exportMyData() {
  return request("/me/export");
}

// Media export: mint a short-lived single-use token, then let the browser
// stream the ZIP directly from the API.
export function createMediaExportToken() {
  return request("/me/export/media", { method: "POST" });
}

export function mediaExportUrl(token) {
  return `${API_BASE}/me/export/media?token=${encodeURIComponent(token)}`;
}

export function deleteAccount(password) {
  return request("/me", {
    method: "DELETE",
    body: JSON.stringify({ password }),
  });
}

// --- DMs ---

export function getConversations() {
  return request("/dm/conversations");
}

export function getCalls() {
  return request("/dm/calls");
}

export function getMessageRequests() {
  return request("/dm/requests");
}

export function acceptMessageRequest(id) {
  return request(`/dm/requests/${id}/accept`, { method: "POST" });
}

export function declineMessageRequest(id) {
  return request(`/dm/requests/${id}/decline`, { method: "POST" });
}

export function markMessageRequestRead(id) {
  return request(`/dm/requests/${id}/read`, { method: "POST" });
}

export function getThread(userId) {
  return request(`/dm/thread/${userId}`);
}

export function editMessage(id, content) {
  return request(`/dm/messages/${id}`, { method: "PATCH", body: JSON.stringify({ content }) });
}

export function deleteMessage(id) {
  return request(`/dm/messages/${id}`, { method: "DELETE" });
}

export function pinMessage(partnerId, messageId) {
  return request(`/dm/thread/${partnerId}/pin`, { method: "POST", body: JSON.stringify({ messageId }) });
}

export function unpinMessage(partnerId) {
  return request(`/dm/thread/${partnerId}/pin`, { method: "DELETE" });
}

export function setChatPreference(partnerId, prefs) {
  return request(`/dm/thread/${partnerId}/preferences`, { method: "PATCH", body: JSON.stringify(prefs) });
}

export function scheduleMessage(partnerId, { content, scheduledAt, mediaKey = null }) {
  return request(`/dm/thread/${partnerId}/schedule`, {
    method: "POST",
    body: JSON.stringify({ content, scheduledAt, ...(mediaKey ? { mediaKey } : {}) }),
  });
}

export function cancelScheduledMessage(id) {
  return request(`/dm/scheduled/${id}`, { method: "DELETE" });
}

export function createGroup({ name, memberIds }) {
  return request("/groups", {
    method: "POST",
    body: JSON.stringify({ name, memberIds }),
  });
}

export function getGroups() {
  return request("/groups");
}

export function getGroup(groupId) {
  return request(`/groups/${groupId}`);
}

export function sendGroupMessage(groupId, content, replyToId = null, mediaKey = null, mediaType = null, fileMeta = null) {
  return request(`/groups/${groupId}/messages`, {
    method: "POST",
    body: JSON.stringify({
      content,
      ...(replyToId ? { replyToId } : {}),
      ...(mediaKey ? { mediaKey, mediaType } : {}),
      ...(fileMeta ? { fileName: fileMeta.name, fileSize: fileMeta.size, fileMime: fileMeta.mime } : {}),
    }),
  });
}

export function editGroupMessage(groupId, messageId, content) {
  return request(`/groups/${groupId}/messages/${messageId}`, { method: "PATCH", body: JSON.stringify({ content }) });
}

export function deleteGroupMessage(groupId, messageId) {
  return request(`/groups/${groupId}/messages/${messageId}`, { method: "DELETE" });
}

export function pinGroupMessage(groupId, messageId) {
  return request(`/groups/${groupId}/pin`, { method: "PATCH", body: JSON.stringify({ messageId }) });
}

export function unpinGroupMessage(groupId) {
  return request(`/groups/${groupId}/pin`, { method: "DELETE" });
}

export function leaveGroup(groupId) {
  return request(`/groups/${groupId}/leave`, { method: "POST" });
}

export function deleteGroup(groupId) {
  return request(`/groups/${groupId}`, { method: "DELETE" });
}

export function getUnreadDms() {
  return request("/dm/unread");
}

// --- Chat folders (server-backed, so they follow the account) ---

export function getChatFolders() {
  return request("/me/chat-folders").then((r) => (Array.isArray(r?.folders) ? r.folders : []));
}

export function createChatFolder(name) {
  return request("/me/chat-folders", { method: "POST", body: JSON.stringify({ name }) });
}

export function renameChatFolder(id, name) {
  return request(`/me/chat-folders/${id}`, { method: "PATCH", body: JSON.stringify({ name }) });
}

export function deleteChatFolder(id) {
  return request(`/me/chat-folders/${id}`, { method: "DELETE" });
}

export function assignChatFolder({ kind, targetId, folderId }) {
  return request("/me/chat-folders/assign", {
    method: "POST",
    body: JSON.stringify({ kind, targetId, folderId }),
  });
}

// --- Notifications (in-app activity feed) ---

export function getNotifications() {
  return request("/notifications");
}

export function getConfig() {
  return request("/config");
}

export function updateAdminConfig(partial) {
  return request("/admin/config", {
    method: "PATCH",
    body: JSON.stringify(partial),
  });
}

// --- Security centre (owner only) ---

export function getSecurityCentre() {
  return request("/admin/security");
}

export function startSecurityScan() {
  return request("/admin/security/scan", { method: "POST" });
}

export function dismissSecurityFinding(id) {
  return request(`/admin/security/findings/${id}/dismiss`, { method: "POST" });
}

export function restoreSecurityFinding(id) {
  return request(`/admin/security/findings/${id}/restore`, { method: "POST" });
}

// Prepares a drop-in fix: moves the named packages (or every fixable one)
// as far as the project's version ranges allow, verifies the new versions
// against the advisory database, and returns the change list. With a GitHub
// token configured on the server it also opens a pull request.
export function prepareSecurityFix(packages) {
  return request("/admin/security/fix", {
    method: "POST",
    body: JSON.stringify({ packages: packages ?? [] }),
  });
}

// Downloads a prepared fix's lockfile. Auth stays in the header (never the
// URL, which would land in access logs) and the file is saved via a blob.
export async function downloadSecurityFix(id) {
  const res = await fetch(`${API_BASE}/admin/security/fixes/${id}/lockfile`, {
    headers: { Authorization: `Bearer ${getToken() ?? ""}` },
  });
  if (!res.ok) throw new Error("That download failed");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "package-lock.json";
  a.click();
  URL.revokeObjectURL(url);
}

export function getSecurityHistory() {
  return request("/admin/security/history");
}

// Same header-auth approach for the activity export.
export async function downloadSecurityActivity() {
  const res = await fetch(`${API_BASE}/admin/security/events.csv`, {
    headers: { Authorization: `Bearer ${getToken() ?? ""}` },
  });
  if (!res.ok) throw new Error("That download failed");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "sprkl-security-activity.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export function markNotificationsRead(id = null) {
  return request(id ? `/notifications/${id}/read` : "/notifications/read", {
    method: "POST",
  });
}

// --- Reports, moderation, appeals ---

export function reportContent({ resource, resourceId, reason, details }) {
  return request("/reports", {
    method: "POST",
    body: JSON.stringify({ resource, resourceId, reason, details }),
  });
}

export function getMyModeration() {
  return request("/me/moderation");
}

export function getMyReports() {
  return request("/me/reports");
}

export function submitAppeal(flagId, message) {
  return request("/appeals", {
    method: "POST",
    body: JSON.stringify({ flagId, message }),
  });
}

export function getModerationQueue() {
  return request("/moderation/queue");
}

export function resolveFlag(flagId, resolution, note) {
  return request(`/moderation/flags/${flagId}/resolve`, {
    method: "POST",
    body: JSON.stringify({ resolution, note }),
  });
}

export function getModerationAppeals() {
  return request("/moderation/appeals");
}

export function getModerationStats() {
  return request("/moderation/stats");
}

export function getModerationUsers(q = "") {
  return request(`/moderation/users?q=${encodeURIComponent(q)}`);
}

export function resolveAppeal(appealId, status, decisionNote) {
  return request(`/moderation/appeals/${appealId}/resolve`, {
    method: "POST",
    body: JSON.stringify({ status, decisionNote }),
  });
}

export function suspendUser(userId, reason, days) {
  return request(`/moderation/users/${userId}/suspend`, {
    method: "POST",
    body: JSON.stringify({ reason, days }),
  });
}

export function unsuspendUser(userId) {
  return request(`/moderation/users/${userId}/unsuspend`, { method: "POST" });
}

// --- Owner console (ADMIN only) ---

export function adminListUsers(q = "", page = 0) {
  return request(`/admin/users?q=${encodeURIComponent(q)}&page=${page}`);
}

export function adminCreateResetLink(userId) {
  return request(`/admin/users/${userId}/reset-link`, { method: "POST" });
}

export function applyForBusiness(data) {
  return request("/business-applications", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function adminListBusinessApplications() {
  return request("/admin/business-applications");
}

export function reviewBusinessApplication(id, status) {
  return request(`/admin/business-applications/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export function adminSetVerified(userId, revoke = false) {
  return request(`/admin/users/${userId}/verify`, {
    method: "POST",
    body: JSON.stringify({ revoke }),
  });
}

export function adminSetRole(userId, role) {
  return request(`/admin/users/${userId}/role`, {
    method: "POST",
    body: JSON.stringify({ role }),
  });
}

export function getAdminAnalytics(days = 30) {
  return request(`/admin/analytics?days=${days}`);
}

// Passport stamps
export function getPassport() {
  return request("/stamps");
}

export function collectStamp(targetId) {
  return request(`/stamps/${targetId}/collect`, { method: "POST" });
}

export function adminSetStamp(userId, enabled, code) {
  return request(`/admin/users/${userId}/stamp`, {
    method: "POST",
    body: JSON.stringify({ enabled, code }),
  });
}

export function uploadFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/media/file`);
    const token = getToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name || "file"));
    xhr.setRequestHeader("X-File-Mime", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      reject(new Error(body.error || `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Upload failed, check your connection"));
    xhr.onabort = () => reject(new Error("Upload cancelled"));
    xhr.send(file);
  });
}

// Upload a cover frame captured from the finished video.
export function uploadCover(file) {
  const token = getToken();
  return fetch(`${API_BASE}/media/cover`, {
    method: "POST",
    headers: { "Content-Type": "image/png", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Couldn’t upload that cover");
    return body;
  });
}

// Stamp design library
export function getStampDesigns() {
  return request("/stamps/designs");
}

export function uploadStampDesign(file) {
  const token = getToken();
  return fetch(`${API_BASE}/media/stamp-design`, {
    method: "POST",
    headers: { "Content-Type": "image/png", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Couldn’t upload that design");
    return body;
  });
}

export function submitStampDesign({ name, code, imageKey }) {
  return request("/stamps/designs/submit", {
    method: "POST",
    body: JSON.stringify({ name, code, imageKey }),
  });
}

export function getAdminStampDesigns() {
  return request("/admin/stamp-designs");
}

export function reviewStampDesign(id, status) {
  return request(`/admin/stamp-designs/${id}/review`, {
    method: "POST",
    body: JSON.stringify({ status }),
  });
}

// --- Events ---

export function createEvent(data) {
  return request("/events", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function getEvents(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null) qs.append(k, String(v));
  });
  return request(`/events?${qs.toString()}`);
}

export function getEvent(id) {
  return request(`/events/${id}`);
}

export function updateEvent(id, data) {
  return request(`/events/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteEvent(id) {
  return request(`/events/${id}`, { method: "DELETE" });
}

export function rsvpEvent(id, status) {
  return request(`/events/${id}/rsvp`, {
    method: "POST",
    body: JSON.stringify({ status }),
  });
}

export function cancelRsvp(id) {
  return request(`/events/${id}/rsvp`, { method: "DELETE" });
}

export function getEventAttendees(id) {
  return request(`/events/${id}/attendees`);
}

export function getMyEvents(tab = "created") {
  return request(`/me/events?tab=${tab}`);
}
