import React, { useEffect, useMemo, useState } from "react"
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, Github, Loader2, Search, Sparkles } from "lucide-react"
import glintLogo from "./assets/glint-logo.png"
import { detectPlatform } from "./device.js"
import "./landing.css"
import "./wiki.css"

const API_BASE =
  import.meta.env.VITE_API_BASE
  || (typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname)
    ? "http://localhost:3001"
    : "/api")

// The host-network signup moved here from the homepage. It writes to the same
// endpoint (POST /hosting-interest) and stays inside the host article so the
// instructions and the form live in one place.
function HostInterestForm() {
  const [email, setEmail] = useState("")
  const [interestState, setInterestState] = useState("idle") // idle | sending | done | error
  const [interestError, setInterestError] = useState(null)

  const submitInterest = async (event) => {
    event.preventDefault()
    if (!email.trim() || interestState === "sending") return
    setInterestState("sending")
    setInterestError(null)
    try {
      const res = await fetch(`${API_BASE}/hosting-interest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), platform: detectPlatform(), source: "wiki" }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || "Could not save that right now")
      }
      setInterestState("done")
    } catch (err) {
      setInterestState("error")
      setInterestError(err.message || "Could not save that right now")
    }
  }

  return (
    <div className="lp-host__form wiki-host-form" id="host-interest">
      <h3>Join the host network</h3>
      <p>Leave an email if you want a hand with the first node, or want to hear when the repeater registry opens.</p>
      {interestState === "done" ? (
        <div className="lp-host__success">
          <span><Check size={16} /></span>
          <div>
            <strong>You’re on the list.</strong>
            <p>We’ll only email you about the host network.</p>
          </div>
        </div>
      ) : (
        <form onSubmit={submitInterest}>
          <label className="lp-sr" htmlFor="wiki-host-email">Email address</label>
          <div className="lp-field">
            <input
              id="wiki-host-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
            />
            <button type="submit" disabled={interestState === "sending"} aria-label="Join the host network">
              {interestState === "sending" ? <Loader2 size={17} className="lp-spin" /> : <ArrowRight size={17} />}
            </button>
          </div>
          {interestError && <p className="lp-field__error">{interestError}</p>}
          <p className="lp-form__fine">No spam. One host-network email, then you can leave the list.</p>
        </form>
      )}
    </div>
  )
}

const ARTICLES = [
  {
    id: "start",
    category: "Start here",
    title: "Create an account and find your circle",
    keywords: "signup login username password profile server connect",
    body: (
      <>
        <p>sprkl runs on a server. On the public site that server is sprkl.site; on a self-hosted node it is whatever domain the owner runs. The connection screen remembers your choice after the first visit.</p>
        <ol>
          <li>Open the web app at <a href="/app">/app</a>, or launch the installed app.</li>
          <li>If this is a fresh install, press <strong>Connect to Sprkl</strong>. To use a private node, paste its API URL instead.</li>
          <li>Create an account with a username and password, or log in.</li>
          <li>Open <strong>You</strong> to add a display name, bio, avatar, banner, and theme.</li>
        </ol>
        <p>Usernames are unique per server. A private node can use the same username as someone on another node because the two servers are separate.</p>
      </>
    ),
  },

  {
    id: "install",
    category: "Start here",
    title: "Install the app and get updates",
    keywords: "install update apk ipa sideload f-droid droid-ify repository store testflight uninstall version",
    body: (
      <>
        <p>sprkl works in a browser at <a href="/app">/app</a> with nothing to install. The apps add camera capture, calls that survive a locked screen, and notifications.</p>
        <h3>Android</h3>
        <ol>
          <li>Open the <a href="/#download">download section</a> and tap <strong>Download APK</strong>.</li>
          <li>Allow installs from your browser when Android asks.</li>
          <li>If a build will not install over an older one, uninstall the old app first. Your account, messages and posts live on the server, so signing back in restores everything.</li>
        </ol>
        <h3>Updates without a store</h3>
        <p>sprkl publishes its own app repository. Add it once and Android installs new builds like any other app:</p>
        <ol>
          <li>Install <a href="https://f-droid.org" target="_blank" rel="noreferrer">F-Droid</a> or Droid-ify.</li>
          <li>Open Settings, then Repositories, then Add repository.</li>
          <li>Paste <code>https://sprkl.site/fdroid/repo</code>. The name can be anything.</li>
          <li>Refresh the repository list. sprkl appears with the current build.</li>
        </ol>
        <p>The index is signed and the client checks it on every refresh. If you want to verify it by hand, the fingerprint is <code>E9:01:A4:0B:1E:41:16:35:42:79:C9:0A:99:7D:1A:46:99:E5:F6:81:1A:6E:3D:11:EF:F8:7B:AF:6E:20:6E:72</code>.</p>
        <p>The repository carries the public sprkl build only. A self-hosted node serves its own app files and does not change where the app comes from.</p>
        <h3>iPhone</h3>
        <p>The iOS build is an unsigned IPA, not an App Store build. Download it on a Mac or PC and install it with <a href="https://sideloadly.io" target="_blank" rel="noreferrer">Sideloadly</a> using your Apple ID. A free Apple ID has to re-sign the app every seven days. TestFlight needs a paid Apple Developer account.</p>
        <h3>When a new version is out</h3>
        <p>Sideloaded builds show an in-app notice with the new version number and a link to the download. Builds installed from the Android repository can update from that notice or from the client.</p>
      </>
    ),
  },
  {
    id: "post",
    category: "Create",
    title: "Post a pulse or a photo set",
    keywords: "post pulse video photo camera editor caption audio draft upload",
    body: (
      <>
        <p>A pulse is a short video or a photo set. Both use the same composer and the same profile grid.</p>
        <ol>
          <li>Press the <strong>plus</strong> control in the dock, or the split create button on desktop.</li>
          <li>Record clips or pick photos. You can switch between video and photo mode inside the camera.</li>
          <li>Trim clips, add text, stickers, looks, and audio, then continue to details.</li>
          <li>Write a caption, add hashtags, and post.</li>
        </ol>
        <h3>Timeline</h3>
        <ul>
          <li>Tap a clip to select it. Drag the white handles to trim.</li>
          <li><strong>Split</strong> cuts at the exact preview frame under the playhead, not a fixed offset.</li>
          <li><strong>Ripple delete</strong> removes a clip and closes the gap in the video, text layers and music cues.</li>
          <li><strong>Duplicate</strong> adds another copy without picking the file again.</li>
          <li>Scroll the timeline to scrub the preview; zoom changes how much time fits on screen.</li>
        </ul>
        <h3>Audio, templates and transitions</h3>
        <p>Music and voiceover tracks draw a real waveform, and the beat grid marks every beat from 60 to 200 BPM. Duck the original camera sound under a music track when you want the music to lead.</p>
        <p>Templates (Clean, Bold, Film, Neon, Soft) apply a look and an editable title in one tap. In <strong>Transition</strong>, choose <strong>Hard cut</strong> or <strong>Dissolve</strong>: each dissolve overlaps the cut by 0.4s, and the editor shows the shorter final length.</p>
        <h3>Drafts and background uploads</h3>
        <p>Finished takes can be saved as drafts on the device. If you leave the composer while an upload is running, sprkl returns to the feed and shows a square Processing tile in your profile grid until the post is ready.</p>
      </>
    ),
  },
  {
    id: "sizes",
    category: "Create",
    title: "Image and video sizes",
    keywords: "sizes dimensions banner avatar profile photo post poster event circle video 1080 1920 1350",
    body: (
      <>
        <p>These are the sizes sprkl is built around. A different size still uploads, but the feed, profile and event cards crop with the ratios below, so anything near an edge can disappear.</p>
        <div className="wiki-table-wrap">
          <table className="wiki-table">
            <thead>
              <tr><th>What</th><th>Suggested size</th><th>Ratio</th><th>Limits and notes</th></tr>
            </thead>
            <tbody>
              <tr><td>Profile photo</td><td>512 × 512</td><td>1:1</td><td>JPG, PNG, WebP or GIF, up to 5MB. Shown in a circle, so keep the face centred.</td></tr>
              <tr><td>Profile banner</td><td>1600 × 800</td><td>2:1</td><td>JPG, PNG, WebP or GIF, up to 8MB. Crop, focus and zoom are adjustable after upload.</td></tr>
              <tr><td>Post photo</td><td>1080 × 1920</td><td>9:16</td><td>Up to 10 photos, 25MB each. The feed is full screen, so keep text inside the middle 80%.</td></tr>
              <tr><td>Post video</td><td>720 × 1280</td><td>9:16</td><td>MP4 or WebM, 5 to 120 seconds, up to 500MB. Baked to 720p on upload.</td></tr>
              <tr><td>Circle photo or video</td><td>1080 × 1920</td><td>9:16</td><td>Same limits as a post. Circles disappear after 24 hours.</td></tr>
              <tr><td>Event poster</td><td>1080 × 1350</td><td>4:5</td><td>JPG, PNG or WebP, up to 15MB. Centre-cropped to 4:5, shown on the event card and opened full size when tapped.</td></tr>
              <tr><td>Message photo</td><td>1440px long edge</td><td>Any</td><td>JPG, PNG or WebP, up to 25MB. Re-encoded and stripped of location data.</td></tr>
              <tr><td>Message file</td><td>Any</td><td>Any</td><td>Up to 50MB, sent byte-for-byte with its original name.</td></tr>
            </tbody>
          </table>
        </div>
        <h3>Event posters</h3>
        <p>Make the poster 1080 × 1350 before you upload it. If the file is another shape, sprkl crops the centre to 4:5, so put the date, venue and lineup in the middle of the canvas. The creator can add or replace a poster from the event card, and anyone can tap the poster to see it full size.</p>
        <h3>Safe margins</h3>
        <p>Leave roughly 10% empty on every edge of a post or circle image. Phones with different screen shapes crop a little more from the top and bottom, and the profile banner loses height on narrow screens.</p>
      </>
    ),
  },
  {
    id: "editor",
    category: "Create",
    title: "Editor timeline, templates, and transitions",
    keywords: "editor timeline split ripple delete duplicate waveform beat grid template transition dissolve keyframe",
    body: (
      <>
        <p>The editor is a small non-linear timeline. Every clip keeps its own trim, speed, look and grade; the finished project is baked once on the server.</p>
        <h3>Moving around</h3>
        <ul>
          <li>Tap a clip to select it; the white handles trim the start and end.</li>
          <li><strong>Split</strong> uses the actual frame playing under the playhead. If the playhead is too close to an edge, sprkl asks you to move it inside the clip.</li>
          <li>Scrolling the timeline seeks the preview to the same spot, so scrubbing and micro-edits line up.</li>
          <li><strong>Ripple delete</strong> closes the gap across video, text layers and music cues. Duplicate keeps the same source without a re-upload.</li>
        </ul>
        <h3>Sound</h3>
        <p>Music and voiceover tracks draw their real waveform. The beat grid runs from 60 to 200 BPM and emphasises every fourth beat. Use <strong>Duck original</strong> to lower the camera audio beneath a music track.</p>
        <h3>Templates</h3>
        <p>Five starting points: <strong>Clean, Bold, Film, Neon and Soft</strong>. Each sets a look and adds an editable title layer. Applying another template replaces the previous template title, not your own layers.</p>
        <h3>Dissolve transitions</h3>
        <p>Open <strong>Transition</strong> and choose <strong>Dissolve</strong>. Each cut overlaps by 0.4s, shortened automatically for very short clips. The editor shows the final length; overlays and music after a cut are re-timed to the shorter bake. <strong>Hard cut</strong> is the default.</p>
        <h3>What still bakes</h3>
        <p>Split, trim, speed, looks, colour adjustments, flip, text and sticker layers, music, voiceover, ducking, templates and dissolve are all baked into the uploaded file. Keyframes are not shipped yet. Auto captions are added after posting: the server transcribes each video with a self-hosted Whisper model and a CC pill turns them on or off.</p>
      </>
    ),
  },
  {
    id: "roadmap",
    category: "Start here",
    title: "Roadmap: what has shipped and what is next",
    keywords: "roadmap live replay library sfu group call editor keyframes captions self host security",
    body: (
      <>
        <p><code>ROADMAP.md</code> in the repository is the source of truth. This page is the short version.</p>
        <h3>Shipped</h3>
        <ul>
          <li><strong>Live:</strong> host camera/mic, up to three guests, voice-only, layouts, slow mode, pinned comments, guest moderators, stream health, a 10-second clip to Drafts, and a replay saved to Drafts plus Post replay from the recap.</li>
          <li><strong>Calls:</strong> 1:1 and small group calls, waiting, recording, screen share, effects, add participant, scheduled reminders, warm transfer, 15-second video messages and an encrypted-media badge.</li>
          <li><strong>Messages:</strong> requests, groups, replies, nested threads, custom device folders, pins, mute, archive, search, scheduled send, photo and file attachments.</li>
          <li><strong>Editor:</strong> split at the playhead, ripple delete, duplicate, waveforms, beat grid, templates, looks, colour adjustments and dissolve transitions.</li>
          <li><strong>Security:</strong> hybrid post-quantum TLS, HSTS on the apex and www, optional AES-256 encrypted backups.</li>
          <li><strong>Interface:</strong> the floating dock with the raised active puck and the tap-first nav island.</li>
          <li><strong>Self-host:</strong> a one-command installer at <code>deploy/selfhost.sh</code>, with generated secrets and a dry run.</li>
        </ul>
        <h3>Next</h3>
        <ul>
          <li>A public replay library and a slow-mode countdown in live chat.</li>
          <li>Editor keyframes, caption translation and styled caption editing.</li>
          <li>Live captions while a live or call is running. Replay and video captions shipped in v1.2.82 through self-hosted Whisper.</li>
          <li>A US media edge and a read-only repeater API.</li>
          <li>A key-rotation review for backups and node identity.</li>
        </ul>
        <h3>Infrastructure</h3>
        <p>A larger live room and a bigger group call need an SFU and edge recording. The current live path is a host-star mesh; group calls are a small peer-to-peer mesh. Read replicas, a node registry, and optional federation are planned after the media edge.</p>
      </>
    ),
  },
  {
    id: "public-site",
    category: "Start here",
    title: "Using the public sprkl site",
    keywords: "public site sprkl.site register join wider audience public use accounts",
    body: (
      <>
        <p><a href="https://sprkl.site">sprkl.site</a> is the public server. It is not a demo and it is not read-only: anyone can register, follow people, post, join circles, and use the web app or the phone builds. The apps and the site share the same accounts.</p>
        <p>If you are coming from a larger platform, the point is to bring your circle with you, not to rebuild an audience for an algorithm. Register, follow the people you actually keep up with, and post the first thing. The public server is meant to be used.</p>
        <h3>Public site, private nodes</h3>
        <p>A private node is a separate server with its own accounts. You can use the public site and a private node at the same time; they are different homes, not two logins for the same place.</p>
        <h3>Business and public accounts</h3>
        <p>Teams, brands, venues, media, sports, music, nonprofits, and public-facing creators can apply for a business account from the registration screen. Applications are reviewed by a person. Personal accounts stay free and instant.</p>
      </>
    ),
  },
  {
    id: "business",
    category: "Start here",
    title: "Business and public accounts",
    keywords: "business account brand team creator public figure apply verification review",
    body: (
      <>
        <p>A business account is for a team, brand, venue, publication, artist, nonprofit, or public-facing creator. It is not a paid tier and it does not buy reach. It exists so a public account can be run by more than one person and be clearly identified.</p>
        <h3>How to apply</h3>
        <ol>
          <li>Open the registration screen on <a href="https://sprkl.site/app">sprkl.site/app</a>.</li>
          <li>Press <strong>Business or public figure? Apply for a business account</strong>.</li>
          <li>Add the business name, a contact name, a work email, the category, a website or social handle, and the username you want.</li>
          <li>Tell us what the account will post and who it is for.</li>
        </ol>
        <h3>What happens next</h3>
        <p>An owner reviews the application. Approval does not create the account automatically; we follow up at the email you gave so the account can be set up properly. Declined applications are kept on file and can be reopened.</p>
        <h3>What not to expect</h3>
        <ul>
          <li>No payment for verification. The checkmark is a review decision, not a purchase.</li>
          <li>No guaranteed reach. The feed rules are the same for everyone.</li>
          <li>No impersonation. Applications need a real contact and a real link.</li>
        </ul>
        <p>Owners and moderators can review applications in the owner console under <strong>Business accounts</strong>.</p>
      </>
    ),
  },
  {
    id: "sounds",
    category: "Create",
    title: "Sounds, sound pages, and the audio library",
    keywords: "sound audio music library original sound use sound sound page audio page",
    body: (
      <>
        <p>sprkl's sound library is every distinct sound people have already posted with. There is no licensed catalogue behind it, so the labels are real platform content and the counts are real usage counts.</p>
        <h3>From a video</h3>
        <p>Tap the audio label under any video, or the circular vinyl control in the action rail. The sound page opens with every public pulse that uses the same label. Tap a thumbnail to watch it, or press <strong>Use</strong> to open the camera with that sound already attached.</p>
        <p>On a photo post, or a legacy clip with no audio label, the vinyl opens the <strong>Sounds</strong> library instead, so the control always does something useful.</p>
        <h3>From Search</h3>
        <p>Open Search and choose <strong>Sounds</strong>. The list is ordered by how many pulses use each sound. Type to filter it. If nothing matches, you can still label the sound yourself in the composer.</p>
        <h3>From the composer</h3>
        <p>In the editor, open <strong>Audio</strong>, then <strong>Add sound</strong>. Pick a library sound, use the audio from your own clip as an original sound, or type a custom label.</p>
        <h3>What appears on a sound page</h3>
        <ul>
          <li>Public pulses that use the exact same audio label, newest first.</li>
          <li>Private posts are included only if you follow the author.</li>
          <li>Blocked and muted accounts are excluded.</li>
          <li>Expired circle posts can appear, because their sound was genuinely published.</li>
        </ul>
      </>
    ),
  },
  {
    id: "circles",
    category: "The feed",
    title: "Circles, custom audiences, and analytics",
    keywords: "circle story 24 hours close friends audience analytics viewers",
    body: (
      <>
        <p>A circle is a 24-hour share. It appears in the Circles rail, not in the main Pulse feed.</p>
        <ul>
          <li>Choose a preset audience or build a custom circle in <strong>Settings, Custom circles</strong>.</li>
          <li>Tap a circle to watch it. Tap the left or right edge to move through posts.</li>
          <li>Your own circle shows an analytics sheet. Swipe up or tap the analytics control to see views and who watched. The story timer pauses while analytics is open.</li>
        </ul>
        <p>Circles can include photo or video posts. Replies to a circle live in the same comments system as pulses, one level deep.</p>
      </>
    ),
  },
  {
    id: "algorithm",
    category: "The feed",
    title: "How the feed and feedprint work",
    keywords: "algorithm feed discover following chronological ranked feedprint signal topic muted",
    body: (
      <>
        <p>There are two decisions: <strong>who is in the feed</strong> and <strong>what order it uses</strong>.</p>
        <h3>Who is in the feed</h3>
        <p><strong>Discover</strong> includes public posts from people you do not follow yet. <strong>Following only</strong> removes discovery entirely and shows only accounts you follow. Change this with the switch at the top of Pulse, or in <strong>Settings, Feed and algorithm</strong>.</p>
        <h3>What order it uses</h3>
        <p><strong>Chronological</strong> is the default and is never hidden. A ranked <strong>For you</strong> mode is marked coming soon in the app; until it ships, it behaves like chronological.</p>
        <h3>Feedprint</h3>
        <p>A feedprint is a shareable lens built from the topics you actually engage with. Open the sparkle control in the Pulse header to preview yours, copy a link, or try a friend's code. A feedprint changes which topics are boosted; it does not expose private posts.</p>
        <h3>Filters and signals</h3>
        <ul>
          <li><strong>Muted topics</strong> are removed before delivery, not hidden after the fact.</li>
          <li>Posts reported by several people are hidden from feeds until a moderator reviews them.</li>
          <li>Accounts with a low reputation score are kept out of discovery. Original posts raise the score; upheld violations lower it.</li>
          <li>Hiding engagement counts is supported if you would rather not see numbers.</li>
        </ul>
      </>
    ),
  },
  {
    id: "messages",
    category: "Connect",
    title: "Messages, group chats, and calls",
    keywords: "dm message group chat call video audio webrtc inbox unread",
    body: (
      <>
        <p>Open <strong>Messages</strong> from the dock or the desktop rail. The inbox has four views: <strong>Chats</strong> for private threads, <strong>Groups</strong> for group chats, <strong>Requests</strong> for people you do not follow yet, and <strong>Calls</strong> for call history. Swipe left or right across the list to move between them, or tap the switch.</p>
        <p>A request can be accepted, deleted, or marked read. Mark read dismisses the row without notifying the sender; the messages stay gated until you accept. Delete blocks that first message thread.</p>
        <h3>One-to-one</h3>
        <p>Tap a person to open the thread. Messages send over a WebSocket, so they arrive live when the app is open. Press the phone or video control in the thread header to start a call.</p>
        <h3>Threads and folders</h3>
        <p>Tap a quoted reply to open the thread sheet. It follows replies to replies, indents them, and labels who each one answers. Press <strong>Reply</strong> inside the sheet to jump back to the composer with the quote attached.</p>
        <p>Open <strong>Chat options, Organise in folder</strong> to put a private chat into one of up to eight folders. The folder row sits under All / Unread / Archived. Folders and their assignments are stored on the server, so they appear on every device you sign in on. Up to eight; groups can use the same folders, and the Groups tab has its own folder filter.</p>
        <h3>Groups</h3>
        <p>Press <strong>New message</strong>, then <strong>New group</strong>, give the group a name, and select people. Group messages live in the <strong>Groups</strong> tab so they do not push private chats down. The owner can remove the group; members can leave it.</p>
        <h3>Group calls</h3>
        <p>Open a group and press the phone or video control. Every member gets an incoming group call. People who join are added to a small peer-to-peer mesh, with video tiles or avatars depending on the call type. The host ending the call ends it for everyone. A brief connection blip keeps a tile for a few seconds before it is removed, so small network drops do not drop the person.</p>
        <h3>Online status</h3>
        <p>A green dot means the person has the app connected. The thread header and profile show <strong>Online</strong>, or <strong>Active 5m ago</strong> from their last connection. Status appears only inside Messages and on profiles, not in public posts.</p>
        <h3>Call history</h3>
        <p>Switch to <strong>Calls</strong>. The log shows incoming, outgoing, missed, declined, and completed calls with the call type, duration, and time. Tap a row to open the thread, or press the trailing phone or video control to call again.</p>
        <h3>1:1 calls</h3>
        <p>Calls are peer-to-peer WebRTC with STUN and TURN relays for difficult networks. Both people need the app open. If a call sticks on Connecting, try again on Wi-Fi, or ask the node owner to add a regional TURN relay.</p>
        <p><strong>Call effects</strong> has Blur, Aurora and Night backgrounds, plus Soft, Warm, Film and Mono looks. Looks stack with a background and low light, and everything bakes into the outgoing video at 24fps.</p>
        <h3>Transfer and video messages</h3>
        <ul>
          <li><strong>Transfer this call</strong> is in <strong>Call effects</strong>. Pick someone; they join with the other person, and you leave once they connect. The host passes automatically so the other two stay in the call.</li>
          <li>On an incoming call, press <strong>Video message</strong> to record up to 15 seconds. It sends as a video message and declines the call.</li>
          <li>While call media is connected, an <strong>Encrypted</strong> badge shows that WebRTC is using DTLS-SRTP between participants. It is media encryption, not a claim that the server stores nothing.</li>
        </ul>
      </>
    ),
  },
  {
    id: "live",
    category: "Connect",
    title: "Go live, save a clip, and post a replay",
    keywords: "live stream go live host guest clip replay recap 10 seconds live centre",
    body: (
      <>
        <p>Live is a host-first stream, not a group call. The host publishes camera and mic to followers; viewers watch, chat, and can ask to join as a guest. Up to three guests publish to the host, who composites the cameras and mixes the microphones before sending one stream to viewers.</p>
        <h3>Start a live</h3>
        <ol>
          <li>Open <strong>Live centre</strong> from Settings, or the live control in the camera.</li>
          <li>Add a title, an optional cover image, and choose camera or <strong>Voice only</strong>.</li>
          <li>Press <strong>Start live</strong>. Followers see it in the live rail and the Live centre.</li>
        </ol>
        <h3>Host tools</h3>
        <ul>
          <li>Layout: auto, grid, or host-full, with tap-to-pin guest tiles.</li>
          <li>Slow mode (off/5/15/30s), pinned comments, and an end-of-live recap.</li>
          <li>Guest moderators with mute, kick, and report; stream health shows Strong, Fair or Weak.</li>
        </ul>
        <h3>Clips</h3>
        <p>While you are live, press <strong>Clip</strong> in the host controls. It records the next 10 seconds of the outgoing stream and saves it to <strong>Drafts</strong>, ready to edit or post. The clip is local to your device.</p>
        <h3>Replays</h3>
        <p>When the live ends, sprkl saves the full local recording to Drafts. The recap also has <strong>Post replay</strong>: it opens the normal composer with the recording already attached, so the replay goes through the same upload, transcode, captions and moderation as any post. The draft stays in Drafts too.</p>
        <h3>Captions</h3>
        <p>Once a replay is posted, the server transcribes its audio with a self-hosted Whisper model and attaches a caption track. When it is ready, a CC pill appears on the video. Captions start on, and the pill turns them off for this device. Audio is extracted to a temporary file and deleted after the run; nothing is sent to a third party.</p>
        <h3>What a replay is not</h3>
        <p>There is no public replay library yet, and a large room still needs an SFU and edge recording. The current live path is a small host-star mesh for a few guests, not a broadcast-scale service.</p>
      </>
    ),
  },
  {
    id: "requests",
    category: "Connect",
    title: "Message requests, and why calls unlock after you accept",
    keywords: "message request stranger accept decline block calls warning inbox",
    body: (
      <>
        <p>A message request is the layer between a stranger and your inbox. If someone you do not follow sends you a message, it goes to <strong>Requests</strong> instead of <strong>Chats</strong>. Their messages stay out of your private list until you accept.</p>
        <h3>Accepting</h3>
        <ol>
          <li>Open <strong>Messages</strong> and switch to <strong>Requests</strong>.</li>
          <li>Read the preview. Press <strong>Accept</strong>.</li>
          <li>Read the warning: once you accept, that person can message you and call you.</li>
          <li>Press <strong>Accept request</strong> to move the thread into Chats, or <strong>Cancel</strong> to leave it in Requests.</li>
        </ol>
        <h3>Deleting</h3>
        <p><strong>Delete</strong> declines the request and tells the sender. Further messages from that person are blocked by the server. You can still find the account elsewhere and block it if needed.</p>
        <h3>Calls</h3>
        <p>Calls are gated by the same rule. A stranger cannot call you before you accept their request. Once accepted, the phone and video controls appear in the thread for both people.</p>
        <p>This is deliberately not automatic. The request is a pause, not a punishment.</p>
      </>
    ),
  },
  {
    id: "personalise",
    category: "Make it yours",
    title: "Themes, fonts, frames, banners, and anthems",
    keywords: "theme color font pair avatar frame banner crop zoom anthem spotify profile",
    body: (
      <>
        <p>Everything in this article lives under <strong>You, Edit profile, Appearance</strong> or <strong>Settings, Appearance</strong>.</p>
        <ul>
          <li><strong>Theme:</strong> five presets plus two custom colors. The theme drives buttons, rings, gradients, and highlights across the app.</li>
          <li><strong>Fonts:</strong> eleven display and body pairs, including Space Grotesk with Inter, Fraunces with Inter, and Bricolage Grotesque with Inter. Changes apply instantly.</li>
          <li><strong>Avatar frame:</strong> circle, rounded, heart, star, or diamond.</li>
          <li><strong>Banner:</strong> a preset, an uploaded GIF or image, or none. Open the banner editor on your profile to crop, zoom, and set the focal point.</li>
          <li><strong>Anthem:</strong> pick a Spotify track. Visitors can preview it from your profile; playback is handled by Spotify's embed.</li>
          <li><strong>Haptics:</strong> light vibration on send, like, tab changes, feed snaps, and call connect. Turn it off in <strong>Settings, Notifications, Haptics</strong>.</li>
        </ul>
        <p>Only the font pair you choose is downloaded. The rest are not fetched.</p>
      </>
    ),
  },
  {
    id: "passport",
    category: "Make it yours",
    title: "Passport stamps and community designs",
    keywords: "passport stamp collect travel design submit approve",
    body: (
      <>
        <p>The passport is a small collectible layer for places and moments. Profile stamp codes can be collected when you visit a profile that has one.</p>
        <ul>
          <li>Open your passport from your profile to see collected stamps.</li>
          <li>Tap a profile's stamp control to collect it. Collecting twice is safe; the app tells you it is already there.</li>
          <li>Designers can submit artwork from <strong>Settings, Stamp designs</strong>. An owner or moderator reviews submissions before they become available.</li>
        </ul>
      </>
    ),
  },
  {
    id: "events",
    category: "Connect",
    title: "Create and RSVP to events",
    keywords: "event rsvp casual business venue address online capacity",
    body: (
      <>
        <p>Events are public or private listings with a date, venue or online link, and an optional capacity.</p>
        <ol>
          <li>Open the Events tab and press the create control.</li>
          <li>Choose Casual or Business, then add a title, time, place, and details.</li>
          <li>Publish. Guests can RSVP as Going or Interested.</li>
        </ol>
        <p>Event links use the form <code>/app/events/&lt;id&gt;</code>. The event screen reads the same event data as the Events tab.</p>
      </>
    ),
  },
  {
    id: "report",
    category: "Safety",
    title: "Report a post, block someone, or appeal a decision",
    keywords: "report block mute appeal moderation removed review safety",
    body: (
      <>
        <p>Reporting is intentionally boring and accountable.</p>
        <ul>
          <li>Open the flag control on a pulse, or the report option on a profile, and choose a reason.</li>
          <li>To stop seeing someone, block or mute them in <strong>Settings, Privacy, Blocked and muted accounts</strong>. Blocking also hides existing threads both ways.</li>
          <li>If your content is removed, open <strong>Settings, Reports and appeals</strong> to read the moderator's note and submit an appeal.</li>
          <li>Appeals are reviewed by a person. A decision note is required when a report or appeal is resolved.</li>
        </ul>
      </>
    ),
  },
  {
    id: "copyright",
    category: "Safety",
    title: "Copyright and DMCA takedowns",
    keywords: "copyright dmca takedown notice counter notice infringement repeat infringer",
    body: (
      <>
        <p>If you own a copyrighted work and believe a post on sprkl.site infringes it, send a DMCA takedown notice. The public server's designated contact is <strong>admin@sprkl.site</strong>.</p>
        <h3>What to include</h3>
        <ul>
          <li>Your physical or electronic signature.</li>
          <li>Identification of the copyrighted work.</li>
          <li>The exact URL of the material you say is infringing.</li>
          <li>Your name, address, phone number, and email.</li>
          <li>A good faith statement that the use is not authorized.</li>
          <li>A statement under penalty of perjury that the notice is accurate and you own the work or are authorized to act for the owner.</li>
        </ul>
        <p>The <a href="/dmca">DMCA page</a> has a draft builder and a quick checklist.</p>
        <h3>Counter-notice</h3>
        <p>If your post was removed and you believe that was a mistake, send a counter-notice to the same address with the subject <strong>DMCA Counter-Notice</strong>. Include your signature, the removed material and where it appeared, a statement under penalty of perjury that you have a good faith belief it was removed by mistake or misidentification, and your contact details.</p>
        <h3>Repeat infringers</h3>
        <p>Accounts that receive repeated valid notices may be suspended or terminated. False notices can create liability under 17 U.S.C. §512(f). This is a policy summary, not legal advice.</p>
      </>
    ),
  },
  {
    id: "moderation",
    category: "Safety",
    title: "Moderation tools for owners and moderators",
    keywords: "moderation owner moderator admin queue reports appeals suspend role verify analytics nsfw",
    body: (
      <>
        <p>Accounts have one of three roles: <strong>member</strong>, <strong>moderator</strong>, or <strong>owner</strong>. Owners can open the owner console; moderators can open the moderation queue.</p>
        <h3>Reports and appeals</h3>
        <ul>
          <li>The queue groups duplicate reports, sorts by oldest or most reported, and shows a preview.</li>
          <li>Every resolution requires a decision note, so the record explains itself.</li>
          <li>Removing content updates the author's reputation score. Appeals can restore content and overturn the decision.</li>
          <li>An automatic content scan can flag likely nudity or sexual content before a person sees it.</li>
        </ul>
        <h3>Accounts</h3>
        <ul>
          <li>Search users, verify or unverify, and promote or demote moderators.</li>
          <li>Suspend an account for a set number of days with a required reason, or lift the suspension.</li>
          <li>Analytics show user and content trends over a selectable window.</li>
        </ul>
        <h3>Spam and manipulation</h3>
        <p>Limits run on actions, not on opinions: how fast someone posts, whether the same text is pasted across threads, how many links and mentions a comment carries, and how new the account is. Every limit returns a sentence telling the person what happened and when they can try again. No silent shadowbans.</p>
        <ul>
          <li><strong>New accounts</strong> get friction for the first day: fewer comments, no links in comments, three posts an hour.</li>
          <li><strong>Duplicates</strong> collapse links and punctuation, so re-pasting the same line with a fresh URL is still caught.</li>
          <li><strong>Links</strong> cap at one per comment and three per post. Messages cap at two, and message sends are throttled per account.</li>
          <li><strong>Reports</strong> are rate-limited, and the discovery throttle still needs several distinct reporters. A report moves content to review; it never deletes it on its own.</li>
        </ul>
        <h3>Profile links</h3>
        <p>A profile can show one link. It opens an interstitial with the exact hostname (punycode stays visible), warns that sprkl does not verify it, and leaves without a referrer. Shorteners are rejected, because hiding the destination is the main trick behind link spam. Owners can change the link five times a day; the API enforces the same rule.</p>
        <h3>Defaults</h3>
        <p>Owners can set the default polling interval for the whole server. Each person can override it in their own notification settings.</p>
      </>
    ),
  },
  {
    id: "security",
    category: "Safety",
    title: "Privacy, security, and post-quantum TLS",
    keywords: "security privacy 2fa two factor sessions export delete data quantum post quantum tls mlkem encryption security centre osv cve advisory audit",
    body: (
      <>
        <h3>Account security</h3>
        <ul>
          <li>sprkl is 18 and over. Signup checks the date of birth on the server, and an account found to belong to someone younger is removed.</li>
          <li>In Australia, 18 to 24 year old accounts can be asked to confirm adulthood. The order is device signal, selfie estimate, mobile account, and government ID last. Nothing is stored except the method, the result and a reference.</li>
          <li>Signup also solves a small proof-of-work puzzle and is rate limited per connection, which is what keeps bulk account creation expensive without a third-party captcha.</li>
          <li>Posts are not training data. Training crawlers are refused at the API, media carries <code>noai, noimageai</code>, and <code>robots.txt</code> names the agents that are not welcome.</li>
          <li>Two-factor authentication and a list of active sessions are in <strong>Settings, Security</strong>.</li>
          <li>You can log out all other sessions at once.</li>
          <li>Export a full JSON copy of your data, or delete your account, from <strong>Settings, Your data</strong>.</li>
          <li>Private accounts require approval for new followers. Blocking hides content and threads in both directions.</li>
          <li>Add a verified email in <strong>Settings, Notifications</strong> for account mail and password resets. Activity email is opt-in and can be turned off without removing the address.</li>
          <li><strong>Settings, Privacy</strong> controls presence: hide the online dot, and choose whether last seen is shown only while online, as a recent time, or never.</li>
        </ul>
        <h3>Security centre</h3>
        <p>Owners get a Security centre in the owner console. It keeps a bill of materials of the app's npm packages and, on the Docker image, the server's Debian packages, checks them against OSV and the CVE Program every few hours, and explains what each open advisory means for the app, the server and the people on it. Drop-in fixes can be prepared for review as a lockfile or a pull request; the centre never patches the live server on its own.</p>
        <p>It also records break-in signals such as wrong passwords, failed signup puzzles, honeypot hits, attack-tool user agents, path probes and owner-console attempts. Counts are stored per minute per source network prefix (a /24 for IPv4, a /48 for IPv6), never a full address, kept for 90 days. Owner-console actions are kept in the same log as an audit trail.</p>
        <h3>Post-quantum TLS</h3>
        <p>sprkl.site negotiates the hybrid <strong>X25519MLKEM768</strong> key exchange on TLS 1.3. That combines a classical X25519 exchange with the NIST-standard ML-KEM-768, so a future quantum computer cannot recover the session key from recorded traffic alone. Caddy 2.10 and Go 1.24 enable this by default.</p>
        <p>This is not "quantum-proof" everywhere. Authentication signatures are still classical, as they are on most of the web, and messages stored on the server are protected by normal disk and database controls, not by a quantum-resistant envelope. Quantum key distribution (QKD) is not used because it needs dedicated fiber hardware and does not fit a browser or mobile app. The practical path is hybrid post-quantum TLS now, then post-quantum signatures when the TLS ecosystem ships them.</p>
        <p>You can verify the handshake yourself with OpenSSL 3.5 or newer:</p>
        <pre><code>openssl s_client -connect sprkl.site:443 -groups X25519MLKEM768 -brief</code></pre>
        <p>Look for <code>Negotiated TLS1.3 group: X25519MLKEM768</code>.</p>
      </>
    ),
  },
  {
    id: "host",
    category: "Run a node",
    title: "Host your own sprkl node",
    keywords: "self host node server docker postgres caddy domain tls repeater decentralise",
    body: (
      <>
        <p>A private node runs the same API, web app, Postgres database, and media store on hardware you control. It can stay disconnected from the main server forever, or join later as a read-only repeater.</p>
        <h3>What you need</h3>
        <ul>
          <li>A Linux box or VPS with Docker and Docker Compose.</li>
          <li>A domain name pointed at the box, or a tunnel if it sits behind CGNAT.</li>
          <li>Roughly 4 vCPU, 8 GB RAM, and 100 GB of SSD for a small circle.</li>
        </ul>
        <h3>What the installer will do</h3>
        <ol>
          <li>Write the environment file and generate secrets.</li>
          <li>Start the API, web app, Postgres, and Caddy with automatic TLS.</li>
          <li>Run database migrations, then serve the app on your domain.</li>
          <li>Print the DNS records to create and a health check URL.</li>
        </ol>
        <h3>Install it now</h3>
        <p>On a Debian or Ubuntu box with Docker and Docker Compose installed, run:</p>
        <pre><code>git clone https://github.com/DenniiBoiii/sprkl.git
cd sprkl
./deploy/selfhost.sh sprkl.example.com</code></pre>
        <p>The script generates <code>deploy/.env</code> with a Postgres password and a backup passphrase, writes your domain into the API and socket URLs, then builds and starts the stack. Add <code>--dry-run</code> before the domain to preview what it will write. It refuses to overwrite an existing <code>deploy/.env</code>.</p>
        <p>Point the domain's A/AAAA record at the box before the first request so Caddy can issue the certificate. Backups run from <code>deploy/backup.sh</code> and are encrypted with the generated <code>BACKUP_PASSPHRASE</code>; store that passphrase off the server.</p>
        <p>The host list below is for help with the first node and the repeater registry, not a gate on the installer. Read replicas, a media edge, and regional TURN are still on the network roadmap.</p>
        <HostInterestForm />
      </>
    ),
  },
  {
    id: "trouble",
    category: "Run a node",
    title: "Troubleshooting the common stuff",
    keywords: "troubleshoot notifications push video upload calls messages blank loading cache offline",
    body: (
      <>
        <h3>Notifications do not arrive</h3>
        <p>In-app activity always records. Push delivery needs platform credentials: a Firebase service account for Android and an APNs key for iOS. If those are not configured on the server, the app still works but push stays silent.</p>
        <h3>A video will not play</h3>
        <p>Try another pulse, then reload. Videos are served from <code>/media</code>; if the node's disk is full or the media directory is not mounted, playback fails while the rest of the app keeps working.</p>
        <h3>Messages look empty</h3>
        <p>The inbox retries automatically every 15 seconds. If it shows an error, press <strong>Try again</strong>. A server that is reachable but returning errors will show the message instead of pretending the inbox is empty.</p>
        <h3>A call sticks on Connecting</h3>
        <p>Calls need UDP or TURN. Restrictive networks block direct peer connections. A regional TURN relay on a repeater fixes most of these cases.</p>
        <h3>I cannot log in on a private node</h3>
        <p>Each node has its own accounts. An account on sprkl.site does not exist on someone else's node. Create an account there, or ask the owner for an invite if registration is closed.</p>
      </>
    ),
  },
]

const CATEGORIES = ["Start here", "The feed", "Create", "Connect", "Make it yours", "Safety", "Run a node"]

export default function WikiPage() {
  const [query, setQuery] = useState("")

  // The site is a single bundle, so the browser cannot scroll to /help#host on
  // its own when the element only exists after React renders. Do it here, and
  // again when a hash link lands from another page.
  useEffect(() => {
    const jump = () => {
      const id = decodeURIComponent(window.location.hash.replace(/^#/, ""))
      if (!id) return
      const target = document.getElementById(id)
      if (target) target.scrollIntoView()
    }
    jump()
    const timer = window.setTimeout(jump, 120)
    window.addEventListener("hashchange", jump)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("hashchange", jump)
    }
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return ARTICLES
    return ARTICLES.filter((a) =>
      `${a.title} ${a.keywords} ${a.category}`.toLowerCase().includes(q)
    )
  }, [query])

  return (
    <div className="lp wiki">
      <header className="lp-nav">
        <a className="lp-brand" href="/" aria-label="sprkl home">
          <img src={glintLogo} alt="" />
          <span>sprkl</span>
        </a>
        <nav className="lp-nav__links" aria-label="Main">
          <a href="/#features">The app</a>
          <a href="/#download">Download</a>
          <a href="/#host">Host your own</a>
          <a href="/help" aria-current="page">Wiki</a>
        </nav>
        <div className="lp-nav__actions">
          <a className="lp-btn lp-btn--soft lp-btn--sm" href="/">
            <ArrowLeft size={14} /> Site
          </a>
          <a
            className="lp-btn lp-btn--soft lp-btn--sm lp-icon-btn lp-nav__github"
            href="https://github.com/DenniiBoiii/sprkl"
            target="_blank"
            rel="noreferrer"
            aria-label="sprkl on GitHub"
            title="sprkl on GitHub"
          >
            <Github size={16} />
          </a>
          <a className="lp-btn lp-btn--solid lp-btn--sm" href="/app">Open sprkl</a>
        </div>
      </header>

      <main className="wiki-main">
        <aside className="wiki-side">
          <div className="wiki-side__head">
            <BookOpen size={16} style={{ color: "var(--lp-lime)" }} />
            <span>Help center</span>
          </div>
          <label className="wiki-search">
            <Search size={14} />
            <span className="lp-sr">Search the wiki</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search how-tos"
              type="search"
            />
          </label>
          <nav className="wiki-side__nav" aria-label="Wiki articles">
            {CATEGORIES.map((category) => {
              const items = filtered.filter((a) => a.category === category)
              if (items.length === 0) return null
              return (
                <div key={category} className="wiki-side__group">
                  <p>{category}</p>
                  {items.map((a) => (
                    <a key={a.id} href={`#${a.id}`}>
                      <ChevronRight size={12} /> {a.title}
                    </a>
                  ))}
                </div>
              )
            })}
            {filtered.length === 0 && <p className="wiki-side__empty">No articles match that search.</p>}
          </nav>
        </aside>

        <div className="wiki-content">
          <div className="wiki-hero">
            <span className="lp-eyebrow"><Sparkles size={14} /> Wiki</span>
            <h1>How sprkl works.</h1>
            <p>Short, practical guides for the app, the feed, moderation, and running a node. If something is missing, this is the place to add it.</p>
          </div>

          {filtered.map((article) => (
            <section key={article.id} id={article.id} className="wiki-article">
              <p className="wiki-article__category">{article.category}</p>
              <h2>{article.title}</h2>
              <div className="wiki-article__body">{article.body}</div>
            </section>
          ))}

          {filtered.length === 0 && (
            <div className="wiki-empty">
              <p>No articles match “{query}”. Try “feed”, “moderation”, “calls”, or “host”.</p>
              <button onClick={() => setQuery("")} className="lp-btn lp-btn--soft">Clear search</button>
            </div>
          )}

          <div className="wiki-foot">
            <span>Still stuck?</span>
            <a className="lp-btn lp-btn--soft" href="#host">Ask about hosting <ArrowRight size={14} /></a>
          </div>
        </div>
      </main>

      <footer className="lp-footer">
        <div className="lp-footer__brand">
          <img src={glintLogo} alt="" />
          <div>
            <strong>sprkl</strong>
            <span>small moments, bright circles.</span>
          </div>
        </div>
        <div className="lp-footer__links">
          <a href="/">Home</a>
          <a href="/app">Web app</a>
          <a href="/#download">Download</a>
          <a href="/#host">Host your own</a>
          <a href="/changelog">Changelog</a>
          <a href="/privacy">Privacy</a>
        </div>
        <p className="lp-footer__fine">© {new Date().getFullYear()} sprkl. Built for people, not metrics.</p>
      </footer>
    </div>
  )
}
