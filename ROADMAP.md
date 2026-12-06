# sprkl roadmap

*Last updated 2026-12-07. Newest priorities first. Shipped items stay for
context; the wiki explains how to use them.*

## Now / next

### Settings, data and live centre
**Status: shipped in v1.2.17.**

- Settings reordered: creator analytics and Care Centre on top, stamp design
  at the bottom.
- Security, privacy, feed & algorithm, data, and the danger zone now live in
  Care Centre → Controls.
- Your data exports every video and photo as a ZIP with a post manifest.
- Live status sits above the creator's username; the floating Live pill is
  gone. Live centre has Live now / past lives, and the recorder has a
  Pulse/Circles/Live setup step before going live.

### Care Centre and creator analytics
**Status: shipped in v1.2.14.**

- Care Centre for every account: submitted reports, country-aware support
  lines, appeals guidance, and public transparency links.
- Creator analytics: views, viewers, top pulses, viewer countries, age and
  gender buckets, and most-active times.
- First-party view rows (one per person per pulse, no IP or device IDs) with
  small-cohort suppression on demographics.

### Live streaming
**Status: live replays to drafts shipped in v1.2.46 (host WebRTC star).**

Shipped: a Live hub, host camera/mic broadcast to followers, receive-only
viewers, real-time chat, viewer counts, persisted live history, host
moderation, scheduled lives, and up to three guests. Each guest publishes to
the host, who composites the cameras (PiP for one guest, a 2x2 grid for
two or three) and mixes every microphone before fanning it out to viewers.
Viewers still use one peer connection each. Live chat folds into a slim pill
when it goes quiet, so a busy room no longer covers the video. Viewers can
ask to join; the host sees the request on the video and accepts or declines.

Host tools shipped in v1.2.27:

- Layout controls: auto, grid, and host-full, with tap-to-pin guest tiles.
- Slow mode (off/5/15/30s), pinned comments, and an end-of-live recap.

Shipped in v1.2.30:

- Voice-only live from the camera Live tab or the Live centre. Mic only;
  viewers see the host avatar and a voice indicator. Guests are off for now.

Shipped in v1.2.38:

- Guest moderators with mute, kick, and report.
- Stream health: Strong / Fair / Weak.

Shipped in v1.2.44:

- Live cover images from the Live centre setup, shown on live cards.

Shipped in v1.2.46:

- A live is recorded locally and saved to drafts when it ends, ready to post
  as a replay.

Next for live:

- Public live replays/clips and a clip button.
- Slow-mode countdown in chat and more live moderation tools.
- A larger room needs an SFU and recording; TURN config is already wired.

Still open for a public, large-audience version:

- **Ingest:** RTMP or WHIP/WebRTC from OBS and the phone camera.
- **Playback:** HLS or LL-HLS at the edge, with a WebRTC low-latency option.
- **Chat:** reuse the group message socket, with slow mode and moderation.
- **Moderation:** live reports, a delay window, and a hard kill switch.
- **Recording:** optional VOD into the existing media pipeline.
- **Cost:** egress and transcoding are the real constraints. A repeater with
  a media edge is the natural place to terminate streams.
- **Access:** host-only at first, then approved business accounts, then
  everyone if the safety tooling holds.

This is a separate service, not a new button on the composer. It needs its own
capacity plan before it ships.

### Messaging and calls parity
**Status: thread view and folder tabs shipped in v1.2.46. Remaining: call
transfer, captions, beauty filters, voicemail.**

The DM side already has text, GIFs/stickers, voice notes, message requests,
receipts, group messages, 1:1 audio/video calls, small group calls, call
history, and a country-aware support path. It is missing a lot of what
WhatsApp, Instagram, Messenger, FaceTime and Telegram treat as basics.

Shipped in v1.2.25:

- Camera flip in 1:1 video calls (front/back, without dropping the call).

Shipped in v1.2.26:

- 1:1 calls minimize into a floating card so you can keep using the app.
- Screen share in 1:1 video calls on supported browsers.
- Echo cancellation, noise suppression, and auto gain are requested by
  default.
- Group video calls start reliably again, with camera flip and a short
  network-drop grace period.

Shipped in v1.2.27:

- Typing indicators in 1:1 and group chats.
- Edit and delete for your own messages with tombstones and an edited label.
- Copy text from any message.

Shipped in v1.2.28:

- Group calls: tap a participant to pin/spotlight them, raise a hand, send
  reactions, share your screen, and (as host) mute everyone else.
- 1:1 calls: reactions.

Shipped in v1.2.29:

- Search inside a conversation.
- Forward a message to a DM or a group.
- The drafts box has search, sort, storage size, and clear all.

Shipped in v1.2.31:

- Pinned messages in 1:1 chats (shared with both people) and groups.
- Per-chat mute for 1 hour, 8 hours, or 1 week. Push and email pause;
  in-app messages still arrive.

Shipped in v1.2.32:

- Archive a chat and open the Archived list; restore it from the same
  settings sheet.
- Group calls highlight the active speaker.

Shipped in v1.2.33:

- Reply to any message in a 1:1 or group chat. The bubble shows the quoted
  message and who wrote it, and the quote survives a reload.

Shipped in v1.2.34:

- Attach a photo in a 1:1 chat. Upload progress, a real image bubble, and the
  photo survives a reload. Replies to a photo show “Photo” as the quote.

Shipped in v1.2.35:

- Photo attachments in group chats, with progress, image bubbles, and a
  “Photo” preview in the group list.

Shipped in v1.2.36:

- Circles ring labels and the story header show the custom circle name the
  poster chose.
- Editor colour adjustments: brightness, contrast, saturation, and warmth,
  with a live preview and the same values baked into the upload.
- Chats have All / Unread filters with an unread count.
- 1:1 and group calls show a Good / Fair / Poor quality indicator.

Shipped in v1.2.37:

- Schedule a 1:1 message for 1 hour, 8 hours, tomorrow at 9, or a custom
  time. A scheduled strip shows pending sends and lets you cancel them.
- Search inside a group chat.

Shipped in v1.2.38:

- Live guest moderators: the host can promote a guest, and moderators can
  mute, kick, and report viewers.
- Live stream health shows Strong / Fair / Weak to the host.
- Call waiting: a second caller gets a waiting banner. Switch ends the
  current call and answers the new one; decline sends busy.

Shipped in v1.2.39:

- Record a 1:1 call with a consent notice. The other person sees a recording
  banner. Video composites both cameras; audio mixes both sides. The file
  downloads when recording stops or the call ends.

Shipped in v1.2.40:

- Portrait-style background blur in 1:1 video calls, with a sharp center and
  a soft-focus background.
- TURN is configurable through `TURN_URL`, `TURN_USERNAME`, and
  `TURN_CREDENTIAL`; `/config` serves the ICE server list to calls and lives.
  Without env config the public relay fallback stays in place.

Shipped in v1.2.41:

- Call effects: blur, Aurora and Night backgrounds, low-light boost, torch,
  and voice isolation.
- Add someone to an active 1:1 call; it becomes a group call and rings both
  people.
- Schedule a call for later and get a device reminder with Call now.

Shipped in v1.2.42:

- All/Unread in Messages are centred and evenly sized.
- Care Centre tabs are centred and spaced for larger screens.
- New editor looks: Sunset, Forest, Cyber, and Film, baked server-side.

Shipped in v1.2.43:

- Attach any file up to 50MB in 1:1 and group chats. The bubble shows the
  name and size, downloads from the original file, and survives reloads.

Shipped in v1.2.44:

- Live cover images from the Live centre setup, shown on live cards.
- The photo-carousel “swipe for N photos” hint moved to the left so the
  report flag no longer covers it.

Shipped in v1.2.45:

- The photo hint now sits inline with the report flag.

Shipped in v1.2.46:

- All / Unread / Archived tabs in Messages.
- Tap a quoted reply to open the thread view with the root message and its
  replies.
- Live recordings save to drafts when the live ends.

Next, in rough priority order:

- **Call controls:** beauty and filters.
- **Group calls:** more host controls and a larger participant cap.
- **Reliability:** automatic reconnect with an ice-restart and a clear
  "reconnecting" state.
- **Call handling:** transfer and video voicemail.
- **Accessibility and safety:** live captions/transcription, sign-language
  friendly layout, block/report inside a call, and an end-to-end encryption
  indicator.
- **Message polish:** full nested threads and custom folders.
- **Presence and inbox:** a unified unread badge across DMs and requests.

### Group call follow-ups
**Status: shipped as a small mesh.**

- Group call history in the Calls tab (shipped).
- A region-aware TURN relay served through `GET /api/config`.
- Raise the participant cap only after testing on real devices.
- A larger room needs an SFU; the mesh is for small circles.

### Message requests follow-ups
**Status: shipped.**

- A Requests badge on the dock, not just inside Messages.
- A "mark as read" action without accepting.
- Optional auto-decline for accounts under a reputation threshold.

### Presence follow-ups
**Status: shipped.**

- A per-account "show online status" switch.
- Last-seen granularity controls (now / recently / hidden).
- Presence in group member lists.

## Editor

**Project drafts shipped in v1.2.22.** The camera deck and the editor project
save together: clips, trim, speed, text/sticker layers, music/voice tracks,
caption, topics and hashtags all reopen in the same state.

**Draft box shipped in v1.2.29:** search, sort by newest/oldest/largest,
device storage size, and clear all. The editor also saves from inside the
timeline.

Next editor improvements, learned from TikTok's NLE/CutSame editor and
Instagram's JumpCut/IGLU editor:

- A save-draft action from every editor step and select-all/delete-selected.
- Timeline: ripple delete, split at playhead, multi-track layers, keyframes,
  transitions, audio waveform, beat markers.
- Colour: LUT/filter packs, tint/vignette/grain, HSL/curves, auto-enhance,
  low-light. Brightness/contrast/saturation/warmth and Sunset/Forest/Cyber/
  Film shipped in v1.2.36/v1.2.42.
- Effects: greenscreen/cutout, background blur, stabilisation, beauty/retouch,
  motion text, stickers/GIFs.
- Audio: beat sync, auto-cut to beat, voice effects, voice translation/dubbing,
  ducking, waveform.
- Templates: CapCut-style templates, JumpCut-style smart edit, long-clip
  highlight detection.
- Captions: auto captions, translation, styled captions, text-to-speech.
- Publish: edit posted video, publish preview, cloud drafts.
- Collaboration: stitch/duet/remix and co-authored posts.

## Self-host and network

- One-command self-host installer (Docker Compose bundle).
- US media edge on community hardware.
- Postgres read replica and read-only repeater API.
- Regional coturn on repeaters.
- Node registry with signed node cards.
- Optional federation, starting with public posts only. See `NODES.md`.

## Security

- Hybrid post-quantum TLS is on (`X25519MLKEM768`). See `QUANTUM.md`.
- Post-quantum signatures when the CA ecosystem ships them.
- Backup encryption and key rotation review.
- HSTS after every subdomain is confirmed HTTPS-only.

## Product

- Account email: verification, password resets, opt-in activity mail, and
  owner alerts (shipped).
- Business account applications (shipped) and a proper onboarding flow after
  approval.
- Shared moderation notes across a team.
- A public changelog and roadmap (this file is the source).
- Better offline behaviour for drafts and media.
