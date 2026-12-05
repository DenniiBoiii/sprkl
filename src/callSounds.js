import callConnectingUrl from "./assets/calls/callconnecting.mp3"
import defaultRingtoneUrl from "./assets/calls/defaultringtone.mp3"
import callEndUrl from "./assets/calls/callendsound.mp3"

// One shared audio layer for calls. Keeping the elements outside React means
// the end tone can finish after the call sheet unmounts, and a new call can
// silence any leftover loop before it starts.
let connecting = null
let ringtone = null
let endTone = null

function ensure() {
  if (typeof Audio === "undefined") return
  if (!connecting) {
    connecting = new Audio(callConnectingUrl)
    connecting.loop = true
    connecting.preload = "auto"
  }
  if (!ringtone) {
    ringtone = new Audio(defaultRingtoneUrl)
    ringtone.loop = true
    ringtone.preload = "auto"
  }
  if (!endTone) {
    endTone = new Audio(callEndUrl)
    endTone.loop = false
    endTone.preload = "auto"
  }
}

function start(audio) {
  if (!audio) return
  if (!audio.paused) return
  try {
    audio.currentTime = 0
    audio.play().catch(() => {})
  } catch {
    /* best-effort: mobile audio can need a gesture */
  }
}

function stop(audio, reset = true) {
  if (!audio) return
  try {
    audio.pause()
    if (reset) audio.currentTime = 0
  } catch {
    /* ignore */
  }
}

export function startConnectingSound() {
  ensure()
  stop(ringtone)
  start(connecting)
}

export function startRingtoneSound() {
  ensure()
  stop(connecting)
  start(ringtone)
}

export function stopConnectingSound() {
  stop(connecting)
}

export function stopRingtoneSound() {
  stop(ringtone)
}

export function stopCallLoops() {
  stop(connecting)
  stop(ringtone)
}

// Play the end tone once, even if the call sheet is about to unmount.
export function playCallEndSound() {
  ensure()
  stopCallLoops()
  if (!endTone) return
  try {
    endTone.currentTime = 0
    endTone.play().catch(() => {})
  } catch {
    /* ignore */
  }
}

// Used when a new call mounts, so a previous end tone can't bleed into it.
export function stopAllCallSounds() {
  stopCallLoops()
  stop(endTone)
}

// Call on the first user gesture to give mobile browsers a chance to unlock
// the shared audio elements before an incoming call arrives.
export function primeCallSounds() {
  ensure()
  // Never interrupt a call sound that is already playing. The first gesture
  // can be Answer or Decline, and priming at that moment would pause it.
  if ((connecting && !connecting.paused) || (ringtone && !ringtone.paused) || (endTone && !endTone.paused)) return
  for (const audio of [connecting, ringtone, endTone]) {
    if (!audio) continue
    try {
      audio.muted = true
      audio.play().then(() => {
        audio.pause()
        audio.currentTime = 0
        audio.muted = false
      }).catch(() => {
        audio.muted = false
      })
    } catch {
      audio.muted = false
    }
  }
}
