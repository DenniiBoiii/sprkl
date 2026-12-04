// Haptic feedback for the parts of the app you touch most.
//
// Native builds use @capacitor/haptics, which maps to the iOS Taptic Engine and
// Android's Vibrator. Browsers fall back to navigator.vibrate where it exists
// (Android Chrome/WebView); iOS Safari has no API, so it simply does nothing.
//
// The vocabulary is deliberately small:
//   tap      a button was pressed
//   select   a segmented control or tab changed
//   send     a message or post actually left the device
//   success  a post finished, a call connected
//   warning  something failed or was rejected
//   tick     one very light pulse when a feed item snaps into view
//
// All of it is gated by a user preference stored on the device, and a short
// cooldown so a fast scroll cannot turn into a buzz.

import { Capacitor } from "@capacitor/core"
import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics"

const PREF_KEY = "glint.haptics"
const native = Capacitor.isNativePlatform()
let lastAt = 0

export function isHapticsEnabled() {
  try {
    return localStorage.getItem(PREF_KEY) !== "0"
  } catch {
    return true
  }
}

export function setHapticsEnabled(enabled) {
  try {
    localStorage.setItem(PREF_KEY, enabled ? "1" : "0")
  } catch {
    // Storage can be unavailable in private mode; the in-memory default stands.
  }
}

function allowed(cooldown = 30) {
  if (!isHapticsEnabled()) return false
  const now = Date.now()
  if (now - lastAt < cooldown) return false
  lastAt = now
  return true
}

function vibrate(pattern) {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return
  // Chrome logs a console error when vibrate is called outside a user gesture
  // (for example, an incoming call). Skip those instead of polluting the
  // console; native builds use the Capacitor plugin and are unaffected.
  if (navigator.userActivation && !navigator.userActivation.isActive) return
  try { navigator.vibrate(pattern) } catch { /* permission or policy */ }
}

async function impact(style, pattern, cooldown) {
  if (!allowed(cooldown)) return
  if (native) {
    try {
      await Haptics.impact({ style })
      return
    } catch {
      // Fall through to the browser motor.
    }
  }
  vibrate(pattern)
}

async function notify(type, pattern, cooldown) {
  if (!allowed(cooldown)) return
  if (native) {
    try {
      await Haptics.notification({ type })
      return
    } catch {
      // Fall through.
    }
  }
  vibrate(pattern)
}

export function hapticTap() {
  return impact(ImpactStyle.Light, 8, 40)
}

export function hapticSelect() {
  if (!allowed(50)) return
  if (native) {
    Haptics.selectionChanged().catch(() => vibrate(10))
    return
  }
  vibrate(10)
}

export function hapticSend() {
  return impact(ImpactStyle.Medium, 18, 120)
}

export function hapticSuccess() {
  return notify(NotificationType.Success, [12, 40, 18], 250)
}

export function hapticWarning() {
  return notify(NotificationType.Warning, [22, 60, 22], 250)
}

export function hapticTick() {
  return impact(ImpactStyle.Light, 4, 90)
}
