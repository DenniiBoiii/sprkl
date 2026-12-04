import React, { useEffect, useMemo, useState } from "react"
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Calendar,
  Check,
  CircleDashed,
  Clock,
  Download,
  Globe2,
  Heart,
  Loader2,
  MessageCircle,
  Monitor,
  Music2,
  Plus,
  Repeat2,
  Search,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  Sparkles,
  User,
  Zap,
} from "lucide-react"
import glintLogo from "./assets/glint-logo.png"
import { detectPlatform, platformLabel, isMobileDevice } from "./device.js"
import { CHANGELOG } from "./changelog.js"
import "./landing.css"

const API_BASE =
  import.meta.env.VITE_API_BASE
  || (typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname)
    ? "http://localhost:3001"
    : "/api")

const FALLBACK_VERSION = "1.2.3"
const DOWNLOADS = "/downloads"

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

function PlayBadge({ children, tone = "lime" }) {
  return <span className={`lp-badge lp-badge--${tone}`}>{children}</span>
}

function GlassCard({ children, className = "", as: Tag = "div", ...rest }) {
  return <Tag className={`lp-glass ${className}`} {...rest}>{children}</Tag>
}

function PhoneMock() {
  return (
    <div className="lp-phone-wrap" aria-hidden="true">
      <div className="lp-phone">
        <div className="lp-phone__screen">
          <div className="lp-phone__media">
            <div className="lp-phone__orb lp-phone__orb--a" />
            <div className="lp-phone__orb lp-phone__orb--b" />
            <div className="lp-phone__grain" />
            <div className="lp-phone__top">
              <span className="lp-phone__brand">
                <img src={glintLogo} alt="" />
                sprkl
              </span>
              <span className="lp-phone__switch">
                <span>Following</span>
                <span className="is-on">Discover</span>
              </span>
              <span className="lp-phone__header-icons">
                <span className="lp-phone__header-icon"><Sparkles size={12} /></span>
                <span className="lp-phone__header-icon"><Search size={12} /></span>
              </span>
            </div>
            <div className="lp-phone__rail">
              <span className="lp-phone__avatar" />
              <span className="lp-phone__action">
                <span className="lp-phone__rail-btn"><Heart size={14} /></span>
                <span>248</span>
              </span>
              <span className="lp-phone__action">
                <span className="lp-phone__rail-btn"><MessageCircle size={14} /></span>
                <span>31</span>
              </span>
              <span className="lp-phone__action">
                <span className="lp-phone__rail-btn"><Bookmark size={13} /></span>
              </span>
              <span className="lp-phone__action">
                <span className="lp-phone__rail-btn"><Repeat2 size={14} /></span>
                <span>24</span>
              </span>
              <span className="lp-phone__sound">
                <Music2 size={13} />
              </span>
            </div>
            <div className="lp-phone__caption">
              <p><strong>@mara</strong> golden hour on the roof, one more time.</p>
              <span className="lp-phone__audio">♫ rooftop hum · original sound</span>
              <div className="lp-phone__tags">
                <span>#goldenhour</span>
                <span>#circles</span>
              </div>
            </div>
          </div>
          <div className="lp-phone__nav">
            <span className="is-active"><Sparkles size={16} />Pulse</span>
            <span><CircleDashed size={16} />Circles</span>
            <span className="lp-phone__split">
              <span className="lp-phone__split-btn"><Send size={13} /></span>
              <span className="lp-phone__split-divider" />
              <span className="lp-phone__split-btn"><Plus size={15} /></span>
            </span>
            <span><Calendar size={16} />Events</span>
            <span><User size={16} />You</span>
          </div>
        </div>
      </div>
    </div>
  )
}

function DownloadCard({ platform, manifest }) {
  const detected = detectPlatform()
  const isIos = platform === "ios"
  const isAndroid = platform === "android"
  const recommended = (isIos && detected === "ios") || (isAndroid && detected === "android")
  const entry = manifest?.[platform]
  const size = formatBytes(entry?.size)
  const file = downloadUrl(manifest, platform, platform)

  return (
    <GlassCard className={`lp-download ${recommended ? "is-recommended" : ""}`}>
      <div className="lp-download__head">
        <span className={`lp-download__icon ${isIos ? "is-ios" : "is-android"}`}>
          <Smartphone size={20} />
        </span>
        <div>
          <h3>{isIos ? "iPhone & iPad" : "Android"}</h3>
          <p>{isIos ? "Unsigned IPA for Sideloadly" : "Direct APK install"}</p>
        </div>
        {recommended && <PlayBadge>For this device</PlayBadge>}
      </div>
      <div className="lp-download__meta">
        <span>v{manifest?.version || FALLBACK_VERSION}</span>
        {size && <span>{size}</span>}
        {manifest?.built && <span>{manifest.built}</span>}
      </div>
      <a className="lp-btn lp-btn--soft lp-download__btn" href={file} download>
        <Download size={16} /> Download {isIos ? "IPA" : "APK"}
      </a>
      <p className="lp-download__note">
        {isIos
          ? "Apple does not allow unsigned apps in the App Store. Install with Sideloadly on a Mac or PC."
          : "Enable “Install unknown apps” for your browser, then open the downloaded file."}
      </p>
    </GlassCard>
  )
}

const INSIDE_TABS = [
  {
    id: "moderation",
    label: "Moderation",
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
    label: "Personalisation",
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
    label: "The algorithm",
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

  useEffect(() => {
    // The landing uses the same two faces as the product, loaded once.
    if (document.getElementById("sprkl-landing-fonts")) return
    const link = document.createElement("link")
    link.id = "sprkl-landing-fonts"
    link.rel = "stylesheet"
    link.href = "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Inter:wght@400;500;600;700&display=swap"
    document.head.appendChild(link)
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
  const primaryDownloadLabel = platform === "ios" ? "Download IPA" : platform === "android" ? "Download APK" : "Download the apps"
  const activeInside = INSIDE_TABS.find((t) => t.id === insideTab) ?? INSIDE_TABS[0]

  return (
    <div className="lp">
      <div className="lp__atmosphere" aria-hidden="true">
        <span className="lp__glow lp__glow--lime" />
        <span className="lp__glow lp__glow--mint" />
        <span className="lp__grid" />
      </div>

      <header className="lp-nav">
        <a className="lp-brand" href="/" aria-label="sprkl home">
          <img src={glintLogo} alt="" />
          <span>sprkl</span>
        </a>
        <nav className="lp-nav__links" aria-label="Main">
          <a href="#features">The app</a>
          <a href="#download">Download</a>
          <a href="#network">Network</a>
          <a href="#host">Host your own</a>
          <a href="/help">Wiki</a>
        </nav>
        <div className="lp-nav__actions">
          <span className="lp-detect">
            <span className="lp-detect__dot" /> {platformLabel(platform)}
          </span>
          <a className="lp-btn lp-btn--solid lp-btn--sm" href="/app">Open sprkl</a>
        </div>
      </header>

      <main>
        <section className="lp-hero">
          <div className="lp-hero__copy">
            <span className="lp-eyebrow"><Sparkles size={14} /> A quieter social network</span>
            <h1>
              The other social media companies gatekept it from you.
              <span className="lp-accent lp-accent--block">We are providing it to you.</span>
            </h1>
            <p className="lp-hero__lede">
              sprkl is a media-first home for the people you actually keep up with.
              Post a pulse, drop a circle, and let the feed feel human again,
              on your phone or in your browser.
            </p>
            <div className="lp-hero__cta">
              <a className="lp-btn lp-btn--solid" href="/app">
                Open the web app <ArrowRight size={17} />
              </a>
              <a className="lp-btn lp-btn--soft" href={platform === "desktop" ? "#download" : primaryDownload} download={platform !== "desktop"}>
                <Download size={16} /> {primaryDownloadLabel}
              </a>
            </div>
            <div className="lp-hero__trust">
              <span><ShieldCheck size={14} /> Private circles</span>
              <span><Zap size={14} /> Fast, media-first feed</span>
              <span><Globe2 size={14} /> Open-source energy</span>
            </div>
            <p className="lp-hero__detected">
              {mobile
                ? `Detected ${platformLabel(platform)}. The app opens full-screen with native safe areas and a thumb-friendly dock.`
                : "On desktop you get a full three-column workspace: navigation, feed, and your circle at a glance."}
            </p>
          </div>
          <PhoneMock />
        </section>

        <section id="features" className="lp-section lp-features">
          <div className="lp-features__layout">
            <div className="lp-section__head lp-features__head">
              <span className="lp-eyebrow">What makes it different</span>
              <h2>Built for the group chat, not the algorithm.</h2>
              <p>Three surfaces, one small circle. No public scoreboard, no infinite feed tricks.</p>
            </div>
            <div className="lp-feature-list">
              <article className="lp-feature-row">
                <span className="lp-feature-row__index">01</span>
                <div className="lp-feature-row__body">
                  <h3>Circles, not broadcasts</h3>
                  <p>24-hour shares for the people you choose. See who watched, reply in a thread, or let it disappear.</p>
                </div>
                <span className="lp-feature-row__tag">24h</span>
              </article>
              <article className="lp-feature-row">
                <span className="lp-feature-row__index">02</span>
                <div className="lp-feature-row__body">
                  <h3>Messages that feel close</h3>
                  <p>One-to-one threads, group chats, photo drops, and calls, all in the same warm, uncluttered surface.</p>
                </div>
                <span className="lp-feature-row__tag">DM</span>
              </article>
              <article className="lp-feature-row">
                <span className="lp-feature-row__index">03</span>
                <div className="lp-feature-row__body">
                  <h3>A feed you can steer</h3>
                  <p>Discover what is new or follow only the people you follow. No infinite tricks, no engagement traps.</p>
                </div>
                <span className="lp-feature-row__tag">Feed</span>
              </article>
            </div>
          </div>
        </section>

        <section id="inside" className="lp-section lp-inside">
          <div className="lp-section__head">
            <span className="lp-eyebrow">Under the hood</span>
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
                <a className="lp-inside__link" href={activeInside.link}>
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

        <section className="lp-section lp-wiki-cta">
          <div className="lp-wiki-cta__inner">
            <div>
              <span className="lp-eyebrow"><BookOpen size={14} /> Wiki</span>
              <h2>How-tos, without the scavenger hunt.</h2>
              <p>Posting, circles, calls, moderation, themes, hosting, and post-quantum TLS. Short articles, no videos to scrub.</p>
            </div>
            <a className="lp-btn lp-btn--solid" href="/help">Open the wiki <ArrowRight size={16} /></a>
          </div>
        </section>

        <section id="download" className="lp-section lp-downloads">
          <div className="lp-section__head">
            <span className="lp-eyebrow">Get sprkl</span>
            <h2>Take the circle with you.</h2>
            <p>Current builds, straight from the source. Android installs in a tap; the iOS build is unsigned for Sideloadly.</p>
          </div>
          <div className="lp-download-grid">
            <DownloadCard platform="android" manifest={manifest} />
            <DownloadCard platform="ios" manifest={manifest} />
            <GlassCard className="lp-download lp-download--web">
              <div className="lp-download__head">
                <span className="lp-download__icon is-web"><Monitor size={20} /></span>
                <div>
                  <h3>Web</h3>
                  <p>Desktop workspace & mobile browser</p>
                </div>
              </div>
              <div className="lp-download__meta">
                <span>No install</span>
                <span>Always current</span>
              </div>
              <a className="lp-btn lp-btn--soft lp-download__btn" href="/app">
                Open the web app <ArrowUpRight size={15} />
              </a>
              <p className="lp-download__note">Sign in with your sprkl account. The layout adapts to iPhone, Android, or desktop automatically.</p>
            </GlassCard>
          </div>
          <div className="lp-install">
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
          <GlassCard className="lp-host__card">
            <div className="lp-host__copy">
              <span className="lp-eyebrow"><Server size={14} /> Coming soon · Self-host</span>
              <h2>Your own private sprkl.</h2>
              <p>
                Run a server for your family, school, or circle. Keep the feed,
                photos, and messages on hardware you control, and stay connected
                to the wider network only if you choose. This is how sprkl
                decentralises from the main internet: the primary stays the
                default, but a private node can stand on its own.
              </p>
              <ul>
                <li><Check size={15} /> One command to boot the API, web app, and Postgres.</li>
                <li><Check size={15} /> Bring your own domain and TLS, with no central account required.</li>
                <li><Check size={15} /> Private by default: your data stays on your box.</li>
                <li><Check size={15} /> Optional repeater mode when you want to join the wider network.</li>
              </ul>
            </div>
            <div className="lp-host__form">
              <h3>Get notified when it opens</h3>
              <p>Leave an email and we’ll send the setup guide when the first node build is ready.</p>
              {interestState === "done" ? (
                <div className="lp-host__success">
                  <span><Check size={16} /></span>
                  <div>
                    <strong>You’re on the list.</strong>
                    <p>We’ll only email you about the self-host release.</p>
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
                    <button type="submit" disabled={interestState === "sending"} aria-label="Join the host waitlist">
                      {interestState === "sending" ? <Loader2 size={17} className="lp-spin" /> : <ArrowRight size={17} />}
                    </button>
                  </div>
                  {interestError && <p className="lp-field__error">{interestError}</p>}
                  <p className="lp-form__fine">No spam. One release email, then you can leave the list.</p>
                </form>
              )}
            </div>
          </GlassCard>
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
            <span className="lp-eyebrow"><Globe2 size={14} /> The network</span>
            <h2>One circle, many homes.</h2>
            <p>
              Nodes and repeaters let a sprkl server live close to its people.
              Media is cached nearby, reads can come from a regional replica, and
              calls can relay through the closest edge. The primary node stays the
              source of truth, and a private node can choose to stay independent.
            </p>
          </div>
          <div className="lp-node-grid">
            <GlassCard className="lp-node">
              <span className="lp-node__status is-live"><span /> Live</span>
              <h3>Primary node</h3>
              <p>The main sprkl site and API. Owns accounts, writes, and the canonical feed.</p>
              <code>sprkl.site</code>
            </GlassCard>
            <GlassCard className="lp-node">
              <span className="lp-node__status is-building"><span /> In development</span>
              <h3>Media edge</h3>
              <p>Regional cache for photos and video so a feed opens fast wherever you are.</p>
              <code>edge · planned</code>
            </GlassCard>
            <GlassCard className="lp-node">
              <span className="lp-node__status is-planned"><span /> Planned</span>
              <h3>US repeater</h3>
              <p>A community-hosted read replica and call relay for North America.</p>
              <code>repeater · planned</code>
            </GlassCard>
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

        <section id="changelog" className="lp-section lp-changelog">
          <div className="lp-changelog__layout">
            <div className="lp-section__head lp-changelog__head">
              <span className="lp-eyebrow"><Clock size={14} /> Changelog</span>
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
          <a href="/dmca">Copyright</a>
          <a href="#changelog">Changelog</a>
          <a href="https://sprkl.site/api/health" target="_blank" rel="noreferrer">Status</a>
        </div>
        <p className="lp-footer__fine">© {new Date().getFullYear()} sprkl. Built for people, not metrics.</p>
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
