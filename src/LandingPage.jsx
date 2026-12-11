import React, { useEffect, useMemo, useState } from "react"
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Download,
  Github,
  Loader2,
  Monitor,
  Server,
  ShieldCheck,
} from "lucide-react"
import glintLogo from "./assets/glint-logo.png"
import feedShot from "./assets/landing/feed.webp"
import profileShot from "./assets/landing/profile.webp"
import messagesShot from "./assets/landing/messages.webp"
import desktopShot from "./assets/landing/desktop.webp"
import { detectPlatform, platformLabel, isMobileDevice } from "./device.js"
import { CHANGELOG } from "./changelog.js"
import "./landing.css"

const API_BASE =
  import.meta.env.VITE_API_BASE
  || (typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname)
    ? "http://localhost:3001"
    : "/api")

const FALLBACK_VERSION = "1.2.4"
const DOWNLOADS = "/downloads"

const TICKER = [
  "No invented metrics",
  "No rented reach",
  "No black box",
  "Chronological by default",
  "Your circle, not their algorithm",
  "Live, calls, and 10-second clips",
]

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

function downloadUrl(manifest, platform, kind) {
  const entry = manifest?.[platform]
  if (entry?.file) return `${DOWNLOADS}/${entry.file}`
  return kind === "ios" ? `${DOWNLOADS}/sprkl-ios-latest.ipa` : `${DOWNLOADS}/sprkl-android-latest.apk`
}

function HeroCollage() {
  return (
    <div className="lp-collage" aria-hidden="true">
      <span className="lp-collage__meta">FIG. 01 / THE PRODUCT</span>
      <figure className="lp-collage__card lp-collage__card--back">
        <img src={profileShot} alt="" width="780" height="1688" />
        <figcaption><span>02</span> Your profile</figcaption>
      </figure>
      <figure className="lp-collage__card lp-collage__card--front">
        <img src={feedShot} alt="" width="780" height="1688" />
        <figcaption><span>01</span> The feed</figcaption>
      </figure>
    </div>
  )
}

function HeroWindow() {
  return (
    <div className="lp-window">
      <div className="lp-window__aura" aria-hidden="true" />
      <div className="lp-window__frame">
        <div className="lp-window__bar">
          <span className="lp-window__lights" aria-hidden="true"><i /><i /><i /></span>
          <span className="lp-window__title">sprkl / desktop</span>
          <span className="lp-window__status"><b aria-hidden="true" /> Live in the browser</span>
        </div>
        <div className="lp-window__screen">
          <img
            src={desktopShot}
            alt="The sprkl desktop workspace: navigation rail, media feed, and the circle column, in a glass window"
            width="1440"
            height="960"
          />
        </div>
      </div>
      <div className="lp-window__glass">
        <span className="lp-window__glass-mark" aria-hidden="true" />
        <div>
          <strong>Three columns, one room</strong>
          <span>Rail, feed, and your circle. No install.</span>
        </div>
      </div>
    </div>
  )
}

function AppleLogo({ size = 19, className = "" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
    </svg>
  )
}

function AndroidLogo({ size = 19, className = "" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M17.523 15.341c-.547 0-.99-.443-.99-.99s.443-.99.99-.99.99.443.99.99-.443.99-.99.99m-11.046 0c-.547 0-.99-.443-.99-.99s.443-.99.99-.99.99.443.99.99-.443.99-.99.99m11.046-8.212l1.86-3.22c.077-.132.032-.303-.1-.38-.131-.076-.302-.031-.379.1l-1.882 3.26c-1.428-.65-3.034-1.014-4.744-1.014s-3.316.364-4.744 1.014L5.052 3.629c-.077-.131-.248-.176-.379-.1-.132.077-.177.248-.1.38l1.86 3.22C2.66 8.757.24 12.203 0 16.23h24c-.24-4.027-2.66-7.473-5.523-9.101"
      />
    </svg>
  )
}

function BuildRow({ platform, manifest }) {
  const detected = detectPlatform()
  const isIos = platform === "ios"
  const recommended = (isIos && detected === "ios") || (!isIos && detected === "android")
  const entry = manifest?.[platform]
  const size = formatBytes(entry?.size)
  const file = downloadUrl(manifest, platform, platform)

  return (
    <article className={`lp-build ${recommended ? "is-recommended" : ""}`}>
      <div className="lp-build__platform">
        <span className="lp-build__icon">{isIos ? <AppleLogo size={20} /> : <AndroidLogo size={20} />}</span>
        <div>
          <span className="lp-build__label">{isIos ? "iPhone & iPad" : "Android"}</span>
          <span className="lp-build__note">{isIos ? "Unsigned IPA for Sideloadly" : "Direct APK install"}</span>
        </div>
        {recommended && <span className="lp-build__badge">This device</span>}
      </div>
      <div className="lp-build__meta">
        <span>v{manifest?.version || FALLBACK_VERSION}</span>
        {size && <span>{size}</span>}
        {manifest?.built && <span>{manifest.built}</span>}
      </div>
      <a className="lp-btn lp-btn--solid lp-btn--sm lp-build__action" href={file} download>
        Download {isIos ? "IPA" : "APK"} <ArrowUpRight size={14} />
      </a>
    </article>
  )
}

const INSIDE_TABS = [
  {
    id: "moderation",
    label: "01 / Moderation",
    title: "Human review, with receipts.",
    copy: "Reports go into a queue with duplicate grouping, previews, and a required decision note. Owners can verify accounts, promote moderators, suspend with a reason, and read server analytics. Members can appeal a removal and see exactly why it happened.",
    points: [
      "Reports, appeals, and a resolution note on every decision",
      "Automatic content scan before a human review",
      "Roles, verification, suspensions, and reputation scoring",
      "Private accounts, follow requests, block and mute",
      "Two-factor auth, active sessions, data export and deletion",
    ],
    link: "/help#moderation",
  },
  {
    id: "personalisation",
    label: "02 / Personalisation",
    title: "Make it look like you.",
    copy: "Themes, fonts, avatar frames, banners, and a profile anthem are all built in. Pick two colors, choose from eleven font pairs, crop a banner right on your profile, and keep the choices across the app.",
    points: [
      "Five theme presets plus two custom colors",
      "Eleven display and body font pairs",
      "Five avatar frames and animated or uploaded banners",
      "Spotify anthem with a profile preview",
      "Passport stamps, custom circles, and notification controls",
    ],
    link: "/help#personalise",
  },
  {
    id: "algorithm",
    label: "03 / The algorithm",
    title: "A feed you can inspect.",
    copy: "Chronological is the default and never hidden. Following-only removes discovery entirely. Muted topics are filtered before delivery. A feedprint is a shareable lens built from the topics you actually engage with, so you can see and share your own signal.",
    points: [
      "Chronological by default, ranked For you marked coming soon",
      "Following-only switch for a closed circle",
      "Muted topics removed before the feed is built",
      "Feedprint preview, share link, and friend codes",
      "Report suppression and reputation keep discovery clean",
    ],
    link: "/help#algorithm",
  },
  {
    id: "craft",
    label: "04 / Craft",
    title: "An editor that keeps up.",
    copy: "Split at the playhead, ripple delete, duplicate a clip, see real waveforms, and cut on a beat grid. Apply a look and title in one tap, or dissolve between shots. Live clips and replay posts use the same media pipeline.",
    points: [
      "Templates, looks, colour adjustments, and text layers",
      "Split, ripple delete, duplicate, and trim on a timeline",
      "Real audio waveforms and a 60 to 200 BPM beat grid",
      "Dissolve transitions, baked server-side with ffmpeg",
      "10-second live clips and replay posts from the recap",
    ],
    link: "/help#editor",
  },
  {
    id: "open",
    label: "05 / Open",
    title: "Yours to run.",
    copy: "The same API, web app, Postgres database, and media store run on your own box. The public server uses hybrid post-quantum TLS, HSTS, and optional encrypted backups; calls use WebRTC media encryption between participants.",
    points: [
      "AGPL-3.0 source and self-host bundle",
      "Hybrid X25519MLKEM768 TLS on the public server",
      "HSTS on the apex and www",
      "AES-256 encrypted backups with BACKUP_PASSPHRASE",
      "TURN configuration for difficult call networks",
    ],
    link: "/help#security",
  },
]

export default function LandingPage() {
  const platform = useMemo(() => detectPlatform(), [])
  const mobile = useMemo(() => isMobileDevice(), [])
  const [manifest, setManifest] = useState(null)
  const [insideTab, setInsideTab] = useState("moderation")
  const [email, setEmail] = useState("")
  const [interestState, setInterestState] = useState("idle") // idle | sending | done | error
  const [interestError, setInterestError] = useState(null)

  useEffect(() => {
    let cancelled = false
    fetch(`${DOWNLOADS}/manifest.json`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (!cancelled && data) setManifest(data); })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  const submitInterest = async (event) => {
    event.preventDefault()
    if (!email.trim() || interestState === "sending") return
    setInterestState("sending")
    setInterestError(null)
    try {
      const res = await fetch(`${API_BASE}/hosting-interest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), platform, source: "landing" }),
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

  const primaryDownload = platform === "ios"
    ? downloadUrl(manifest, "ios", "ios")
    : downloadUrl(manifest, "android", "android")
  const primaryDownloadLabel = platform === "ios" ? "Download IPA" : platform === "android" ? "Download APK" : "Get the apps"
  const activeInside = INSIDE_TABS.find((t) => t.id === insideTab) ?? INSIDE_TABS[0]

  return (
    <div className="lp">
      <header className="lp-nav">
        <a className="lp-brand" href="/" aria-label="sprkl home">
          <img src={glintLogo} alt="" />
          <span>sprkl</span>
          <em>Public beta</em>
        </a>
        <nav className="lp-nav__links" aria-label="Main">
          <a href="#features">The app</a>
          <a href="#inside">Inside</a>
          <a href="#download">Download</a>
          <a href="#host">Host</a>
          <a href="#network">Network</a>
          <a href="/help">Wiki</a>
        </nav>
        <div className="lp-nav__actions">
          <span className="lp-detect">
            <span className="lp-detect__dot" /> {platformLabel(platform)}
          </span>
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
          <a className="lp-btn lp-btn--solid lp-btn--sm" href="/app">Open sprkl <ArrowUpRight size={13} /></a>
        </div>
      </header>

      <main>
        <section className="lp-hero">
          <div className="lp-hero__meta">
            <span>Issue 01 / The public server</span>
            <span>Media-first / Small circles</span>
            <span>Open source, AGPL-3.0</span>
          </div>
          <div className="lp-hero__grid">
            <div className="lp-hero__copy">
              <p className="lp-kicker"><span>01</span> A social network for the people you actually know</p>
              <h1>
                <span className="lp-hero__pre">The other social media companies gatekept it from you.</span>
                <span className="lp-hero__main">We are providing it to you.</span>
              </h1>
              <p className="lp-hero__lede">
                sprkl is a media-first home for the people you actually keep up with.
                Post a pulse, drop a circle, and let the feed feel human again,
                on your phone or in your browser.
              </p>
              <div className="lp-hero__cta">
                <a className="lp-btn lp-btn--solid" href="/app">
                  Open the web app <ArrowRight size={16} />
                </a>
                <a className="lp-btn lp-btn--soft" href={platform === "desktop" ? "#download" : primaryDownload} download={platform !== "desktop"}>
                  <Download size={15} /> {primaryDownloadLabel}
                </a>
              </div>
              <div className="lp-hero__trust">
                <span>Private circles</span>
                <span>Fast, media-first feed</span>
                <span>Open-source energy</span>
              </div>
              <p className="lp-hero__detected">
                <span>On this device</span>
                {mobile
                  ? `Detected ${platformLabel(platform)}. The app opens full-screen with native safe areas and a thumb-friendly dock.`
                  : "On desktop you get a full three-column workspace: navigation, feed, and your circle at a glance."}
              </p>
            </div>
            <div className="lp-hero__visual">
              <div className="lp-hero__desktop"><HeroWindow /></div>
              <div className="lp-hero__mobile"><HeroCollage /></div>
            </div>
          </div>
        </section>

        <div className="lp-ticker" aria-label="What sprkl stands for">
          <div className="lp-ticker__track">
            {TICKER.map((item) => (
              <span key={item}>{item}<i aria-hidden="true">/</i></span>
            ))}
          </div>
        </div>

        <section id="features" className="lp-section lp-features">
          <div className="lp-section__head">
            <span className="lp-section__num" aria-hidden="true">02</span>
            <h2>Built for the group chat, not the algorithm.</h2>
            <p>Three surfaces, one small circle. No public scoreboard, no infinite feed tricks.</p>
          </div>
          <div className="lp-feature-grid">
            <article className="lp-feature">
              <span className="lp-feature__index">01</span>
              <h3>Circles, not broadcasts</h3>
              <p>24-hour shares for the people you choose. See who watched, reply in a thread, or let it disappear.</p>
              <span className="lp-feature__tag">24h</span>
            </article>
            <article className="lp-feature">
              <span className="lp-feature__index">02</span>
              <h3>Messages that feel close</h3>
              <p>Nested threads, custom folders, photo and file drops, and calls you can hand to someone else. A 15-second video message covers the calls you miss.</p>
              <span className="lp-feature__tag">DM</span>
            </article>
            <article className="lp-feature">
              <span className="lp-feature__index">03</span>
              <h3>A feed you can steer</h3>
              <p>Discover what is new or follow only the people you follow. No infinite tricks, no engagement traps.</p>
              <span className="lp-feature__tag">Feed</span>
            </article>
          </div>
          <figure className="lp-wide-shot">
            <img src={desktopShot} alt="sprkl desktop workspace with the navigation rail, feed, and context column" width="1440" height="960" loading="lazy" />
            <figcaption><span>FIG. 02</span> The desktop workspace. Navigation, feed, and your circle in one frame.</figcaption>
          </figure>
        </section>

        <section className="lp-section lp-message-band">
          <div className="lp-message-band__inner">
            <figure className="lp-message-band__shot">
              <img src={messagesShot} alt="sprkl messages thread with a conversation and the composer" width="780" height="1688" loading="lazy" />
            </figure>
            <div className="lp-message-band__copy">
              <span className="lp-message-band__num" aria-hidden="true">03</span>
              <h2>Close is a design decision.</h2>
              <p>
                Message requests keep strangers out of the inbox until you say yes.
                Nested threads and up to eight device folders keep the rest tidy.
                Transfer a call, leave a video message when you cannot pick up, and
                see an encrypted badge while call media is connected.
              </p>
              <ul className="lp-message-band__points">
                <li><Check size={14} /> Message requests gate strangers before the inbox</li>
                <li><Check size={14} /> Nested threads and custom device folders</li>
                <li><Check size={14} /> Warm call transfer and 15-second video messages</li>
                <li><Check size={14} /> Encrypted media badge on live calls</li>
              </ul>
              <a className="lp-text-link" href="/app">Open your messages <ArrowRight size={15} /></a>
            </div>
          </div>
        </section>

        <section id="inside" className="lp-section lp-inside">
          <div className="lp-section__head">
            <span className="lp-section__num" aria-hidden="true">04</span>
            <h2>More than a feed.</h2>
            <p>Moderation, personalisation, and the algorithm are part of the product, not an afterthought.</p>
          </div>
          <div className="lp-inside__panel">
            <div className="lp-inside__tabs" role="tablist" aria-label="Product deep dives">
              {INSIDE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  id={`inside-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={insideTab === tab.id}
                  aria-controls="inside-panel"
                  className={`lp-inside__tab ${insideTab === tab.id ? "is-active" : ""}`}
                  onClick={() => setInsideTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div id="inside-panel" className="lp-inside__body" role="tabpanel" aria-labelledby={`inside-tab-${activeInside.id}`}>
              <div className="lp-inside__copy">
                <h3>{activeInside.title}</h3>
                <p>{activeInside.copy}</p>
                <a className="lp-text-link" href={activeInside.link}>
                  Read the how-to <ArrowRight size={15} />
                </a>
              </div>
              <ul className="lp-inside__list">
                {activeInside.points.map((point) => (
                  <li key={point}><Check size={15} /> {point}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section id="download" className="lp-section lp-downloads">
          <div className="lp-section__head">
            <span className="lp-section__num" aria-hidden="true">05</span>
            <h2>Take the circle with you.</h2>
            <p>Current builds, straight from the source. Android installs in a tap; the iOS build is unsigned for Sideloadly.</p>
          </div>
          <div className="lp-build-table">
            <BuildRow platform="android" manifest={manifest} />
            <BuildRow platform="ios" manifest={manifest} />
            <article className="lp-build">
              <div className="lp-build__platform">
                <span className="lp-build__icon"><Monitor size={19} /></span>
                <div>
                  <span className="lp-build__label">Web</span>
                  <span className="lp-build__note">Desktop workspace and mobile browser</span>
                </div>
              </div>
              <div className="lp-build__meta">
                <span>No install</span>
                <span>Always current</span>
              </div>
              <a className="lp-btn lp-btn--soft lp-btn--sm lp-build__action" href="/app">
                Open the web app <ArrowUpRight size={14} />
              </a>
            </article>
          </div>
          <div className="lp-install">
            <p className="lp-repo">
              <strong>Android updates without a store.</strong> sprkl publishes its own app
              repository at <a href="https://sprkl.site/fdroid/repo" target="_blank" rel="noreferrer">sprkl.site/fdroid/repo</a>.
              Add it once in F-Droid or Droid-ify and new builds arrive as normal updates.
            </p>
            <details>
              <summary>How do I add the Android app repository?</summary>
              <ol>
                <li>Install <a href="https://f-droid.org" target="_blank" rel="noreferrer">F-Droid</a> or Droid-ify on Android.</li>
                <li>Open Settings, then Repositories, then Add repository.</li>
                <li>Paste the address below. The name can be anything.</li>
                <li>Refresh the repository list. sprkl appears with the current build.</li>
              </ol>
              <p><code>https://sprkl.site/fdroid/repo</code></p>
              <p>Index fingerprint: <code>E9:01:A4:0B:1E:41:16:35:42:79:C9:0A:99:7D:1A:46:99:E5:F6:81:1A:6E:3D:11:EF:F8:7B:AF:6E:20:6E:72</code></p>
            </details>
            <details>
              <summary>How do I install the unsigned IPA on iPhone?</summary>
              <ol>
                <li>Download the <strong>.ipa</strong> above on a Mac or PC.</li>
                <li>Install <a href="https://sideloadly.io" target="_blank" rel="noreferrer">Sideloadly</a> and connect your iPhone.</li>
                <li>Drag the IPA into Sideloadly, enter your Apple ID, and start.</li>
                <li>On the phone, trust the developer in Settings → General → VPN &amp; Device Management.</li>
              </ol>
              <p>TestFlight needs a paid Apple Developer account. Sideloadly is the free local-testing route.</p>
            </details>
          </div>
        </section>

        <section id="host" className="lp-section lp-host">
          <div className="lp-host__card">
            <div className="lp-host__copy">
              <p className="lp-eyebrow"><Server size={14} /> Available now / Self-host</p>
              <h2>Your own private sprkl.</h2>
              <p>
                Run a server for your family, school, or circle. Keep the feed,
                photos, and messages on hardware you control, and stay connected
                to the wider network only if you choose. This is how sprkl
                decentralises from the main internet: the primary stays the
                default, but a private node can stand on its own. On a fresh
                Linux box, the installer is one command:
                <code> ./deploy/selfhost.sh your.domain</code>.
              </p>
              <ul>
                <li><Check size={15} /> One command to boot the API, web app, and Postgres.</li>
                <li><Check size={15} /> Bring your own domain and TLS, with no central account required.</li>
                <li><Check size={15} /> Private by default: your data stays on your box.</li>
                <li><Check size={15} /> Optional repeater mode when you want to join the wider network.</li>
              </ul>
            </div>
            <div className="lp-host__form">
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
                  <label className="lp-sr" htmlFor="host-email">Email address</label>
                  <div className="lp-field">
                    <input
                      id="host-email"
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
          </div>
          <div className="lp-host__principles">
            <div className="lp-principle">
              <span className="lp-principle__num">01</span>
              <h3>Private by default</h3>
              <p>Accounts, posts, photos, and messages live in a database you control. No third-party cloud required.</p>
            </div>
            <div className="lp-principle">
              <span className="lp-principle__num">02</span>
              <h3>One command</h3>
              <p>The server, web app, Postgres, and media storage ship as a single Docker Compose bundle.</p>
            </div>
            <div className="lp-principle">
              <span className="lp-principle__num">03</span>
              <h3>Start private, connect later</h3>
              <p>Run it alone forever, or turn on repeater mode and join the wider sprkl network when you are ready.</p>
            </div>
          </div>
        </section>

        <section id="network" className="lp-section lp-network">
          <div className="lp-section__head">
            <span className="lp-section__num" aria-hidden="true">06</span>
            <h2>One circle, many homes.</h2>
            <p>
              Nodes and repeaters let a sprkl server live close to its people.
              Media is cached nearby, reads can come from a regional replica, and
              calls can relay through the closest edge. The primary node stays the
              source of truth, and a private node can choose to stay independent.
            </p>
          </div>
          <div className="lp-node-grid">
            <article className="lp-node">
              <span className="lp-node__status is-live"><span /> Live</span>
              <h3>Primary node</h3>
              <p>The main sprkl site and API. Owns accounts, writes, and the canonical feed.</p>
              <code>sprkl.site</code>
            </article>
            <article className="lp-node">
              <span className="lp-node__status is-building"><span /> In development</span>
              <h3>Media edge</h3>
              <p>Regional cache for photos and video so a feed opens fast wherever you are.</p>
              <code>edge / planned</code>
            </article>
            <article className="lp-node">
              <span className="lp-node__status is-planned"><span /> Planned</span>
              <h3>US repeater</h3>
              <p>A community-hosted read replica and call relay for North America.</p>
              <code>repeater / planned</code>
            </article>
          </div>
          <p className="lp-network__note">
            Running spare hardware? <a href="#host">Join the host list</a> and tell us where you are.
          </p>
          <div className="lp-security">
            <ShieldCheck size={18} />
            <div>
              <strong>Hybrid post-quantum TLS is already on.</strong>
              <span>sprkl.site negotiates X25519MLKEM768 on TLS 1.3. <a href="/help#security">Read the security note</a>.</span>
            </div>
          </div>
        </section>

        <section className="lp-section lp-wiki-cta">
          <div className="lp-wiki-cta__inner">
            <div>
              <span className="lp-wiki-cta__num" aria-hidden="true">07</span>
              <h2>How-tos, without the scavenger hunt.</h2>
              <p>Posting, circles, calls, moderation, themes, hosting, and post-quantum TLS. Short articles, no videos to scrub.</p>
            </div>
            <a className="lp-btn lp-wiki-cta__btn" href="/help">Open the wiki <ArrowRight size={16} /></a>
          </div>
        </section>

        <section id="changelog" className="lp-section lp-changelog">
          <div className="lp-changelog__layout">
            <div className="lp-section__head lp-changelog__head">
              <span className="lp-section__num" aria-hidden="true">08</span>
              <h2>What shipped, newest first.</h2>
              <p>Concrete changes, not a marketing timeline. The app archives every build by platform and version.</p>
            </div>
            <div className="lp-changelog__list">
              {CHANGELOG.map((release) => (
                <article key={release.version} className="lp-release">
                  <div className="lp-release__meta">
                    <span className="lp-release__version">v{release.version}</span>
                    <time dateTime={release.date}>{release.date}</time>
                  </div>
                  <h3>{release.title}</h3>
                  <ul>
                    {release.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <span className="lp-footer__wordmark" aria-hidden="true">sprkl</span>
        <div className="lp-footer__base">
          <div className="lp-footer__brand">
            <img src={glintLogo} alt="" />
            <div>
              <strong>sprkl</strong>
              <span>small moments, bright circles.</span>
            </div>
          </div>
          <div className="lp-footer__links">
            <a href="/app">Web app</a>
            <a href="#download">Download</a>
            <a href="#host">Host your own</a>
            <a href="/help">Wiki</a>
            <a href="/privacy">Privacy</a>
            <a href="/dmca">Copyright</a>
            <a href="#changelog">Changelog</a>
            <a href="https://sprkl.site/api/health" target="_blank" rel="noreferrer">Status</a>
          </div>
          <p className="lp-footer__fine">© {new Date().getFullYear()} sprkl. Built for people, not metrics.</p>
        </div>
      </footer>

      {mobile && (
        <div className="lp-mobilebar">
          <a className="lp-btn lp-btn--solid" href="/app">Open sprkl <ArrowRight size={16} /></a>
          <a className="lp-btn lp-btn--soft" href={primaryDownload} download>
            <Download size={16} /> {platform === "ios" ? "IPA" : "APK"}
          </a>
        </div>
      )}
    </div>
  )
}
