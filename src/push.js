// Native push registration for the Capacitor shell (Android FCM / iOS APNs).
//
// Web builds don't register here — the browser Notification API is a separate
// product surface. On native, this runs once per launch because device tokens
// rotate; the server upserts by token.
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import * as api from "./api";

const TOKEN_KEY = "glint.pushToken";

export function currentPushToken() {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_KEY) || "null");
  } catch {
    return null;
  }
}

export async function initPush({ onNotification, onAction } = {}) {
  if (!Capacitor.isNativePlatform()) return () => {};

  const platform = Capacitor.getPlatform(); // "ios" | "android"
  if (platform !== "ios" && platform !== "android") return () => {};

  const listeners = [];

  try {
    const perm = await PushNotifications.requestPermissions();
    if (perm.receive !== "granted") return () => {};

    listeners.push(
      await PushNotifications.addListener("registration", (token) => {
        const value = token?.value;
        if (!value) return;
        try {
          localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: value, platform }));
        } catch {
          // Private mode / storage pressure — the push still works this session.
        }
        api.registerPushToken({ token: value, platform }).catch((err) => {
          console.warn("push token registration failed", err?.message ?? err);
        });
      }),
    );

    listeners.push(
      await PushNotifications.addListener("registrationError", (err) => {
        console.warn("push registration error", err);
      }),
    );

    listeners.push(
      await PushNotifications.addListener("pushNotificationReceived", (notification) => {
        onNotification?.(notification);
      }),
    );

    listeners.push(
      await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
        onAction?.(action?.notification);
      }),
    );

    await PushNotifications.register();
  } catch (err) {
    // Missing google-services.json (Android) or APNs entitlement (iOS) ends up
    // here — log and keep the app fully usable, just without remote push.
    console.warn("push unavailable", err?.message ?? err);
    for (const listener of listeners) {
      listener.remove?.().catch?.(() => {});
    }
    return () => {};
  }

  return () => {
    for (const listener of listeners) {
      listener.remove?.().catch?.(() => {});
    }
  };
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
