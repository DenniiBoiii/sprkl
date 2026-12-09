// Native push is intentionally absent from this build.
//
// Android remote push in Capacitor runs through Firebase Cloud Messaging,
// which pulls Google Play Services into the APK. F-Droid does not accept
// proprietary blobs, and the app never had a google-services.json, so the
// registration path could not work. In-app notifications and the DM socket
// still work while the app is open. A self-hosted push transport (for example
// UnifiedPush) can fill this gap without a proprietary dependency.
import * as api from "./api";

const TOKEN_KEY = "glint.pushToken";

export function currentPushToken() {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_KEY) || "null");
  } catch {
    return null;
  }
}

export async function initPush() {
  return () => {};
}

export async function teardownPush() {
  const saved = currentPushToken();
  if (saved?.token) {
    api.unregisterPushToken(saved.token).catch(() => {});
  }
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}
