// Public changelog shown on the homepage. Newest first. Keep entries short,
// specific, and honest: every line should be a thing a person can actually do
// or notice in the build.

export const CHANGELOG = [
  {
    version: "1.2.16",
    date: "2026-12-05",
    title: "True fingerprint QR codes",
    items: [
      "Feedprint and QR sign-in codes now use a real fingerprint treatment: overlapping ridge dashes, circular finder rings, and a four-module quiet zone.",
      "The in-app scanner now uses ZXing, which reads the ridge design reliably where the previous decoder could not.",
      "Codes are generated locally, so feedprint links and two-minute sign-in codes stay private and work offline.",
    ],
  },
  {
    version: "1.2.15",
    date: "2026-12-05",
    title: "Live rooms and QR sign-in",
    items: [
      "Live: go live to the people who follow you, watch from the Live hub, chat in real time, and see the viewer count.",
      "Live rooms are host-only WebRTC and small by design. Camera and mic stay on the host; viewers are receive-only.",
      "Sign in on a new device with a QR: the signed-out device shows a code, and a phone that’s already signed in approves it from Settings → Security.",
      "Feedprint sharing now shows a fingerprint-styled QR code, and the feedprint sheet has a scanner for opening a friend’s code.",
      "QR sign-in codes are single-use and expire after two minutes; the desktop keeps a separate verifier so a photo of the code can’t mint a session.",
    ],
  },
  {
    version: "1.2.14",
    date: "2026-12-05",
    title: "Care Centre and creator analytics",
    items: [
      "New Care Centre in Settings for everyone: your submitted reports, country-aware emergency and support lines, appeals guidance, and public transparency links.",
      "The report sheet now surfaces country-specific support lines when a safety reason is selected.",
      "Creator analytics in Settings: views, viewers, top pulses, viewer countries, and the times your audience is most active.",
      "Optional, private gender identity under Settings → About you powers inclusive, grouped audience demographics.",
      "Views are first-party and counted once per person per pulse, with no IP addresses or device IDs. Small demographic groups stay hidden.",
    ],
  },
  {
    version: "1.2.13",
    date: "2026-12-05",
    title: "Cleaner report flow and avatars",
    items: [
      "Removed the em dashes from reporting and moderation messages.",
      "Suggested circles in search now show a proper avatar or an intentional fallback instead of a blank circle.",
    ],
  },
  {
    version: "1.2.12",
    date: "2026-12-05",
    title: "A calmer comment composer",
    items: [
      "GIPHY quick stickers now sit above the comment box, with larger thumbnails.",
      "The comment box lifts with the on-screen keyboard instead of hiding behind it.",
      "Added a visible send button and removed the em dash from the comment hint.",
    ],
  },
  {
    version: "1.2.11",
    date: "2026-12-05",
    title: "GIPHY stickers in comments",
    items: [
      "The emoji reaction row is now five trending GIPHY stickers, plus a searchable sticker picker.",
      "Stickers are requested with GIPHY's safe rating, and the picker shows GIPHY attribution.",
      "Existing custom sticker reactions still render in old comments.",
    ],
  },
  {
    version: "1.2.10",
    date: "2026-12-05",
    title: "Group call history",
    items: [
      "Group calls now appear in the Calls tab with the group name, host, duration, and how many people joined.",
      "Tap a group call row to open the group, or use the call button to start a new one.",
    ],
  },
  {
    version: "1.2.9",
    date: "2026-12-05",
    title: "No more stray ringtone",
    items: [
      "Fixed the call ringtone firing when you tapped the Messages icon.",
      "Call sounds now start only when an actual call screen is open.",
    ],
  },
  {
    version: "1.2.8",
    date: "2026-12-05",
    title: "Call sounds",
    items: [
      "The caller hears a looping connecting tone until the call is answered or hung up.",
      "Incoming calls play a default ringtone until answered, declined, or ended.",
      "Every call, incoming or outgoing, plays a short end tone when it finishes.",
      "The tones cover one-to-one and group calls.",
    ],
  },
  {
    version: "1.2.7",
    date: "2026-12-05",
    title: "The new iOS app icon",
    items: [
      "The iPhone and iPad app icon now uses the new graphite, glow, and spark mark.",
    ],
  },
  {
    version: "1.2.6",
    date: "2026-12-05",
    title: "Searchable follower lists and reliable avatars",
    items: [
      "Followers and following lists can be searched by name or username when the profile owner allows it.",
      "New Privacy setting: searchable follower lists. Owners can always search their own lists.",
      "Fixed missing and broken profile photos across the app. A failed image now falls back to the gradient and person icon instead of an empty box.",
      "Follower and following lists now show real profile photos, with the same fallback.",
    ],
  },
  {
    version: "1.2.5",
    date: "2026-12-05",
    title: "Password recovery that works without an email",
    items: [
      "The owner console can issue a one-time password reset link for any account, even when no recovery email is on file.",
      "Password reset now works for an unverified recovery email, and completing the reset marks that address verified.",
      "You can log in or request a reset with either your username or your recovery email.",
      "The login field no longer strips the @ from an email address.",
      "Clearer guidance when no reset email arrives: add a recovery email or ask the server owner for a reset link.",
      "Tag people in comments with @username. Tagged accounts get a notification that opens directly to that comment.",
      "Comment notifications for the post author, mentions, and replies now open the exact comment in the thread.",
      "Like comments, with a heart, a live count, and a notification to the comment author.",
      "Profile uploads now load from the server instead of the filtered feed, so a finished post can't disappear after an upload.",
      "Background uploads refresh the profile grid while processing, and ready posts no longer show a stuck Processing overlay.",
      "A startup update notice for beta installs shows the new version, a download link, and a 24-hour ignore that survives restarts.",
    ],
  },
  {
    version: "1.2.4",
    date: "2026-12-04",
    title: "Account email and presence privacy",
    items: [
      "Add an email in Settings, Notifications, then verify it from the link. Activity mail is opt-in and honors the same follows, likes, comments, and messages toggles as push.",
      "Forgot password now sends a single-use reset link that expires in one hour and signs out existing sessions after a reset.",
      "Verification links expire in 24 hours. Resend them from Settings if the first one goes missing.",
      "New business applications and hosting-interest signups now alert the owner by email.",
      "Presence privacy: hide your online dot, and choose whether last seen shows only while online, a recent timestamp, or nothing at all.",
      "Cleaned up the Feed & algorithm wording and refreshed the feed and profile screenshots.",
      "The public homepage now uses a bolder editorial layout with real product screenshots and a clearer build table.",
    ],
  },
  {
    version: "1.2.3",
    date: "2026-12-04",
    title: "Requests, groups, presence, and group calls",
    items: [
      "Message requests: strangers land in Requests, with an accept warning that calls unlock after approval. Declining blocks further sends.",
      "Groups now have their own tab, separate from private chats.",
      "Online status and last seen in chats, calls, and profiles. It updates when the DM socket connects or disconnects.",
      "Group calls from a group thread: ring every member, then join a small peer-to-peer mesh with voice or video tiles.",
      "The vinyl control in the action rail now opens the sound page, same as the audio label. Posts with no audio label open the Sounds library.",
      "Live streaming is now listed in the wiki roadmap.",
      "New /dmca copyright page with a valid notice checklist and an email draft builder, plus a copyright how-to in the wiki.",
    ],
  },
  {
    version: "1.2.2",
    date: "2026-12-04",
    title: "The public door and business applications",
    items: [
      "New homepage statement: the other social media companies gatekept it from you. We are providing it to you.",
      "Business account applications on the registration screen, for teams, brands, venues, media, sports, music, nonprofits, and public-facing creators.",
      "Owners review applications in the owner console under Business accounts, with approve, decline, and reopen.",
      "The wiki now explains the public site, who it is for, and how business accounts work.",
    ],
  },
  {
    version: "1.2.1",
    date: "2026-12-04",
    title: "Haptics, call history, sounds, and a wiki",
    items: [
      "Light haptic feedback on send, like, tab changes, feed snaps, and call connect, with an off switch in Settings.",
      "Messages now has a Chats / Calls switch. The call log shows direction, type, duration, missed calls, and a redial control.",
      "Tap the audio label on a video to open its sound page and see every public pulse using the same sound.",
      "Search now has a sound library: every distinct sound posted, most used first, with one-tap use in the camera.",
      "New /help wiki with 14 how-tos covering posting, circles, sounds, the algorithm, messages, moderation, themes, hosting, and security.",
      "Verified hybrid post-quantum TLS: sprkl.site negotiates X25519MLKEM768 on TLS 1.3.",
    ],
  },
  {
    version: "1.2.0",
    date: "2026-12-04",
    title: "The public site and the desktop workspace",
    items: [
      "New sprkl.site landing page with direct Android APK and unsigned iOS IPA downloads.",
      "Desktop web app with a persistent left rail, a centered feed, and a context column.",
      "Group chats with named groups, member lists, live delivery, and leave or delete.",
      "Self-host waitlist and a network plan for media edges, read replicas, and US repeaters.",
    ],
  },
  {
    version: "1.1.16",
    date: "2026-12-04",
    title: "Real profile photos in Discover",
    items: [
      "The Pulse author bubble and the full-screen viewer render the real avatar.",
      "Legacy `/avatars/...` paths fall back to the gradient instead of a broken image.",
    ],
  },
  {
    version: "1.1.15",
    date: "2026-12-04",
    title: "iOS video calls and a calmer analytics sheet",
    items: [
      "Added a TLS TURN relay and a second STUN server for iOS call reliability.",
      "The remote stream attaches on track, connection, and ICE state, and playback is re-kicked when it becomes visible.",
      "Circle analytics pauses the story clock and video, and the 100% auto-close is guarded while it is open.",
    ],
  },
  {
    version: "1.1.14",
    date: "2026-12-04",
    title: "Inbox avatars and a shared avatar guard",
    items: [
      "Message list and thread header show the partner's real profile photo.",
      "One avatar resolver now serves messages, comments, circles, the story viewer, analytics, and calls.",
    ],
  },
  {
    version: "1.1.13",
    date: "2026-12-04",
    title: "Comment replies and circle previews",
    items: [
      "Comment avatars render real media, and replies work one level deep with cascade delete.",
      "The GIF button is labeled GIF.",
      "Circle rings, headers, and Just-now thumbnails render avatars and post previews.",
    ],
  },
]
