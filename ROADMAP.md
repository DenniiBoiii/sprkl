# sprkl roadmap

*Last updated 2026-12-27. Newest priorities first. Shipped items stay for
context; the wiki explains how to use them.*

## Release policy

**2.0 is reserved for the full public release.** The 1.x line stays the public
development line until the launch checklist below is done. No 2.0 tag, build,
changelog entry or download link exists before then.

2.0 is cut only when:

- Calls and messaging parity is finished: reconnect, in-call safety,
  beauty/retouch, group controls, and captions for replays.
- Live at scale has a decision: an SFU/edge plan, or a documented small-room
  limit that the product actually keeps.
- Every known release-blocking bug is closed. No "fix it in the next release".
- Security review: key rotation, HSTS on every subdomain, a backup restore
  drill, and a dependency audit.
- The website and desktop workspace read as the same product.
- Store builds are signed or the sideload path is documented as the supported
  one, with install instructions that match.
- Age assurance is ready for the regions that require it, with ID as the last
  resort and no evidence stored.
- Docs cover self-hosting, moderation, data export/delete, and an incident
  contact.
- A public launch checklist exists with named owners.

## Distribution

**Status: Android builds are signed with our own key and ship from our own
repository. Store accounts are pending.**

- v1.2.76 replaced the Android debug key with a release key
  (`CN=sprkl`, SHA-256 `0F:95:9C:D0:...:F5:B1`). Builds before it cannot update
  over it and need one uninstall.
- The self-hosted F-Droid compatible repository is live at
  `https://sprkl.site/fdroid/repo`, refreshed every six hours by
  `sprkl-fdroid-sync.sh` from the published manifest.
- The official F-Droid MR (!61454) was closed on 2026-12-10: the template was
  not followed and the app has not been in public for three months. Resubmit
  after 2027-03-04 with the template completed.
- Google Play and Apple developer accounts are waiting on funds. Play needs the
  same release key; Apple needs a paid team for TestFlight.

## Age assurance

**Status: 18+ enforced everywhere. Regional checks are built and waiting on a
provider.**

- Every signup is checked against `MIN_AGE_YEARS`, which is 18 on the public
  server and configurable for a self-hosted node.
- A declared date of birth of 25 or older is recorded as silent inference.
- With `AGE_ASSURANCE=au` and a real `AGE_PROVIDER`, Australian accounts aged 18
  to 24 get a confirmation sheet. The order is device signal, selfie estimate,
  mobile account, and government ID last. Accounts stay read-only until a check
  passes.
- Nothing from a provider is stored except method, result, region and reference.
  See `server/age.ts` and the `AgeVerification` table.
- Direction chosen: **Yoti** for the selfie estimate (UK, B Corp, image deleted
  immediately) and **ConnectID** for the ID last resort (Australian banks return
  one over-18 claim, no document leaves the bank). Persona is the alternative
  orchestration layer.
- Excluded on ownership or R&D grounds: AU10TIX (Tel Aviv HQ), Incode (Tel Aviv
  office, Identiq acquisition), Sumsub (Tel Aviv office).
- Left to do: connect the Yoti adapter and ConnectID, then add the Play and App
  Store age signals once those accounts exist. The vendor register and
  attestation checklist live with the provider decision notes.

## Now / next

### Latest (v1.2.83 to v1.2.84)
- The public website was redesigned in v1.2.84 around a quiet white canvas, a
  giant greeting that cycles through fourteen languages, and floating pill
  navigation. Every landing section, the wiki, privacy, copyright and the
  F-Droid repository page share the new light style. The changelog moved to
  `/changelog`, and the host-network signup moved into the wiki host article.
- The Security centre is live in the owner console. It scans the app's npm
  lockfile and the API image's Debian packages against OSV and the CVE Program
  on a schedule, explains each open advisory's impact on the app, the server
  and users, and prepares drop-in fixes for review. It never patches the live
  server on its own.
- Break-in signals (failed sign-ins, failed signup puzzles, honeypot hits,
  attack tools, path probes, owner-console attempts) are recorded per minute
  per source network prefix, never a full address, kept 90 days, with an
  audit trail of owner-console actions.
- Posture checks cover mail TLS, staff two-factor coverage, HSTS on the public
  site, alert delivery, TURN ownership and GitHub fix delivery.

### Latest (v1.2.81 to v1.2.82)
- Group calls gained host controls in v1.2.81: a participants sheet, remove one
  person, and lock the room to new joiners. A dropped leg is rebuilt twice with
  a fresh negotiation before its tile is removed.
- Captions for replays and every other video post shipped in v1.2.82. A
  self-hosted whisper.cpp worker transcribes the stored video on the server,
  one job at a time, and the feed renders the WebVTT track with sprkl type.
  Captions start on, a CC pill turns them off per device, and the pending dot
  clears when the track is ready. Audio stays on the box; the temp WAV is
  deleted after the run.

### Latest (v1.2.71 to v1.2.80)
- The site gained a glass desktop-window hero, a repository page at
  `/fdroid/repo`, and a wiki install article. The download section states the
  Android update path instead of hiding it behind a disclosure.
- Android builds moved from the debug key to a real release key in v1.2.76.
  Builds before it need one uninstall, then a fresh install.
- The self-hosted F-Droid compatible repository went live, with a sync script
  on a six-hour cron and a size check so a rebuilt APK still replaces the old
  one.
- Call looks (Soft, Warm, Film, Mono), mark a message request read without
  accepting, an eight second group call grace period, and a Messages header
  that fits at 390 and 360 pixels.
- sprkl is now 18 and over, enforced by the server. Signup gained a 17 bit
  proof-of-work challenge, a honeypot and per-connection limits, with no
  third-party captcha.
- Sign-in, 2FA and password reset are rate limited, the API has an origin
  allowlist and stricter headers, and training crawlers are refused.
- Regional age assurance is built: silent inference for clearly adult dates of
  birth, a confirmation sheet for Australian 18 to 24 year olds, read-only until
  it passes, and government ID only as the last option.
- Sign-in limits now count failures only and clear on success, so a fumbled
  password cannot lock out the right one.

### Latest (v1.2.63 to v1.2.70)
- Call effects rebuilt around real subject segmentation, not a face circle.
  Blur, Aurora and Night, plus low light and voice clarity in one sheet.
  Voice isolation no longer leaves the other person hearing silence.
- Calls run cooler: compositors repaint at the camera's 24fps rather than the
  display refresh rate, effects capture at 540x960, and every peer caps
  outbound video at about 1.1 Mbps and 24fps.
- Photo editor for pulses and circles: text, stickers, GIPHY GIFs (posted as a
  five-second loop), freehand drawing and photo stickers on a 9:16 stage. It
  works on new photos and on one already uploaded.
- Event posters at 4:5, added while creating an event or from the card, shown
  on the card and opened full size. The wiki has a sizing table for every
  asset.
- Profile link with a leaving-sprkl interstitial, visible hostname, no
  referrer and no shorteners.
- Anti-spam limits for comments, posts, DMs, follows and reports, with
  duplicate detection, link and mention caps, and a first-day friction window.
- Messages keeps the section switch in the header; the composer opens the
  details screen immediately with upload progress in a strip.
- Calls: fixed a peer-factory regression, added ICE-restart reconnect with a
  Reconnecting state, and an in-call Safety sheet (report or block).
- Chat folders moved to the server so they sync between devices. Groups can be
  filed in the same folders. The inbox badge now includes pending requests.

### Interface and navigation
**Status: bottom dock redesigned in v1.2.54 to v1.2.59; editor transitions in
v1.2.60.**

Shipped:

- A floating graphite dock with a raised active puck. The active icon rises
  into the puck and the previous icon drops back into the bar.
- The dock is a memoized local component, so a tap paints the nav before the
  heavier tab screen renders. Tab centres are cached, not read during a tap.
- The Messages/Create capsule sits below the puck and the icons above it, so
  the puck can cross the middle without being clipped.
- Safe-area placement and 16 to 22px of feed clearance above the puck.
- Dissolve transitions between editor clips, with text and music re-timed to
  the shortened bake.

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
**Status: live replays save to drafts (v1.2.46) and can be published from the
recap (v1.2.53). Host WebRTC star.**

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

- A public replay library. The one-tap 10-second clip button shipped in
  v1.2.54.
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
**Status: nested threads, custom device folders, warm call transfer, video
voicemail, an encrypted-media badge, call looks, group host controls and
replay captions shipped through v1.2.82. Remaining: live captions while a
call or live is running.**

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

Shipped in v1.2.47 to v1.2.50:

- Editor split uses the exact preview frame under the playhead.
- Feed rail and caption sit tight above the bottom nav.
- Message header decluttered into Search, calls and one options menu.
- Only the latest outgoing message says Seen; older messages show their time.
- “Sent on DD/MM/YY at 5:50 PM” dividers separate later messages.
- Chat options includes View profile and Block.

Shipped in v1.2.51:

- Warm call transfer from Call effects: add the new person, leave once they
  connect, and host passes automatically so the other two stay in the call.
- Video voicemail from an incoming call: record up to 15 seconds and send it
  as a video message.
- iOS keyboard accessory bar removed; tap outside a field to dismiss.
- Duplicate or reconnected call offers no longer reject a live call as busy.

Shipped in v1.2.52:

- Calls show an Encrypted badge while media is connected (WebRTC DTLS-SRTP).

Shipped in v1.2.53:

- Live recap has Post replay, which publishes the local recording through the
  normal composer. It is still saved to drafts as well.
- Thread view follows replies to replies, indents them, labels who each reply
  answers, and can reply again from inside the sheet.
- Up to 8 custom chat folders, device-local, with Organise in folder in chat
  options.

Next, in rough priority order:

- **Call controls:** beauty and filters (shipped as call looks).
- **Group calls:** host controls shipped; a larger participant cap still needs
  real-device testing and an SFU.
- **Reliability:** 1:1 ICE restart and group leg rebuild shipped.
- **Accessibility and safety:** replay captions shipped in v1.2.82; live
  captions during a call need realtime transcription on the same host.
  Sign-language friendly layout and block/report inside a call are still open.
- **Message polish:** custom folders now sync across devices and groups use
  the same folders (v1.2.70).
- **Presence and inbox:** one unread badge across DMs and requests (v1.2.70).

### Group call follow-ups
**Status: shipped as a small mesh, with host controls and reconnect.**

- Group call history in the Calls tab (shipped).
- Host controls shipped in v1.2.81: a participants sheet, remove one person,
  and lock the room so new people cannot join. Mute all was already there.
- Reconnect shipped in v1.2.81: a failed leg is rebuilt with a fresh
  negotiation twice before its tile is dropped, matching the 1:1 reconnect.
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
- Timeline: keyframes are still open. Ripple delete, split at the playhead,
  multi-track layers, audio waveforms and a beat grid shipped through
  v1.2.52; dissolve transitions shipped in v1.2.60.
- Colour: LUT/filter packs, tint/vignette/grain, HSL/curves, auto-enhance,
  low-light. Brightness/contrast/saturation/warmth and Sunset/Forest/Cyber/
  Film shipped in v1.2.36/v1.2.42.
- Effects: greenscreen/cutout, background blur, stabilisation, beauty/retouch,
  motion text, stickers/GIFs.
- Audio: beat sync, auto-cut to beat, voice effects, voice translation/dubbing
  and ducking. Waveforms and a manual beat grid shipped in v1.2.52.
- Templates: Clean, Bold, Film, Neon and Soft shipped in v1.2.52. Still open:
  CapCut-style shareable templates, JumpCut-style smart edit, and long-clip
  highlight detection.
- Captions: auto captions for video posts and replays shipped in v1.2.82
  (self-hosted whisper.cpp). Still open: translation, styled caption editing,
  text-to-speech, and realtime captions while a live or call is running.
- Publish: edit posted video, publish preview, cloud drafts.
- Collaboration: stitch/duet/remix and co-authored posts.

## Self-host and network

- One-command self-host installer (shipped in v1.2.61 as
  `deploy/selfhost.sh`; writes `.env`, generates secrets, builds the stack).
- US media edge on community hardware.
- Postgres read replica and read-only repeater API.
- Regional coturn on repeaters.
- Node registry with signed node cards.
- Optional federation, starting with public posts only. See `NODES.md`.

## Security

- Security centre (v1.2.83): the owner console watches the npm lockfile and
  the image's Debian packages against OSV and the CVE Program, explains
  impact in sprkl's terms, prepares drop-in fixes for review, and records
  break-in signals per network prefix. It never auto-patches the live server.
- Hybrid post-quantum TLS is on (`X25519MLKEM768`). See `QUANTUM.md`.
- Post-quantum signatures when the CA ecosystem ships them.
- Backup encryption is available through `BACKUP_PASSPHRASE`; key rotation
  review remains.
- HSTS is live for the apex and www without `includeSubDomains`; revisit after
  every subdomain is confirmed HTTPS-only.
- Still open: the security drills for launch (backup restore, key rotation
  note, dependency audit review of major upgrades flagged `MAJOR`).

## Product

- Account email: verification, password resets, opt-in activity mail, and
  owner alerts (shipped).
- Business account applications (shipped) and a proper onboarding flow after
  approval.
- Shared moderation notes across a team.
- A public changelog and roadmap (this file is the source).
- Better offline behaviour for drafts and media.
