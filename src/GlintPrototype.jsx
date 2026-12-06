import { useState, useRef, useEffect, useCallback } from "react";
import { Capacitor } from "@capacitor/core";
import { App as NativeApp } from "@capacitor/app";
import { AtSign, Heart, MessageCircle, Share2, Music2, X, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Wifi, BatteryFull, Sparkles, CircleDashed, Bookmark, User, Search, Bell, Send, UserPlus, ArrowLeft, Plus, Video, Camera, Image as ImageIcon, Images, Smile, Trash2, Settings, EyeOff, Flag, ShieldAlert, ShieldCheck, AlertTriangle, Clock, Check, Link2, Pencil, Lock, KeyRound, MonitorSmartphone, Copy, MoreHorizontal, Download, Calendar, MapPin, Users, Ticket, Briefcase, Repeat2, Loader2, SwitchCamera, Flashlight, FlashlightOff, AudioLines, Scissors, FlipHorizontal, Play, Pause, BadgeCheck, Crown, BarChart3, Type, Volume2, VolumeX, Maximize2, Minimize2, LayoutGrid, Pin, Hand, BellOff, Archive, Undo2, Redo2, Crop, PhoneIncoming, PhoneMissed, PhoneOutgoing, Phone, PhoneOff, Mic, MicOff, VideoOff, Mail, Zap, LifeBuoy, ExternalLink, HeartHandshake, Globe, BookOpen, Eye, TrendingUp, QrCode, ScanLine, Moon } from "lucide-react";
import * as api from "./api";
import QRCode from "qrcode";
import { MultiFormatReader, RGBLuminanceSource, BinaryBitmap, HybridBinarizer, DecodeHintType, BarcodeFormat } from "@zxing/library";
import { searchGifs, trendingGifs, isGifSearchConfigured } from "./gifSearch";
import { searchStickers, trendingStickers, isStickerSearchConfigured, giphyStickerUrl } from "./stickerSearch";
import { COUNTRIES, detectCountryCode, detectViewCountry, getCountry, getResourceLines, saveCareCountry, countryName, FIND_A_HELPLINE_URL, TRANSPARENCY_URL, GUIDELINES_URL, APPEALS_URL } from "./careResources";
import { dm, dmConnect, dmDisconnect } from "./dm";
import { toast, subscribeToasts } from "./toast";
import { saveDraft, listDrafts, deleteDraft } from "./drafts";
import { activeServer, markConnected, saveCustomServer, isConnected, clearConnected, readSavedServer } from "./servers";
import { initPush } from "./push";
import { isNativeApp, isMobileDevice } from "./device";
import { APP_VERSION, compareVersions, ignoreUpdate, isUpdateSuppressed, readIgnoredUpdate } from "./version";
import { playCallEndSound, startConnectingSound, startRingtoneSound, stopAllCallSounds, stopCallLoops, stopConnectingSound, stopRingtoneSound } from "./callSounds";
import { hapticTap, hapticSelect, hapticSend, hapticSuccess, hapticWarning, hapticTick, isHapticsEnabled, setHapticsEnabled } from "./haptics";
import glintLogo from "./assets/glint-logo.png";
import "./liquid-glass"; // attaches window.liquidGlass (Chromium refraction + frosted fallback)

// ---------------------------------------------------------------------------
// Pulse (feed) and Circles (stories) content, profiles, create, share,
// messages/DMs, and notifications all come from the real API — see the
// data-fetching effect in GlintPrototype below. Video is real too: uploads go
// through the media pipeline (server/media.ts) and play from /media/*. The
// only remaining gradient placeholders are for rows with no stored file (see
// `mediaUrl` in ./api and `PulseVideo`/`mediaCellStyle` below).
// ---------------------------------------------------------------------------

// Our own sticker pack — not a generic emoji picker plugin, each one is
// rendered inside the same glint-ring gradient badge used for avatars and
// audio discs elsewhere, so it reads as ours rather than borrowed. The
// `content` stored in a STICKER comment is just the id below; nothing is
// ever fetched from a remote service for these.
const STICKERS = [
  { id: "spark", emoji: "\u26A1", label: "Spark" },
  { id: "fire", emoji: "\uD83D\uDD25", label: "Fire" },
  { id: "heart-burst", emoji: "\uD83D\uDCA5", label: "Heart burst" },
  { id: "hundred", emoji: "\uD83D\uDCAF", label: "Hundred" },
  { id: "eyes", emoji: "\uD83D\uDC40", label: "Eyes" },
  { id: "clap", emoji: "\uD83D\uDC4F", label: "Clap" },
  { id: "wave", emoji: "\uD83D\uDC4B", label: "Wave" },
  { id: "star", emoji: "\uD83C\uDF1F", label: "Star" },
  { id: "laugh", emoji: "\uD83D\uDE02", label: "Laugh" },
  { id: "mindblown", emoji: "\uD83E\uDD2F", label: "Mind blown" },
];

const STICKER_MAP = Object.fromEntries(STICKERS.map((s) => [s.id, s]));

// One view row per pulse per app session. The server is idempotent too, but
// this avoids a burst of POSTs as the feed snaps between cards.
const recordedViewIds = new Set();

// Matches the backend's Topic enum exactly (server/schema.prisma) — a
// mismatch here would mean a topic the user picks in Settings can never
// actually be sent, since the server validates against the real enum.
const TOPICS = [
  { id: "COMEDY", label: "Comedy" },
  { id: "FOOD", label: "Food" },
  { id: "DIY", label: "DIY" },
  { id: "MUSIC", label: "Music" },
  { id: "PETS", label: "Pets" },
  { id: "TECH", label: "Tech" },
  { id: "LIFESTYLE", label: "Lifestyle" },
  { id: "ART", label: "Art" },
];

// Matches the backend's ReportReason enum exactly (server/schema.prisma) —
// same reasoning as TOPICS: a mismatch means a reason picked here can
// never actually be sent, since the server validates against the real enum.
const REPORT_REASONS = [
  { id: "NUDITY_SEXUAL_CONTENT", label: "Nudity or sexual content" },
  { id: "HARASSMENT_BULLYING", label: "Harassment or bullying" },
  { id: "HATE_SPEECH", label: "Hate speech" },
  { id: "VIOLENCE", label: "Violence" },
  { id: "SPAM", label: "Spam" },
  { id: "MISINFORMATION", label: "Misinformation" },
  { id: "OTHER", label: "Something else" },
];

// Curated presets for the appearance picker — a "Custom" option (raw hex
// inputs) sits alongside these for people who want full control. Only the
// two signature-gradient stops are user-editable; --void/--surface/text
// tokens stay fixed so a wild color choice can’t make the app unreadable.
const THEME_PRESETS = [
  { id: "green", label: "Green", glint1: "#C2F277", glint2: "#3FAE88" },
  { id: "sunset", label: "Sunset", glint1: "#FF3D68", glint2: "#FFC24B" },
  { id: "ocean", label: "Ocean", glint1: "#4FD1FF", glint2: "#2B4C8C" },
  { id: "berry", label: "Berry", glint1: "#FF6BD6", glint2: "#5B2C6F" },
  { id: "mono", label: "Mono", glint1: "#E8E8E8", glint2: "#4A4A4A" },
];

// Free Google Font pairs for users to choose from. Each pair has a display
// (headings) and body (text) font. These are all free and available on
// Google Fonts. Applied via CSS variables --font-display / --font-body.
const FONT_PAIRS = [
  { id: "epilogue-baskervville", label: "Epilogue + Baskervville", display: "'Epilogue', ui-sans-serif, system-ui, sans-serif", body: "'Baskervville', ui-sans-serif, system-ui, sans-serif" },
  { id: "space-grotesk-inter", label: "Space Grotesk + Inter", display: "'Space Grotesk', ui-sans-serif, system-ui, sans-serif", body: "'Inter', ui-sans-serif, system-ui, sans-serif" },
  { id: "outfit-ibm-plex-serif", label: "Outfit + IBM Plex Serif", display: "'Outfit', ui-sans-serif, system-ui, sans-serif", body: "'IBM Plex Serif', ui-sans-serif, system-ui, sans-serif" },
  { id: "dm-sans-playfair", label: "DM Sans + Playfair Display", display: "'DM Sans', ui-sans-serif, system-ui, sans-serif", body: "'Playfair Display', ui-sans-serif, system-ui, sans-serif" },
  { id: "manrope-lora", label: "Manrope + Lora", display: "'Manrope', ui-sans-serif, system-ui, sans-serif", body: "'Lora', ui-sans-serif, system-ui, sans-serif" },
  { id: "sora-dm-sans", label: "Sora + DM Sans", display: "'Sora', ui-sans-serif, system-ui, sans-serif", body: "'DM Sans', ui-sans-serif, system-ui, sans-serif" },
  { id: "bricolage-inter", label: "Bricolage Grotesque + Inter", display: "'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif", body: "'Inter', ui-sans-serif, system-ui, sans-serif" },
  { id: "syne-manrope", label: "Syne + Manrope", display: "'Syne', ui-sans-serif, system-ui, sans-serif", body: "'Manrope', ui-sans-serif, system-ui, sans-serif" },
  { id: "fraunces-inter", label: "Fraunces + Inter", display: "'Fraunces', ui-serif, Georgia, serif", body: "'Inter', ui-sans-serif, system-ui, sans-serif" },
  { id: "archivo-source-sans", label: "Archivo + Source Sans 3", display: "'Archivo', ui-sans-serif, system-ui, sans-serif", body: "'Source Sans 3', ui-sans-serif, system-ui, sans-serif" },
  { id: "jakarta-inter", label: "Plus Jakarta Sans + Inter", display: "'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif", body: "'Inter', ui-sans-serif, system-ui, sans-serif" },
];

// Only the selected pair's faces are fetched. Loading all ten families up front
// is pure payload: the other eight are never rendered. Each family carries the
// weights the UI actually uses (400/500/600/700); font-display=swap keeps text
// visible, and the metric-matched fallback faces in index.css hold the line box
// steady until the webfont arrives.
const FONT_SLUGS = {
  epilogue: "Epilogue", baskervville: "Baskervville",
  "space grotesk": "Space+Grotesk", inter: "Inter",
  outfit: "Outfit", "ibm plex serif": "IBM+Plex+Serif",
  "dm sans": "DM+Sans", "playfair display": "Playfair+Display",
  manrope: "Manrope", lora: "Lora",
  sora: "Sora", "bricolage grotesque": "Bricolage+Grotesque",
  syne: "Syne", fraunces: "Fraunces", archivo: "Archivo",
  "source sans 3": "Source+Sans+3", "plus jakarta sans": "Plus+Jakarta+Sans",
};
function ensureFontPair(display, body) {
  if (typeof document === "undefined") return;
  const families = [display, body]
    .map((stack) => {
      const match = String(stack || "").match(/['"]([^'"]+)['"]/);
      const name = match?.[1]?.toLowerCase();
      return FONT_SLUGS[name] || null;
    })
    .filter(Boolean);
  if (families.length === 0) families.push("Space+Grotesk", "Inter");
  else if (families.length === 1) families.push(families[0] === "Inter" ? "Space+Grotesk" : "Inter");
  const unique = [...new Set(families)];
  const href = `https://fonts.googleapis.com/css2?${unique.map((f) => `family=${f}:wght@400;500;600;700`).join("&")}&display=swap`;
  let link = document.getElementById("sprkl-fonts");
  if (!link) {
    link = document.createElement("link");
    link.id = "sprkl-fonts";
    link.rel = "stylesheet";
    document.head.appendChild(link);
  }
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}

// Profile avatar frames — the shape a user picks for their avatar.
// ids are persisted on User.frame. Cat/dog ear frames were removed: they were
// redundant with the shape frames and the add-ons rendered unreliably.
const FRAME_PRESETS = [
  { id: "circle", label: "Circle" },
  { id: "rounded", label: "Rounded" },
  { id: "heart", label: "Heart" },
  { id: "star", label: "Star" },
  { id: "diamond", label: "Diamond" },
];

// Profile banners — a preset id persisted on User.banner. The "animated" ones
// are pure CSS loops (GIF-style motion without a file). Real GIF upload is a
// follow-up that slots into the same `banner` surface.
const BANNER_PRESETS = [
  { id: "none", label: "None" },
  { id: "aurora", label: "Aurora" },
  { id: "embers", label: "Embers" },
  { id: "wave", label: "Wave" },
  { id: "prism", label: "Prism" },
];

// Fallback background for pulses with no stored media (legacy placeholder rows)
// and a backdrop while a real video/thumbnail is still loading. Deterministic
// per id, so the same pulse always renders with the same colors.
const GRADIENT_PALETTE = [
  ["var(--glint-1)", "var(--glint-2)"],
  ["var(--glint-2)", "var(--glint-1)"],
  ["color-mix(in srgb, var(--glint-1) 55%, #20241F)", "color-mix(in srgb, var(--glint-2) 55%, #101410)"],
  ["color-mix(in srgb, var(--glint-2) 50%, #20241F)", "color-mix(in srgb, var(--glint-1) 40%, #101410)"],
  ["var(--glint-1)", "color-mix(in srgb, var(--glint-2) 35%, #0A0C0B)"],
];

function gradientFor(id) {
  const str = String(id);
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  return GRADIENT_PALETTE[hash % GRADIENT_PALETTE.length];
}

// Only uploaded media keys are real images. Legacy seed rows carry "/avatars/…"
// paths with no file behind them, so those fall back to the gradient portrait.
function avatarSrc(key) {
  if (!key || key.startsWith("/")) return null;
  return api.mediaUrl(key);
}

// The real video for a pulse, when the media pipeline actually stored one.
// Muted + playsInline so the browser permits autoplay; pointer-events-none so
// taps (double-tap-to-like) still reach the layer behind it. Renders nothing
// when there's no file — legacy seed rows keep the gradient placeholder.
function PulseVideo({ src, poster, className, style, autoPlay, loop = true, muted = true, videoRef, onTimeUpdate, onEnded, onHoldStart, onHoldEnd }) {
  if (!src) return null;
  return (
    <video
      ref={videoRef}
      src={src}
      poster={poster || undefined}
      muted={muted}
      loop={loop}
      playsInline
      autoPlay={autoPlay}
      preload="metadata"
      className={className}
      style={style}
      onTimeUpdate={onTimeUpdate}
      onEnded={onEnded}
      onPointerDown={onHoldStart}
      onPointerUp={onHoldEnd}
      onPointerCancel={onHoldEnd}
    />
  );
}

// Photo carousel — the stills equivalent of PulseVideo. Slides are stacked and
// cross-faded so a swipe never reveals a layout jump; a horizontal drag moves
// one slide, and the dots are buttons so it works with a mouse and a keyboard
// too. Vertical scrolling is untouched (`touch-action: pan-y`), which is what
// keeps the feed's swipe-to-next-pulse gesture working on a photo post.
function PhotoCarousel({ photos = [], alt = "", className, style, onIndexChange }) {
  const [index, setIndex] = useState(0);
  const [showSwipeHint, setShowSwipeHint] = useState(photos.length > 1);
  const startRef = useRef(null);
  const swipedRef = useRef(false);
  const count = photos.length;

  useEffect(() => {
    setIndex((i) => (i >= count ? 0 : i));
    setShowSwipeHint(count > 1);
  }, [count]);
  useEffect(() => { onIndexChange?.(index); }, [index, onIndexChange]);

  const go = (dir) => {
    setShowSwipeHint(false);
    setIndex((i) => (count ? (i + dir + count) % count : 0));
  };

  const touchStartRef = useRef(null);
  const swipeHandledRef = useRef(false);

  const registerSwipe = (start, endX, endY) => {
    if (!start) return false;
    const dx = endX - start.x;
    const dy = endY - start.y;
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) {
      swipedRef.current = true;
      go(dx < 0 ? 1 : -1);
      return true;
    }
    return false;
  };

  const onPointerDown = (e) => {
    startRef.current = { x: e.clientX, y: e.clientY };
    swipedRef.current = false;
    swipeHandledRef.current = false;
  };
  const onPointerUp = (e) => {
    if (swipeHandledRef.current) return;
    const start = startRef.current;
    startRef.current = null;
    if (!start) return;
    if (registerSwipe(start, e.clientX, e.clientY)) swipeHandledRef.current = true;
  };
  const onTouchStart = (e) => {
    const t = e.touches?.[0];
    swipeHandledRef.current = false;
    if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e) => {
    if (swipeHandledRef.current) return;
    const t = e.changedTouches?.[0];
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (t && registerSwipe(start, t.clientX, t.clientY)) swipeHandledRef.current = true;
  };
  // A swipe must not count as a tap on the pulse (which would like it).
  const swallowAfterSwipe = (e) => {
    if (!swipedRef.current) return;
    swipedRef.current = false;
    e.stopPropagation();
    e.preventDefault();
  };

  if (count === 0) return null;
  return (
    <div
      className={className}
      style={{ ...style, touchAction: "pan-y", overflow: "hidden" }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => { startRef.current = null; }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onClickCapture={swallowAfterSwipe}
      role="group"
      aria-label={count > 1 ? `Photo ${index + 1} of ${count}` : "Photo"}
    >
      {photos.map((src, i) => (
        <img
          key={src}
          src={src}
          alt={i === index ? alt : ""}
          draggable={false}
          loading={i === 0 ? "eager" : "lazy"}
          className="absolute inset-0 w-full h-full object-cover"
          style={{
            opacity: i === index ? 1 : 0,
            transition: "opacity 180ms ease",
            pointerEvents: "none",
            userSelect: "none",
          }}
        />
      ))}
      {count > 1 && showSwipeHint && index === 0 && (
        <div
          className="absolute right-4 flex items-center gap-1.5 px-3 py-1.5 rounded-2xl pointer-events-none"
          style={{
            top: "104px",
            background: "rgba(8, 11, 10, 0.62)",
            border: "1px solid rgba(255,255,255,0.16)",
            zIndex: 25,
          }}
        >
          <span className="font-body text-xs" style={{ color: "var(--text-primary)" }}>
            swipe for {count} photos
          </span>
          <ChevronRight size={16} style={{ color: "var(--glint-1)" }} />
        </div>
      )}
      {count > 1 && (
        <div className="absolute flex items-center gap-1.5" style={{ bottom: "calc(env(safe-area-inset-bottom) + 96px)", left: 0, right: 0, justifyContent: "center", zIndex: 30 }}>
          {photos.map((src, i) => (
            <button
              key={src}
              onClick={(e) => { e.stopPropagation(); setShowSwipeHint(false); setIndex(i); }}
              aria-label={`Show photo ${i + 1}`}
              aria-pressed={i === index}
              style={{
                width: i === index ? 18 : 6,
                height: 6,
                borderRadius: 999,
                border: "none",
                padding: 0,
                background: i === index ? "#fff" : "rgba(255,255,255,0.42)",
                transition: "width 180ms ease, background 180ms ease",
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}


function drawLayersToCanvas(canvas, layers, time) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const l of layers) {
    if (time < l.start || time >= l.end) continue;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${l.size}px ${cachedCanvasFontFamily(l.font)}`;
    ctx.shadowColor = "rgba(0,0,0,0.85)";
    ctx.shadowBlur = 14;
    ctx.fillStyle = l.color;
    ctx.fillText(l.value, l.x * canvas.width, l.y * canvas.height);
  }
}

function LayerCanvas({ layers, time, canvasRef }) {
  const ownRef = useRef(null);
  const ref = canvasRef || ownRef;
  useEffect(() => { drawLayersToCanvas(ref.current, layers, time); }, [ref, layers, time]);
  return <canvas ref={ref} width={720} height={1280} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true" />;
}

// Grid cells show the real thumbnail when one exists, else the deterministic
// gradient placeholder (same fallback shape as PulseVideo).
function mediaCellStyle(url, gradient) {
  return url
    ? { backgroundImage: `url(${url})`, backgroundSize: "cover", backgroundPosition: "center" }
    : { background: `linear-gradient(160deg, ${gradient[0]}, ${gradient[1]})` };
}

function formatPostedAgo(dateString) {
  const diffMs = Date.now() - new Date(dateString).getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function formatCount(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}

function ringStyle(watched, gradient) {
  return {
    background: watched ? "var(--ring-muted)" : `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})`,
  };
}

// First-load placeholder that mirrors the real feed layout (action rail +
// caption block) so the app doesn’t flash a bare line of text. Shimmer only.
function FeedSkeleton() {
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: "var(--surface)" }}>
      <div className="absolute right-3 bottom-10 flex flex-col items-center gap-5">
        {[28, 27, 26, 25, 36].map((s, i) => (
          <div key={i} className="skeleton rounded-full" style={{ width: s, height: s }} />
        ))}
      </div>
      <div className="absolute left-4 right-16 bottom-6 flex flex-col gap-2.5">
        <div className="skeleton rounded-full" style={{ width: 104, height: 13 }} />
        <div className="skeleton rounded-full" style={{ width: "82%", height: 11 }} />
        <div className="skeleton rounded-full" style={{ width: 132, height: 10 }} />
      </div>
    </div>
  );
}

// Renders whatever the ./toast bus emits. Pinned above the bottom nav and
// above every overlay (z-60), and announced politely to screen readers.
function Toaster() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const timers = new Map();
    const unsub = subscribeToasts((item) => {
      setItems((prev) => [...prev.filter((x) => x.id !== item.id), item]);
      timers.set(item.id, setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        timers.delete(item.id);
      }, item.duration));
    });
    return () => {
      unsub();
      for (const t of timers.values()) clearTimeout(t);
    };
  }, []);

  return (
    <div
      className="absolute inset-x-0 bottom-24 z-[60] flex flex-col items-center gap-2 px-6 pointer-events-none"
      aria-live="polite"
    >
      {items.map((t) => (
        <div
          key={t.id}
          role={t.tone === "error" ? "alert" : "status"}
          className="pop-in max-w-full rounded-2xl px-4 py-2.5 font-body text-[12px] text-center leading-snug"
          style={{
            background: t.tone === "error" ? "var(--danger)" : "var(--glass-strong)",
            color: t.tone === "error" ? "#fff" : "var(--text-primary)",
            border: "1px solid var(--hairline-strong)",
            boxShadow: "var(--shadow-2)",
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
          }}
        >
          {t.message}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status bar
// ---------------------------------------------------------------------------

function StatusBar() {
  return (
    <div className="glint-statusbar flex items-center justify-between px-5 pt-3 pb-1 font-display" style={{ color: "var(--text-primary)" }}>
      <span className="text-xs font-bold tracking-wide">9:41</span>
      <div className="flex items-center gap-1.5">
        <Wifi size={13} strokeWidth={2.5} />
        <BatteryFull size={15} strokeWidth={2} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Search — glass overlay, sits above whatever screen/media is behind it
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// App header — contextual brand header over the current screen. On Pulse it
// carries a real Following / Discover switch (wired to the account feed-mode
// setting); on every screen the right edge is a glass search affordance.
// ---------------------------------------------------------------------------

function GlintMark({ size }) {
  return (
    <img
      src={glintLogo}
      alt=""
      className="glint-mark"
      style={size ? { width: size, height: size } : undefined}
      aria-hidden="true"
      draggable="false"
    />
  );
}

// Applies deepika-builds/liquid-glass refraction to an element (Chromium) with
// an automatic frosted-blur fallback elsewhere. The element keeps its own CSS
// tint/highlight/border; the library owns only the optics.
function useLiquidGlass(ref, options) {
  const optsRef = useRef(options);
  optsRef.current = options;
  useEffect(() => {
    const el = ref?.current;
    if (!el || typeof window.liquidGlass !== "function") return;
    const glass = window.liquidGlass(el, optsRef.current);
    return () => { if (glass?.destroy) glass.destroy(); };
  }, [ref]);
}

// The lil checkmark. Verified by the owner, not self-issued; rendered as a
// filled mint/green seal so it reads as a status, not another action button.
function VerifiedBadge({ size = 14, title = "Verified" }) {
  return (
    <BadgeCheck
      size={size}
      fill="var(--glint-1)"
      color="var(--void)"
      strokeWidth={2}
      aria-label={title}
      role="img"
      style={{ flex: "none", display: "inline-block", marginLeft: 3, verticalAlign: "-0.15em" }}
    />
  );
}

// Wraps an avatar in the user's chosen frame shape. Old/unknown ids (e.g.
// the removed ear frames) degrade to the circle instead of rendering bare.
function AvatarFrame({ frame, children, className, style }) {
  const f = FRAME_PRESETS.some((preset) => preset.id === frame) ? frame : "circle";
  return (
    <div className={`avatar-frame avatar-frame--${f} ${className ?? ""}`} style={style}>
      {children}
    </div>
  );
}

// Profile header banner. Uploaded image/GIF takes precedence over presets;
// otherwise a preset gradient (CSS, animated ones loop).
// Static bleed layer: fills the letterbox bands around the zoomed-out art
// with nothing but the image's own edge pixels, stretched into smooth colour
// gradients (a blurred copy of the whole frame puts real shapes — trees,
// silhouettes — just outside the art's edge, which reads as a shadow). The
// bands are computed from the same zoom fraction the sharp layer scales by,
// so the smear starts exactly where the art ends. Drawn once from the first
// frame (frozen — an animated copy smears the moving subject around), via a
// blob so the canvas stays untainted. Silent on failure: decorative only.
function BannerBleed({ src, focusX, focusY, scale }) {
  const ref = useRef(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let blobUrl = null;
    fetch(src)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("bleed fetch failed"))))
      .then((blob) => new Promise((resolve, reject) => {
        blobUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = blobUrl;
      }))
      .then((img) => {
        if (cancelled || !ref.current) return;
        const canvas = ref.current;
        // 2× the banner box; CSS stretches it, and band *fractions* hold under
        // stretch, so this stays correct at any banner width.
        const CW = 780, CH = 464, S = 2;
        canvas.width = CW;
        canvas.height = CH;
        const ctx = canvas.getContext("2d");
        const dw = CW * scale, dh = CH * scale;
        const left = (CW - dw) / 2, right = left + dw;
        const top = (CH - dh) / 2, bottom = top + dh;
        // Side bands: the left/right edge columns stretched out full height.
        if (left > 0) ctx.drawImage(img, 0, 0, S, img.naturalHeight, 0, 0, left, CH);
        if (right < CW) ctx.drawImage(img, img.naturalWidth - S, 0, S, img.naturalHeight, right, 0, CW - right, CH);
        // Top/bottom bands: the top/bottom edge rows stretched out full width.
        if (top > 0) ctx.drawImage(img, 0, 0, img.naturalWidth, S, 0, 0, CW, top);
        if (bottom < CH) ctx.drawImage(img, 0, img.naturalHeight - S, img.naturalWidth, S, 0, bottom, CW, CH - bottom);
        // The art itself in the middle, hidden under the sharp layer.
        ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, left, top, dw, dh);
        URL.revokeObjectURL(blobUrl);
        blobUrl = null;
        setReady(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [src, scale]);
  return (
    <canvas
      ref={ref}
      className="profile-banner__bleed"
      style={{ objectPosition: `${focusX ?? 50}% ${focusY ?? 50}%`, visibility: ready ? "visible" : "hidden" }}
    />
  );
}

function ProfileBanner({ banner, bannerUrl, focusX, focusY, zoom }) {
  if (bannerUrl) {
    // Rendered as a real <img> rather than a background: object-position is
    // the user's crop choice, and a transform scale is the zoom (background-
    // size can’t express "cover × n%"). bannerZoom is percent of the cover
    // fit — 100 fills exactly, below shows more of the art, above zooms in.
    const scale = (zoom ?? 100) / 100;
    return (
      <div className="profile-banner" aria-hidden="true">
        {/* Zoomed below fill, letterbox bands would read as a boxy stripe —
            the bleed fills them with stretched edge-colour gradients. */}
        {scale < 1 && (
          <BannerBleed src={api.mediaUrl(bannerUrl)} focusX={focusX} focusY={focusY} scale={scale} />
        )}
        <img
          className="profile-banner__media"
          src={api.mediaUrl(bannerUrl)}
          alt=""
          style={{
            objectPosition: `${focusX ?? 50}% ${focusY ?? 50}%`,
            transform: `scale(${scale})`,
          }}
        />
      </div>
    );
  }
  if (!banner || banner === "none") return null;
  return <div className={`profile-banner profile-banner--${banner}`} aria-hidden="true" />;
}

function AppHeader({ tab, feedMode, onFeedModeChange, onOpenSearch, onOpenFeedprint, activeFeedprint, onClearFeedprint }) {
  const headerRef = useRef(null);
  useLiquidGlass(headerRef, { blur: 16, saturate: 1.4, scale: -70, chroma: 3, border: 0.16 });
  const following = feedMode === "FOLLOWING_ONLY";
  return (
    <>
      <div className="app-header" ref={headerRef}>
        <span className="app-header__brand">
          <GlintMark />
          <span className="app-header__brand-word">sprkl</span>
        </span>

        {tab === "pulse" && (
          <div
            style={{ position: "absolute", left: 0, right: 0, display: "flex", justifyContent: "center" }}
            role="group"
            aria-label="Pulse feed"
          >
            <div className="feed-switch">
              <button
                onClick={() => onFeedModeChange("FOLLOWING_ONLY")}
                aria-pressed={following}
                className={`feed-switch__option ${following ? "is-active" : ""}`}
              >
                Following
              </button>
              <button
                onClick={() => onFeedModeChange("ALL")}
                aria-pressed={!following}
                className={`feed-switch__option ${!following ? "is-active" : ""}`}
              >
                Discover
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5 ml-auto">
          {tab === "pulse" && onOpenFeedprint && (
            <button
              onClick={onOpenFeedprint}
              aria-label="Feedprint — share or try a friend's algorithm"
              className="icon-button glass relative"
              style={activeFeedprint ? { borderColor: "var(--glint-1)", color: "var(--glint-1)" } : undefined}
            >
              <Sparkles size={18} style={{ color: activeFeedprint ? "var(--glint-1)" : "var(--text-primary)" }} />
            </button>
          )}
          <button
            onClick={onOpenSearch}
            aria-label="Search people, pulses and sounds"
            className="icon-button glass"
          >
            <Search size={19} style={{ color: "var(--text-primary)" }} />
          </button>
        </div>
      </div>

      {tab === "pulse" && activeFeedprint && (
        <div
          className="absolute left-3 right-3 z-20 flex items-center justify-between gap-2 px-3.5 py-2 rounded-full"
          style={{
            top: "calc(env(safe-area-inset-top) + 64px)",
            background: "rgba(13, 20, 16, 0.86)",
            border: "1px solid var(--glint-1)",
            backdropFilter: "blur(14px)",
            WebkitBackdropFilter: "blur(14px)",
          }}
        >
          <button
            onClick={onOpenFeedprint}
            className="flex items-center gap-2 min-w-0 text-left"
          >
            <Sparkles size={14} style={{ color: "var(--glint-1)", flex: "none" }} />
            <span className="font-body text-[12px] truncate" style={{ color: "var(--text-primary)" }}>
              Viewing <strong style={{ color: "var(--glint-1)" }}>@{activeFeedprint.owner?.username || "friend"}</strong>’s feedprint
            </span>
          </button>
          <button
            onClick={onClearFeedprint}
            aria-label="Return to my feed"
            className="press font-display text-[11px] font-bold px-2.5 py-1 rounded-full flex-shrink-0"
            style={{ background: "var(--glint-1)", color: "var(--void)" }}
          >
            My feed
          </button>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Search — full-screen search, opened by tapping the SearchBar trigger.
// Three real, grounded categories (no invented hashtags/LIVE — Sprkl
// doesn’t have those entities): People, Pulses (caption search), and
// Sounds (audio-track search, since every pulse already carries an
// audioLabel). People results double as circle-growth — follow/unfollow
// right from search, reusing the same glint-ring visual language as the
// Circles avatar rail (muted ring = already following, gradient ring =
// not yet) so the two features read as one system.
// ---------------------------------------------------------------------------

const RECENT_SEARCHES_KEY = "glint_recent_searches";

function loadRecentSearches() {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveRecentSearches(list) {
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list));
  } catch {
    // best-effort only
  }
}

function SearchScreen({ pulses, currentUser, onClose, onOpenPulse, onOpenProfile, onOpenSound, onFollowChange, initialQuery, initialTab }) {
  const [query, setQuery] = useState(initialQuery ?? "");
  const [tab, setTab] = useState(initialTab ?? (initialQuery?.startsWith("#") ? "tags" : "people")); // 'people' | 'pulses' | 'sounds' | 'tags'
  const [recent, setRecent] = useState(() => loadRecentSearches());
  const [peopleResults, setPeopleResults] = useState([]);
  const [suggested, setSuggested] = useState([]);
  const [pendingFollow, setPendingFollow] = useState({}); // userId -> optimistic boolean
  const [loadingPeople, setLoadingPeople] = useState(false);
  const [soundResults, setSoundResults] = useState([]);
  const [loadingSounds, setLoadingSounds] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Suggested circles: people not yet followed, shown before typing anything.
  useEffect(() => {
    let cancelled = false;
    api.getUsers().then((users) => {
      if (!cancelled) setSuggested(users.filter((u) => !u.isFollowingByMe).slice(0, 8));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (query.trim() === "") {
      setPeopleResults([]);
      return;
    }
    let cancelled = false;
    setLoadingPeople(true);
    const handle = setTimeout(() => {
      api.getUsers(query).then((users) => {
        if (!cancelled) setPeopleResults(users);
      }).catch(() => {}).finally(() => {
        if (!cancelled) setLoadingPeople(false);
      });
    }, 200); // debounce
    return () => { cancelled = true; clearTimeout(handle); };
  }, [query]);

  // The Sounds tab is a real library backed by GET /sounds (every sound already
  // posted, most used first), not just the pulses currently loaded in the feed.
  useEffect(() => {
    if (tab !== "sounds") return undefined;
    let cancelled = false;
    setLoadingSounds(true);
    const handle = setTimeout(() => {
      api.getSounds(query.trim() || undefined)
        .then((list) => { if (!cancelled) setSoundResults(Array.isArray(list) ? list : []); })
        .catch(() => { if (!cancelled) setSoundResults([]); })
        .finally(() => { if (!cancelled) setLoadingSounds(false); });
    }, query ? 200 : 0);
    return () => { cancelled = true; clearTimeout(handle); };
  }, [tab, query]);

  const commitRecent = (term) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    const next = [trimmed, ...recent.filter((r) => r.toLowerCase() !== trimmed.toLowerCase())].slice(0, 8);
    setRecent(next);
    saveRecentSearches(next);
  };

  const removeRecent = (term) => {
    const next = recent.filter((r) => r !== term);
    setRecent(next);
    saveRecentSearches(next);
  };

  // One source of truth for the follow button: 'following' | 'requested' | 'none'.
  // 'requested' is a pending follow request to a private account.
  const followState = (user) => {
    if (user.id in pendingFollow) return pendingFollow[user.id];
    if (user.hasRequestedFollow) return "requested";
    return user.isFollowingByMe ? "following" : "none";
  };

  const toggleFollow = async (user) => {
    const current = followState(user);
    const optimistic = current === "none" ? "following" : "none";
    setPendingFollow((p) => ({ ...p, [user.id]: optimistic }));
    try {
      if (current === "none") {
        const result = await api.followUser(user.id);
        // Private account → the server returns requested:true, not an instant follow.
        if (result.requested) setPendingFollow((p) => ({ ...p, [user.id]: "requested" }));
      } else {
        await api.unfollowUser(user.id);
      }
      onFollowChange?.();
    } catch (err) {
      setPendingFollow((p) => {
        const next = { ...p };
        delete next[user.id];
        return next;
      });
      console.error("Failed to toggle follow:", err);
      toast("Couldn’t update follow — try again", { tone: "error" });
    }
  };

  const lowerQuery = query.trim().toLowerCase();
  const pulseResults = lowerQuery === "" ? [] : pulses.filter((p) => p.caption.toLowerCase().includes(lowerQuery));

  // Hashtags are derived client-side from loaded pulses — a full server index
  // is a later pass; this keeps discovery working offline.
  const tagMap = new Map();
  for (const p of pulses) {
    for (const tag of p.hashtags ?? []) {
      if (lowerQuery !== "" && !tag.toLowerCase().includes(lowerQuery.replace(/^#/, ""))) continue;
      tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1);
    }
  }
  const tagResults = Array.from(tagMap.entries()).map(([tag, count]) => ({ tag, count }));

  const handleOpenHashtag = (tag) => {
    commitRecent(query);
    setQuery(`#${tag}`);
  };

  const handleOpenPulse = (pulse) => {
    commitRecent(query);
    onOpenPulse(pulse.id);
  };

  const handleOpenSound = (sound) => {
    commitRecent(query || sound.audio);
    if (onOpenSound) {
      onOpenSound(sound.audio);
      return;
    }
    setQuery(sound.audio);
    setTab("pulses");
  };

  const handleOpenPerson = (user) => {
    commitRecent(query || user.username);
    onOpenProfile(user.id);
  };

  return (
    <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-2 px-3 pt-3 pb-3">
        <button onClick={onClose} aria-label="Close" className="icon-button flex-shrink-0"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <div
          className="flex-1 flex items-center gap-2 rounded-full px-4 py-2.5"
          style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}
        >
          <Search size={16} style={{ color: "var(--text-muted)" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") commitRecent(query); }}
            placeholder="Search people, pulses, sounds"
            className="flex-1 bg-transparent outline-none font-body text-[16px]"
            style={{ color: "var(--text-primary)" }}
          />
          {query !== "" && (
            <button onClick={() => setQuery("")} aria-label="Clear search" className="p-1 -m-1">
              <X size={15} style={{ color: "var(--text-muted)" }} />
            </button>
          )}
        </div>
      </div>

      {query.trim() === "" && tab !== "sounds" ? (
        <div className="flex-1 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
          {recent.length > 0 && (
            <div className="px-4 pb-4">
              <div className="flex items-center justify-between mb-2">
                <p className="font-body text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>Recent</p>
                <button onClick={() => { setRecent([]); saveRecentSearches([]); }} className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Clear all</button>
              </div>
              <div className="flex flex-col gap-0.5">
                {recent.map((term) => (
                  <div key={term} className="flex items-center justify-between py-2">
                    <button onClick={() => setQuery(term)} className="flex items-center gap-2.5">
                      <Search size={13} style={{ color: "var(--text-muted)" }} />
                      <span className="font-body text-[13px]" style={{ color: "var(--text-primary)" }}>{term}</span>
                    </button>
                    <button onClick={() => removeRecent(term)}>
                      <X size={13} style={{ color: "var(--text-muted)" }} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="px-4">
            <p className="font-body text-[12px] font-medium mb-2" style={{ color: "var(--text-muted)" }}>Suggested circles</p>
            {suggested.length === 0 ? (
              <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>you’re following everyone around here</p>
            ) : (
              <div className="flex gap-4 overflow-x-scroll pb-2" style={{ scrollbarWidth: "none" }}>
                {suggested.map((u) => (
                  <div key={u.id} className="flex flex-col items-center gap-1.5 flex-shrink-0" style={{ width: "64px" }}>
                    <button onClick={() => handleOpenPerson(u)} className="w-14 h-14 rounded-full p-0.5" style={ringStyle(followState(u) !== "none", gradientFor(u.id))}>
                      <div className="w-full h-full rounded-full p-0.5" style={{ background: "var(--void)" }}>
                        <div className="relative w-full h-full rounded-full overflow-hidden flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${gradientFor(u.id)[0]}, ${gradientFor(u.id)[1]})` }}>
                          <User size={18} style={{ color: "var(--void)" }} />
                          {avatarSrc(u.avatarUrl) && (
                            <img
                              src={avatarSrc(u.avatarUrl)}
                              alt=""
                              className="absolute inset-0 w-full h-full object-cover"
                              onError={(e) => { e.currentTarget.style.display = "none"; }}
                            />
                          )}
                        </div>
                      </div>
                    </button>
                    <span className="font-body text-[12px] truncate w-full text-center" style={{ color: "var(--text-primary)" }}>{u.username}</span>
                    <button
                      onClick={() => toggleFollow(u)}
                      className={`chip ${followState(u) === "none" ? "chip--solid" : ""}`}
                      style={{ height: 28, padding: "0 10px", fontSize: 12 }}
                    >
                      {followState(u) === "following" ? "Following" : followState(u) === "requested" ? "Requested" : "Follow"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="px-4 pb-2">
            <div className="seg-tabs" role="group" aria-label="Search category">
              {[["people", "People"], ["pulses", "Pulses"], ["sounds", "Sounds"], ["tags", "Tags"]].map(([key, label]) => (
                <button key={key} onClick={() => setTab(key)} aria-pressed={tab === key} className={`seg-tab ${tab === key ? "is-active" : ""}`}>{label}</button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
            {tab === "people" && (
              <div className="px-4">
                {loadingPeople && <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>searching…</p>}
                {!loadingPeople && peopleResults.length === 0 && (
                  <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>no one matches "{query}"</p>
                )}
                {peopleResults.map((u) => (
                  <div key={u.id} className="flex items-center gap-3 py-2.5">
                    <button onClick={() => handleOpenPerson(u)} className="w-11 h-11 rounded-full p-0.5 flex-shrink-0" style={ringStyle(followState(u) !== "none", gradientFor(u.id))}>
                      <div className="w-full h-full rounded-full p-0.5" style={{ background: "var(--void)" }}>
                        <div className="w-full h-full rounded-full" style={{ background: `linear-gradient(135deg, ${gradientFor(u.id)[0]}, ${gradientFor(u.id)[1]})` }} />
                      </div>
                    </button>
                    <button onClick={() => handleOpenPerson(u)} className="flex-1 min-w-0 text-left">
                      <p className="font-body text-[13px] font-semibold truncate flex items-center gap-1" style={{ color: "var(--text-primary)" }}>
                        @{u.username}{u.verifiedAt && <VerifiedBadge size={12} />}{u.isPrivate && <Lock size={11} style={{ color: "var(--text-muted)" }} />}
                      </p>
                      <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{u.displayName}</p>
                    </button>
                    <button
                      onClick={() => toggleFollow(u)}
                      className={`chip flex-shrink-0 ${followState(u) === "none" ? "chip--solid" : ""}`}
                    >
                      {followState(u) === "following" ? "Following" : followState(u) === "requested" ? "Requested" : "Follow"}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {tab === "pulses" && (
              <div className="grid grid-cols-3 gap-0.5 p-0.5">
                {pulseResults.length === 0 && (
                  <p className="col-span-3 font-body text-xs py-4 px-3.5" style={{ color: "var(--text-muted)" }}>no pulses match "{query}"</p>
                )}
                {pulseResults.map((p) => (
                  <button key={p.id} onClick={() => handleOpenPulse(p)} className="relative aspect-square" style={mediaCellStyle(p.thumbnailUrl, p.gradient)}>
                    <div className="absolute bottom-1 left-1 right-1">
                      <p className="font-body text-[12px] truncate" style={{ color: "var(--text-primary)" }}>{p.caption}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {tab === "sounds" && (
              <div className="px-4">
                {query.trim() === "" && (
                  <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>Most used sounds on this server</p>
                )}
                {loadingSounds && <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>Loading sounds…</p>}
                {!loadingSounds && soundResults.length === 0 && (
                  <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>
                    {query.trim() ? `no sounds match "${query}"` : "no sounds posted yet — start one with your original sound"}
                  </p>
                )}
                {!loadingSounds && soundResults.map((s) => (
                  <button key={s.audio} onClick={() => handleOpenSound(s)} className="flex items-center gap-3 py-2.5 w-full text-left">
                    <div className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
                      <Music2 size={16} color="var(--void)" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-body text-[13px] truncate" style={{ color: "var(--text-primary)" }}>{s.audio}</p>
                      <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>used in {s.count} pulse{s.count === 1 ? "" : "s"}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {tab === "tags" && (
              <div className="px-4">
                {tagResults.length === 0 && (
                  <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>no hashtags match "{query}" yet</p>
                )}
                {tagResults.map((t) => (
                  <button key={t.tag} onClick={() => handleOpenHashtag(t.tag)} className="flex items-center gap-3 py-2.5 w-full text-left">
                    <div className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "var(--accent-soft)", color: "var(--glint-1)" }}>
                      <span className="font-display text-sm font-bold">#</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-body text-[13px] truncate" style={{ color: "var(--text-primary)" }}>#{t.tag}</p>
                      <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>used in {t.count} pulse{t.count === 1 ? "" : "s"}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pulse — algorithmic infinite loop feed
// ---------------------------------------------------------------------------

function FeedItem({ item, index, liked, onToggleLike, bookmarked, onToggleBookmark, onOpenComments, onOpenReport, onOpenProfile, onOpenShare, reposted, onOpenRepost, onOpenHashtag, onOpenAudio, onOpenAudioLibrary, currentUser, showHint, canPlay = true, liveRoom, onOpenLiveRoom }) {
  const [burst, setBurst] = useState(false);
  const lastTapRef = useRef(0);
  const videoRef = useRef(null);
  const cardRef = useRef(null);
  const [onScreen, setOnScreen] = useState(false);
  // True only while this card is the one being watched. Drives both playback
  // and sound, so the previous clip goes quiet the moment the next one snaps in.
  const [soundOn, setSoundOn] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [resumeEpoch, setResumeEpoch] = useState(0);

  // Play only the pulse that's actually on screen — otherwise every video in
  // the feed would autoplay at once. 60% visible is the snap point.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !item.videoUrl) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        setOnScreen(entry.isIntersecting && entry.intersectionRatio >= 0.6);
      },
      { threshold: [0, 0.6, 1] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [item.videoUrl]);

  // Count a view once the card has actually been on screen for a beat. This
  // one sits on the card, not the video, so photo posts count too. The server
  // is idempotent per viewer+pulse and ignores self-views.
  useEffect(() => {
    const el = cardRef.current;
    if (!el || !item.id) return undefined;
    if (!currentUser || item.userId === currentUser.id) return undefined;
    if (recordedViewIds.has(item.id)) return undefined;
    let timer = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          if (!timer) {
            timer = setTimeout(() => {
              timer = null;
              if (recordedViewIds.has(item.id)) return;
              recordedViewIds.add(item.id);
              api.recordPulseView(item.id, {
                country: detectViewCountry(),
                localHour: new Date().getHours(),
              }).catch(() => {});
            }, 900);
          }
        } else if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: [0, 0.6, 1] }
    );
    observer.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [item.id, item.userId, currentUser]);

  // The watched card plays with sound; sliding away mutes and pauses it.
  // `canPlay` is false while an overlay (viewer, comments, a panel) covers the
  // feed, so two videos never talk at once.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !item.videoUrl) return undefined;
    if (!onScreen || !canPlay) {
      el.muted = true;
      setSoundOn(false);
      el.pause();
      return undefined;
    }
    el.muted = soundBlocked;
    let cancelled = false;
    const played = el.play();
    if (played?.then) {
      played.then(() => { if (!cancelled) setSoundOn(!soundBlocked); }).catch(() => {
        if (cancelled) return;
        // Autoplay with audio needs a gesture. Start silently and take the
        // first touch as permission, then come back with sound.
        el.muted = true;
        setSoundOn(false);
        el.play().catch(() => {});
        setSoundBlocked(true);
      });
    } else {
      setSoundOn(!soundBlocked);
    }
    return () => { cancelled = true; };
  }, [onScreen, canPlay, soundBlocked, resumeEpoch, item.videoUrl]);

  // Retry with audio on the next gesture anywhere in the app.
  useEffect(() => {
    if (!soundBlocked) return undefined;
    const unlock = () => setSoundBlocked(false);
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("touchend", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("touchend", unlock);
    };
  }, [soundBlocked]);

  // Pause when the app goes to the background (notification shade, task
  // switch) — a feed that keeps talking from behind another app is worse than
  // an autoplay policy warning. Coming back bumps an epoch so the playback
  // effect re-runs: the observer won't fire again while the card stays on
  // screen, so without this the feed came back paused.
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) {
        videoRef.current?.pause();
        setSoundOn(false);
      } else {
        setResumeEpoch((n) => n + 1);
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, []);

  const [pausedByUser, setPausedByUser] = useState(false);
  const [speed2x, setSpeed2x] = useState(false);
  const holdTimerRef = useRef(null);
  const wasHoldingRef = useRef(false);

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  useEffect(() => () => clearHoldTimer(), []);

  useEffect(() => {
    if (!onScreen || !canPlay) {
      setPausedByUser(false);
      setSpeed2x(false);
      if (videoRef.current) {
        try { videoRef.current.playbackRate = 1; } catch { /* noop */ }
      }
    }
  }, [onScreen, canPlay]);

  const fire = () => {
    if (!liked) onToggleLike(item.id);
    setBurst(true);
    setTimeout(() => setBurst(false), 550);
  };

  const holdTo2 = (e) => {
    if (item.mediaType === "PHOTO") return;
    if (e.target.closest?.("button, a, input, textarea")) return;
    clearHoldTimer();
    wasHoldingRef.current = false;
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      const v = videoRef.current;
      if (!v) return;
      wasHoldingRef.current = true;
      setSpeed2x(true);
      setPausedByUser(false);
      try {
        v.playbackRate = 2;
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      } catch { /* noop */ }
    }, 260);
  };

  const holdRelease = () => {
    clearHoldTimer();
    if (wasHoldingRef.current) {
      setSpeed2x(false);
      const v = videoRef.current;
      if (v) {
        try { v.playbackRate = 1; } catch { /* noop */ }
      }
    }
  };

  const handleTap = () => {
    if (wasHoldingRef.current) {
      wasHoldingRef.current = false;
      return;
    }
    const now = Date.now();
    // Double tap (within the window) likes; a lone tap toggles pause/play on
    // the video. Photos have no video element, so a tap on a still does nothing
    // beyond the double-tap-like path (which needs two taps anyway).
    if (now - lastTapRef.current < 300) {
      fire();
      lastTapRef.current = now;
      const v = videoRef.current;
      if (v && v.paused) {
        setPausedByUser(false);
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      }
      return;
    }
    lastTapRef.current = now;
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      setPausedByUser(false);
      const p = v.play();
      if (p && p.catch) p.catch(() => {});
    } else {
      setPausedByUser(true);
      v.pause();
    }
  };

  return (
    <div id={`pulse-${item.id}`} ref={cardRef} className="feed-item relative h-full w-full flex-shrink-0 snap-start overflow-hidden" onClick={handleTap} onPointerDown={holdTo2} onPointerUp={holdRelease} onPointerCancel={holdRelease} onPointerLeave={holdRelease} onContextMenu={(e) => e.preventDefault()}>
      <div
        className="absolute inset-0"
        style={{
          background: `linear-gradient(160deg, ${item.gradient[0]}, ${item.gradient[1]})`,
          animation: `drift ${7 + index}s ease-in-out infinite`,
          animationDelay: `${index * 0.4}s`,
        }}
      />
      {item.mediaType === "PHOTO" ? (
        <PhotoCarousel
          photos={item.photoUrls || []}
          alt={item.caption || "Photo post"}
          className="absolute inset-0"
        />
      ) : (
        <PulseVideo
          src={item.videoUrl}
          poster={item.thumbnailUrl}
          videoRef={videoRef}
          muted={!soundOn}
          className="absolute inset-0 w-full h-full object-cover pointer-events-none"
        />
      )}
      <div className="absolute inset-0 pointer-events-none" style={{ background: "linear-gradient(0deg, var(--overlay-bottom) 0%, var(--overlay-top) 38%, var(--overlay-mid) 100%)" }} />

      {pausedByUser && item.mediaType !== "PHOTO" && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
          <div className="w-16 h-16 rounded-full flex items-center justify-center" style={{ background: "rgba(8, 11, 10, 0.58)", border: "1px solid rgba(255,255,255,0.18)" }}>
            <Play size={28} fill="#fff" color="#fff" style={{ marginLeft: 3 }} />
          </div>
        </div>
      )}

      {speed2x && item.mediaType !== "PHOTO" && (
        <div className="absolute left-1/2 flex items-center gap-1.5 px-3 py-1 rounded-full pointer-events-none z-10" style={{ top: 72, transform: "translateX(-50%)", background: "rgba(8, 11, 10, 0.68)", border: "1px solid rgba(255,255,255,0.18)" }}>
          <span className="font-display text-xs font-bold" style={{ color: "var(--glint-1)" }}>2× speed</span>
        </div>
      )}

      {burst && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <Heart size={90} fill="var(--glint-1)" color="var(--glint-1)" style={{ animation: "burst 0.55s ease-out forwards" }} />
        </div>
      )}

      {index === 0 && showHint && (
        <div className="absolute top-1/2 left-1/2 flex flex-col items-center px-3.5 py-2 rounded-2xl pointer-events-none" style={{ transform: "translate(-50%,-50%)", animation: "bob 1.6s ease-in-out infinite", background: "rgba(8, 11, 10, 0.55)" }}>
          <ChevronUp size={26} style={{ color: "var(--text-primary)" }} />
          <span className="font-body text-xs mt-1" style={{ color: "var(--text-primary)" }}>swipe for more</span>
        </div>
      )}

      {/* right action rail */}
      <div className="absolute right-3 z-10 pulse-rail" style={{ bottom: "calc(env(safe-area-inset-bottom) + 92px)" }}>
        <button
          onClick={(e) => { e.stopPropagation(); onOpenProfile(item.userId); }}
          aria-label={`View ${item.user}'s profile`}
          className="pulse-author press"
        >
          <span className="pulse-author__core" style={{ background: `linear-gradient(135deg, ${item.gradient[0]}, ${item.gradient[1]})` }}>
            {avatarSrc(item.avatarUrl) && <img src={avatarSrc(item.avatarUrl)} alt="" className="w-full h-full object-cover" />}
          </span>
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onToggleLike(item.id); }}
          aria-label={liked ? "Unlike" : "Like"}
          aria-pressed={liked}
          className={`pulse-action press ${liked ? "is-active" : ""}`}
        >
          <span className="media-control"><Heart size={24} strokeWidth={2.2} fill={liked ? "currentColor" : "none"} /></span>
          {!currentUser?.hideEngagementCounts && (
            <span className="pulse-action__count">{formatCount(item.likes)}</span>
          )}
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); hapticTap(); onOpenComments(item.id); }}
          aria-label="Comments"
          className="pulse-action press"
        >
          <span className="media-control"><MessageCircle size={23} strokeWidth={2.2} /></span>
          {!currentUser?.hideEngagementCounts && (
            <span className="pulse-action__count">{formatCount(item.comments)}</span>
          )}
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onToggleBookmark(item.id); }}
          aria-label={bookmarked ? "Remove bookmark" : "Bookmark"}
          aria-pressed={bookmarked}
          className={`pulse-action press ${bookmarked ? "is-active" : ""}`}
        >
          <span className="media-control"><Bookmark size={22} strokeWidth={2.2} fill={bookmarked ? "currentColor" : "none"} /></span>
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onOpenRepost(item.id); }}
          aria-label={reposted ? "Reposted — repost options" : "Repost"}
          className={`pulse-action press ${reposted ? "is-active" : ""}`}
        >
          <span className="media-control"><Repeat2 size={22} strokeWidth={2.2} /></span>
          {!currentUser?.hideEngagementCounts && (
            <span className="pulse-action__count">{formatCount(item.reposts ?? 0)}</span>
          )}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            hapticTap();
            if (item.audio) onOpenAudio?.(item.audio);
            else onOpenAudioLibrary?.();
          }}
          className="sound-orbit mt-1"
          aria-label={item.audio ? `Open posts using ${item.audio}` : "Open the sound library"}
        >
          <Music2 size={16} style={{ color: "var(--text-primary)" }} />
        </button>
      </div>

      {/* caption block */}
      <div className="absolute left-4 right-[86px] z-10" style={{ bottom: "calc(env(safe-area-inset-bottom) + 92px)" }}>
        {item.pendingReview && currentUser && item.userId === currentUser.id && (
          <div className="flex items-center gap-1.5 mb-2 px-2.5 py-1.5 rounded-full w-fit" style={{ background: "var(--accent-soft)" }}>
            <Clock size={11} style={{ color: "var(--glint-1)" }} />
            <span className="font-body text-[12px] font-medium" style={{ color: "var(--glint-1)" }}>Pending review. Hidden from other feeds until cleared</span>
          </div>
        )}
        {liveRoom && (
          <button
            onClick={(e) => { e.stopPropagation(); hapticTap(); onOpenLiveRoom?.(liveRoom); }}
            className="flex items-center gap-1.5 mb-2 px-2.5 py-1 rounded-full w-fit press"
            style={{ background: "rgba(255, 45, 85, 0.18)", border: "1px solid rgba(255, 45, 85, 0.45)" }}
          >
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--danger)" }} />
            <span className="font-body text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--danger)" }}>
              {liveRoom.host?.id === currentUser?.id ? "You are live" : `${item.user} is live`}
            </span>
            <span className="font-body text-[10px] font-medium" style={{ color: "rgba(255,255,255,0.74)" }}>{formatCount(liveRoom.viewerCount)} watching</span>
          </button>
        )}
        <button
          onClick={(e) => { e.stopPropagation(); onOpenProfile(item.userId); }}
          className="font-display text-[16px] font-bold mb-1.5 block"
          style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}
        >
          {item.user}{item.verified && <VerifiedBadge size={13} />}
          {item.postedAgo && <span className="font-body text-[12px] font-normal ml-2" style={{ color: "rgba(255,255,255,0.7)" }}>· {item.postedAgo}</span>}
        </button>
        <p className="font-body text-[14px] leading-[1.5] mb-2.5 text-pretty" style={{ color: "var(--text-primary)", opacity: 0.94 }}>
          {item.caption}
        </p>
        {item.mediaType === "PHOTO" || !item.audio ? (
          <div className="audio-chip">
            {item.mediaType === "PHOTO"
              ? <ImageIcon size={12} style={{ color: "var(--glint-1)", flex: "none" }} />
              : <Music2 size={12} style={{ color: "var(--glint-1)", flex: "none" }} />}
            <span className="audio-chip__marquee">
              {item.mediaType === "PHOTO"
                ? `${item.photoUrls?.length ?? 1} photo${(item.photoUrls?.length ?? 1) > 1 ? "s" : ""} post`
                : "original sound"}
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); hapticTap(); onOpenAudio?.(item.audio); }}
            className="audio-chip"
            aria-label={`Open posts using ${item.audio}`}
            title="Find posts with this sound"
          >
            <Music2 size={12} style={{ color: "var(--glint-1)", flex: "none" }} />
            <span className="audio-chip__marquee">{item.audio}</span>
          </button>
        )}
        {item.hashtags?.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {item.hashtags.map((tag) => (
              <button
                key={tag}
                onClick={(e) => { e.stopPropagation(); onOpenHashtag?.(tag); }}
                className="chip"
                style={{ height: 26, padding: "0 10px", fontSize: 12 }}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PulseScreen({ pulses, liked, onToggleLike, bookmarked, onToggleBookmark, onOpenComments, onOpenReport, onOpenProfile, onOpenShare, reposted, onOpenRepost, onOpenHashtag, onOpenAudio, onOpenAudioLibrary, currentUser, active = true, onRefresh, liveRoomByHost, onOpenLiveRoom, onActiveChange }) {
  const [showHint, setShowHint] = useState(true);
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const pullStartRef = useRef(null);
  const pullAmountRef = useRef(0);
  const pullTickedRef = useRef(false);
  const snapIndexRef = useRef(-1);
  const dragCleanupRef = useRef(null);
  const suppressClickRef = useRef(false);
  useEffect(() => () => dragCleanupRef.current?.(), []);
  const followingOnly = currentUser?.feedMode === "FOLLOWING_ONLY";

  useEffect(() => {
    onActiveChange?.(pulses[0] ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pulses[0]?.id]);

  // Mouse drag-to-scroll, so "swipe for more" works on desktop too. Touch and
  // trackpads already scroll natively; this only handles mouse-button drags.
  // The pointer is tracked on window, because the header and dock overlays sit
  // on top of the feed and would otherwise end the drag as the pointer crosses
  // them. Snapping is off for the press (mandatory snap would pull the feed back
  // mid-drag) and restored on release, then snaps to the nearest pulse. The click
  // that follows a drag is swallowed so a drag never likes or opens anything.
  const onFeedMouseDown = (e) => {
    suppressClickRef.current = false;
    if (e.button !== 0) return;
    const el = e.currentTarget;
    const startY = e.clientY;
    const startTop = el.scrollTop;
    let moved = false;
    el.style.scrollSnapType = "none";
    const onMove = (ev) => {
      const dy = ev.clientY - startY;
      if (!moved && Math.abs(dy) < 6) return;
      moved = true;
      el.scrollTop = startTop - dy;
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      dragCleanupRef.current = null;
    };
    const onUp = () => {
      cleanup();
      el.style.scrollSnapType = "";
      if (!moved) return;
      suppressClickRef.current = true;
      el.scrollTo({ top: Math.round(el.scrollTop / el.clientHeight) * el.clientHeight, behavior: "smooth" });
    };
    dragCleanupRef.current = () => { cleanup(); el.style.scrollSnapType = ""; };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  const swallowDragClick = (e) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    e.stopPropagation();
    e.preventDefault();
  };

  const setPullAmount = (v) => {
    pullAmountRef.current = v;
    setPull(v);
  };

  const onTouchStart = (e) => {
    const el = e.currentTarget;
    if (el.scrollTop > 0) {
      pullStartRef.current = null;
      return;
    }
    const t = e.touches[0];
    pullStartRef.current = { x: t.clientX, y: t.clientY, active: true };
  };

  const onTouchMove = (e) => {
    const start = pullStartRef.current;
    if (!start || !start.active || refreshing) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    // A horizontal gesture belongs to the photo carousel. Kill the refresh
    // gesture for this touch so the carousel swipe is never interrupted.
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
      start.active = false;
      setPullAmount(0);
      return;
    }
    if (dy > 0 && dy > Math.abs(dx)) {
      const amount = Math.min(90, dy * 0.6);
      setPullAmount(amount);
      if (amount >= 55 && !pullTickedRef.current) {
        pullTickedRef.current = true;
        hapticSelect();
      } else if (amount < 55) {
        pullTickedRef.current = false;
      }
    } else if (pullAmountRef.current > 0) setPullAmount(0);
  };

  const onTouchEnd = () => {
    const start = pullStartRef.current;
    const dy = pullAmountRef.current;
    pullStartRef.current = null;
    setPullAmount(0);
    if (!start?.active) return;
    if (dy >= 55 && !refreshing && onRefresh) {
      setRefreshing(true);
      Promise.resolve(onRefresh()).finally(() => setRefreshing(false));
    }
  };

  const onFeedScroll = (e) => {
    if (showHint) setShowHint(false);
    const el = e.currentTarget;
    if (!el.clientHeight) return;
    const index = Math.round(el.scrollTop / el.clientHeight);
    if (index !== snapIndexRef.current) {
      if (snapIndexRef.current !== -1) hapticTick();
      snapIndexRef.current = index;
      onActiveChange?.(pulses[index] ?? null);
    }
  };

  return (
    <div
      className="h-full w-full overflow-y-scroll snap-y snap-mandatory"
      style={{ scrollbarWidth: "none", touchAction: "pan-y" }}
      onScroll={onFeedScroll}
      onMouseDown={onFeedMouseDown}
      onClickCapture={swallowDragClick}
      onDragStart={(e) => e.preventDefault()}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      {(pull > 0 || refreshing) && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-full font-body text-xs" style={{ background: "rgba(8,11,10,0.78)", border: "1px solid rgba(255,255,255,0.16)", color: "var(--text-primary)", transform: `translate(-50%, ${pull}px)` }}>
          {refreshing ? "Refreshing…" : pull >= 55 ? "Release to refresh" : "Pull to refresh"}
        </div>
      )}
      {pulses.length === 0 && (
        <div className="h-full flex flex-col items-center justify-center px-8 text-center gap-2">
          <Sparkles size={28} color="var(--text-muted)" />
          <p className="font-display text-sm font-bold" style={{ color: "var(--text-primary)" }}>
            {followingOnly ? "Nothing from your follows yet" : "No pulses yet"}
          </p>
          <p className="font-body text-xs" style={{ color: "var(--text-muted)" }}>
            {followingOnly
              ? "You’re in Following-only mode. Follow more people, or switch back to all content in Settings → Feed."
              : "Be the first — tap the + button to post your first pulse."}
          </p>
        </div>
      )}
      {pulses.map((item, i) => (
        <FeedItem
          key={item.id}
          item={item}
          index={i}
          liked={!!liked[item.id]}
          onToggleLike={onToggleLike}
          bookmarked={!!bookmarked[item.id]}
          onToggleBookmark={onToggleBookmark}
          onOpenComments={onOpenComments}
          onOpenReport={onOpenReport}
          onOpenProfile={onOpenProfile}
          onOpenShare={onOpenShare}
          reposted={!!reposted[item.id]}
          onOpenRepost={onOpenRepost}
          onOpenHashtag={onOpenHashtag}
          onOpenAudio={onOpenAudio}
          onOpenAudioLibrary={onOpenAudioLibrary}
          currentUser={currentUser}
          showHint={showHint}
          canPlay={active}
          liveRoom={liveRoomByHost?.[item.userId]}
          onOpenLiveRoom={onOpenLiveRoom}
        />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Circles — chronological, ephemeral (24h) shares
// ---------------------------------------------------------------------------

function CircleAnalyticsSheet({ pulseId, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api.getCircleAnalytics(pulseId)
      .then(setData)
      .catch((err) => setError(err.message || "Couldn’t load analytics"));
  }, [pulseId]);
  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.55)" }} onClick={onClose}>
      <div className="rounded-t-3xl p-5 max-h-[75%] overflow-y-auto" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)" }}>Circle analytics</h3>
          <button onClick={onClose} aria-label="Close analytics" className="icon-button"><X size={18} style={{ color: "var(--text-primary)" }} /></button>
        </div>
        {!data && !error && <p className="font-body text-[12px] text-center py-8" style={{ color: "var(--text-muted)" }}>Loading…</p>}
        {error && <p className="font-body text-[12px] text-center py-8" style={{ color: "var(--danger)" }}>{error}</p>}
        {data && (
          <>
            <div className="flex items-center gap-5 mb-5">
              <div>
                <p className="font-display text-[26px] font-bold" style={{ color: "var(--text-primary)" }}>{data.total}</p>
                <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>view{data.total === 1 ? "" : "s"}</p>
              </div>
              <div>
                <p className="font-display text-[26px] font-bold" style={{ color: "var(--text-primary)" }}>{data.pulse?.expiresAt ? `${Math.max(0, Math.round((new Date(data.pulse.expiresAt).getTime() - Date.now()) / 3600000))}h` : "—"}</p>
                <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>left</p>
              </div>
            </div>
            <p className="font-body text-[12px] font-semibold mb-2" style={{ color: "var(--text-primary)" }}>Seen by</p>
            {data.views.length === 0 ? (
              <p className="font-body text-[12px] py-4 text-center" style={{ color: "var(--text-muted)" }}>No views yet.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {data.views.map((v) => (
                  <div key={v.id} className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-full overflow-hidden flex-shrink-0" style={{ background: `linear-gradient(135deg, ${gradientFor(v.user.id)[0]}, ${gradientFor(v.user.id)[1]})` }}>
                      {avatarSrc(v.user.avatarUrl) && <img src={avatarSrc(v.user.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                    </div>
                    <span className="font-body text-[13px] flex-1 min-w-0 truncate" style={{ color: "var(--text-primary)" }}>
                      @{v.user.username}
                    </span>
                    <span className="font-body text-[12px] flex-shrink-0" style={{ color: "var(--text-muted)" }}>
                      {formatPostedAgo(v.viewedAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function StoryViewer({ users, startIndex, onClose, onPostSeen, currentUserId }) {
  const [userIndex, setUserIndex] = useState(startIndex);
  const [postIndex, setPostIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const pausedRef = useRef(false);
  const intervalRef = useRef(null);
  const videoRef = useRef(null);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const swipeRef = useRef(null);
  const swipeUpRef = useRef(false);

  const user = users[userIndex];
  const posts = user.posts;
  const post = posts[postIndex];
  const isOwn = user.id === currentUserId;

  // A real video drives the progress bar off its own playback time; posts with
  // no stored video (legacy placeholders) fall back to the fixed timer below.
  // A ref, not state, so the interval callback reads the current post without
  // being re-created on every navigation.
  const videoDrivenRef = useRef(false);
  videoDrivenRef.current = !!post?.videoUrl;

  const goNext = useCallback(() => {
    if (postIndex < posts.length - 1) {
      setPostIndex((p) => p + 1);
      setProgress(0);
    } else if (userIndex < users.length - 1) {
      setUserIndex((u) => u + 1);
      setPostIndex(0);
      setProgress(0);
    } else {
      onClose();
    }
  }, [postIndex, posts.length, userIndex, users.length, onClose]);

  const goPrev = () => {
    if (postIndex > 0) {
      setPostIndex((p) => p - 1);
      setProgress(0);
    } else if (userIndex > 0) {
      const prevUser = users[userIndex - 1];
      setUserIndex((u) => u - 1);
      setPostIndex(prevUser.posts.length - 1);
      setProgress(0);
    }
  };

  const pauseHold = () => {
    pausedRef.current = true;
    videoRef.current?.pause();
  };
  const resumeHold = () => {
    pausedRef.current = false;
    videoRef.current?.play().catch(() => {});
  };

  // Progress ticks in a pure state updater; advancing is a separate effect.
  // (Calling goNext() inside the setProgress updater was a side effect in a
  // reducer — React StrictMode double-invokes updaters in dev, which ran
  // goNext twice and made the story viewer skip posts.)
  // Skipped entirely for video posts — their timeupdate handler sets progress.
  useEffect(() => {
    intervalRef.current = setInterval(() => {
      if (pausedRef.current || videoDrivenRef.current) return;
      setProgress((p) => (p >= 100 ? 100 : p + 2));
    }, 70);
    return () => clearInterval(intervalRef.current);
  }, []);

  useEffect(() => {
    if (progress < 100) return;
    // The analytics sheet pauses the story; don't let a tick at 100 close it.
    if (analyticsOpen) return;
    // Video posts advance from the element's `ended` event instead, so a
    // timeupdate landing at exactly 100 can’t double-advance.
    if (videoDrivenRef.current) return;
    setProgress(0);
    goNext();
  }, [progress, goNext, analyticsOpen]);

  // Hold-to-pause should release even if the finger/mouse comes up outside
  // the tap zone (otherwise the story stays paused with no way to resume).
  useEffect(() => {
    const release = () => {
      pausedRef.current = false;
      videoRef.current?.play().catch(() => {});
    };
    window.addEventListener("mouseup", release);
    window.addEventListener("touchend", release);
    return () => {
      window.removeEventListener("mouseup", release);
      window.removeEventListener("touchend", release);
    };
  }, []);

  // Mark each post watched as it’s displayed (idempotent server-side). The
  // parent flips the ring optimistically; the request just makes it durable.
  useEffect(() => {
    if (post?.pulseId && !post.seen) onPostSeen?.(post.pulseId);
  }, [post?.pulseId, post?.seen, onPostSeen]);

  // The analytics sheet is a modal inside the story; pause the story clock and
  // video while it's open, otherwise the post advances/closes underneath it.
  useEffect(() => {
    if (!analyticsOpen) return undefined;
    pausedRef.current = true;
    videoRef.current?.pause();
    return () => {
      pausedRef.current = false;
      videoRef.current?.play().catch(() => {});
    };
  }, [analyticsOpen]);

  const trackSwipeStart = (e) => {
    const t = e.touches?.[0];
    if (t) swipeRef.current = { x: t.clientX, y: t.clientY };
  };
  const trackSwipeEnd = (e) => {
    const start = swipeRef.current;
    swipeRef.current = null;
    const t = e.changedTouches?.[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (isOwn && dy < -60 && Math.abs(dy) > Math.abs(dx)) {
      pausedRef.current = true;
      videoRef.current?.pause();
      swipeUpRef.current = true;
      setAnalyticsOpen(true);
      setTimeout(() => { swipeUpRef.current = false; }, 350);
    }
  };

  return (
    <div className="story-viewer absolute inset-0 z-30" style={{ background: `linear-gradient(160deg, ${user.gradient[0]}, ${user.gradient[1]})` }} onContextMenu={(e) => e.preventDefault()}>
      {post?.mediaType === "PHOTO" ? (
        <PhotoCarousel
          photos={(post.photoUrls || []).filter(Boolean)}
          alt={post.caption || "Photo post"}
          className="absolute inset-0"
        />
      ) : (
        <PulseVideo
          key={post?.pulseId}
          src={post?.videoUrl}
          poster={post?.thumbnailUrl}
          videoRef={videoRef}
          autoPlay
          loop={false}
          className="absolute inset-0 w-full h-full object-cover"
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (v.duration && isFinite(v.duration)) {
              setProgress(Math.min(100, (v.currentTime / v.duration) * 100));
            }
          }}
          onEnded={() => { if (!analyticsOpen) goNext(); }}
        />
      )}
      <div className="absolute inset-0" style={{ background: "linear-gradient(0deg, var(--scrim-soft) 0%, var(--overlay-top) 40%, var(--overlay-mid) 100%)" }} />

      <div className="absolute top-0 left-0 right-0 z-10 px-3 pt-3">
        <div className="flex gap-1">
          {posts.map((_, i) => (
            <div key={i} className="h-1 flex-1 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.3)" }}>
              <div
                className="h-full rounded-full"
                style={{
                  width: i < postIndex ? "100%" : i === postIndex ? `${progress}%` : "0%",
                  background: "linear-gradient(90deg,var(--glint-1),var(--glint-2))",
                }}
              />
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between mt-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full overflow-hidden" style={{ background: `linear-gradient(135deg, ${user.gradient[0]}, ${user.gradient[1]})`, border: "1.5px solid rgba(255,255,255,0.6)" }}>
              {avatarSrc(user.avatarUrl) && <img src={avatarSrc(user.avatarUrl)} alt="" className="w-full h-full object-cover" />}
            </div>
            <div>
              <p className="font-display text-[13px] font-bold" style={{ color: "var(--text-primary)" }}>{user.user}</p>
              <p className="font-body text-[12px]" style={{ color: "var(--text-primary)", opacity: 0.75 }}>{post.postedAgo} ago · vanishes in {user.hoursLeft}h</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1">
            <X size={20} style={{ color: "var(--text-primary)" }} />
          </button>
        </div>
      </div>

      {/* tap zones */}
      <div className="absolute inset-0 flex">
        <div
          className="w-[30%] h-full"
          onMouseDown={pauseHold}
          onMouseUp={resumeHold}
          onTouchStart={(e) => { pauseHold(e); trackSwipeStart(e); }}
          onTouchEnd={(e) => { resumeHold(e); trackSwipeEnd(e); }}
          onClick={() => { if (!swipeUpRef.current) { hapticTap(); goPrev(); } }}
        />
        <div
          className="w-[70%] h-full"
          onMouseDown={pauseHold}
          onMouseUp={resumeHold}
          onTouchStart={(e) => { pauseHold(e); trackSwipeStart(e); }}
          onTouchEnd={(e) => { resumeHold(e); trackSwipeEnd(e); }}
          onClick={() => { if (!swipeUpRef.current) { hapticTap(); goNext(); } }}
        />
      </div>

      {isOwn && (
        <div className="absolute inset-x-0 bottom-16 z-10 flex justify-center pointer-events-none">
          <span className="px-3 py-1.5 rounded-full font-body text-[12px]" style={{ background: "rgba(8,11,10,0.6)", border: "1px solid rgba(255,255,255,0.16)", color: "var(--text-primary)" }}>
            swipe up for analytics
          </span>
        </div>
      )}

      {analyticsOpen && post?.pulseId && (
        <CircleAnalyticsSheet pulseId={post.pulseId} onClose={() => setAnalyticsOpen(false)} />
      )}

      <div className="absolute left-4 right-4 bottom-8 z-10">
        <p className="font-body text-sm" style={{ color: "var(--text-primary)" }}>{post.caption}</p>
      </div>
    </div>
  );
}

function CirclesScreen({ circles, onOpenStory, onOpenMessages, onOpenNotifications, onOpenProfile, unreadMessages, unreadNotifications }) {
  return (
    <div className="h-full w-full overflow-y-scroll" style={{ scrollbarWidth: "none", paddingTop: "10px", paddingBottom: "88px" }}>
      <div className="flex items-center justify-between px-4 pt-2 pb-1">
        <div className="flex items-center gap-2.5">
          <h1 className="font-display text-[24px] font-bold text-balance" style={{ color: "var(--text-primary)", letterSpacing: "-0.02em" }}>Circles</h1>
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            onClick={onOpenMessages}
            className="icon-button"
            aria-label={`Messages${unreadMessages > 0 ? `, ${unreadMessages} unread` : ""}`}
          >
            <Send size={20} style={{ color: "var(--text-primary)" }} />
            {unreadMessages > 0 && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2" style={{ background: "var(--glint-1)", borderColor: "var(--void)" }} />}
          </button>
          <button
            onClick={onOpenNotifications}
            className="icon-button"
            aria-label={`Notifications${unreadNotifications > 0 ? `, ${unreadNotifications} unread` : ""}`}
          >
            <Bell size={20} style={{ color: "var(--text-primary)" }} />
            {unreadNotifications > 0 && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2" style={{ background: "var(--glint-1)", borderColor: "var(--void)" }} />}
          </button>
        </div>
      </div>

      <p className="font-body text-[12px] px-4 pb-3" style={{ color: "var(--text-muted)" }}>your people, in order, for one day only</p>

      <div className="flex gap-4 px-4 pb-4 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
        {circles.length === 0 && (
          <p className="font-body text-xs py-2" style={{ color: "var(--text-muted)" }}>
            No active circles yet — follow someone and post before their window expires.
          </p>
        )}
        {circles.map((u, i) => (
          <button key={u.id} onClick={() => onOpenStory(i)} className="flex flex-col items-center gap-2 flex-shrink-0" style={{ width: "72px" }} aria-label={`Watch ${u.user}'s circle`}>
            <span className={`story-ring ${u.watched ? "story-ring--watched" : "story-ring--live"}`}>
              <span className="story-ring__gap">
                <span className="block w-full h-full rounded-full overflow-hidden" style={{ background: `linear-gradient(135deg, ${u.gradient[0]}, ${u.gradient[1]})` }}>
                  {avatarSrc(u.avatarUrl) && <img src={avatarSrc(u.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                </span>
              </span>
            </span>
            <span className="font-body text-[12px] truncate w-full text-center" style={{ color: "var(--text-primary)" }}>{u.user}</span>
            <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{u.hoursLeft}h left</span>
          </button>
        ))}
      </div>

      <div className="px-4 pb-8">
        <p className="font-display text-[12px] font-bold uppercase tracking-[0.05em] mb-2.5" style={{ color: "var(--text-muted)" }}>just now</p>
        <div className="flex flex-col gap-2.5">
          {circles.map((u, i) => {
            const latest = u.posts[u.posts.length - 1];
            return (
              <button key={u.id} onClick={() => onOpenStory(i)} className="circle-card w-full" aria-label={`Watch ${u.user}'s circle`}>
                <span className="circle-card__thumb overflow-hidden" style={{ background: `linear-gradient(160deg, ${u.gradient[0]}, ${u.gradient[1]})` }}>
                  {(latest.thumbnailUrl || avatarSrc(u.avatarUrl)) && (
                    <img src={latest.thumbnailUrl || avatarSrc(u.avatarUrl)} alt="" className="w-full h-full object-cover" />
                  )}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="font-body text-[13px] font-semibold truncate block" style={{ color: "var(--text-primary)" }}>{u.user}</span>
                  <span className="font-body text-[12px] truncate block mt-0.5" style={{ color: "var(--text-muted)" }}>{latest.caption}</span>
                </span>
                <span className="font-display text-[12px] font-semibold flex-shrink-0" style={{ color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                  {latest.postedAgo}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Create Event Sheet — 4-step flow: Details → Date/Time → Location → Finish
// ---------------------------------------------------------------------------

function CreateEventSheet({ onClose, onCreated, currentUser, presetLive = false }) {
  const [step, setStep] = useState("details");
  const [form, setForm] = useState({
    title: presetLive ? "Live: " : "",
    description: presetLive ? "Scheduled live on sprkl. The link opens the live room when the host is live." : "",
    venueName: "",
    address: "",
    latitude: null,
    longitude: null,
    onlineLink: presetLive && currentUser?.username ? `${window.location.origin}/app?live=${currentUser.username}` : "",
    startsAt: "",
    endsAt: "",
    capacity: "",
    topics: [],
    visibility: "PUBLIC",
    kind: "CASUAL",
    organizationName: "",
    contactEmail: "",
  });
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const isBusiness = form.kind === "BUSINESS";

  const updateField = (field, value) => {
    setForm((f) => ({ ...f, [field]: value }));
  };

  const toggleTopic = (topic) => {
    setForm((f) => ({
      ...f,
      topics: f.topics.includes(topic) ? f.topics.filter((t) => t !== topic) : [...f.topics, topic],
    }));
  };

  const validateStep = () => {
    if (step === "details") {
      if (!form.title.trim()) return "Event title is required";
      if (form.title.length > 100) return "Title must be 100 characters or less";
      if (isBusiness) {
        if (!form.organizationName.trim()) return "Organization name is required for business events";
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.contactEmail.trim())) return "A valid contact email is required for business events";
      }
    }
    if (step === "datetime") {
      if (!form.startsAt) return "Start date/time is required";
      if (new Date(form.startsAt) < new Date()) return "Start time cannot be in the past";
      if (form.endsAt && new Date(form.endsAt) <= new Date(form.startsAt)) return "End time must be after start time";
    }
    if (step === "location") {
      if (!form.venueName && !form.address && !form.onlineLink) return "Add a venue, address, or online link";
      if (form.onlineLink && form.onlineLink.trim()) {
        try { new URL(form.onlineLink) } catch { return "Online link must be a valid URL" }
      }
    }
    return null;
  };

  const nextStep = () => {
    const err = validateStep();
    if (err) { setError(err); return; }
    setError(null);
    const steps = ["details", "datetime", "location", "finish"];
    const idx = steps.indexOf(step);
    if (idx < steps.length - 1) setStep(steps[idx + 1]);
  };

  const prevStep = () => {
    setError(null);
    const steps = ["details", "datetime", "location", "finish"];
    const idx = steps.indexOf(step);
    if (idx > 0) setStep(steps[idx - 1]);
  };

  const handleSubmit = async () => {
    const err = validateStep();
    if (err) { setError(err); return; }
    setSubmitting(true);
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description?.trim() || null,
        venueName: form.venueName?.trim() || null,
        address: form.address?.trim() || null,
        latitude: form.latitude,
        longitude: form.longitude,
        onlineLink: form.onlineLink?.trim() || null,
        startsAt: form.startsAt,
        endsAt: form.endsAt || null,
        capacity: form.capacity ? Number(form.capacity) : null,
        topics: form.topics,
        visibility: form.visibility,
        kind: form.kind,
        organizationName: isBusiness ? form.organizationName.trim() : null,
        contactEmail: isBusiness ? form.contactEmail.trim() : null,
      };
      await onCreated(payload);
    } catch (err) {
      setError(err.message || "Failed to create event");
    } finally {
      setSubmitting(false);
    }
  };

  const steps = ["details", "datetime", "location", "finish"];
  const currentIndex = steps.indexOf(step);

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Close" className="press p-1 -m-1"><X size={20} style={{ color: "var(--text-primary)" }} /></button>
        <h2 className="font-display text-base font-bold" style={{ color: "var(--text-primary)" }}>Create Event</h2>
        <div style={{ width: "24px" }} />
      </div>

      <div className="flex items-center justify-center gap-1 px-4 py-2">
        {steps.map((s, i) => (
          <div key={s} className="flex items-center gap-1">
            <div
              className="w-2 h-2 rounded-full"
              style={{
                background: i < currentIndex ? "var(--glint-1)" : i === currentIndex ? "var(--glint-1)" : "rgba(255,255,255,0.2)",
              }}
            />
            {i < steps.length - 1 && <div className="w-8 h-0.5" style={{ background: i < currentIndex ? "var(--glint-1)" : "rgba(255,255,255,0.1)" }} />}
          </div>
        ))}
      </div>

      <div className="flex-1 overflow-y-scroll px-4 py-4" style={{ scrollbarWidth: "none" }}>
        {step === "details" && (
          <div className="flex flex-col gap-4">
            <h3 className="font-body text-sm font-medium" style={{ color: "var(--text-muted)" }}>What’s the event?</h3>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Event type">
              {[
                { id: "CASUAL", label: "Casual", hint: "Hangouts, jams, meetups" },
                { id: "BUSINESS", label: "Business", hint: "Networking, workshops, talks" },
              ].map((k) => (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => updateField("kind", k.id)}
                  aria-pressed={form.kind === k.id}
                  className="text-left p-3 rounded-2xl press"
                  style={form.kind === k.id
                    ? { background: "var(--accent-soft)", border: "1px solid var(--glint-1)" }
                    : { background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}
                >
                  <p className="font-display text-sm font-bold" style={{ color: "var(--text-primary)" }}>{k.label}</p>
                  <p className="font-body text-[12px] mt-0.5" style={{ color: "var(--text-muted)" }}>{k.hint}</p>
                </button>
              ))}
            </div>
            <input
              value={form.title}
              onChange={(e) => updateField("title", e.target.value)}
              placeholder="Event title (e.g., Friday Night Jam)"
              maxLength={100}
              className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              autoFocus
            />
            {isBusiness && (
              <>
                <input
                  value={form.organizationName}
                  onChange={(e) => updateField("organizationName", e.target.value)}
                  placeholder="Organization name"
                  maxLength={120}
                  className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none"
                  style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                />
                <input
                  type="email"
                  value={form.contactEmail}
                  onChange={(e) => updateField("contactEmail", e.target.value)}
                  placeholder="Contact email (shown on the event)"
                  maxLength={200}
                  className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none"
                  style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                />
              </>
            )}
            <textarea
              value={form.description}
              onChange={(e) => updateField("description", e.target.value)}
              placeholder="Description (optional)"
              maxLength={2000}
              rows={4}
              className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none resize-none"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <div>
              <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>Topics (optional)</p>
              <div className="flex flex-wrap gap-2">
                {TOPICS.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => toggleTopic(t.id)}
                    className="font-body text-[12px] px-3 py-1.5 rounded-full"
                    style={form.topics.includes(t.id)
                      ? { color: "var(--void)", background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }
                      : { color: "var(--text-muted)", background: "rgba(255,255,255,0.06)" }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {step === "datetime" && (
          <div className="flex flex-col gap-4">
            <h3 className="font-body text-sm font-medium" style={{ color: "var(--text-muted)" }}>When is it?</h3>
            <div>
              <label className="font-body text-[12px] mb-1 block" style={{ color: "var(--text-muted)" }}>Start date & time</label>
              <input
                type="datetime-local"
                value={form.startsAt}
                onChange={(e) => updateField("startsAt", e.target.value)}
                className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none"
                style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              />
            </div>
            <div>
              <label className="font-body text-[12px] mb-1 block" style={{ color: "var(--text-muted)" }}>End date & time (optional)</label>
              <input
                type="datetime-local"
                value={form.endsAt}
                onChange={(e) => updateField("endsAt", e.target.value)}
                className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none"
                style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              />
            </div>
          </div>
        )}

        {step === "location" && (
          <div className="flex flex-col gap-4">
            <h3 className="font-body text-sm font-medium" style={{ color: "var(--text-muted)" }}>Where is it?</h3>
            <div>
              <label className="font-body text-[12px] mb-1 block" style={{ color: "var(--text-muted)" }}>Venue name (e.g., The Blue Note)</label>
              <input
                value={form.venueName}
                onChange={(e) => updateField("venueName", e.target.value)}
                placeholder="Venue name"
                className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none"
                style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              />
            </div>
            <div>
              <label className="font-body text-[12px] mb-1 block" style={{ color: "var(--text-muted)" }}>Address (optional)</label>
              <input
                value={form.address}
                onChange={(e) => updateField("address", e.target.value)}
                placeholder="123 Main St, City"
                className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none"
                style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              />
            </div>
            <div>
              <label className="font-body text-[12px] mb-1 block" style={{ color: "var(--text-muted)" }}>Online link (optional)</label>
              <input
                value={form.onlineLink}
                onChange={(e) => updateField("onlineLink", e.target.value)}
                placeholder="https://zoom.us/... or https://discord.gg/..."
                className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none"
                style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              />
            </div>
          </div>
        )}

        {step === "finish" && (
          <div className="flex flex-col gap-4">
            <h3 className="font-body text-sm font-medium" style={{ color: "var(--text-muted)" }}>Final details</h3>
            <div>
              <label className="font-body text-[12px] mb-1 block" style={{ color: "var(--text-muted)" }}>Capacity (optional)</label>
              <input
                type="number"
                value={form.capacity}
                onChange={(e) => updateField("capacity", e.target.value)}
                placeholder="No limit"
                min="1"
                max="100000"
                className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none"
                style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              />
            </div>
            <div>
              <label className="font-body text-[12px] mb-1 block" style={{ color: "var(--text-muted)" }}>Visibility</label>
              <select
                value={form.visibility}
                onChange={(e) => updateField("visibility", e.target.value)}
                className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none appearance-none"
                style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              >
                <option value="PUBLIC">Public — anyone can discover and RSVP</option>
                <option value="FOLLOWERS_ONLY">Followers only — only your followers can see/RSVP</option>
                <option value="PRIVATE">Private — invite only (share link)</option>
              </select>
            </div>
            <div className="flex flex-col gap-2 pt-4 border-t" style={{ borderColor: "var(--hairline)" }}>
              <p className="font-body text-sm font-semibold" style={{ color: "var(--text-primary)" }}>{form.title}</p>
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
                {isBusiness ? `Business · ${form.organizationName}` : "Casual"}
              </p>
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
                {new Date(form.startsAt).toLocaleDateString()} · {new Date(form.startsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                {form.venueName && ` · ${form.venueName}`}
              </p>
            </div>
          </div>
        )}

        {error && <p className="font-body text-xs mt-3" style={{ color: "var(--danger)" }}>{error}</p>}
      </div>

      <div className="flex gap-3 px-4 pb-4 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        {step !== "details" && (
          <button onClick={prevStep} className="flex-1 py-2 rounded-full font-body text-sm font-semibold" style={{ background: "rgba(255,255,255,0.06)", color: "var(--text-primary)" }}>
            Back
          </button>
        )}
        <button
          onClick={step === "finish" ? handleSubmit : nextStep}
          disabled={submitting}
          className="flex-1 py-2 rounded-full font-body text-sm font-semibold"
          style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)", opacity: submitting ? 0.6 : 1 }}
        >
          {submitting ? "Creating..." : step === "finish" ? "Create Event" : "Next"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Events — discover and RSVP to real-world meetups
// ---------------------------------------------------------------------------

function EventsScreen({ events, currentUser, onRsvpChange, setPanelOpen, setCreateOpen }) {
  const [filter, setFilter] = useState("upcoming");
  const [kindFilter, setKindFilter] = useState("ALL"); // ALL | CASUAL | BUSINESS
  const [shareEventId, setShareEventId] = useState(null);

  const now = new Date();

  const filteredEvents = events.filter((e) => {
    if (kindFilter !== "ALL" && e.kind !== kindFilter) return false;
    const startsAt = new Date(e.startsAt);
    if (filter === "upcoming") return startsAt >= now && e.status === "PUBLISHED";
    if (filter === "past") return startsAt < now || e.status === "ENDED" || e.status === "CANCELLED";
    if (filter === "my") return e.viewerRsvp !== null;
    return true;
  });

  const formatDate = (iso) => {
    const d = new Date(iso);
    const day = d.getDate();
    const month = d.toLocaleString("default", { month: "short" });
    const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `${month} ${day} · ${time}`;
  };

  const handleRsvp = async (eventId, status) => {
    try {
      await api.rsvpEvent(eventId, status);
      onRsvpChange?.();
    } catch (err) {
      console.error("RSVP failed:", err);
      toast("Couldn’t update your RSVP — try again", { tone: "error" });
    }
  };

  const handleCancelRsvp = async (eventId) => {
    try {
      await api.cancelRsvp(eventId);
      onRsvpChange?.();
    } catch (err) {
      console.error("Cancel RSVP failed:", err);
      toast("Couldn’t cancel your RSVP — try again", { tone: "error" });
    }
  };

  const handleShareEvent = async (eventId) => {
    setShareEventId(eventId);
    try {
      const url = `${window.location.origin}/app/events/${eventId}`;
      await navigator.clipboard.writeText(url);
      toast("Event link copied");
    } catch (err) {
      console.error("Share failed:", err);
    }
  };

  const handleAddCalendar = (event) => {
    const stamp = (value) => new Date(value).toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
    const end = event.endsAt
      ? stamp(event.endsAt)
      : stamp(new Date(new Date(event.startsAt).getTime() + 60 * 60 * 1000));
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//sprkl//Events//EN",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      `UID:${event.id}@sprkl.site`,
      `DTSTAMP:${stamp(new Date())}`,
      `DTSTART:${stamp(event.startsAt)}`,
      `DTEND:${end}`,
      `SUMMARY:${String(event.title || "sprkl event").replace(/\n/g, " ")}`,
      `DESCRIPTION:${String(event.description || "").replace(/\n/g, "\\n")}`,
      `LOCATION:${String(event.venueName || event.address || event.onlineLink || "").replace(/\n/g, " ")}`,
      event.onlineLink ? `URL:${event.onlineLink}` : "",
      "END:VEVENT",
      "END:VCALENDAR",
    ].filter(Boolean).join("\r\n");
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sprkl-${String(event.title || "event").replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("Calendar file downloaded");
  };

  return (
    <div className="h-full w-full overflow-y-scroll" style={{ scrollbarWidth: "none", paddingTop: "10px", paddingBottom: "88px" }}>
      <div className="flex items-center justify-between px-4 pt-3 pb-2">
        <div className="flex items-center gap-2.5">
          <h1 className="font-display text-[24px] font-bold text-balance" style={{ color: "var(--text-primary)", letterSpacing: "-0.02em" }}>Events</h1>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button onClick={() => setCreateOpen(true)} aria-label="Create event" className="icon-button glass">
            <Plus size={20} />
          </button>
          <button onClick={() => setPanelOpen("notifications")} aria-label="Notifications" className="icon-button">
            <Bell size={20} style={{ color: "var(--text-primary)" }} />
          </button>
        </div>
      </div>

      <p className="font-body text-[12px] px-4 pb-3" style={{ color: "var(--text-muted)" }}>meet up, hang out, show up</p>

      {/* One filter row: when (time) and what kind (casual / business). */}
      <div className="flex items-center gap-2 px-4 pb-3 overflow-x-auto" style={{ scrollbarWidth: "none", maskImage: "linear-gradient(90deg, #000 86%, transparent)", WebkitMaskImage: "linear-gradient(90deg, #000 86%, transparent)" }} role="group" aria-label="Filter events">
        {["upcoming", "my", "past"].map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            aria-pressed={filter === f}
            className={`chip flex-shrink-0 ${filter === f ? "chip--solid" : ""}`}
          >
            {f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
        <span aria-hidden="true" className="flex-shrink-0 w-px h-5 mx-1" style={{ background: "var(--hairline-strong)" }} />
        {[["ALL", "All"], ["CASUAL", "Casual"], ["BUSINESS", "Business"]].map(([id, label]) => (
          <button
            key={id}
            onClick={() => setKindFilter(id)}
            aria-pressed={kindFilter === id}
            className={`chip flex-shrink-0 ${kindFilter === id ? "chip--solid" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Event list */}
      <div className="px-4 pb-6">
        {filteredEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12">
            <Calendar size={48} style={{ color: "var(--text-muted)", opacity: 0.5 }} />
            <p className="font-body text-sm mt-3 text-center px-8" style={{ color: "var(--text-muted)" }}>
              {filter === "upcoming"
                ? "No upcoming events yet. Be the first to create one!"
                : filter === "my"
                ? "You haven’t RSVP’d to any events yet."
                : "No past events to show."}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {filteredEvents.map((e) => (
              <div
                key={e.id}
                className="flex flex-col gap-3 p-4 rounded-2xl text-left"
                style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0"
                      style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
                      {e.kind === "BUSINESS" ? <Briefcase size={20} color="var(--void)" /> : <Calendar size={20} color="var(--void)" />}
                    </div>
                    <div className="min-w-0">
                      <p className="font-body text-sm font-semibold truncate" style={{ color: "var(--text-primary)" }}>{e.title}</p>
                      <p className="font-body text-[12px] flex items-center gap-1 truncate" style={{ color: "var(--text-muted)" }}>
                        <MapPin size={10} />
                        {e.kind === "BUSINESS" && e.organizationName ? `${e.organizationName} · ` : ""}
                        {e.venueName || e.address || (e.onlineLink ? "Online" : "TBA")}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {e.kind === "BUSINESS" ? (
                      <span className="font-body text-[12px] font-semibold px-2 py-1 rounded-full" style={{ background: "rgba(63,174,136,0.2)", color: "var(--glint-2)" }}>Business</span>
                    ) : (
                      <span className="font-body text-[12px] font-semibold px-2 py-1 rounded-full" style={{ background: "rgba(255,255,255,0.06)", color: "var(--text-muted)" }}>Casual</span>
                    )}
                    {e.viewerRsvp === "GOING" && (
                      <span className="font-body text-[12px] font-semibold px-2 py-1 rounded-full" style={{ background: "var(--accent-strong)", color: "var(--glint-1)" }}>Going</span>
                    )}
                    {e.viewerRsvp === "INTERESTED" && (
                      <span className="font-body text-[12px] font-semibold px-2 py-1 rounded-full" style={{ background: "rgba(79,209,255,0.2)", color: "#4FD1FF" }}>Interested</span>
                    )}
                    {e.viewerRsvp === "DECLINED" && (
                      <span className="font-body text-[12px] font-semibold px-2 py-1 rounded-full" style={{ background: "color-mix(in srgb, var(--danger) 20%, transparent)", color: "var(--danger)" }}>Declined</span>
                    )}
                  </div>
                </div>

                {/* Date & time */}
                <div className="flex items-center gap-4 text-[12px]" style={{ color: "var(--text-muted)" }}>
                  <span className="flex items-center gap-1">
                    <Clock size={12} />
                    {formatDate(e.startsAt)}{e.endsAt && ` – ${new Date(e.endsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
                  </span>
                  {e.topics && e.topics.length > 0 && (
                    <span className="flex items-center gap-1">
                      <span style={{ fontSize: "12px" }}>#</span>
                      {e.topics.slice(0, 2).join(", ")}{e.topics.length > 2 && ` +${e.topics.length - 2}`}
                    </span>
                  )}
                </div>

                {/* Attendee count */}
                <div className="flex items-center gap-4 text-[12px]" style={{ color: "var(--text-muted)" }}>
                  <span className="flex items-center gap-1">
                    <Users size={12} />
                    {e.attendeeCount} going
                  </span>
                  {e.capacity && (
                    <span className="flex items-center gap-1">
                      <Ticket size={12} />
                      {e.capacity - e.attendeeCount} spots left
                    </span>
                  )}
                </div>

                {/* RSVP buttons */}
                {!e.viewerRsvp && e.status === "PUBLISHED" && new Date(e.startsAt) >= now && (
                  <div className="flex gap-2 pt-2">
                    <button
                      onClick={(ev) => { ev.stopPropagation(); handleRsvp(e.id, "GOING"); }}
                      className="flex-1 py-2 rounded-full font-body text-sm font-semibold"
                      style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}
                    >
                      Going
                    </button>
                    <button
                      onClick={(ev) => { ev.stopPropagation(); handleRsvp(e.id, "INTERESTED"); }}
                      className="flex-1 py-2 rounded-full font-body text-sm font-semibold"
                      style={{ background: "rgba(255,255,255,0.06)", color: "var(--text-primary)" }}
                    >
                      Interested
                    </button>
                  </div>
                )}

                {e.viewerRsvp && e.viewerRsvp !== "DECLINED" && (
                  <button
                    onClick={(ev) => { ev.stopPropagation(); handleCancelRsvp(e.id); }}
                    className="w-full py-2 rounded-full font-body text-sm font-semibold press"
                    style={{ background: "color-mix(in srgb, var(--danger) 18%, transparent)", color: "var(--danger)" }}
                  >
                    Cancel RSVP
                  </button>
                )}

                {e.status !== "PUBLISHED" && (
                  <span className="font-body text-[12px] text-center" style={{ color: "var(--text-muted)" }}>
                    {e.status === "CANCELLED" ? "This event was cancelled" : e.status === "ENDED" ? "This event has ended" : "Draft"}
                  </span>
                )}

                {/* Share + calendar for published events */}
                {e.status === "PUBLISHED" && (
                  <div className="flex gap-2">
                    <button
                      onClick={(ev) => { ev.stopPropagation(); handleShareEvent(e.id); }}
                      className="flex-1 py-2 rounded-full font-body text-sm font-semibold flex items-center justify-center gap-1.5"
                      style={{ background: "rgba(255,255,255,0.06)", color: "var(--text-muted)" }}
                    >
                      <Share2 size={14} />
                      Share
                    </button>
                    <button
                      onClick={(ev) => { ev.stopPropagation(); handleAddCalendar(e); }}
                      className="flex-1 py-2 rounded-full font-body text-sm font-semibold flex items-center justify-center gap-1.5"
                      style={{ background: "rgba(255,255,255,0.06)", color: "var(--text-muted)" }}
                    >
                      <Calendar size={14} />
                      Calendar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function GroupThread({ groupId, currentUser, onClose, onLeft, onStartGroupCall }) {
  const [group, setGroup] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const [messageMenu, setMessageMenu] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const [pinnedMessage, setPinnedMessage] = useState(null);
  const [replyTarget, setReplyTarget] = useState(null);
  const [typingIds, setTypingIds] = useState([]);
  const typingSentRef = useRef(0);
  const typingTimersRef = useRef(new Map());
  const endRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    api.getGroup(groupId)
      .then((data) => {
        if (cancelled) return;
        setGroup(data);
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        setPinnedMessage(data.pinnedMessageId ? (data.messages ?? []).find((m) => m.id === data.pinnedMessageId) ?? null : null);
      })
      .catch((err) => { if (!cancelled) setError(err.message || "Couldn’t load this group"); });
    return () => { cancelled = true; };
  }, [groupId]);

  useEffect(() => {
    const onMessage = (msg) => {
      if (msg.groupId !== groupId) return;
      setMessages((list) => (list.some((m) => m.id === msg.message.id) ? list : [...list, msg.message]));
    };
    const onEdited = (msg) => {
      if (msg.groupId !== groupId) return;
      setMessages((list) => list.map((m) => (m.id === msg.message.id ? { ...m, ...msg.message } : m)));
    };
    const onDeleted = (msg) => {
      if (msg.groupId !== groupId) return;
      setMessages((list) => list.map((m) => (m.id === msg.message.id ? { ...m, ...msg.message } : m)));
    };
    const onPinned = (msg) => {
      if (msg.groupId !== groupId) return;
      setPinnedMessage(msg.message ?? null);
    };
    const onTyping = (msg) => {
      if (msg.groupId !== groupId || msg.from === currentUser.id) return;
      const id = msg.from;
      setTypingIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      const existing = typingTimersRef.current.get(id);
      if (existing) clearTimeout(existing);
      typingTimersRef.current.set(id, setTimeout(() => {
        typingTimersRef.current.delete(id);
        setTypingIds((prev) => prev.filter((value) => value !== id));
      }, 4000));
    };
    dm.on("group-message", onMessage);
    dm.on("group-message-edited", onEdited);
    dm.on("group-message-deleted", onDeleted);
    dm.on("group-typing", onTyping);
    dm.on("group-pinned", onPinned);
    return () => {
      dm.off("group-message", onMessage);
      dm.off("group-message-edited", onEdited);
      dm.off("group-message-deleted", onDeleted);
      dm.off("group-typing", onTyping);
      dm.off("group-pinned", onPinned);
      for (const timer of typingTimersRef.current.values()) clearTimeout(timer);
      typingTimersRef.current.clear();
    };
  }, [groupId, currentUser.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [messages.length]);

  const notifyTyping = () => {
    const now = Date.now();
    if (now - typingSentRef.current < 2500) return;
    typingSentRef.current = now;
    dm.signal({ kind: "group-typing", groupId });
  };

  const startEdit = (message) => {
    setMessageMenu(null);
    setEditingMessage(message);
    setEditDraft(message.content);
  };

  const saveEdit = async () => {
    const content = editDraft.trim();
    const target = editingMessage;
    if (!content || !target?.id || sending) return;
    setEditingMessage(null);
    setEditDraft("");
    const editedAt = new Date().toISOString();
    setMessages((list) => list.map((m) => (m.id === target.id ? { ...m, content, editedAt } : m)));
    try {
      const updated = await api.editGroupMessage(groupId, target.id, content);
      if (updated?.id) setMessages((list) => list.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)));
    } catch (err) {
      toast(err.message || "Couldn’t edit that message", { tone: "error" });
    }
  };

  const removeMessage = async () => {
    const target = messageMenu;
    if (!target?.id) return;
    setMessageMenu(null);
    setMessages((list) => list.map((m) => (m.id === target.id ? { ...m, content: "", deletedAt: new Date().toISOString() } : m)));
    try {
      await api.deleteGroupMessage(groupId, target.id);
    } catch (err) {
      toast(err.message || "Couldn’t delete that message", { tone: "error" });
    }
  };

  const copyMessage = async () => {
    const target = messageMenu;
    setMessageMenu(null);
    if (!target?.content) return;
    try {
      await navigator.clipboard.writeText(target.content);
      toast("Copied");
    } catch {
      toast("Couldn’t copy that message", { tone: "error" });
    }
  };

  const pinGroupMessage = async (message) => {
    if (!message?.id) return;
    const isPinned = pinnedMessage?.id === message.id;
    setMessageMenu(null);
    setPinnedMessage(isPinned ? null : message);
    try {
      if (isPinned) await api.unpinGroupMessage(groupId);
      else await api.pinGroupMessage(groupId, message.id);
      toast(isPinned ? "Unpinned" : "Pinned to this group");
    } catch (err) {
      toast(err.message || "Couldn’t change the pin", { tone: "error" });
    }
  };

  const send = async () => {
    const content = input.trim();
    if (!content || sending) return;
    hapticSend();
    setSending(true);
    setError(null);
    try {
      const message = await api.sendGroupMessage(groupId, content, replyTarget?.id ?? null);
      setMessages((list) => (list.some((m) => m.id === message.id) ? list : [...list, message]));
      setInput("");
      setReplyTarget(null);
    } catch (err) {
      hapticWarning();
      setError(err.message || "Couldn’t send that message");
    } finally {
      setSending(false);
    }
  };

  const leave = async () => {
    try {
      await api.leaveGroup(groupId);
      onLeft?.();
      onClose?.();
    } catch (err) {
      setError(err.message || "Couldn’t leave this group");
    }
  };

  const members = group?.members ?? [];
  return (
    <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-1 px-3 pt-3 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Back to messages" className="icon-button"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <button onClick={() => setMembersOpen((v) => !v)} className="flex items-center gap-2.5 min-w-0 flex-1 text-left">
          <div className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
            <Users size={17} color="var(--void)" />
          </div>
          <div className="min-w-0">
            <p className="font-display text-[16px] font-bold truncate" style={{ color: "var(--text-primary)" }}>{group?.name ?? "Group"}</p>
            <p className="font-body text-[12px] truncate" style={{ color: typingIds.length ? "var(--glint-1)" : "var(--text-muted)" }}>
              {typingIds.length
                ? `${typingIds.map((id) => `@${members.find((m) => m.userId === id)?.user?.username ?? "someone"}`).join(", ")} typing…`
                : `${members.length} member${members.length === 1 ? "" : "s"}`}
            </p>
          </div>
        </button>
        <button onClick={() => onStartGroupCall?.(group, "audio")} aria-label="Start group audio call" className="icon-button">
          <Phone size={18} style={{ color: "var(--text-primary)" }} />
        </button>
        <button onClick={() => onStartGroupCall?.(group, "video")} aria-label="Start group video call" className="icon-button">
          <Video size={18} style={{ color: "var(--text-primary)" }} />
        </button>
        <button onClick={leave} className="font-body text-[12px] font-semibold px-2 py-1" style={{ color: "var(--text-muted)" }}>Leave</button>
      </div>

      {pinnedMessage && (
        <div className="px-3 py-2 border-b flex items-start gap-2" style={{ borderColor: "var(--hairline)", background: "var(--accent-faint)" }}>
          <Pin size={13} style={{ color: "var(--glint-1)", marginTop: 2, flexShrink: 0 }} />
          <div className="min-w-0 flex-1">
            <p className="font-body text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>Pinned message</p>
            <p className="font-body text-[12px] truncate" style={{ color: "var(--text-primary)" }}>@{pinnedMessage.sender?.username ?? "member"}: {pinnedMessage.deletedAt ? "Message deleted" : pinnedMessage.content}</p>
          </div>
          <button onClick={() => pinGroupMessage(pinnedMessage)} aria-label="Unpin group message" className="p-1 press flex-shrink-0"><X size={13} style={{ color: "var(--text-muted)" }} /></button>
        </div>
      )}

      {membersOpen && (
        <div className="px-4 py-2 border-b" style={{ borderColor: "var(--hairline)" }}>
          <div className="flex flex-wrap gap-2">
            {members.map((m) => (
              <span key={m.userId} className="flex items-center gap-1.5 px-2 py-1 rounded-full" style={{ background: "var(--surface)" }}>
                <span className="w-5 h-5 rounded-full overflow-hidden flex-shrink-0" style={{ background: `linear-gradient(135deg, ${gradientFor(m.user.id)[0]}, ${gradientFor(m.user.id)[1]})` }}>
                  {avatarSrc(m.user.avatarUrl) && <img src={avatarSrc(m.user.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                </span>
                <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>@{m.user.username}{m.role === "owner" ? " · owner" : ""}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3" style={{ scrollbarWidth: "none" }}>
        {error && !group && <p className="font-body text-[12px] text-center py-8" style={{ color: "var(--danger)" }}>{error}</p>}
        {!group && !error && <p className="font-body text-[12px] text-center py-8" style={{ color: "var(--text-muted)" }}>Loading…</p>}
        {messages.map((m) => {
          const mine = m.senderId === currentUser.id;
          const deleted = Boolean(m.deletedAt);
          return (
            <div key={m.id} className={`flex items-end gap-1 ${mine ? "justify-end" : "justify-start"}`}>
              {!mine && (
                <div className="w-7 h-7 rounded-full overflow-hidden flex-shrink-0 mt-0.5" style={{ background: `linear-gradient(135deg, ${gradientFor(m.sender?.id ?? m.senderId)[0]}, ${gradientFor(m.sender?.id ?? m.senderId)[1]})` }}>
                  {avatarSrc(m.sender?.avatarUrl) && <img src={avatarSrc(m.sender.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                </div>
              )}
              {mine && !deleted && (
                <button onClick={() => setMessageMenu(m)} aria-label="Group message actions" className="p-1 mb-1 press flex-shrink-0" style={{ color: "var(--text-muted)" }}>
                  <MoreHorizontal size={13} />
                </button>
              )}
              <div className={`max-w-[230px] ${mine ? "text-right" : "text-left"}`}>
                {!mine && <p className="font-body text-[12px] font-semibold mb-0.5" style={{ color: "var(--text-muted)" }}>@{m.sender?.username ?? "member"}</p>}
                <div
                  className="px-3 py-2 rounded-2xl font-body text-[13px] break-words inline-block"
                  style={deleted
                    ? { background: "var(--surface)", color: "var(--text-muted)", border: "1px dashed var(--hairline-strong)", fontStyle: "italic" }
                    : mine
                      ? { background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)", borderBottomRightRadius: 6 }
                      : { background: "var(--surface)", color: "var(--text-primary)", borderBottomLeftRadius: 6 }}
                >
                  {deleted ? "Message deleted" : (
                    <>
                      {m.replyTo && (
                        <div className="mb-1.5 pl-2 py-0.5 rounded" style={{ borderLeft: "2px solid currentColor", background: "rgba(0,0,0,0.1)", opacity: 0.9 }}>
                          <p className="font-body text-[10px] font-bold">@{m.replyTo.author}</p>
                          <p className="font-body text-[11px] truncate max-w-[190px]">{m.replyTo.content || "Message deleted"}</p>
                        </div>
                      )}
                      {m.content}
                    </>
                  )}
                </div>
                <p className="font-body text-[12px] mt-0.5" style={{ color: "var(--text-muted)" }}>{timeAgo(m.createdAt)}{m.editedAt && !deleted ? " · edited" : ""}</p>
              </div>
              {!mine && !deleted && (
                <button onClick={() => setMessageMenu(m)} aria-label="Group message actions" className="p-1 mb-1 press flex-shrink-0" style={{ color: "var(--text-muted)" }}>
                  <MoreHorizontal size={13} />
                </button>
              )}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {error && group && <p className="font-body text-[12px] px-4 pb-1" style={{ color: "var(--danger)" }}>{error}</p>}
      {replyTarget && !editingMessage && (
        <div className="mx-3 mt-2 flex items-start gap-2 px-3 py-2 rounded-xl" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
          <div className="w-0.5 self-stretch rounded-full" style={{ background: "var(--glint-1)" }} />
          <div className="min-w-0 flex-1">
            <p className="font-body text-[10px] font-bold" style={{ color: "var(--glint-1)" }}>Replying to @{replyTarget.sender?.username ?? "member"}</p>
            <p className="font-body text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{replyTarget.content || "Message deleted"}</p>
          </div>
          <button onClick={() => setReplyTarget(null)} aria-label="Cancel group reply" className="p-0.5 press"><X size={13} style={{ color: "var(--text-muted)" }} /></button>
        </div>
      )}

      {editingMessage ? (
        <div className="px-3 pt-3 border-t" style={{ borderColor: "var(--hairline)", paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}>
          <p className="font-body text-[10px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--text-muted)" }}>Editing message</p>
          <div className="flex items-center gap-2">
            <input
              autoFocus
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveEdit(); } if (e.key === "Escape") { setEditingMessage(null); setEditDraft(""); } }}
              aria-label="Edit group message"
              maxLength={2000}
              className="flex-1 rounded-full px-4 py-3 outline-none font-body text-[13px]"
              style={{ background: "var(--surface)", color: "var(--text-primary)" }}
            />
            <button onClick={saveEdit} disabled={!editDraft.trim()} className="rounded-full px-4 py-3 font-display text-[12px] font-bold press" style={{ background: editDraft.trim() ? "var(--gradient)" : "var(--surface-2)", color: editDraft.trim() ? "var(--void)" : "var(--text-muted)" }}>Save</button>
            <button onClick={() => { setEditingMessage(null); setEditDraft(""); }} className="rounded-full px-3 py-3 font-body text-[12px] font-semibold press" style={{ color: "var(--text-muted)" }}>Cancel</button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => { e.preventDefault(); send(); }}
          className="flex items-center gap-2 px-3 pt-3 border-t"
          style={{ borderColor: "var(--hairline)", paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
        >
          <input
            value={input}
            onChange={(e) => { setInput(e.target.value); notifyTyping(); }}
            placeholder={`Message ${group?.name ?? "group"}…`}
            className="flex-1 rounded-full px-4 py-3 outline-none font-body text-[13px]"
            style={{ background: "var(--surface)", color: "var(--text-primary)" }}
          />
          <button
            type="submit"
            disabled={!input.trim() || sending}
            aria-label="Send group message"
            className="icon-button flex-shrink-0"
            style={{ width: 48, height: 48, background: input.trim() ? "var(--gradient)" : "rgba(255,255,255,0.08)", color: "var(--on-accent)", opacity: input.trim() ? 1 : 0.6 }}
          >
            <Send size={18} />
          </button>
        </form>
      )}

      {messageMenu && (
        <div className="absolute inset-0 z-40 flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setMessageMenu(null)}>
          <div className="rounded-t-3xl p-5" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <p className="font-display text-[16px] font-bold" style={{ color: "var(--text-primary)" }}>Message</p>
              <button onClick={() => setMessageMenu(null)} aria-label="Close group message actions" className="icon-button"><X size={16} style={{ color: "var(--text-primary)" }} /></button>
            </div>
            <p className="font-body text-[12px] mb-4 line-clamp-2" style={{ color: "var(--text-muted)" }}>“{messageMenu.content}”</p>
            {!messageMenu.deletedAt && (
              <button onClick={() => { setReplyTarget(messageMenu); setMessageMenu(null); }} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Reply</span>
                <MessageCircle size={15} style={{ color: "var(--text-muted)" }} />
              </button>
            )}
            <button onClick={() => pinGroupMessage(messageMenu)} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
              <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>{pinnedMessage?.id === messageMenu.id ? "Unpin message" : "Pin message"}</span>
              <Pin size={15} style={{ color: "var(--text-muted)" }} />
            </button>
            {messageMenu.senderId === currentUser.id && !messageMenu.deletedAt && (
              <button onClick={() => startEdit(messageMenu)} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Edit</span>
                <Pencil size={15} style={{ color: "var(--text-muted)" }} />
              </button>
            )}
            <button onClick={copyMessage} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
              <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Copy text</span>
              <Copy size={15} style={{ color: "var(--text-muted)" }} />
            </button>
            {messageMenu.senderId === currentUser.id && !messageMenu.deletedAt && (
              <button onClick={removeMessage} className="w-full flex items-center justify-between px-4 py-3 rounded-xl press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                <span className="font-body text-[13px] font-semibold" style={{ color: "var(--danger)" }}>Delete message</span>
                <Trash2 size={15} style={{ color: "var(--danger)" }} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PresenceDot({ online, size = 10, className = "" }) {
  return (
    <span
      className={`presence-dot ${online ? "is-on" : ""} ${className}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={online ? "Online" : "Offline"}
    />
  );
}

function MessagesPanel({ onClose, currentUser, initialPartnerId, onUnreadRefresh, onStartCall, onStartGroupCall }) {
  const [conversations, setConversations] = useState(null);
  const [openUserId, setOpenUserId] = useState(null);
  const [thread, setThread] = useState(null);
  const [input, setInput] = useState("");
  const [sendError, setSendError] = useState(null);
  const [messageMenu, setMessageMenu] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const [typingUntil, setTypingUntil] = useState(0);
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState("");
  const [forwardOpen, setForwardOpen] = useState(false);
  const [muteOpen, setMuteOpen] = useState(false);
  const [replyTarget, setReplyTarget] = useState(null);
  const typingSentRef = useRef(0);
  const typingClearRef = useRef(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeQuery, setComposeQuery] = useState("");
  const [composeResults, setComposeResults] = useState(null);
  const [groups, setGroups] = useState([]);
  const [openGroupId, setOpenGroupId] = useState(null);
  const [groupMode, setGroupMode] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [selectedGroupMembers, setSelectedGroupMembers] = useState(() => new Set());
  const [conversationsError, setConversationsError] = useState(null);
  const [inboxMode, setInboxMode] = useState("chats");
  const [archivedView, setArchivedView] = useState(false);
  const [calls, setCalls] = useState(null);
  const [callsError, setCallsError] = useState(null);
  const [requests, setRequests] = useState([]);
  const [requestsError, setRequestsError] = useState(null);
  const [requestConfirm, setRequestConfirm] = useState(null);
  const [requestBusy, setRequestBusy] = useState(null);
  const inboxSwipeRef = useRef(null);
  const scrollRef = useRef(null);
  const archivedConversations = (conversations ?? []).filter((c) => c.archived);
  const activeConversations = (conversations ?? []).filter((c) => !c.archived);
  const shownConversations = archivedView ? archivedConversations : activeConversations;

  const refreshConversations = useCallback(() => {
    Promise.allSettled([api.getConversations(), api.getGroups(), api.getMessageRequests()])
      .then(([convs, groupData, requestData]) => {
        if (convs.status === "fulfilled") {
          setConversations(Array.isArray(convs.value) ? convs.value : []);
          setConversationsError(null);
        } else {
          setConversationsError(convs.reason?.message || "Couldn’t load your messages");
        }
        setGroups(
          groupData.status === "fulfilled" && Array.isArray(groupData.value?.groups)
            ? groupData.value.groups
            : []
        );
        if (requestData.status === "fulfilled") {
          setRequests(Array.isArray(requestData.value) ? requestData.value : []);
          setRequestsError(null);
        } else {
          setRequestsError(requestData.reason?.message || "Couldn’t load message requests");
        }
      })
      .catch((err) => {
        setConversations([]);
        setConversationsError(err?.message || "Couldn’t load your messages");
      });
  }, []);

  const refreshCalls = useCallback(() => {
    api.getCalls()
      .then((data) => {
        setCalls(Array.isArray(data) ? data : []);
        setCallsError(null);
      })
      .catch((err) => setCallsError(err?.message || "Couldn’t load your calls"));
  }, []);

  // Load the inbox; if we were opened pointed at a specific person (from
  // their profile), jump straight into that thread and mark it read.
  useEffect(() => {
    refreshConversations();
    if (initialPartnerId) {
      api.getThread(initialPartnerId)
        .then((data) => {
          setThread({ partner: data.partner, messages: data.messages, calls: data.calls ?? [], request: data.request ?? null, pinned: data.pinned ?? null, mutedUntil: data.mutedUntil ?? null, archived: Boolean(data.archived) });
          setOpenUserId(initialPartnerId);
          dm.read(initialPartnerId);
          onUnreadRefresh?.();
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPartnerId]);

  // Keep the inbox fresh while it is open — a failed first load (or an
  // incoming message from a socket that briefly dropped) recovers on its own.
  useEffect(() => {
    const id = setInterval(refreshConversations, 15000);
    return () => clearInterval(id);
  }, [refreshConversations]);

  // Call history loads the first time the Calls view is opened and refreshes
  // while it stays open. Calls are written by the signalling layer, so a
  // missed call shows up without reopening the app.
  useEffect(() => {
    if (inboxMode !== "calls") return undefined;
    refreshCalls();
    const id = setInterval(refreshCalls, 15000);
    return () => clearInterval(id);
  }, [inboxMode, refreshCalls]);

  // Live socket events. An incoming message either lands in the open thread
  // (and is re-acked as read) or refreshes the inbox list + unread badge.
  useEffect(() => {
    const onMessage = (m) => {
      if (openUserId && m.from === openUserId) {
        setThread((t) => (t ? { ...t, messages: [...t.messages, m] } : t));
        dm.read(m.from);
      } else {
        refreshConversations();
        onUnreadRefresh?.();
      }
    };
    const onSent = ({ tempId, message, requested }) => {
      setThread((t) => (t ? {
        ...t,
        request: requested && !t.request ? { status: "PENDING", direction: "OUTGOING" } : t.request,
        messages: t.messages.map((x) => (x.id === tempId && x.fromMe ? { ...message, pending: false } : x)),
      } : t));
      refreshConversations();
    };
    const onRead = ({ with: readerId }) => {
      if (thread && readerId === thread.partner.id) {
        setThread((t) => (t ? { ...t, messages: t.messages.map((x) => (x.fromMe ? { ...x, readByRecipient: true } : x)) } : t));
      }
    };
    const onError = ({ tempId, message }) => {
      setSendError(message);
      setThread((t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === tempId ? { ...x, pending: false, failed: true } : x)) } : t));
    };
    const onEdited = ({ message }) => {
      if (!message?.id) return;
      setThread((t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === message.id ? { ...x, ...message } : x)) } : t));
    };
    const onDeleted = ({ message }) => {
      if (!message?.id) return;
      setThread((t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === message.id ? { ...x, ...message } : x)) } : t));
    };
    const onPinned = (msg) => {
      if (!openUserId || msg.withUserId !== openUserId) return;
      setThread((t) => (t ? { ...t, pinned: msg.message ?? null } : t));
    };
    const onTyping = (msg) => {
      if (!openUserId || msg.from !== openUserId) return;
      setTypingUntil(Date.now() + 4000);
      if (typingClearRef.current) clearTimeout(typingClearRef.current);
      typingClearRef.current = setTimeout(() => setTypingUntil(0), 4200);
    };
    const refreshThread = () => {
      if (!openUserId) return;
      api.getThread(openUserId)
        .then((data) => setThread({ partner: data.partner, messages: data.messages, calls: data.calls ?? [], request: data.request ?? null, pinned: data.pinned ?? null, mutedUntil: data.mutedUntil ?? null, archived: Boolean(data.archived) }))
        .catch(() => {});
    };
    const onRequest = () => refreshConversations();
    const onRequestAccepted = (msg) => {
      refreshConversations();
      setThread((t) => (t && t.partner?.id === msg.by ? { ...t, request: { ...(t.request ?? {}), status: "ACCEPTED" } } : t));
    };
    const onRequestDeclined = () => {
      refreshConversations();
      refreshThread();
    };
    const onCallEnd = (msg) => {
      if (openUserId && (msg.from === openUserId || msg.to === openUserId)) refreshThread();
    };
    dm.on("message", onMessage);
    dm.on("sent", onSent);
    dm.on("read", onRead);
    dm.on("error", onError);
    dm.on("message-request", onRequest);
    dm.on("message-request-accepted", onRequestAccepted);
    dm.on("message-request-declined", onRequestDeclined);
    dm.on("message-edited", onEdited);
    dm.on("message-deleted", onDeleted);
    dm.on("typing", onTyping);
    dm.on("chat-pinned", onPinned);
    dm.on("call-end", onCallEnd);
    dm.on("call-reject", onCallEnd);
    return () => {
      dm.off("message", onMessage);
      dm.off("sent", onSent);
      dm.off("read", onRead);
      dm.off("error", onError);
      dm.off("message-request", onRequest);
      dm.off("message-request-accepted", onRequestAccepted);
      dm.off("message-request-declined", onRequestDeclined);
      dm.off("message-edited", onEdited);
      dm.off("message-deleted", onDeleted);
      dm.off("typing", onTyping);
      dm.off("chat-pinned", onPinned);
      dm.off("call-end", onCallEnd);
      dm.off("call-reject", onCallEnd);
      if (typingClearRef.current) clearTimeout(typingClearRef.current);
    };
  }, [openUserId, thread, refreshConversations, onUnreadRefresh]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread, openUserId]);

  const formatCallDuration = (seconds) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  const openThread = async (user) => {
    setComposeOpen(false);
    setOpenUserId(user.id);
    setThread(null);
    setSendError(null);
    setMessageMenu(null);
    setEditingMessage(null);
    setEditDraft("");
    setTypingUntil(0);
    setThreadSearchOpen(false);
    setThreadSearch("");
    setForwardOpen(false);
    setReplyTarget(null);
    try {
      const data = await api.getThread(user.id);
      setThread({ partner: data.partner, messages: data.messages, calls: data.calls ?? [], request: data.request ?? null, pinned: data.pinned ?? null, mutedUntil: data.mutedUntil ?? null, archived: Boolean(data.archived) });
      dm.read(user.id);
      onUnreadRefresh?.();
    } catch (err) {
      setSendError(err.message);
      setOpenUserId(null);
    }
  };

  const notifyTyping = () => {
    if (!openUserId) return;
    const now = Date.now();
    if (now - typingSentRef.current < 2500) return;
    typingSentRef.current = now;
    dm.signal({ kind: "typing", to: openUserId });
  };

  const send = () => {
    const content = input.trim();
    if (!content || !openUserId) return;
    hapticSend();
    const tempId = `tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const reply = replyTarget;
    setThread((t) => (t ? { ...t, messages: [...t.messages, { id: tempId, from: currentUser.id, to: openUserId, fromMe: true, content, readByRecipient: false, requested: false, createdAt: new Date().toISOString(), pending: true, replyTo: reply ? { id: reply.id, content: reply.content ?? "", author: reply.fromMe ? currentUser.username : t.partner.username } : null }] } : t));
    setInput("");
    setSendError(null);
    setReplyTarget(null);
    dm.send(openUserId, content, tempId, reply ? { replyToId: reply.id } : {});
  };

  const startEditMessage = (message) => {
    setMessageMenu(null);
    setEditingMessage(message);
    setEditDraft(message.content);
  };

  const saveEditMessage = async () => {
    const content = editDraft.trim();
    const target = editingMessage;
    if (!content || !target?.id) return;
    setEditingMessage(null);
    setEditDraft("");
    const editedAt = new Date().toISOString();
    setThread((t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === target.id ? { ...x, content, editedAt } : x)) } : t));
    try {
      const result = await api.editMessage(target.id, content);
      if (result?.message) setThread((t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === result.message.id ? { ...x, ...result.message } : x)) } : t));
    } catch (err) {
      toast(err.message || "Couldn’t edit that message", { tone: "error" });
    }
  };

  const removeMessage = async () => {
    const target = messageMenu;
    if (!target?.id) return;
    setMessageMenu(null);
    setThread((t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === target.id ? { ...x, content: "", deletedAt: new Date().toISOString() } : x)) } : t));
    try {
      await api.deleteMessage(target.id);
    } catch (err) {
      toast(err.message || "Couldn’t delete that message", { tone: "error" });
    }
  };

  const copyMessage = async () => {
    const target = messageMenu;
    setMessageMenu(null);
    if (!target?.content) return;
    try {
      await navigator.clipboard.writeText(target.content);
      toast("Copied");
    } catch {
      toast("Couldn’t copy that message", { tone: "error" });
    }
  };

  const forwardToUser = (partner) => {
    const target = messageMenu;
    if (!target?.content || !partner?.id) return;
    setForwardOpen(false);
    setMessageMenu(null);
    const tempId = `tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    dm.send(partner.id, target.content, tempId);
    toast(`Forwarded to @${partner.username}`);
  };

  const forwardToGroup = async (group) => {
    const target = messageMenu;
    if (!target?.content || !group?.id) return;
    setForwardOpen(false);
    setMessageMenu(null);
    try {
      await api.sendGroupMessage(group.id, target.content);
      toast(`Forwarded to ${group.name}`);
    } catch (err) {
      toast(err.message || "Couldn’t forward that message", { tone: "error" });
    }
  };

  const pinThreadMessage = async (message) => {
    if (!message?.id || !thread?.partner?.id) return;
    const isPinned = thread.pinned?.id === message.id;
    setMessageMenu(null);
    setThread((t) => (t ? { ...t, pinned: isPinned ? null : message } : t));
    try {
      if (isPinned) await api.unpinMessage(thread.partner.id);
      else await api.pinMessage(thread.partner.id, message.id);
      toast(isPinned ? "Unpinned" : "Pinned to this chat");
    } catch (err) {
      toast(err.message || "Couldn’t change the pin", { tone: "error" });
    }
  };

  const muteThread = async (hours) => {
    if (!thread?.partner?.id) return;
    const mutedUntil = hours ? new Date(Date.now() + hours * 3600 * 1000).toISOString() : null;
    setMuteOpen(false);
    setThread((t) => (t ? { ...t, mutedUntil } : t));
    try {
      await api.setChatPreference(thread.partner.id, { mutedUntil });
      toast(mutedUntil ? `Muted for ${hours === 1 ? "1 hour" : hours === 8 ? "8 hours" : "1 week"}` : "Notifications back on");
    } catch (err) {
      toast(err.message || "Couldn’t change this chat’s notifications", { tone: "error" });
    }
  };

  const archiveThread = async (archived) => {
    if (!thread?.partner?.id) return;
    setMuteOpen(false);
    setThread((t) => (t ? { ...t, archived } : t));
    try {
      await api.setChatPreference(thread.partner.id, { archived });
      toast(archived ? "Chat archived" : "Chat restored");
      if (archived) {
        setArchivedView(true);
        setOpenUserId(null);
        setThread(null);
      } else {
        setArchivedView(false);
      }
      refreshConversations();
    } catch (err) {
      toast(err.message || "Couldn’t archive this chat", { tone: "error" });
    }
  };

  const acceptRequest = async (request) => {
    setRequestBusy(request.id);
    setRequestsError(null);
    try {
      await api.acceptMessageRequest(request.id);
      setRequests((list) => list.filter((r) => r.id !== request.id));
      setRequestConfirm(null);
      refreshConversations();
      openThread(request.sender);
    } catch (err) {
      setRequestsError(err.message || "Couldn’t accept that request");
    } finally {
      setRequestBusy(null);
    }
  };

  const declineRequest = async (request) => {
    setRequestBusy(request.id);
    setRequestsError(null);
    try {
      await api.declineMessageRequest(request.id);
      setRequests((list) => list.filter((r) => r.id !== request.id));
    } catch (err) {
      setRequestsError(err.message || "Couldn’t decline that request");
    } finally {
      setRequestBusy(null);
    }
  };

  const toggleGroupMember = (id) => {
    setSelectedGroupMembers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const createGroupChat = async () => {
    if (!groupName.trim() || selectedGroupMembers.size === 0) return;
    try {
      const group = await api.createGroup({ name: groupName.trim(), memberIds: [...selectedGroupMembers] });
      setComposeOpen(false);
      setGroupMode(false);
      setGroupName("");
      setSelectedGroupMembers(new Set());
      setGroups((prev) => [group, ...prev]);
      setOpenGroupId(group.id);
      refreshConversations();
    } catch (err) {
      setSendError(err.message || "Couldn’t create that group");
    }
  };

  // New-message picker: same /users search the app already uses, debounced.
  useEffect(() => {
    if (!composeOpen) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      api.getUsers(composeQuery.trim())
        .then((list) => { if (!cancelled) setComposeResults(Array.isArray(list) ? list : []); })
        .catch(() => { if (!cancelled) setComposeResults([]); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [composeOpen, composeQuery]);

  if (openGroupId) {
    return (
      <GroupThread
        groupId={openGroupId}
        currentUser={currentUser}
        onClose={() => { setOpenGroupId(null); refreshConversations(); }}
        onLeft={refreshConversations}
        onStartGroupCall={onStartGroupCall}
      />
    );
  }

  if (openUserId && thread) {
    const partner = thread.partner;
    const requestPending = thread.request?.status === "PENDING";
    const requestDeclined = thread.request?.status === "DECLINED";
    const threadMuted = Boolean(thread.mutedUntil && new Date(thread.mutedUntil).getTime() > Date.now());
    const timeline = [
      ...thread.messages.map((m) => ({ kind: "message", at: new Date(m.createdAt).getTime(), data: m })),
      ...(thread.calls || []).map((c) => ({ kind: "call", at: new Date(c.startedAt).getTime(), data: c })),
    ].sort((a, b) => a.at - b.at);
    const searchQuery = threadSearch.trim().toLowerCase();
    const visibleTimeline = searchQuery
      ? timeline.filter((entry) => entry.kind === "message" && (entry.data.content ?? "").toLowerCase().includes(searchQuery))
      : timeline;
    return (
      <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)" }}>
        <div className="flex items-center gap-1 px-3 pt-3 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
          <button onClick={() => { setOpenUserId(null); setThread(null); refreshConversations(); }} aria-label="Back to inbox" className="icon-button"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative w-9 h-9 flex-shrink-0">
              <div className="w-9 h-9 rounded-full overflow-hidden" style={{ background: `linear-gradient(135deg, ${gradientFor(partner.id)[0]}, ${gradientFor(partner.id)[1]})` }}>
                {avatarSrc(partner.avatarUrl) && <img src={avatarSrc(partner.avatarUrl)} alt="" className="w-full h-full object-cover" />}
              </div>
              <PresenceDot online={partner.online} className="presence-dot--avatar" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-[16px] font-bold truncate" style={{ color: "var(--text-primary)" }}>{partner.displayName || partner.username}</p>
              <p className="font-body text-[12px] truncate" style={{ color: typingUntil > 0 ? "var(--glint-1)" : "var(--text-muted)" }}>
                {typingUntil > 0 ? "typing…" : `@${partner.username}${partner.online ? " · Online" : partner.lastSeenAt ? ` · Active ${timeAgo(partner.lastSeenAt)}` : ""}`}
              </p>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <button onClick={() => { setThreadSearchOpen((open) => !open); setThreadSearch(""); }} aria-label="Search this chat" className="icon-button">
              <Search size={17} style={{ color: threadSearchOpen ? "var(--glint-1)" : "var(--text-primary)" }} />
            </button>
            <button onClick={() => setMuteOpen(true)} aria-label={threadMuted ? "Unmute chat" : "Mute chat"} className="icon-button">
              {threadMuted ? <BellOff size={17} style={{ color: "var(--glint-1)" }} /> : <Bell size={17} style={{ color: "var(--text-primary)" }} />}
            </button>
            {requestPending || requestDeclined ? (
              <span className="font-body text-[11px] font-semibold px-2 py-1 rounded-full" style={{ background: "var(--surface)", color: "var(--text-muted)" }}>
                {requestDeclined ? "Declined" : "Request pending"}
              </span>
            ) : (
              <>
                <button onClick={() => onStartCall?.(partner, "audio")} aria-label="Start audio call" className="icon-button">
                  <Phone size={18} style={{ color: "var(--text-primary)" }} />
                </button>
                <button onClick={() => onStartCall?.(partner, "video")} aria-label="Start video call" className="icon-button">
                  <Video size={18} style={{ color: "var(--text-primary)" }} />
                </button>
              </>
            )}
          </div>
        </div>
        {requestPending && (
          <div className="px-4 py-2 border-b" style={{ borderColor: "var(--hairline)", background: "var(--accent-faint)" }}>
            <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
              Message request sent. They can message and call you once they accept.
            </p>
          </div>
        )}
        {requestDeclined && (
          <div className="px-4 py-2 border-b" style={{ borderColor: "var(--hairline)" }}>
            <p className="font-body text-[12px]" style={{ color: "var(--danger)" }}>
              This request was declined. You cannot send more messages in this thread.
            </p>
          </div>
        )}
        {threadSearchOpen && (
          <div className="px-3 py-2 border-b" style={{ borderColor: "var(--hairline)" }}>
            <div className="flex items-center gap-2 px-3 py-2 rounded-full" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
              <Search size={14} style={{ color: "var(--text-muted)" }} />
              <input
                autoFocus
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
                placeholder="Search this chat"
                aria-label="Search this chat"
                className="flex-1 min-w-0 bg-transparent outline-none font-body text-[12px]"
                style={{ color: "var(--text-primary)" }}
              />
              {threadSearch && (
                <button onClick={() => setThreadSearch("")} aria-label="Clear chat search" className="p-0.5"><X size={12} style={{ color: "var(--text-muted)" }} /></button>
              )}
            </div>
          </div>
        )}
        {thread.pinned && (
          <div className="px-3 py-2 border-b flex items-start gap-2" style={{ borderColor: "var(--hairline)", background: "var(--accent-faint)" }}>
            <Pin size={13} style={{ color: "var(--glint-1)", marginTop: 2, flexShrink: 0 }} />
            <div className="min-w-0 flex-1">
              <p className="font-body text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>Pinned message</p>
              <p className="font-body text-[12px] truncate" style={{ color: "var(--text-primary)" }}>{thread.pinned.deletedAt ? "Message deleted" : thread.pinned.content}</p>
            </div>
            <button onClick={() => pinThreadMessage(thread.pinned)} aria-label="Unpin message" className="p-1 press flex-shrink-0"><X size={13} style={{ color: "var(--text-muted)" }} /></button>
          </div>
        )}

        <div ref={scrollRef} className="flex-1 overflow-y-scroll px-4 py-3 space-y-2" style={{ scrollbarWidth: "none" }}>
          {visibleTimeline.map((entry) => {
            if (entry.kind === "call") {
              const c = entry.data;
              const out = c.callerId === currentUser.id;
              const label = c.status === "MISSED" ? (out ? "No answer" : "Missed") :
                c.status === "REJECTED" ? "Declined" :
                c.status === "CANCELLED" ? "Cancelled" :
                c.status === "RINGING" ? "Ringing…" : "Call";
              const duration = c.durationSeconds
                ? `${Math.floor(c.durationSeconds / 60)}m ${c.durationSeconds % 60}s`
                : null;
              return (
                <div key={`call-${c.id}`} className="flex justify-center py-1">
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-full" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                    {c.type === "VIDEO"
                      ? <Video size={13} style={{ color: c.status === "MISSED" ? "var(--danger)" : "var(--glint-1)" }} />
                      : <Phone size={13} style={{ color: c.status === "MISSED" ? "var(--danger)" : "var(--glint-1)" }} />}
                    <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>
                      {out ? "Outgoing" : "Incoming"} {c.type === "VIDEO" ? "video" : "audio"} call
                    </span>
                    <span className="font-body text-[12px]" style={{ color: c.status === "MISSED" ? "var(--danger)" : "var(--text-muted)" }}>
                      {label}{duration ? ` · ${duration}` : ""}
                    </span>
                  </div>
                </div>
              );
            }
            const m = entry.data;
            const deleted = Boolean(m.deletedAt);
            return (
              <div key={m.id} className={`flex items-end gap-1 ${m.fromMe ? "justify-end" : "justify-start"}`}>
                {m.fromMe && !deleted && !m.pending && !m.failed && !String(m.id).startsWith("tmp-") && (
                  <button onClick={() => setMessageMenu(m)} aria-label="Message actions" className="p-1 mb-1 press flex-shrink-0" style={{ color: "var(--text-muted)" }}>
                    <MoreHorizontal size={13} />
                  </button>
                )}
                <div className="max-w-[230px]" style={{ opacity: m.pending ? 0.6 : 1 }}>
                  <div
                    className="px-3 py-2 rounded-2xl font-body text-[13px] break-words"
                    style={
                      deleted
                        ? { background: "var(--surface)", color: "var(--text-muted)", border: "1px dashed var(--hairline-strong)", fontStyle: "italic" }
                        : m.failed
                          ? { background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--danger)" }
                          : m.fromMe
                            ? { background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)", borderBottomRightRadius: 6 }
                            : { background: "var(--surface)", color: "var(--text-primary)", borderBottomLeftRadius: 6 }
                    }
                  >
                    {deleted ? "Message deleted" : (
                      <>
                        {m.replyTo && (
                          <div className="mb-1.5 pl-2 py-0.5 rounded" style={{ borderLeft: "2px solid currentColor", background: "rgba(0,0,0,0.1)", opacity: 0.9 }}>
                            <p className="font-body text-[10px] font-bold">@{m.replyTo.author}</p>
                            <p className="font-body text-[11px] truncate max-w-[190px]">{m.replyTo.content || "Message deleted"}</p>
                          </div>
                        )}
                        {m.content}
                      </>
                    )}
                  </div>
                  <p className={`font-body text-[12px] mt-0.5 ${m.fromMe ? "text-right" : ""}`} style={{ color: "var(--text-muted)" }}>
                    {m.fromMe ? (m.failed ? "Not sent" : m.pending ? "Sending…" : m.readByRecipient ? "Seen" : "Sent") : timeAgo(m.createdAt)}
                    {m.editedAt && !deleted ? " · edited" : ""}
                  </p>
                </div>
                {!m.fromMe && !deleted && !String(m.id).startsWith("tmp-") && (
                  <button onClick={() => setMessageMenu(m)} aria-label="Message actions" className="p-1 mb-1 press flex-shrink-0" style={{ color: "var(--text-muted)" }}>
                    <MoreHorizontal size={13} />
                  </button>
                )}
              </div>
            );
          })}
          {searchQuery && visibleTimeline.length === 0 && (
            <div className="py-10 text-center">
              <Search size={24} color="var(--text-muted)" />
              <p className="font-body text-[12px] mt-2" style={{ color: "var(--text-muted)" }}>No messages match “{threadSearch}”.</p>
            </div>
          )}
        </div>

        {sendError && <p className="font-body text-[12px] px-4 pb-1" style={{ color: "var(--danger)" }}>{sendError}</p>}
        {replyTarget && !editingMessage && (
          <div className="mx-3 mt-2 flex items-start gap-2 px-3 py-2 rounded-xl" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
            <div className="w-0.5 self-stretch rounded-full" style={{ background: "var(--glint-1)" }} />
            <div className="min-w-0 flex-1">
              <p className="font-body text-[10px] font-bold" style={{ color: "var(--glint-1)" }}>Replying to @{replyTarget.fromMe ? currentUser.username : partner.username}</p>
              <p className="font-body text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{replyTarget.content || "Message deleted"}</p>
            </div>
            <button onClick={() => setReplyTarget(null)} aria-label="Cancel reply" className="p-0.5 press"><X size={13} style={{ color: "var(--text-muted)" }} /></button>
          </div>
        )}

        {editingMessage ? (
          <div className="px-3 pt-3 border-t" style={{ borderColor: "var(--hairline)", paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}>
            <p className="font-body text-[10px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--text-muted)" }}>Editing message</p>
            <div className="flex items-center gap-2">
              <input
                autoFocus
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveEditMessage(); } if (e.key === "Escape") { setEditingMessage(null); setEditDraft(""); } }}
                aria-label="Edit message"
                maxLength={2000}
                className="flex-1 rounded-full px-4 py-3 outline-none font-body text-[13px]"
                style={{ background: "var(--surface)", color: "var(--text-primary)" }}
              />
              <button onClick={saveEditMessage} disabled={!editDraft.trim()} className="rounded-full px-4 py-3 font-display text-[12px] font-bold press" style={{ background: editDraft.trim() ? "var(--gradient)" : "var(--surface-2)", color: editDraft.trim() ? "var(--void)" : "var(--text-muted)" }}>Save</button>
              <button onClick={() => { setEditingMessage(null); setEditDraft(""); }} className="rounded-full px-3 py-3 font-body text-[12px] font-semibold press" style={{ color: "var(--text-muted)" }}>Cancel</button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => { e.preventDefault(); send(); }}
            className="flex items-center gap-2 px-3 pt-3 border-t"
            style={{ borderColor: "var(--hairline)", paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
          >
            <input
              value={input}
              onChange={(e) => { setInput(e.target.value); notifyTyping(); }}
              placeholder={requestDeclined ? "Request declined" : `Message @${partner.username}…`}
              disabled={requestDeclined}
              className="flex-1 rounded-full px-4 py-3 outline-none font-body text-[13px]"
              style={{ background: "var(--surface)", color: "var(--text-primary)" }}
            />
            <button
              type="submit"
              disabled={!input.trim() || requestDeclined}
              aria-label="Send message"
              className="icon-button flex-shrink-0"
              style={{ width: 48, height: 48, background: input.trim() ? "var(--gradient)" : "rgba(255,255,255,0.08)", color: "var(--on-accent)", opacity: input.trim() ? 1 : 0.6 }}
            >
              <Send size={18} />
            </button>
          </form>
        )}

        {messageMenu && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setMessageMenu(null)}>
            <div className="rounded-t-3xl p-5" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-1">
                <p className="font-display text-[16px] font-bold" style={{ color: "var(--text-primary)" }}>Message</p>
                <button onClick={() => setMessageMenu(null)} aria-label="Close message actions" className="icon-button"><X size={16} style={{ color: "var(--text-primary)" }} /></button>
              </div>
              <p className="font-body text-[12px] mb-4 line-clamp-2" style={{ color: "var(--text-muted)" }}>“{messageMenu.content}”</p>
              {!messageMenu.deletedAt && (
                <button onClick={() => { setReplyTarget(messageMenu); setMessageMenu(null); }} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                  <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Reply</span>
                  <MessageCircle size={15} style={{ color: "var(--text-muted)" }} />
                </button>
              )}
              <button onClick={() => pinThreadMessage(messageMenu)} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>{thread.pinned?.id === messageMenu.id ? "Unpin message" : "Pin message"}</span>
                <Pin size={15} style={{ color: "var(--text-muted)" }} />
              </button>
              {messageMenu.fromMe && !messageMenu.deletedAt && (
                <button onClick={() => startEditMessage(messageMenu)} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                  <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Edit</span>
                  <Pencil size={15} style={{ color: "var(--text-muted)" }} />
                </button>
              )}
              <button onClick={() => setForwardOpen(true)} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Forward</span>
                <Share2 size={15} style={{ color: "var(--text-muted)" }} />
              </button>
              <button onClick={copyMessage} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Copy text</span>
                <Copy size={15} style={{ color: "var(--text-muted)" }} />
              </button>
              {messageMenu.fromMe && !messageMenu.deletedAt && (
                <button onClick={removeMessage} className="w-full flex items-center justify-between px-4 py-3 rounded-xl press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                  <span className="font-body text-[13px] font-semibold" style={{ color: "var(--danger)" }}>Delete message</span>
                  <Trash2 size={15} style={{ color: "var(--danger)" }} />
                </button>
              )}
            </div>
          </div>
        )}

        {muteOpen && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setMuteOpen(false)}>
            <div className="rounded-t-3xl p-5" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-2">
                <p className="font-display text-[16px] font-bold" style={{ color: "var(--text-primary)" }}>Chat settings</p>
                <button onClick={() => setMuteOpen(false)} aria-label="Close mute options" className="icon-button"><X size={16} style={{ color: "var(--text-primary)" }} /></button>
              </div>
              <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>Messages still arrive in the app. Push and email pause while muted.</p>
              {[[1, "1 hour"], [8, "8 hours"], [24 * 7, "1 week"]].map(([hours, label]) => (
                <button key={hours} onClick={() => muteThread(hours)} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                  <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>{label}</span>
                  <BellOff size={15} style={{ color: "var(--text-muted)" }} />
                </button>
              ))}
              <button onClick={() => muteThread(0)} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-3 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                <span className="font-body text-[13px] font-semibold" style={{ color: "var(--glint-1)" }}>Turn notifications back on</span>
                <Bell size={15} style={{ color: "var(--glint-1)" }} />
              </button>
              <button onClick={() => archiveThread(!thread.archived)} className="w-full flex items-center justify-between px-4 py-3 rounded-xl press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>{thread.archived ? "Restore to chats" : "Archive chat"}</span>
                <Archive size={15} style={{ color: "var(--text-muted)" }} />
              </button>
            </div>
          </div>
        )}

        {forwardOpen && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setForwardOpen(false)}>
            <div className="rounded-t-3xl p-5 max-h-[70%] flex flex-col" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-3">
                <p className="font-display text-[16px] font-bold" style={{ color: "var(--text-primary)" }}>Forward to</p>
                <button onClick={() => setForwardOpen(false)} aria-label="Close forward" className="icon-button"><X size={16} style={{ color: "var(--text-primary)" }} /></button>
              </div>
              <div className="overflow-y-scroll flex-1 min-h-0" style={{ scrollbarWidth: "none" }}>
                {(conversations ?? []).map((c) => (
                  <button key={c.partner.id} onClick={() => forwardToUser(c.partner)} className="w-full flex items-center gap-3 px-1 py-2.5 press" aria-label={`Forward to @${c.partner.username}`}>
                    <div className="w-9 h-9 rounded-full overflow-hidden flex-shrink-0" style={{ background: `linear-gradient(135deg, ${gradientFor(c.partner.id)[0]}, ${gradientFor(c.partner.id)[1]})` }}>
                      {avatarSrc(c.partner.avatarUrl) && <img src={avatarSrc(c.partner.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                    </div>
                    <div className="min-w-0 flex-1 text-left">
                      <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{c.partner.displayName || c.partner.username}</p>
                      <p className="font-body text-[11px] truncate" style={{ color: "var(--text-muted)" }}>@{c.partner.username}</p>
                    </div>
                    <Send size={14} style={{ color: "var(--glint-1)" }} />
                  </button>
                ))}
                {groups.map((g) => (
                  <button key={g.id} onClick={() => forwardToGroup(g)} className="w-full flex items-center gap-3 px-1 py-2.5 press" aria-label={`Forward to ${g.name}`}>
                    <div className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "linear-gradient(135deg, var(--glint-1), var(--glint-2))" }}>
                      <Users size={16} color="var(--void)" />
                    </div>
                    <div className="min-w-0 flex-1 text-left">
                      <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{g.name}</p>
                      <p className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>Group · {g.memberCount ?? "members"}</p>
                    </div>
                    <Send size={14} style={{ color: "var(--glint-1)" }} />
                  </button>
                ))}
                {(conversations ?? []).length === 0 && groups.length === 0 && (
                  <p className="font-body text-[12px] py-8 text-center" style={{ color: "var(--text-muted)" }}>Start a conversation first, then forward messages into it.</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (composeOpen) {
    return (
      <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
        <div className="flex items-center gap-1 px-3 pt-3 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
          <button onClick={() => setComposeOpen(false)} aria-label="Back to messages" className="icon-button"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
          <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>{groupMode ? "New group" : "New message"}</h2>
          <button
            onClick={() => { setGroupMode((v) => !v); setGroupName(""); setSelectedGroupMembers(new Set()); setSendError(null); }}
            className="chip ml-auto !py-1 !text-[12px]"
            style={groupMode ? { color: "var(--glint-1)", borderColor: "var(--glint-1)" } : undefined}
          >
            <Users size={12} /> {groupMode ? "Cancel group" : "New group"}
          </button>
        </div>
        {groupMode && (
          <div className="px-4 pt-3">
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Group name"
              maxLength={60}
              aria-label="Group name"
              className="w-full rounded-full px-3.5 py-2.5 font-body text-[13px] outline-none mb-2"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <div className="flex items-center justify-between gap-2">
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
                {selectedGroupMembers.size} selected · tap people below to add them
              </p>
              <button
                onClick={createGroupChat}
                disabled={!groupName.trim() || selectedGroupMembers.size === 0}
                className="chip !py-1.5 !text-[12px] font-semibold flex-shrink-0"
                style={{
                  background: groupName.trim() && selectedGroupMembers.size > 0 ? "var(--gradient)" : "rgba(255,255,255,0.08)",
                  color: groupName.trim() && selectedGroupMembers.size > 0 ? "var(--void)" : "var(--text-muted)",
                  borderColor: "transparent",
                }}
              >
                Create
              </button>
            </div>
          </div>
        )}
        <div className="px-4 pt-3 pb-2">
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-full" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
            <Search size={15} style={{ color: "var(--text-muted)" }} />
            <input
              autoFocus
              value={composeQuery}
              onChange={(e) => setComposeQuery(e.target.value)}
              placeholder="Search people"
              aria-label="Search people to message"
              className="flex-1 min-w-0 bg-transparent outline-none font-body text-[13px]"
              style={{ color: "var(--text-primary)" }}
            />
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
          {composeResults === null ? (
            <p className="font-body text-[12px] text-center py-8" style={{ color: "var(--text-muted)" }}>Finding people…</p>
          ) : composeResults.length === 0 ? (
            <p className="font-body text-[12px] text-center py-8" style={{ color: "var(--text-muted)" }}>No people found.</p>
          ) : composeResults.map((u) => {
            const selected = groupMode && selectedGroupMembers.has(u.id);
            return (
              <button
                key={u.id}
                onClick={() => (groupMode ? toggleGroupMember(u.id) : openThread(u))}
                className="list-row"
                style={selected ? { background: "var(--accent-soft)" } : undefined}
              >
                <div className="w-11 h-11 rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${gradientFor(u.id)[0]}, ${gradientFor(u.id)[1]})` }}>
                  {avatarSrc(u.avatarUrl) ? <img src={avatarSrc(u.avatarUrl)} alt="" className="w-full h-full object-cover" /> : <User size={17} color="var(--void)" />}
                </div>
                <div className="flex-1 min-w-0 text-left">
                  <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                    {u.displayName || u.username}{u.verifiedAt && <VerifiedBadge size={12} />}
                  </p>
                  <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>@{u.username}{u.isPrivate ? " · private" : ""}</p>
                </div>
                {groupMode
                  ? (selected ? <Check size={18} style={{ color: "var(--glint-1)" }} /> : <Plus size={18} style={{ color: "var(--text-muted)" }} />)
                  : <Send size={16} style={{ color: "var(--glint-1)" }} />}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-1 px-3 pt-3 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Close" className="icon-button"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>Messages</h2>
        <button
          onClick={() => { setComposeQuery(""); setComposeResults(null); setComposeOpen(true); }}
          aria-label="New message"
          className="icon-button ml-auto"
          style={{ width: 44, height: 44, background: "var(--accent-faint)" }}
        >
          <Plus size={20} style={{ color: "var(--glint-1)" }} />
        </button>
      </div>
      <div className="flex items-center justify-center px-3 pb-2.5 border-b" style={{ borderColor: "var(--hairline)" }}>
        <div className="feed-switch" role="group" aria-label="Inbox view">
          {[["chats", "Chats"], ["groups", "Groups"], ["requests", "Requests"], ["calls", "Calls"]].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setInboxMode(id)}
              aria-pressed={inboxMode === id}
              className={`feed-switch__option ${inboxMode === id ? "is-active" : ""}`}
            >
              {label}
              {id === "requests" && requests.length > 0 && <span className="inbox-count">{requests.length}</span>}
            </button>
          ))}
        </div>
      </div>
      <div
        className="flex-1 min-h-0 flex flex-col"
        style={{ touchAction: "pan-y" }}
        onTouchStart={(e) => { inboxSwipeRef.current = e.touches[0]?.clientX ?? null; }}
        onTouchEnd={(e) => {
          const start = inboxSwipeRef.current;
          inboxSwipeRef.current = null;
          if (start == null) return;
          const dx = (e.changedTouches[0]?.clientX ?? start) - start;
          if (Math.abs(dx) < 56) return;
          const modes = ["chats", "groups", "requests", "calls"];
          const at = Math.max(0, modes.indexOf(inboxMode));
          setInboxMode(modes[(at + (dx < 0 ? 1 : -1) + modes.length) % modes.length]);
        }}
      >
        {inboxMode === "chats" ? (
          <div className="flex-1 min-h-0 flex flex-col">
            {archivedView && (
              <div className="flex items-center gap-2 px-3 py-2 border-b" style={{ borderColor: "var(--hairline)" }}>
                <button onClick={() => setArchivedView(false)} aria-label="Back to chats" className="icon-button"><ArrowLeft size={18} style={{ color: "var(--text-primary)" }} /></button>
                <p className="font-display text-[14px] font-bold flex-1" style={{ color: "var(--text-primary)" }}>Archived</p>
                <span className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>{archivedConversations.length}</span>
              </div>
            )}
            {conversationsError && conversations.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 px-8 text-center">
                <AlertTriangle size={26} color="var(--text-muted)" />
                <p className="font-body text-xs mt-3 leading-relaxed" style={{ color: "var(--text-muted)" }}>{conversationsError}</p>
                <button onClick={refreshConversations} className="press font-display text-xs font-bold px-4 py-2 rounded-full mt-4" style={{ background: "var(--gradient)", color: "var(--void)" }}>Try again</button>
              </div>
            ) : conversations === null ? (
              <p className="font-body text-xs text-center px-6 py-10" style={{ color: "var(--text-muted)" }}>Loading…</p>
            ) : shownConversations.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 px-8">
                {archivedView ? <Archive size={28} color="var(--text-muted)" /> : <Send size={28} color="var(--text-muted)" />}
                <p className="font-body text-xs mt-3 text-center leading-relaxed" style={{ color: "var(--text-muted)" }}>
                  {archivedView ? "No archived chats." : "No private messages yet. Tap + to start one. Group chats live in their own tab."}
                </p>
              </div>
            ) : (
              <div className="flex-1 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
                {shownConversations.map((c) => (
                  <button key={c.partner.id} onClick={() => openThread(c.partner)} className="list-row">
                    <div className="relative w-11 h-11 flex-shrink-0">
                      <div className="w-11 h-11 rounded-full overflow-hidden" style={{ background: `linear-gradient(135deg, ${gradientFor(c.partner.id)[0]}, ${gradientFor(c.partner.id)[1]})` }}>
                        {avatarSrc(c.partner.avatarUrl) && <img src={avatarSrc(c.partner.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                      </div>
                      <PresenceDot online={c.partner.online} size={11} className="presence-dot--avatar" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{c.partner.displayName || c.partner.username}</p>
                      <p className="font-body text-[12px] truncate" style={{ color: c.unread > 0 ? "var(--text-primary)" : "var(--text-muted)", fontWeight: c.unread > 0 ? 600 : 400 }}>
                        {c.lastMessage?.requested && c.lastMessage.fromMe ? "Request sent · " : c.lastMessage?.fromMe ? "You: " : ""}{c.lastMessage?.content || ""}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                      <span className="font-display text-[12px] font-semibold" style={{ color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>{c.lastMessage ? timeAgo(c.lastMessage.at) : ""}</span>
                      {c.unread > 0 && <span className="w-2 h-2 rounded-full" style={{ background: "var(--glint-1)" }} />}
                      {c.mutedUntil && new Date(c.mutedUntil).getTime() > Date.now() && <BellOff size={12} style={{ color: "var(--text-muted)" }} />}
                    </div>
                  </button>
                ))}
              </div>
            )}
            {!archivedView && archivedConversations.length > 0 && (
              <button onClick={() => setArchivedView(true)} className="flex items-center gap-2 px-4 py-3 border-t press" style={{ borderColor: "var(--hairline)", color: "var(--text-muted)" }}>
                <Archive size={15} />
                <span className="font-body text-[12px] font-semibold">Archived</span>
                <span className="font-body text-[11px]">· {archivedConversations.length}</span>
              </button>
            )}
          </div>
        ) : inboxMode === "groups" ? (
          groups.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-8">
              <Users size={28} color="var(--text-muted)" />
              <p className="font-body text-xs mt-3 text-center leading-relaxed" style={{ color: "var(--text-muted)" }}>No group chats yet. Tap +, then New group, to start one.</p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
              {groups.map((g) => (
                <button key={g.id} onClick={() => setOpenGroupId(g.id)} className="list-row">
                  <div className="w-11 h-11 rounded-full flex-shrink-0 flex items-center justify-center" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
                    <Users size={19} color="var(--void)" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                      {g.name} <span className="font-normal" style={{ color: "var(--text-muted)" }}>· {g.members?.length ?? 0}</span>
                    </p>
                    <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>
                      {g.lastMessage ? `${g.lastMessage.senderId === currentUser.id ? "You" : `@${g.lastMessage.sender?.username ?? "member"}`}: ${g.lastMessage.content}` : "Group created"}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                    <span className="font-display text-[12px] font-semibold" style={{ color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>{g.lastMessage ? timeAgo(g.lastMessage.createdAt) : ""}</span>
                  </div>
                </button>
              ))}
            </div>
          )
        ) : inboxMode === "requests" ? (
          requestsError && requests.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-8 text-center">
              <AlertTriangle size={26} color="var(--text-muted)" />
              <p className="font-body text-xs mt-3 leading-relaxed" style={{ color: "var(--text-muted)" }}>{requestsError}</p>
              <button onClick={refreshConversations} className="press font-display text-xs font-bold px-4 py-2 rounded-full mt-4" style={{ background: "var(--gradient)", color: "var(--void)" }}>Try again</button>
            </div>
          ) : requests.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-8">
              <Send size={28} color="var(--text-muted)" />
              <p className="font-body text-xs mt-3 text-center leading-relaxed" style={{ color: "var(--text-muted)" }}>No message requests. People you do not follow land here first, so your inbox stays yours.</p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
              {requests.map((r) => {
                const name = r.sender.displayName || r.sender.username;
                return (
                  <div key={r.id} className="request-row">
                    <div className="request-row__main">
                      <div className="relative w-11 h-11 flex-shrink-0">
                        <div className="w-11 h-11 rounded-full overflow-hidden" style={{ background: `linear-gradient(135deg, ${gradientFor(r.sender.id)[0]}, ${gradientFor(r.sender.id)[1]})` }}>
                          {avatarSrc(r.sender.avatarUrl) && <img src={avatarSrc(r.sender.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                        </div>
                        <PresenceDot online={r.sender.online} size={11} className="presence-dot--avatar" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{name}{r.sender.verifiedAt && <VerifiedBadge size={12} />}</p>
                        <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{r.message?.content || "Sent you a message request"}</p>
                        <p className="font-body text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>{timeAgo(r.createdAt)} · {r.count} message{r.count === 1 ? "" : "s"}</p>
                      </div>
                    </div>
                    <div className="request-row__actions">
                      <button onClick={() => setRequestConfirm(r)} disabled={requestBusy === r.id} className="chip chip--solid !py-1 !px-2.5 !text-[11px]">Accept</button>
                      <button onClick={() => declineRequest(r)} disabled={requestBusy === r.id} className="chip !py-1 !px-2.5 !text-[11px]">Delete</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          callsError && !calls ? (
            <div className="flex flex-col items-center justify-center py-16 px-8 text-center">
              <AlertTriangle size={26} color="var(--text-muted)" />
              <p className="font-body text-xs mt-3 leading-relaxed" style={{ color: "var(--text-muted)" }}>{callsError}</p>
              <button onClick={refreshCalls} className="press font-display text-xs font-bold px-4 py-2 rounded-full mt-4" style={{ background: "var(--gradient)", color: "var(--void)" }}>Try again</button>
            </div>
          ) : calls === null ? (
            <p className="font-body text-xs text-center px-6 py-10" style={{ color: "var(--text-muted)" }}>Loading calls…</p>
          ) : calls.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-8">
              <Phone size={28} color="var(--text-muted)" />
              <p className="font-body text-xs mt-3 text-center leading-relaxed" style={{ color: "var(--text-muted)" }}>No calls yet. Open a conversation and use the phone or video button.</p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
              {calls.map((c) => {
                if (c.group) {
                  const typeLabel = c.type === "VIDEO" ? "Video" : "Audio";
                  const duration = formatCallDuration(c.durationSeconds);
                  const statusLabel = c.status === "RINGING" ? "Rang" : c.status === "CANCELLED" ? "Cancelled" : duration || "Completed";
                  const host = c.host?.username ? `@${c.host.username}` : "someone";
                  return (
                    <div key={c.id} className="call-row">
                      <button className="call-row__main" onClick={() => setOpenGroupId(c.group.id)}>
                        <div className="w-11 h-11 rounded-full flex-shrink-0 flex items-center justify-center" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
                          <Users size={19} color="var(--void)" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{c.group.name}</p>
                          <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>
                            Group call · {statusLabel} · {typeLabel} · {timeAgo(c.startedAt)}
                          </p>
                          <p className="font-body text-[11px] truncate" style={{ color: "var(--text-muted)" }}>
                            Started by {host}{c.participantCount ? ` · ${c.participantCount} joined` : ""}
                          </p>
                        </div>
                      </button>
                      <button className="call-row__action" aria-label={`Start group call in ${c.group.name}`} onClick={() => onStartGroupCall?.({ id: c.group.id, name: c.group.name }, c.type === "VIDEO" ? "video" : "audio")}>
                        {c.type === "VIDEO" ? <Video size={17} /> : <Phone size={17} />}
                      </button>
                    </div>
                  );
                }
                const missed = c.missed || (c.direction === "INCOMING" && c.status === "MISSED");
                const DirectionIcon = missed ? PhoneMissed : c.direction === "INCOMING" ? PhoneIncoming : PhoneOutgoing;
                const typeLabel = c.type === "VIDEO" ? "Video" : "Audio";
                const duration = formatCallDuration(c.durationSeconds);
                const statusLabel = missed ? "Missed" : c.status === "REJECTED" ? "Declined" : c.status === "CANCELLED" ? "Cancelled" : c.status === "RINGING" ? "Rang" : duration || (c.status === "ANSWERED" ? "Answered" : "Completed");
                const name = c.partner.displayName || c.partner.username;
                return (
                  <div key={c.id} className="call-row">
                    <button className="call-row__main" onClick={() => openThread(c.partner)}>
                      <div className="relative w-11 h-11 flex-shrink-0">
                        <div className="w-11 h-11 rounded-full overflow-hidden" style={{ background: `linear-gradient(135deg, ${gradientFor(c.partner.id)[0]}, ${gradientFor(c.partner.id)[1]})` }}>
                          {avatarSrc(c.partner.avatarUrl) && <img src={avatarSrc(c.partner.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                        </div>
                        <PresenceDot online={c.partner.online} size={11} className="presence-dot--avatar" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{name}{c.partner.verifiedAt && <VerifiedBadge size={12} />}</p>
                        <p className="font-body text-[12px] truncate flex items-center gap-1" style={{ color: missed ? "var(--danger)" : "var(--text-muted)" }}>
                          <DirectionIcon size={12} /> {statusLabel} · {typeLabel} · {timeAgo(c.startedAt)}
                        </p>
                      </div>
                    </button>
                    <button className="call-row__action" aria-label={`Call ${name} again`} onClick={() => onStartCall?.(c.partner, c.type === "VIDEO" ? "video" : "audio")}>
                      {c.type === "VIDEO" ? <Video size={17} /> : <Phone size={17} />}
                    </button>
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>
      {requestConfirm && (
        <div className="absolute inset-0 z-50 flex items-end" style={{ background: "rgba(0,0,0,0.62)" }} onClick={() => setRequestConfirm(null)}>
          <div className="w-full rounded-t-3xl p-5" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)" }}>Accept message request?</h3>
            <p className="font-body text-[13px] mt-2 leading-relaxed" style={{ color: "var(--text-muted)" }}>
              If you accept, @{requestConfirm.sender.username} can message you and call you. Only accept if you know them.
            </p>
            <div className="flex gap-2 mt-4">
              <button onClick={() => acceptRequest(requestConfirm)} disabled={requestBusy === requestConfirm.id} className="flex-1 rounded-full py-3 font-display text-sm font-bold" style={{ background: "var(--gradient)", color: "var(--void)", opacity: requestBusy === requestConfirm.id ? 0.7 : 1 }}>
                {requestBusy === requestConfirm.id ? "Accepting…" : "Accept request"}
              </button>
              <button onClick={() => setRequestConfirm(null)} className="rounded-full px-4 py-3 font-display text-sm font-bold" style={{ background: "var(--surface-3)", color: "var(--text-primary)" }}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const NOTIFICATION_META = {
  FOLLOWED: { icon: UserPlus, color: "var(--glint-1)", text: (a) => `${a.displayName} started following you` },
  FOLLOW_REQUESTED: { icon: UserPlus, color: "#F2B84B", text: (a) => `${a.displayName} requested to follow you` },
  FOLLOW_ACCEPTED: { icon: Check, color: "var(--glint-1)", text: (a) => `${a.displayName} accepted your follow request` },
  LIKED_PULSE: { icon: Heart, color: "var(--glint-1)", text: (a) => `${a.displayName} liked your pulse` },
  COMMENTED_PULSE: { icon: MessageCircle, color: "var(--glint-2)", text: (a) => `${a.displayName} commented on your pulse` },
  MENTIONED_IN_COMMENT: { icon: AtSign, color: "var(--glint-1)", text: (a) => `${a.displayName} mentioned you in a comment` },
  LIKED_COMMENT: { icon: Heart, color: "var(--glint-1)", text: (a) => `${a.displayName} liked your comment` },
};

const RTC_ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  // Public test TURN relay (Metered Open Relay). Replace with a
  // self-hosted coturn for production-grade reliability. `turns:` on 443 is
  // the most firewall/iOS-friendly variant.
  { urls: "turn:openrelay.metered.ca:80", username: "openrelayproject", credential: "openrelayproject" },
  { urls: "turn:openrelay.metered.ca:443", username: "openrelayproject", credential: "openrelayproject" },
  { urls: "turns:openrelay.metered.ca:443", username: "openrelayproject", credential: "openrelayproject" },
]

function GroupCallSheet({ session, currentUser, onClose }) {
  const { callId, group, type, incoming, fromUser, host } = session;
  const [status, setStatus] = useState(incoming ? "ringing" : "connecting");
  const [error, setError] = useState(null);
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(type === "video");
  const [facing, setFacing] = useState("user");
  const [pinnedId, setPinnedId] = useState(null); // peer id or "local"
  const [handRaised, setHandRaised] = useState(false);
  const [raisedIds, setRaisedIds] = useState([]);
  const [reactionNotice, setReactionNotice] = useState(null);
  const [reactionOpen, setReactionOpen] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [activeSpeaker, setActiveSpeaker] = useState(null);
  const screenStreamRef = useRef(null);
  const reactionTimerRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analysersRef = useRef(new Map());
  const membersRef = useRef({});
  const [members, setMembers] = useState({});
  const [peers, setPeers] = useState({});
  const localVideoRef = useRef(null);
  const localStreamRef = useRef(null);
  const pcsRef = useRef(new Map());
  const pendingIceRef = useRef(new Map());
  const endedRef = useRef(false);
  const endSoundPlayedRef = useRef(false);

  useEffect(() => {
    stopAllCallSounds();
    endSoundPlayedRef.current = false;
    return () => { stopCallLoops(); };
  }, []);

  useEffect(() => {
    if (incoming && status === "ringing") startRingtoneSound();
    else stopRingtoneSound();
    if (!incoming && (status === "connecting" || status === "calling")) startConnectingSound();
    else stopConnectingSound();
  }, [incoming, status]);

  useEffect(() => {
    if (status !== "error" || endSoundPlayedRef.current) return;
    endSoundPlayedRef.current = true;
    playCallEndSound();
  }, [status]);

  useEffect(() => {
    if (!group?.id) return undefined;
    let cancelled = false;
    api.getGroup(group.id)
      .then((data) => {
        if (cancelled) return;
        const map = {};
        for (const m of data.members ?? []) map[m.userId] = m.user;
        setMembers(map);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [group?.id]);

  useEffect(() => { membersRef.current = members; }, [members]);

  function attachAnalyser(id, stream) {
    if (!stream?.getAudioTracks?.().length || analysersRef.current.has(id)) return;
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtor();
      const ctx = audioCtxRef.current;
      ctx.resume?.().catch(() => {});
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      analysersRef.current.set(id, { analyser, data: new Uint8Array(analyser.fftSize) });
    } catch { /* active-speaker highlighting is best-effort */ }
  }

  useEffect(() => {
    if (status !== "active") return undefined;
    const timer = setInterval(() => {
      let best = null;
      let bestLevel = 0.018;
      for (const [id, { analyser, data }] of analysersRef.current) {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const value = (data[i] - 128) / 128;
          sum += value * value;
        }
        const rms = Math.sqrt(sum / data.length);
        if (rms > bestLevel) { bestLevel = rms; best = id; }
      }
      setActiveSpeaker((prev) => (prev === best ? prev : best));
    }, 550);
    return () => clearInterval(timer);
  }, [status]);

  const getMedia = async () => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This device can’t access the camera or microphone");
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: { ideal: true }, noiseSuppression: { ideal: true }, autoGainControl: { ideal: true } },
      video: type === "video" ? { facingMode: facing } : false,
    });
    localStreamRef.current = stream;
    attachAnalyser("local", stream);
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
      localVideoRef.current.play?.().catch(() => {});
    }
    return stream;
  };

  const cleanup = useCallback((notify = true) => {
    if (endedRef.current) return;
    endedRef.current = true;
    if (!endSoundPlayedRef.current) {
      endSoundPlayedRef.current = true;
      playCallEndSound();
    }
    if (notify) dm.signal({ kind: host ? "group-call-end" : "group-call-leave", callId });
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    analysersRef.current.clear();
    try { audioCtxRef.current?.close(); } catch { /* noop */ }
    audioCtxRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    for (const pc of pcsRef.current.values()) { try { pc.close(); } catch { /* noop */ } }
    pcsRef.current.clear();
    onClose?.();
  }, [callId, host, onClose]);

  const createPeer = useCallback((peerId) => {
    const existing = pcsRef.current.get(peerId);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
    pcsRef.current.set(peerId, pc);
    const stream = localStreamRef.current;
    stream?.getTracks().forEach((track) => pc.addTrack(track, stream));
    pc.onicecandidate = (e) => {
      if (e.candidate) dm.signal({ kind: "group-call-ice", callId, to: peerId, candidate: e.candidate });
    };
    pc.ontrack = (e) => {
      const remote = e.streams[0];
      setPeers((prev) => ({ ...prev, [peerId]: { ...(prev[peerId] ?? {}), stream: remote } }));
      attachAnalyser(peerId, remote);
      setStatus("active");
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
        try { pc.close(); } catch { /* noop */ }
        pcsRef.current.delete(peerId);
        setPeers((prev) => {
          const next = { ...prev };
          delete next[peerId];
          return next;
        });
      }
    };
    return pc;
  }, [callId]);

  const offerTo = useCallback(async (peerId) => {
    const pc = createPeer(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    dm.signal({ kind: "group-call-offer", callId, to: peerId, sdp: pc.localDescription });
  }, [createPeer, callId]);

  useEffect(() => {
    if (incoming) return undefined;
    let cancelled = false;
    (async () => {
      try {
        setStatus("connecting");
        await getMedia();
        if (cancelled) return;
        dm.signal({ kind: "group-call-start", groupId: group.id, callId, callType: type });
        setStatus("calling");
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || "Couldn’t start the group call");
          setStatus("error");
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (type === "video" && localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play?.().catch(() => {});
    }
  }, [status, type]);

  useEffect(() => {
    const onRaise = (msg) => {
      if (msg.callId !== callId || !msg.from) return;
      setRaisedIds((prev) => msg.raised ? (prev.includes(msg.from) ? prev : [...prev, msg.from]) : prev.filter((id) => id !== msg.from));
    };
    const onReaction = (msg) => {
      if (msg.callId !== callId || !msg.emoji) return;
      const name = membersRef.current[msg.from]?.username;
      setReactionNotice({ emoji: msg.emoji, name: name ? `@${name}` : "Someone" });
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = setTimeout(() => setReactionNotice(null), 3200);
    };
    const onMuteAll = (msg) => {
      if (msg.callId !== callId || msg.from === currentUser.id) return;
      localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
      setMuted(true);
      toast("The host muted everyone");
    };
    const onStarted = (msg) => {
      if (msg.callId !== callId) return;
      setStatus("calling");
    };
    const onJoined = async (msg) => {
      if (msg.callId !== callId) return;
      if (msg.fromUser) setMembers((prev) => ({ ...prev, [msg.fromUser.id]: msg.fromUser }));
      setStatus("active");
      try { await offerTo(msg.userId); } catch { setError("Couldn’t connect a participant"); }
    };
    const onWelcome = (msg) => {
      if (msg.callId !== callId) return;
      setStatus("active");
    };
    const onOffer = async (msg) => {
      if (msg.callId !== callId) return;
      const pc = createPeer(msg.from);
      try {
        await pc.setRemoteDescription(msg.sdp);
        for (const candidate of pendingIceRef.current.get(msg.from) ?? []) {
          await pc.addIceCandidate(candidate).catch(() => {});
        }
        pendingIceRef.current.delete(msg.from);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        dm.signal({ kind: "group-call-answer", callId, to: msg.from, sdp: pc.localDescription });
        setStatus("active");
      } catch {
        setError("Couldn’t connect a participant");
      }
    };
    const onAnswer = async (msg) => {
      if (msg.callId !== callId) return;
      const pc = pcsRef.current.get(msg.from);
      if (pc) await pc.setRemoteDescription(msg.sdp).catch(() => {});
    };
    const onIce = async (msg) => {
      if (msg.callId !== callId) return;
      const pc = pcsRef.current.get(msg.from);
      if (pc?.remoteDescription) {
        await pc.addIceCandidate(msg.candidate).catch(() => {});
      } else {
        const list = pendingIceRef.current.get(msg.from) ?? [];
        list.push(msg.candidate);
        pendingIceRef.current.set(msg.from, list);
      }
    };
    const onLeft = (msg) => {
      if (msg.callId !== callId) return;
      const pc = pcsRef.current.get(msg.userId);
      if (pc) { try { pc.close(); } catch { /* noop */ } }
      pcsRef.current.delete(msg.userId);
      analysersRef.current.delete(msg.userId);
      setActiveSpeaker((prev) => (prev === msg.userId ? null : prev));
      setPeers((prev) => {
        const next = { ...prev };
        delete next[msg.userId];
        return next;
      });
    };
    const onEnded = (msg) => {
      if (msg.callId !== callId) return;
      endedRef.current = true;
      if (!endSoundPlayedRef.current) {
        endSoundPlayedRef.current = true;
        playCallEndSound();
      }
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      for (const pc of pcsRef.current.values()) { try { pc.close(); } catch { /* noop */ } }
      pcsRef.current.clear();
      onClose?.();
    };
    dm.on("group-call-started", onStarted);
    dm.on("group-call-raise", onRaise);
    dm.on("group-call-reaction", onReaction);
    dm.on("group-call-mute-all", onMuteAll);
    dm.on("group-call-joined", onJoined);
    dm.on("group-call-welcome", onWelcome);
    dm.on("group-call-offer", onOffer);
    dm.on("group-call-answer", onAnswer);
    dm.on("group-call-ice", onIce);
    dm.on("group-call-left", onLeft);
    dm.on("group-call-ended", onEnded);
    return () => {
      dm.off("group-call-started", onStarted);
      dm.off("group-call-raise", onRaise);
      dm.off("group-call-reaction", onReaction);
      dm.off("group-call-mute-all", onMuteAll);
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
      dm.off("group-call-joined", onJoined);
      dm.off("group-call-welcome", onWelcome);
      dm.off("group-call-offer", onOffer);
      dm.off("group-call-answer", onAnswer);
      dm.off("group-call-ice", onIce);
      dm.off("group-call-left", onLeft);
      dm.off("group-call-ended", onEnded);
    };
  }, [callId, currentUser.id, createPeer, offerTo, onClose]);

  const accept = async () => {
    try {
      setStatus("connecting");
      await getMedia();
      dm.signal({ kind: "group-call-accept", callId });
    } catch (err) {
      setError(err?.message || "Couldn’t join the group call");
      setStatus("error");
    }
  };

  const decline = () => {
    dm.signal({ kind: "group-call-decline", callId });
    cleanup(false);
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
  };

  const toggleCamera = () => {
    const next = !cameraOn;
    setCameraOn(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => { t.enabled = next; });
  };

  const stopScreenShare = async () => {
    const cameraTrack = localStreamRef.current?.getVideoTracks?.()[0];
    if (cameraTrack) {
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((item) => item.track?.kind === "video");
        if (sender) await sender.replaceTrack(cameraTrack).catch(() => {});
      }
    }
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current = null;
    setScreenSharing(false);
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play?.().catch(() => {});
    }
  };

  const toggleScreenShare = async () => {
    if (type !== "video") return;
    if (screenStreamRef.current) { await stopScreenShare(); return; }
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Screen sharing isn’t available on this device");
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = display.getVideoTracks()[0];
      if (!track) throw new Error("No screen was shared");
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((item) => item.track?.kind === "video");
        if (sender) await sender.replaceTrack(track).catch(() => {});
      }
      screenStreamRef.current = display;
      setScreenSharing(true);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = display;
        localVideoRef.current.play?.().catch(() => {});
      }
      track.addEventListener("ended", () => { void stopScreenShare(); }, { once: true });
    } catch (err) {
      toast(err?.message || "Couldn’t share your screen", { tone: "error" });
    }
  };

  const toggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    dm.signal({ kind: "group-call-raise", callId, raised: next });
  };

  const sendReaction = (emoji) => {
    setReactionOpen(false);
    dm.signal({ kind: "group-call-reaction", callId, emoji });
    const name = currentUser?.username ? `@${currentUser.username}` : "You";
    setReactionNotice({ emoji, name });
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = setTimeout(() => setReactionNotice(null), 3200);
  };

  const muteAll = () => {
    if (!host) return;
    dm.signal({ kind: "group-call-mute-all", callId });
    toast("Everyone else was muted");
  };

  const flipCamera = async () => {
    if (type !== "video" || !localStreamRef.current) return;
    if (screenStreamRef.current) await stopScreenShare();
    const next = facing === "user" ? "environment" : "user";
    try {
      const video = await navigator.mediaDevices.getUserMedia({ video: { facingMode: next }, audio: false });
      const newTrack = video.getVideoTracks()[0];
      const old = localStreamRef.current;
      const oldTrack = old.getVideoTracks()[0];
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((item) => item.track === oldTrack)
          ?? pc.getSenders().find((item) => item.track?.kind === "video");
        if (sender) await sender.replaceTrack(newTrack).catch(() => {});
      }
      newTrack.enabled = cameraOn;
      const combined = new MediaStream([newTrack, ...(old.getAudioTracks() ?? [])]);
      localStreamRef.current = combined;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = combined;
        localVideoRef.current.play?.().catch(() => {});
      }
      oldTrack?.stop();
      setFacing(next);
    } catch {
      toast("Couldn’t switch cameras", { tone: "error" });
    }
  };

  if (incoming && status === "ringing") {
    return (
      <div className="absolute inset-0 z-[75] flex flex-col items-center justify-center px-6" style={{ background: "#050807" }}>
        <div className="w-20 h-20 rounded-full overflow-hidden mb-4" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
          {avatarSrc(fromUser?.avatarUrl) && <img src={avatarSrc(fromUser.avatarUrl)} alt="" className="w-full h-full object-cover" />}
        </div>
        <p className="font-display text-[22px] font-bold text-center" style={{ color: "var(--text-primary)" }}>{group?.name || "Group call"}</p>
        <p className="font-body text-[13px] mt-1 text-center" style={{ color: "var(--text-muted)" }}>
          @{fromUser?.username || "someone"} is starting a {type === "video" ? "video" : "voice"} group call
        </p>
        <div className="flex gap-3 mt-7 w-full max-w-[280px]">
          <button onClick={decline} className="flex-1 rounded-full py-3 font-display text-sm font-bold" style={{ background: "var(--surface-3)", color: "var(--text-primary)" }}>Decline</button>
          <button onClick={accept} className="flex-1 rounded-full py-3 font-display text-sm font-bold" style={{ background: "var(--gradient)", color: "var(--void)" }}>Join</button>
        </div>
      </div>
    );
  }

  const peerEntries = Object.entries(peers);
  const tiles = [
    { key: "local", info: { username: currentUser?.username, displayName: "You", avatarUrl: currentUser?.avatarUrl }, local: true },
    ...peerEntries.map(([peerId, peer]) => ({ key: peerId, info: members[peerId], stream: peer.stream, local: false })),
  ];
  const pinnedTile = pinnedId ? tiles.find((tile) => tile.key === pinnedId) : null;
  const renderTile = (tile) => {
    const isPinned = pinnedId === tile.key;
    const hand = tile.local ? handRaised : raisedIds.includes(tile.key);
    const speaking = activeSpeaker === tile.key;
    return (
      <div
        key={tile.key}
        role="button"
        tabIndex={0}
        aria-label={isPinned ? `Unpin ${tile.local ? "your video" : `@${tile.info?.username || "participant"}`}` : `Pin ${tile.local ? "your video" : `@${tile.info?.username || "participant"}`}`}
        aria-pressed={isPinned}
        onClick={() => setPinnedId((prev) => (prev === tile.key ? null : tile.key))}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setPinnedId((prev) => (prev === tile.key ? null : tile.key)); }}
        className="relative rounded-2xl overflow-hidden flex items-center justify-center press"
        style={{ background: "var(--surface)", border: isPinned ? "2px solid var(--glint-1)" : speaking ? "2px solid rgba(194,242,119,0.9)" : "1px solid transparent", boxShadow: speaking ? "inset 0 0 0 1px rgba(194,242,119,0.4), 0 0 18px rgba(194,242,119,0.2)" : "none", minHeight: 0, height: "100%" }}
      >
        {type === "video" ? (
          tile.local ? (
            <video ref={localVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
          ) : tile.stream ? (
            <video
              autoPlay
              playsInline
              className="w-full h-full object-cover"
              ref={(el) => { if (el && tile.stream) el.srcObject = tile.stream; }}
            />
          ) : (
            <div className="w-16 h-16 rounded-full overflow-hidden flex items-center justify-center" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}>
              {avatarSrc(tile.info?.avatarUrl) ? <img src={avatarSrc(tile.info.avatarUrl)} alt="" className="w-full h-full object-cover" /> : <User size={26} />}
            </div>
          )
        ) : (
          <div className="w-16 h-16 rounded-full overflow-hidden flex items-center justify-center" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}>
            {avatarSrc(tile.info?.avatarUrl) ? <img src={avatarSrc(tile.info.avatarUrl)} alt="" className="w-full h-full object-cover" /> : <User size={26} />}
          </div>
        )}
        <span className="absolute left-2 bottom-2 px-2 py-0.5 rounded-full font-body text-[10px] font-semibold max-w-[80%] truncate" style={{ background: "rgba(0,0,0,0.55)", color: "#fff" }}>
          {tile.local ? "You" : tile.info?.displayName || tile.info?.username || "Participant"}
        </span>
        {hand && (
          <span className="absolute right-2 bottom-2 w-7 h-7 rounded-full flex items-center justify-center text-[14px]" style={{ background: "rgba(0,0,0,0.62)" }} aria-label={tile.local ? "You raised a hand" : `@${tile.info?.username || "participant"} raised a hand`}>✋</span>
        )}
        {isPinned && (
          <span className="absolute left-2 top-2 w-5 h-5 rounded-full flex items-center justify-center" style={{ background: "var(--glint-1)", color: "var(--void)" }}>
            <Pin size={11} />
          </span>
        )}
        {speaking && (
          <span className="absolute right-2 top-2 px-1.5 py-0.5 rounded-full font-body text-[9px] font-bold" style={{ background: "rgba(5,8,7,0.72)", color: "var(--glint-1)" }}>Speaking</span>
        )}
      </div>
    );
  };

  return (
    <div className="absolute inset-0 z-[75] flex flex-col" style={{ background: "#050807" }}>
      <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <div className="min-w-0 flex-1">
          <p className="font-display text-[17px] font-bold truncate" style={{ color: "var(--text-primary)" }}>{group?.name || "Group call"}</p>
          <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
            {peerEntries.length + 1} in call{status === "calling" ? " · waiting for others" : ""}
          </p>
        </div>
        {host && peerEntries.length > 0 && (
          <button onClick={muteAll} aria-label="Mute everyone else" className="rounded-full px-2.5 py-1 font-body text-[10px] font-semibold press" style={{ background: "var(--surface-3)", color: "var(--text-primary)" }}>
            Mute all
          </button>
        )}
        <span className="font-body text-[11px] font-semibold px-2 py-1 rounded-full" style={{ background: "var(--accent-soft)", color: "var(--glint-1)" }}>
          {type === "video" ? "Video" : "Voice"}
        </span>
      </div>

      {reactionNotice && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-3 py-2 rounded-full" style={{ background: "rgba(5,8,7,0.84)", border: "1px solid var(--hairline)" }} aria-label={`${reactionNotice.name} reacted ${reactionNotice.emoji}`}>
          <span className="text-[20px] leading-none">{reactionNotice.emoji}</span>
          <span className="font-body text-[11px] font-semibold" style={{ color: "var(--text-primary)" }}>{reactionNotice.name}</span>
        </div>
      )}

      <div className="flex-1 min-h-0 p-1.5 flex flex-col gap-1.5">
        {pinnedTile ? (
          <>
            <div className="flex-1 min-h-0">{renderTile(pinnedTile)}</div>
            <div className="h-24 flex gap-1.5 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
              {tiles.filter((tile) => tile.key !== pinnedTile.key).map((tile) => (
                <div key={tile.key} className="w-24 flex-shrink-0" style={{ height: "100%" }}>{renderTile(tile)}</div>
              ))}
            </div>
          </>
        ) : (
          <div className="flex-1 min-h-0 grid gap-1.5" style={{ gridTemplateColumns: tiles.length > 1 ? "repeat(2, minmax(0, 1fr))" : "1fr" }}>
            {tiles.map((tile) => renderTile(tile))}
          </div>
        )}
      </div>

      {(status === "connecting" || status === "error") && (
        <div className="px-4 py-2 text-center">
          <p className="font-body text-[12px]" style={{ color: status === "error" ? "var(--danger)" : "var(--text-muted)" }}>
            {error || "Connecting…"}
          </p>
        </div>
      )}

      <div className="flex flex-col items-center px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+14px)]">
        {reactionOpen && (
          <div className="flex items-center justify-center gap-1.5 mb-2">
            {["👍", "❤️", "😂", "👏", "🔥"].map((emoji) => (
              <button key={emoji} onClick={() => sendReaction(emoji)} aria-label={`React ${emoji}`} className="w-10 h-10 rounded-full flex items-center justify-center text-[20px] press" style={{ background: "var(--surface-3)" }}>
                {emoji}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center justify-center gap-1.5">
          <button onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} className="icon-button" style={{ width: 44, height: 44, background: muted ? "var(--danger)" : "var(--surface-3)", color: muted ? "#fff" : "var(--text-primary)" }}>
            {muted ? <MicOff size={19} /> : <Mic size={19} />}
          </button>
          {type === "video" && (
            <button onClick={toggleCamera} aria-label={cameraOn ? "Turn camera off" : "Turn camera on"} className="icon-button" style={{ width: 44, height: 44, background: cameraOn ? "var(--surface-3)" : "var(--danger)", color: cameraOn ? "var(--text-primary)" : "#fff" }}>
              {cameraOn ? <Video size={19} /> : <VideoOff size={19} />}
            </button>
          )}
          {type === "video" && (
            <button onClick={flipCamera} aria-label="Flip group camera" className="icon-button" style={{ width: 44, height: 44, background: "var(--surface-3)", color: "var(--text-primary)" }}>
              <SwitchCamera size={19} />
            </button>
          )}
          {type === "video" && Boolean(navigator.mediaDevices?.getDisplayMedia) && (
            <button onClick={toggleScreenShare} aria-label={screenSharing ? "Stop sharing screen" : "Share screen"} className="icon-button" style={{ width: 44, height: 44, background: screenSharing ? "var(--glint-1)" : "var(--surface-3)", color: screenSharing ? "var(--void)" : "var(--text-primary)" }}>
              <MonitorSmartphone size={19} />
            </button>
          )}
          <button onClick={toggleHand} aria-label={handRaised ? "Lower hand" : "Raise hand"} className="icon-button" style={{ width: 44, height: 44, background: handRaised ? "var(--glint-1)" : "var(--surface-3)", color: handRaised ? "var(--void)" : "var(--text-primary)" }}>
            <Hand size={19} />
          </button>
          <button onClick={() => setReactionOpen((open) => !open)} aria-label="Send a reaction" className="icon-button" style={{ width: 44, height: 44, background: reactionOpen ? "var(--accent-soft)" : "var(--surface-3)", color: reactionOpen ? "var(--glint-1)" : "var(--text-primary)" }}>
            <Smile size={19} />
          </button>
          <button onClick={() => cleanup(true)} aria-label="Leave group call" className="icon-button" style={{ width: 54, height: 54, background: "var(--danger)", color: "#fff" }}>
            <PhoneOff size={21} />
          </button>
        </div>
      </div>
    </div>
  );
}

// 1:1 audio/video calling over the DM WebSocket (WebRTC signalling only).
// The server is a relay; media is peer-to-peer with a public STUN server.
// For production-grade NAT traversal a TURN server is still needed.
const MAX_LIVE_GUESTS = 3;

function LiveHub({ onClose, currentUser, initialRoom, initialTitle, initialVoiceOnly, cohostRequest, onScheduleLive }) {
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("now");
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [mode, setMode] = useState("list"); // list | host | watch
  const [title, setTitle] = useState(initialTitle ?? "");
  const [voiceOnly, setVoiceOnly] = useState(Boolean(initialVoiceOnly));
  const [room, setRoom] = useState(null);
  const [status, setStatus] = useState("idle"); // idle | connecting | live | ended | error
  const [chat, setChat] = useState([]);
  const [chatDraft, setChatDraft] = useState("");
  const [chatOpen, setChatOpen] = useState(true);
  const chatActivityRef = useRef(Date.now());
  const [viewerCount, setViewerCount] = useState(0);
  const [mutedByHost, setMutedByHost] = useState(false);
  const [moderating, setModerating] = useState(null);
  const [mutedUsers, setMutedUsers] = useState(() => new Set());
  const [muted, setMuted] = useState(false);
  const [guests, setGuests] = useState([]); // host side: everyone publishing in
  const [guestRequests, setGuestRequests] = useState([]); // host side: viewers asking to join
  const [joinRequested, setJoinRequested] = useState(false); // viewer side
  const [guestStreams, setGuestStreams] = useState({}); // host side: id -> MediaStream
  const [hostRemoteStream, setHostRemoteStream] = useState(null);
  const [cohostPickerOpen, setCohostPickerOpen] = useState(false);
  const [cohostTargets, setCohostTargets] = useState([]);
  const [cohostLoading, setCohostLoading] = useState(false);
  const [invitedIds, setInvitedIds] = useState(() => new Set());
  const [liveLayout, setLiveLayout] = useState("auto"); // auto | grid | host | pin
  const [pinnedGuestId, setPinnedGuestId] = useState(null);
  const [liveToolsOpen, setLiveToolsOpen] = useState(false);
  const [slowSeconds, setSlowSeconds] = useState(0);
  const [slowWait, setSlowWait] = useState(0);
  const [pinnedMessage, setPinnedMessage] = useState(null);
  const [recap, setRecap] = useState(null);
  const [cameraOn, setCameraOn] = useState(true);
  const [facing, setFacing] = useState("user");
  const [dual, setDual] = useState(false);
  const dualRef = useRef(null);
  const [mediaEpoch, setMediaEpoch] = useState(0);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const localStreamRef = useRef(null);
  const pcsRef = useRef(new Map());
  const pendingIceRef = useRef(new Map());
  const liveIdRef = useRef(null);
  const roleRef = useRef(null); // host | viewer
  const autoStartedRef = useRef(false);
  const hostOfferRef = useRef(null);
  const hiddenAtRef = useRef(0);
  const chatEndRef = useRef(null);
  const guestIdsRef = useRef(new Set());
  const guestPcsRef = useRef(new Map());
  const guestStreamsRef = useRef(new Map());
  const guestSelfPcRef = useRef(null);
  const compositeRef = useRef(null);
  const layoutRef = useRef("auto");
  const pinnedGuestRef = useRef(null);
  const liveStartedAtRef = useRef(0);
  const hostRemoteVideoRef = useRef(null);
  const cohostRequestHandledRef = useRef(false);
  const viewerWelcomeRef = useRef(false);

  useEffect(() => { layoutRef.current = liveLayout; }, [liveLayout]);
  useEffect(() => { pinnedGuestRef.current = pinnedGuestId; }, [pinnedGuestId]);
  useEffect(() => {
    if (guestIdsRef.current.size) buildComposite();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveLayout, pinnedGuestId]);

  useEffect(() => {
    if (slowWait <= 0) return undefined;
    const timer = setInterval(() => setSlowWait((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [slowWait]);

  const loadRooms = useCallback(() => {
    setLoading(true);
    api.getLiveRooms()
      .then((rows) => setRooms(rows))
      .catch((err) => setError(err.message || "Couldn’t load live rooms"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadRooms(); }, [loadRooms]);
  useEffect(() => {
    if (tab !== "past") return undefined;
    let cancelled = false;
    setHistoryLoading(true);
    api.getMyLiveHistory()
      .then((rows) => { if (!cancelled) setHistory(rows); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setHistoryLoading(false); });
    return () => { cancelled = true; };
  }, [tab]);
  useEffect(() => { chatEndRef.current?.scrollIntoView({ block: "end" }); }, [chat]);
  // Keep the live view clear. Chat opens on arrival, then folds into a slim
  // pill once it has been quiet for a while or while the person is not typing.
  useEffect(() => {
    if (mode === "list" || !chatOpen) return undefined;
    const timer = setInterval(() => {
      if (chatDraft.trim()) return;
      if (Date.now() - chatActivityRef.current > 9000) setChatOpen(false);
    }, 2000);
    return () => clearInterval(timer);
  }, [mode, chatOpen, chatDraft]);
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play?.().catch(() => {});
    }
  }, [mode, status]);

  const awaitlessStopDual = (sources) => {
    try { cancelAnimationFrame(sources.raf); } catch { /* noop */ }
    sources.primary?.getTracks().forEach((track) => track.stop());
    sources.secondary?.getTracks().forEach((track) => track.stop());
    sources.composed?.getVideoTracks().forEach((track) => track.stop());
  };

  // Host-side compositing. A co-host publishes one stream to the host; the
  // host draws both cameras into one canvas and mixes both microphones, then
  // swaps that single stream into every viewer connection. Viewers never need
  // a second peer, and a phone only uploads one stream per participant.
  function stopComposite() {
    const comp = compositeRef.current;
    if (!comp) return;
    compositeRef.current = null;
    try { cancelAnimationFrame(comp.raf); } catch { /* noop */ }
    try { comp.audioCtx?.close(); } catch { /* noop */ }
    for (const video of [comp.hostVideo, comp.guestVideo]) {
      if (!video) continue;
      video.srcObject = null;
      try { video.remove(); } catch { /* noop */ }
    }
  }

  async function applyOutboundStream(stream) {
    const skip = guestIdsRef.current;
    const video = stream?.getVideoTracks?.()[0] ?? null;
    const audio = stream?.getAudioTracks?.()[0] ?? null;
    for (const [id, pc] of [...pcsRef.current.entries()]) {
      if (skip.has(id)) continue;
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === "video" && video) await sender.replaceTrack(video).catch(() => {});
        else if (sender.track?.kind === "audio" && audio) await sender.replaceTrack(audio).catch(() => {});
      }
    }
  }

  // Host-side compositing. Guests publish one stream each to the host; the
  // host draws every camera into one canvas and mixes every microphone, then
  // fans that single stream out to viewers. With one guest it is a PiP; with
  // two or three it becomes a 2x2 grid.
  function buildComposite() {
    const hostMedia = localStreamRef.current;
    if (!hostMedia) return;
    const guestEntries = [...guestStreamsRef.current.entries()].slice(0, MAX_LIVE_GUESTS);
    stopComposite();
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 1280;
    const ctx = canvas.getContext("2d");
    const makeVideo = (media) => {
      const video = document.createElement("video");
      video.srcObject = media;
      video.muted = true;
      video.autoplay = true;
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.style.cssText = "position:fixed;left:-4px;top:-4px;width:2px;height:2px;opacity:0;pointer-events:none";
      document.body.appendChild(video);
      const kick = () => { video.play?.().catch(() => {}); };
      video.addEventListener("loadedmetadata", kick, { once: true });
      video.addEventListener("canplay", kick, { once: true });
      kick();
      return video;
    };
    const hostVideo = makeVideo(hostMedia);
    const guestVideos = guestEntries.map(([, media]) => makeVideo(media));
    const composed = canvas.captureStream(24);

    let audioCtx = null;
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioCtor();
      audioCtx.resume?.().catch(() => {});
      const dest = audioCtx.createMediaStreamDestination();
      for (const source of [hostMedia, ...guestEntries.map(([, media]) => media)]) {
        const tracks = source.getAudioTracks?.() ?? [];
        if (!tracks.length) continue;
        const node = audioCtx.createMediaStreamSource(new MediaStream(tracks));
        const gain = audioCtx.createGain();
        gain.gain.value = 1;
        node.connect(gain).connect(dest);
      }
      dest.stream.getAudioTracks().forEach((track) => composed.addTrack(track));
    } catch { /* video-only if WebAudio is unavailable */ }

    const drawCover = (video, x, y, w, h) => {
      if (!video.videoWidth || !video.videoHeight) return;
      const scale = Math.max(w / video.videoWidth, h / video.videoHeight);
      const dw = video.videoWidth * scale;
      const dh = video.videoHeight * scale;
      ctx.drawImage(video, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    };
    let raf = 0;
    const drawPip = (video, index, total) => {
      const pw = Math.round(canvas.width * (total > 1 ? 0.26 : 0.32));
      const ph = Math.round(pw * 1.3);
      const px = canvas.width - pw - 16;
      const py = 16 + index * (ph + 12);
      ctx.save();
      ctx.fillStyle = "#050807";
      ctx.fillRect(px - 4, py - 4, pw + 8, ph + 8);
      ctx.beginPath();
      ctx.rect(px, py, pw, ph);
      ctx.clip();
      drawCover(video, px, py, pw, ph);
      ctx.restore();
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 3;
      ctx.strokeRect(px, py, pw, ph);
    };
    const drawGrid = (cells) => {
      const cols = cells.length <= 2 ? cells.length : 2;
      const rows = Math.ceil(cells.length / cols);
      const cw = canvas.width / cols;
      const ch = canvas.height / rows;
      cells.forEach((video, index) => {
        const x = (index % cols) * cw;
        const y = Math.floor(index / cols) * ch;
        ctx.save();
        ctx.beginPath();
        ctx.rect(x + 3, y + 3, cw - 6, ch - 6);
        ctx.clip();
        drawCover(video, x + 3, y + 3, cw - 6, ch - 6);
        ctx.restore();
        ctx.strokeStyle = "rgba(255,255,255,0.85)";
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 3, y + 3, cw - 6, ch - 6);
      });
    };
    const draw = () => {
      ctx.fillStyle = "#050807";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const layout = layoutRef.current;
      const pinnedId = pinnedGuestRef.current;
      const pinnedIndex = pinnedId ? guestEntries.findIndex(([id]) => id === pinnedId) : -1;
      if (layout === "pin" && pinnedIndex >= 0) {
        drawCover(guestVideos[pinnedIndex], 0, 0, canvas.width, canvas.height);
        const others = [hostVideo, ...guestVideos.filter((_, index) => index !== pinnedIndex)];
        others.forEach((video, index) => drawPip(video, index, others.length));
      } else if (layout === "grid" && guestVideos.length > 0) {
        drawGrid([hostVideo, ...guestVideos].slice(0, 4));
      } else if (layout === "host" && guestVideos.length > 0) {
        drawCover(hostVideo, 0, 0, canvas.width, canvas.height);
        guestVideos.forEach((video, index) => drawPip(video, index, guestVideos.length));
      } else if (guestVideos.length === 0) {
        drawCover(hostVideo, 0, 0, canvas.width, canvas.height);
      } else if (guestVideos.length === 1) {
        drawCover(hostVideo, 0, 0, canvas.width, canvas.height);
        drawPip(guestVideos[0], 0, 1);
      } else {
        drawGrid([hostVideo, ...guestVideos].slice(0, 4));
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    compositeRef.current = { composed, raf, audioCtx, videos: [hostVideo, ...guestVideos] };
    applyOutboundStream(composed);
  }

  async function syncOutbound() {
    // Each guest keeps a private peer back to the host so they can see and
    // hear the host. That peer carries the raw host stream, never the mixed
    // composite (which would echo every guest back to themselves).
    const local = localStreamRef.current;
    if (local) {
      const video = local.getVideoTracks()[0];
      const audio = local.getAudioTracks()[0];
      for (const pc of guestPcsRef.current.values()) {
        for (const sender of pc.getSenders()) {
          if (sender.track?.kind === "video" && video) await sender.replaceTrack(video).catch(() => {});
          else if (sender.track?.kind === "audio" && audio) await sender.replaceTrack(audio).catch(() => {});
        }
      }
    }
    if (guestIdsRef.current.size && guestStreamsRef.current.size) {
      buildComposite();
      return;
    }
    if (local) await applyOutboundStream(local);
  }

  const teardown = useCallback((notify = true) => {
    const dualSources = dualRef.current;
    if (dualSources) {
      awaitlessStopDual(dualSources);
      dualRef.current = null;
      setDual(false);
    }
    stopComposite();
    const liveId = liveIdRef.current;
    if (notify && liveId) {
      dm.signal({ kind: roleRef.current === "host" ? "live-end" : roleRef.current === "cohost" ? "live-cohost-leave" : "live-leave", liveId });
    }
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    for (const pc of pcsRef.current.values()) { try { pc.close(); } catch { /* noop */ } }
    pcsRef.current.clear();
    pendingIceRef.current.clear();
    guestPcsRef.current.clear();
    guestSelfPcRef.current = null;
    guestIdsRef.current.clear();
    guestStreamsRef.current.clear();
    viewerWelcomeRef.current = false;
    setGuests([]);
    setGuestRequests([]);
    setJoinRequested(false);
    setGuestStreams({});
    setInvitedIds(new Set());
    setLiveLayout("auto");
    setPinnedGuestId(null);
    setSlowSeconds(0);
    setSlowWait(0);
    setPinnedMessage(null);
    setLiveToolsOpen(false);
    setHostRemoteStream(null);
    liveIdRef.current = null;
    roleRef.current = null;
  }, []);

  useEffect(() => () => teardown(true), [teardown]);

  // Signalling listeners. The server is a dumb relay; media is a host→viewer
  // star, so only the host creates offers and only viewers answer.
  useEffect(() => {
    const owns = (m) => m && m.liveId === liveIdRef.current;

    const createHostPeer = (viewerId) => {
      const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
      pcsRef.current.set(viewerId, pc);
      // If guests are already composited, hand the viewer the composite from
      // the start instead of the raw host camera.
      const stream = guestIdsRef.current.size && compositeRef.current?.composed
        ? compositeRef.current.composed
        : localStreamRef.current;
      stream?.getTracks().forEach((track) => pc.addTrack(track, stream));
      pc.onicecandidate = (e) => {
        if (e.candidate) dm.signal({ kind: "live-ice", liveId: liveIdRef.current, to: viewerId, candidate: e.candidate });
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          try { pc.close(); } catch { /* noop */ }
          pcsRef.current.delete(viewerId);
        }
      };
      return pc;
    };

    const createViewerPeer = (hostId) => {
      const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
      pcsRef.current.set(hostId, pc);
      pc.onicecandidate = (e) => {
        if (e.candidate) dm.signal({ kind: "live-ice", liveId: liveIdRef.current, to: hostId, candidate: e.candidate });
      };
      pc.ontrack = (e) => {
        const remote = e.streams[0];
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = remote;
          remoteVideoRef.current.play?.().catch(() => {});
        }
        setStatus("live");
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") setError("Connection lost. Try joining again.");
      };
      return pc;
    };

    const onStarted = (m) => { if (owns(m)) setStatus("live"); };

    const onWelcome = (m) => {
      if (!owns(m)) return;
      viewerWelcomeRef.current = true;
      setChat(m.chat ?? []);
      setViewerCount(m.viewerCount ?? 0);
      setSlowSeconds(m.slowSeconds ?? 0);
      setPinnedMessage(m.pinned ?? null);
      setRoom((prev) => ({ ...(prev ?? {}), id: m.liveId, title: m.title, host: m.host ?? prev?.host, voiceOnly: Boolean(m.voiceOnly ?? prev?.voiceOnly) }));
    };

    const offerHostToViewer = async (viewerId) => {
      const pc = createHostPeer(viewerId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      dm.signal({ kind: "live-offer", liveId: liveIdRef.current, to: viewerId, sdp: pc.localDescription });
    };
    hostOfferRef.current = offerHostToViewer;

    const onViewerJoined = async (m) => {
      if (!owns(m) || roleRef.current !== "host") return;
      setViewerCount(m.viewerCount ?? 0);
      try {
        await offerHostToViewer(m.viewer.id);
      } catch {
        setError("Couldn’t connect a viewer");
      }
    };

    const onViewerLeft = (m) => { if (owns(m)) setViewerCount(m.viewerCount ?? 0); };
    const onCount = (m) => { if (owns(m)) setViewerCount(m.viewerCount ?? 0); };

    const onOffer = async (m) => {
      if (!owns(m)) return;
      if (roleRef.current === "viewer") {
        try {
          const existing = pcsRef.current.get(m.from);
          if (existing) {
            try { existing.close(); } catch { /* noop */ }
            pcsRef.current.delete(m.from);
          }
          const pc = createViewerPeer(m.from);
          await pc.setRemoteDescription(m.sdp);
          for (const candidate of pendingIceRef.current.get(m.from) ?? []) {
            await pc.addIceCandidate(candidate).catch(() => {});
          }
          pendingIceRef.current.delete(m.from);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          dm.signal({ kind: "live-answer", liveId: liveIdRef.current, to: m.from, sdp: pc.localDescription });
        } catch {
          setError("Couldn’t connect to the live");
        }
        return;
      }
      // Each guest publishes into the host. The host answers with its own
      // camera and mic so the guest can see and hear the host too.
      if (roleRef.current === "host" && guestIdsRef.current.has(m.from)) {
        try {
          const existing = guestPcsRef.current.get(m.from);
          if (existing) { try { existing.close(); } catch { /* noop */ } }
          const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
          guestPcsRef.current.set(m.from, pc);
          pcsRef.current.set(m.from, pc);
          pc.onicecandidate = (e) => {
            if (e.candidate) dm.signal({ kind: "live-ice", liveId: liveIdRef.current, to: m.from, candidate: e.candidate });
          };
          pc.ontrack = (e) => {
            const remote = e.streams[0] ?? new MediaStream([e.track]);
            guestStreamsRef.current.set(m.from, remote);
            setGuestStreams((prev) => ({ ...prev, [m.from]: remote }));
            buildComposite();
          };
          pc.onconnectionstatechange = () => {
            if (pc.connectionState === "failed") toast("A guest connection dropped", { tone: "error" });
          };
          const stream = localStreamRef.current;
          stream?.getTracks().forEach((track) => pc.addTrack(track, stream));
          await pc.setRemoteDescription(m.sdp);
          for (const candidate of pendingIceRef.current.get(m.from) ?? []) {
            await pc.addIceCandidate(candidate).catch(() => {});
          }
          pendingIceRef.current.delete(m.from);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          dm.signal({ kind: "live-answer", liveId: liveIdRef.current, to: m.from, sdp: pc.localDescription });
        } catch {
          toast("Couldn’t connect a guest", { tone: "error" });
        }
      }
    };

    const onAnswer = async (m) => {
      if (!owns(m)) return;
      const pc = pcsRef.current.get(m.from);
      if (!pc) return;
      if (roleRef.current === "host" || roleRef.current === "cohost") {
        await pc.setRemoteDescription(m.sdp).catch(() => {});
      }
    };

    const onIce = async (m) => {
      if (!owns(m)) return;
      const pc = pcsRef.current.get(m.from);
      if (pc?.remoteDescription) {
        await pc.addIceCandidate(m.candidate).catch(() => {});
      } else {
        const list = pendingIceRef.current.get(m.from) ?? [];
        list.push(m.candidate);
        pendingIceRef.current.set(m.from, list);
      }
    };

    const onChat = (m) => {
      if (!owns(m) || !m.message) return;
      chatActivityRef.current = Date.now();
      setChatOpen(true);
      setChat((prev) => [...prev, m.message].slice(-200));
    };

    const onEnded = (m) => {
      if (!owns(m)) return;
      if (roleRef.current === "host") {
        setRecap({
          peakViewers: m.peakViewers ?? 0,
          totalJoins: m.totalJoins ?? 0,
          startedAt: m.startedAt ?? liveStartedAtRef.current,
          chatCount: m.chatCount ?? 0,
          guestCount: m.guestCount ?? 0,
        });
      }
      setStatus("ended");
      teardown(false);
      loadRooms();
    };

    const onLiveError = (m) => {
      if (m.liveId && !owns(m)) return;
      setError(m.message || "Live error");
      setStatus("error");
    };

    const onMuted = (m) => {
      if (!owns(m) || roleRef.current !== "viewer") return;
      setMutedByHost(true);
      toast("You’re muted in this live");
    };
    const onUnmuted = (m) => {
      if (!owns(m) || roleRef.current !== "viewer") return;
      setMutedByHost(false);
      toast("You can chat again");
    };
    const onKicked = (m) => {
      if (!owns(m)) return;
      teardown(false);
      setStatus("error");
      setError("You were removed from this live");
    };
    const onModeration = (m) => {
      if (!owns(m) || roleRef.current !== "host") return;
      setMutedUsers((prev) => {
        const next = new Set(prev);
        if (m.action === "muted") next.add(m.userId);
        else if (m.action === "unmuted") next.delete(m.userId);
        return next;
      });
    };

    const onSlowMode = (m) => {
      if (!owns(m)) return;
      setSlowSeconds(m.seconds ?? 0);
    };
    const onPinned = (m) => {
      if (!owns(m)) return;
      setPinnedMessage(m.message ?? null);
    };
    const onSlow = (m) => {
      if (!owns(m)) return;
      setSlowWait(m.seconds ?? 0);
      toast(`Slow mode — try again in ${m.seconds ?? 1}s`, { tone: "error" });
    };
    const onSocketOpen = () => {
      // A deep link can fire while the socket is still connecting. Re-ask to
      // join once it is open (the server treats a repeat join as a no-op).
      if (roleRef.current === "viewer" && liveIdRef.current && !viewerWelcomeRef.current) {
        dm.signal({ kind: "live-join", liveId: liveIdRef.current });
      }
    };
    const onCohostJoined = (m) => {
      if (!owns(m) || roleRef.current !== "host") return;
      const guest = m.cohost;
      const id = guest?.id ?? m.cohostId;
      if (!id) return;
      guestIdsRef.current.add(id);
      if (guest) setGuests((prev) => (prev.some((item) => item.id === id) ? prev : [...prev, guest]));
      setGuestRequests((prev) => prev.filter((user) => user.id !== id));
      setInvitedIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
      toast(`@${guest?.username ?? "a guest"} joined`);
    };
    const onGuestRequest = (m) => {
      if (!owns(m) || roleRef.current !== "host" || !m.user) return;
      setGuestRequests((prev) => (prev.some((user) => user.id === m.user.id) ? prev : [...prev, m.user]));
      toast(`@${m.user.username} wants to join`);
    };
    const onGuestRequestCancelled = (m) => {
      if (!owns(m) || roleRef.current !== "host") return;
      setGuestRequests((prev) => prev.filter((user) => user.id !== m.userId));
    };
    const onGuestDeclined = (m) => {
      if (!owns(m) || roleRef.current !== "viewer") return;
      setJoinRequested(false);
      toast("The host declined your request");
    };
    const onGuestDenied = (m) => {
      if (!owns(m) || roleRef.current !== "viewer") return;
      setJoinRequested(false);
      toast(m.message || "You can’t join this live right now", { tone: "error" });
    };
    const onCohostWelcome = (m) => {
      if (!owns(m) || roleRef.current !== "cohost") return;
      setRoom((prev) => ({ ...(prev ?? {}), id: m.liveId, title: m.title, host: m.host ?? prev?.host, voiceOnly: Boolean(m.voiceOnly ?? prev?.voiceOnly) }));
      if (Array.isArray(m.chat)) setChat(m.chat);
      setViewerCount(m.viewerCount ?? 0);
      setSlowSeconds(m.slowSeconds ?? 0);
      setPinnedMessage(m.pinned ?? null);
      setStatus("live");
      publishCohostOffer(m.liveId, m.host?.id);
    };
    const onCohostReady = (m) => {
      if (!owns(m) || roleRef.current !== "host") return;
      if (m.cohostId) guestIdsRef.current.add(m.cohostId);
    };
    const onCohostDeclined = (m) => {
      if (!owns(m) || roleRef.current !== "host") return;
      toast("Guest invite declined");
    };
    const onCohostLeft = (m) => {
      if (!owns(m)) return;
      const id = m.userId;
      guestIdsRef.current.delete(id);
      guestStreamsRef.current.delete(id);
      const pc = guestPcsRef.current.get(id);
      guestPcsRef.current.delete(id);
      if (pc) { try { pc.close(); } catch { /* noop */ } }
      pcsRef.current.delete(id);
      setGuests((prev) => prev.filter((guest) => guest.id !== id));
      setGuestStreams((prev) => { const next = { ...prev }; delete next[id]; return next; });
      setInvitedIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
      if (roleRef.current === "host") {
        toast("A guest left");
        stopComposite();
        syncOutbound();
      }
    };
    const onCohostEnded = (m) => {
      if (!owns(m)) return;
      if (roleRef.current === "cohost") {
        teardown(false);
        setStatus("error");
        setError(m.by ? "The host ended your guest session" : "The live ended");
      }
    };

    dm.on("open", onSocketOpen);
    dm.on("live-started", onStarted);
    dm.on("live-slow-mode", onSlowMode);
    dm.on("live-pinned", onPinned);
    dm.on("live-slow", onSlow);
    dm.on("live-guest-request", onGuestRequest);
    dm.on("live-guest-request-cancelled", onGuestRequestCancelled);
    dm.on("live-guest-declined", onGuestDeclined);
    dm.on("live-guest-denied", onGuestDenied);
    dm.on("live-cohost-joined", onCohostJoined);
    dm.on("live-cohost-welcome", onCohostWelcome);
    dm.on("live-cohost-ready", onCohostReady);
    dm.on("live-cohost-declined", onCohostDeclined);
    dm.on("live-cohost-left", onCohostLeft);
    dm.on("live-cohost-ended", onCohostEnded);
    dm.on("live-welcome", onWelcome);
    dm.on("live-viewer-joined", onViewerJoined);
    dm.on("live-viewer-left", onViewerLeft);
    dm.on("live-count", onCount);
    dm.on("live-offer", onOffer);
    dm.on("live-answer", onAnswer);
    dm.on("live-ice", onIce);
    dm.on("live-chat", onChat);
    dm.on("live-ended", onEnded);
    dm.on("live-error", onLiveError);
    dm.on("live-muted", onMuted);
    dm.on("live-unmuted", onUnmuted);
    dm.on("live-kicked", onKicked);
    dm.on("live-moderation", onModeration);
    return () => {
      dm.off("open", onSocketOpen);
      dm.off("live-started", onStarted);
      dm.off("live-slow-mode", onSlowMode);
      dm.off("live-pinned", onPinned);
      dm.off("live-slow", onSlow);
      dm.off("live-guest-request", onGuestRequest);
      dm.off("live-guest-request-cancelled", onGuestRequestCancelled);
      dm.off("live-guest-declined", onGuestDeclined);
      dm.off("live-guest-denied", onGuestDenied);
      dm.off("live-cohost-joined", onCohostJoined);
      dm.off("live-cohost-welcome", onCohostWelcome);
      dm.off("live-cohost-ready", onCohostReady);
      dm.off("live-cohost-declined", onCohostDeclined);
      dm.off("live-cohost-left", onCohostLeft);
      dm.off("live-cohost-ended", onCohostEnded);
      dm.off("live-welcome", onWelcome);
      dm.off("live-viewer-joined", onViewerJoined);
      dm.off("live-viewer-left", onViewerLeft);
      dm.off("live-count", onCount);
      dm.off("live-offer", onOffer);
      dm.off("live-answer", onAnswer);
      dm.off("live-ice", onIce);
      dm.off("live-chat", onChat);
      dm.off("live-ended", onEnded);
      dm.off("live-error", onLiveError);
      dm.off("live-muted", onMuted);
      dm.off("live-unmuted", onUnmuted);
      dm.off("live-kicked", onKicked);
      dm.off("live-moderation", onModeration);
    };
  }, [loadRooms, teardown]);

  const resetTo = (next = "list") => {
    setMode(next);
    setStatus("idle");
    setRecap(null);
    setLiveToolsOpen(false);
    setRoom(null);
    setChat([]);
    setChatDraft("");
    setViewerCount(0);
    setError(null);
    loadRooms();
  };

  const endLive = () => {
    setRecap({
      peakViewers: viewerCount,
      totalJoins: viewerCount,
      startedAt: liveStartedAtRef.current || Date.now(),
      chatCount: chat.length,
      guestCount: guests.length,
    });
    teardown(true);
    setStatus("ended");
  };
  const leaveLive = () => { teardown(true); resetTo("list"); };

  const startLive = async (overrideTitle, options = {}) => {
    const clean = String(overrideTitle ?? title).trim();
    if (!clean) { setError("Give your live a title first"); return; }
    const isVoice = Boolean(options.voiceOnly ?? voiceOnly);
    setError(null);
    setStatus("connecting");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This device can’t access the camera or microphone");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: isVoice ? false : { facingMode: facing } });
      localStreamRef.current = stream;
      setMediaEpoch((n) => n + 1);
      setMuted(false);
      setCameraOn(!isVoice);
      const liveId = crypto.randomUUID ? crypto.randomUUID() : `live-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      liveIdRef.current = liveId;
      roleRef.current = "host";
      setRoom({ id: liveId, title: clean, host: currentUser, voiceOnly: isVoice });
      setChat([]);
      setViewerCount(0);
      guestIdsRef.current.clear();
      guestStreamsRef.current.clear();
      setGuests([]);
      setGuestRequests([]);
      setJoinRequested(false);
      setGuestStreams({});
      setInvitedIds(new Set());
      setRecap(null);
      setSlowSeconds(0);
      setSlowWait(0);
      setPinnedMessage(null);
      setLiveLayout("auto");
      setPinnedGuestId(null);
      liveStartedAtRef.current = Date.now();
      setMode("host");
      dm.signal({ kind: "live-start", liveId, title: clean, voiceOnly: isVoice });
    } catch (err) {
      setError(err.message || "Couldn’t start your camera");
      setStatus("error");
      teardown(false);
      setMode("list");
    }
  };

  // Co-host side: take the camera, tell the room we accepted, then publish one
  // stream to the host. The host composites and fans it out to viewers.
  async function publishCohostOffer(liveId, hostId) {
    if (!hostId || !localStreamRef.current || guestSelfPcRef.current) return;
    try {
      const media = localStreamRef.current;
      const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
      guestSelfPcRef.current = pc;
      pcsRef.current.set(hostId, pc);
      pc.onicecandidate = (e) => {
        if (e.candidate) dm.signal({ kind: "live-ice", liveId, to: hostId, candidate: e.candidate });
      };
      pc.ontrack = (e) => {
        const remote = e.streams[0] ?? new MediaStream([e.track]);
        setHostRemoteStream(remote);
        if (hostRemoteVideoRef.current) {
          hostRemoteVideoRef.current.srcObject = remote;
          hostRemoteVideoRef.current.play?.().catch(() => {});
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") {
          setStatus("reconnecting");
          setError("Co-host connection dropped. Leave and accept a new invite.");
        }
      };
      media.getTracks().forEach((track) => pc.addTrack(track, media));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      dm.signal({ kind: "live-offer", liveId, to: hostId, sdp: pc.localDescription });
      dm.signal({ kind: "live-cohost-ready", liveId });
    } catch {
      setError("Couldn’t publish your co-host stream");
      setStatus("error");
    }
  }

  const startCohost = async (request) => {
    if (!request?.liveId || !request?.host?.id) return;
    setError(null);
    setStatus("connecting");
    setRoom({ id: request.liveId, title: request.title, host: request.host });
    setChat([]);
    setViewerCount(0);
    liveIdRef.current = request.liveId;
    roleRef.current = "cohost";
    setMode("cohost");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This device can’t access the camera or microphone");
      const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: facing } });
      localStreamRef.current = media;
      setMediaEpoch((n) => n + 1);
      setMuted(false);
      setCameraOn(true);
      // The offer waits for the room to confirm us as co-host. Sending it in
      // the same tick as the accept raced the server's co-host write and the
      // relay dropped the offer.
      dm.signal({ kind: "live-cohost-accept", liveId: request.liveId });
    } catch (err) {
      setError(err.message || "Couldn’t start co-hosting");
      setStatus("error");
      teardown(false);
    }
  };

  // Deep link: the app hands the accepted invite into the hub.
  useEffect(() => {
    if (!cohostRequest) return;
    // Strict-mode re-runs effects; only skip when the co-host session is
    // actually live in this instance.
    if (roleRef.current === "cohost" && cohostRequestHandledRef.current) return;
    if (cohostRequest.host?.id === currentUser?.id) return;
    cohostRequestHandledRef.current = true;
    teardown(false);
    startCohost(cohostRequest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cohostRequest]);

  const openCohostPicker = async () => {
    if (!liveIdRef.current || roleRef.current !== "host") return;
    setCohostPickerOpen(true);
    setCohostLoading(true);
    try {
      const rows = await api.getFollowing(currentUser.id);
      setCohostTargets((Array.isArray(rows) ? rows : []).filter((user) => user.id !== currentUser.id));
    } catch {
      toast("Couldn’t load the people you follow", { tone: "error" });
    } finally {
      setCohostLoading(false);
    }
  };

  const inviteCohost = (user) => {
    if (!liveIdRef.current || !user?.id) return;
    if (guestIdsRef.current.size + invitedIds.size >= MAX_LIVE_GUESTS) {
      toast(`Lives hold up to ${MAX_LIVE_GUESTS} guests`, { tone: "error" });
      return;
    }
    dm.signal({ kind: "live-cohost-invite", liveId: liveIdRef.current, to: user.id });
    setInvitedIds((prev) => new Set(prev).add(user.id));
    toast(`Invite sent to @${user.username}`);
  };

  const removeCohost = (guestId) => {
    if (!liveIdRef.current || !guestId) return;
    dm.signal({ kind: "live-cohost-remove", liveId: liveIdRef.current, userId: guestId });
  };

  const acceptGuestRequest = (user) => {
    if (!liveIdRef.current || !user?.id) return;
    if (guestIdsRef.current.size + invitedIds.size >= MAX_LIVE_GUESTS) {
      toast(`Lives hold up to ${MAX_LIVE_GUESTS} guests`, { tone: "error" });
      return;
    }
    dm.signal({ kind: "live-cohost-invite", liveId: liveIdRef.current, to: user.id });
    setGuestRequests((prev) => prev.filter((item) => item.id !== user.id));
    setInvitedIds((prev) => new Set(prev).add(user.id));
    toast(`Invite sent to @${user.username}`);
  };

  const declineGuestRequest = (user) => {
    if (!liveIdRef.current || !user?.id) return;
    dm.signal({ kind: "live-guest-request-decline", liveId: liveIdRef.current, userId: user.id });
    setGuestRequests((prev) => prev.filter((item) => item.id !== user.id));
  };

  const cycleLayout = () => {
    setPinnedGuestId(null);
    setLiveLayout((prev) => (prev === "auto" ? "grid" : prev === "grid" ? "host" : "auto"));
  };

  const togglePinGuest = (guestId) => {
    if (!guestId) return;
    if (pinnedGuestId === guestId) {
      setPinnedGuestId(null);
      setLiveLayout("auto");
    } else {
      setPinnedGuestId(guestId);
      setLiveLayout("pin");
    }
  };

  const changeSlowMode = (seconds) => {
    if (!liveIdRef.current) return;
    setSlowSeconds(seconds);
    dm.signal({ kind: "live-slow-mode", liveId: liveIdRef.current, seconds });
  };

  const pinChat = (messageId) => {
    if (!liveIdRef.current || !messageId) return;
    dm.signal({ kind: "live-pin-chat", liveId: liveIdRef.current, messageId });
    setModerating(null);
    toast("Pinned to the live");
  };

  const unpinChat = () => {
    if (!liveIdRef.current) return;
    dm.signal({ kind: "live-unpin-chat", liveId: liveIdRef.current });
    setPinnedMessage(null);
  };

  const askToJoin = () => {
    if (!liveIdRef.current) return;
    if (joinRequested) {
      dm.signal({ kind: "live-guest-request-cancel", liveId: liveIdRef.current });
      setJoinRequested(false);
      toast("Join request cancelled");
      return;
    }
    dm.signal({ kind: "live-guest-request", liveId: liveIdRef.current });
    setJoinRequested(true);
    toast("Asked to join this live");
  };

  // Reacquire the host camera after a call, lock screen, or app switch. The
  // OS can mute or end the camera track without ending the live socket; a new
  // track is pushed into every existing viewer peer with replaceTrack, so the
  // room keeps its audience instead of going black.
  const resumeHostMedia = useCallback(async () => {
    if (roleRef.current !== "host" || !liveIdRef.current) return;
    if (dualRef.current) {
      awaitlessStopDual(dualRef.current);
      dualRef.current = null;
      setDual(false);
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: facing } });
      const old = localStreamRef.current;
      localStreamRef.current = stream;
      setMediaEpoch((n) => n + 1);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
        localVideoRef.current.play?.().catch(() => {});
      }
      for (const [viewerId, pc] of [...pcsRef.current.entries()]) {
        if (guestIdsRef.current.has(viewerId)) continue;
        if (["failed", "closed", "disconnected"].includes(pc.connectionState)) {
          try { pc.close(); } catch { /* noop */ }
          pcsRef.current.delete(viewerId);
          try { await hostOfferRef.current?.(viewerId); } catch { /* viewer may have left */ }
        }
      }
      await syncOutbound();
      old?.getTracks().forEach((track) => track.stop());
      setStatus("live");
      setError(null);
    } catch {
      setError("Camera paused. Tap Resume live to reconnect.");
      setStatus("reconnecting");
    }
  }, [facing]);

  const stopDualCamera = useCallback(() => {
    const sources = dualRef.current;
    if (!sources) return;
    dualRef.current = null;
    setDual(false);
    awaitlessStopDual(sources);
  }, []);

  const toggleDualCamera = async () => {
    if (roleRef.current !== "host" || !liveIdRef.current) return;
    if (dualRef.current) {
      stopDualCamera();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: facing } });
        const old = localStreamRef.current;
        localStreamRef.current = stream;
        setMediaEpoch((n) => n + 1);
        if (localVideoRef.current) { localVideoRef.current.srcObject = stream; localVideoRef.current.play?.().catch(() => {}); }
        await syncOutbound();
        old?.getTracks().forEach((track) => track.stop());
      } catch {
        toast("Couldn’t restore the camera", { tone: "error" });
      }
      return;
    }
    try {
      const firstFacing = facing;
      const secondFacing = facing === "user" ? "environment" : "user";
      const primary = await navigator.mediaDevices.getUserMedia({ video: { facingMode: firstFacing }, audio: false });
      const secondary = await navigator.mediaDevices.getUserMedia({ video: { facingMode: secondFacing }, audio: false });
      const canvas = document.createElement("canvas");
      canvas.width = 720;
      canvas.height = 1280;
      const ctx = canvas.getContext("2d");
      const v1 = document.createElement("video");
      v1.srcObject = primary; v1.muted = true; v1.playsInline = true;
      const v2 = document.createElement("video");
      v2.srcObject = secondary; v2.muted = true; v2.playsInline = true;
      await v1.play().catch(() => {});
      await v2.play().catch(() => {});
      const composed = canvas.captureStream(24);
      localStreamRef.current?.getAudioTracks().forEach((track) => composed.addTrack(track));
      let raf = 0;
      const draw = () => {
        ctx.fillStyle = "#050807";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (v1.videoWidth) ctx.drawImage(v1, 0, 0, canvas.width, canvas.height);
        const pw = Math.round(canvas.width * 0.28);
        const ph = Math.round(pw * 1.25);
        const px = canvas.width - pw - 18;
        const py = canvas.height - ph - 18;
        ctx.save();
        ctx.fillStyle = "#050807";
        ctx.fillRect(px, py, pw, ph);
        ctx.strokeStyle = "rgba(255,255,255,0.85)";
        ctx.lineWidth = 4;
        ctx.strokeRect(px, py, pw, ph);
        ctx.beginPath();
        ctx.rect(px, py, pw, ph);
        ctx.clip();
        if (v2.videoWidth) ctx.drawImage(v2, px, py, pw, ph);
        ctx.restore();
        raf = requestAnimationFrame(draw);
      };
      draw();
      localStreamRef.current = composed;
      setMediaEpoch((n) => n + 1);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = composed;
        localVideoRef.current.play?.().catch(() => {});
      }
      dualRef.current = { primary, secondary, composed, raf, v1, v2 };
      setDual(true);
      await syncOutbound();
    } catch {
      toast("This device can’t use both cameras at once", { tone: "error" });
    }
  };

  const flipLiveCamera = async () => {
    if (dualRef.current) stopDualCamera();
    const next = facing === "user" ? "environment" : "user";
    const role = roleRef.current;
    if ((role !== "host" && role !== "cohost") || !liveIdRef.current) { setFacing(next); return; }
    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: next }, audio: false });
      const newTrack = videoStream.getVideoTracks()[0];
      const old = localStreamRef.current;
      const oldTrack = old?.getVideoTracks?.()[0];
      const combined = new MediaStream([newTrack, ...(old?.getAudioTracks() ?? [])]);
      localStreamRef.current = combined;
      setMediaEpoch((n) => n + 1);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = combined;
        localVideoRef.current.play?.().catch(() => {});
      }
      if (role === "host") {
        await syncOutbound();
      } else {
        const pc = guestSelfPcRef.current;
        const sender = pc?.getSenders().find((item) => item.track === oldTrack)
          ?? pc?.getSenders().find((item) => item.track?.kind === "video");
        if (sender) await sender.replaceTrack(newTrack).catch(() => {});
      }
      old?.getVideoTracks().forEach((track) => track.stop());
      setFacing(next);
      setCameraOn(true);
    } catch {
      toast("Couldn’t switch cameras", { tone: "error" });
    }
  };

  // Foreground/call recovery. A short hide still reacquires so a call that
  // grabbed the camera doesn't leave a frozen frame behind.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAtRef.current = Date.now();
        return;
      }
      if (roleRef.current !== "host" || !liveIdRef.current) return;
      const hiddenFor = hiddenAtRef.current ? Date.now() - hiddenAtRef.current : 0;
      hiddenAtRef.current = 0;
      const track = localStreamRef.current?.getVideoTracks()[0];
      if (hiddenFor > 1200 || !track || track.readyState === "ended" || track.muted) {
        resumeHostMedia();
      }
    };
    const onActive = (isActive) => {
      if (isActive) onVisibility();
      else hiddenAtRef.current = Date.now();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onVisibility);
    window.addEventListener("pageshow", onVisibility);
    let removeAppListener = null;
    if (Capacitor.isNativePlatform()) {
      NativeApp.addListener("appStateChange", ({ isActive }) => onActive(isActive))
        .then((handle) => { removeAppListener = () => handle.remove(); })
        .catch(() => {});
    }
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onVisibility);
      window.removeEventListener("pageshow", onVisibility);
      removeAppListener?.();
    };
  }, [resumeHostMedia]);

  // If another app (a phone call, the in-app call sheet, the camera app) takes
  // the camera, the track mutes or ends without the page going hidden. Watch
  // the active host track and try to take it back once the other user is gone.
  useEffect(() => {
    if (roleRef.current !== "host" || !liveIdRef.current) return undefined;
    const track = localStreamRef.current?.getVideoTracks?.()[0];
    if (!track) return undefined;
    let timer = null;
    const onInterrupted = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        resumeHostMedia();
      }, 900);
    };
    track.addEventListener("mute", onInterrupted);
    track.addEventListener("ended", onInterrupted);
    return () => {
      if (timer) clearTimeout(timer);
      track.removeEventListener("mute", onInterrupted);
      track.removeEventListener("ended", onInterrupted);
    };
  }, [mediaEpoch, resumeHostMedia]);

  // The camera's Live tab hands off an already-titled setup, so the hub goes
  // straight into the host view instead of asking for the title again.
  useEffect(() => {
    if (!initialTitle || autoStartedRef.current) return;
    autoStartedRef.current = true;
    startLive(initialTitle, { voiceOnly: Boolean(initialVoiceOnly) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTitle]);

  const joinLive = (r) => {
    viewerWelcomeRef.current = false;
    setJoinRequested(false);
    setSlowSeconds(0);
    setSlowWait(0);
    setPinnedMessage(null);
    setRecap(null);
    setError(null);
    setStatus("connecting");
    setRoom(r);
    setChat([]);
    setViewerCount(r.viewerCount ?? 0);
    setMode("watch");
    liveIdRef.current = r.id;
    roleRef.current = "viewer";
    dm.signal({ kind: "live-join", liveId: r.id });
  };

  // A live chip on a feed post opens the hub already pointed at that room.
  useEffect(() => {
    if (!initialRoom) return;
    if (initialRoom.host?.id === currentUser?.id) {
      toast("You’re hosting this live on another device");
      return;
    }
    joinLive(initialRoom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRoom]);

  // A deep link can beat the socket's first open. Keep asking until the room
  // welcomes us or ends; a repeated join is a no-op server-side.
  useEffect(() => {
    if (mode !== "watch" || status !== "connecting") return undefined;
    const timer = setInterval(() => {
      if (roleRef.current === "viewer" && liveIdRef.current && !viewerWelcomeRef.current) {
        dm.signal({ kind: "live-join", liveId: liveIdRef.current });
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [mode, status]);

  const sendChat = () => {
    const content = chatDraft.trim();
    if (!content || !liveIdRef.current) return;
    dm.signal({ kind: "live-chat", liveId: liveIdRef.current, content });
    setChatDraft("");
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
  };

  const toggleCamera = () => {
    const next = !cameraOn;
    setCameraOn(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => { t.enabled = next; });
  };

  const back = () => {
    if (status === "ended") { resetTo("list"); return; }
    if (mode === "host" || mode === "cohost") endLive();
    else if (mode === "watch") leaveLive();
    else onClose();
  };

  const header = (
    <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
      <button onClick={back} aria-label={mode === "list" ? "Close" : "Leave live"} className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
      <h2 className="font-display text-base font-bold flex-1 min-w-0 truncate" style={{ color: "var(--text-primary)" }}>
        {mode === "list" ? "Live centre" : room?.title || "Live"}
      </h2>
      {mode !== "list" && (
        <span className="font-body text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-full flex items-center gap-1.5" style={{ background: "var(--accent-soft)", color: "var(--glint-1)" }}>
          <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--glint-1)" }} /> live
        </span>
      )}
      {mode === "host" && (
        <button onClick={() => setLiveToolsOpen(true)} aria-label="Live tools" className="icon-button" style={{ width: 32, height: 32 }}>
          <Settings size={15} style={{ color: "var(--text-primary)" }} />
        </button>
      )}
      {mode !== "list" && (
        <span className="flex items-center gap-1 font-body text-[11px] flex-shrink-0" style={{ color: "var(--text-muted)" }}>
          <Eye size={13} /> {formatCount(viewerCount)}
        </span>
      )}
    </div>
  );

  const muteModerated = () => {
    if (!moderating || !liveIdRef.current) return;
    const isMuted = mutedUsers.has(moderating.userId);
    dm.signal({ kind: isMuted ? "live-unmute" : "live-mute", liveId: liveIdRef.current, userId: moderating.userId });
    setMutedUsers((prev) => {
      const next = new Set(prev);
      if (isMuted) next.delete(moderating.userId);
      else next.add(moderating.userId);
      return next;
    });
    toast(isMuted ? "Unmuted in chat" : "Muted in chat");
    setModerating(null);
  };

  const kickModerated = () => {
    if (!moderating || !liveIdRef.current) return;
    dm.signal({ kind: "live-kick", liveId: liveIdRef.current, userId: moderating.userId });
    toast("Removed from this live");
    setModerating(null);
  };

  const blockModerated = async () => {
    if (!moderating || !liveIdRef.current) return;
    try {
      await api.blockUser(moderating.userId);
      dm.signal({ kind: "live-kick", liveId: liveIdRef.current, userId: moderating.userId });
      toast("Blocked and removed from this live");
    } catch {
      toast("Couldn’t block that account", { tone: "error" });
    }
    setModerating(null);
  };

  const reportModerated = async () => {
    if (!moderating || !liveIdRef.current) return;
    try {
      await api.reportLiveUser(liveIdRef.current, moderating.userId, moderating.content);
      toast("Reported to moderators");
    } catch (err) {
      toast(err.message || "Couldn’t send that report", { tone: "error" });
    }
    setModerating(null);
  };

  const chatBox = (
    <div className="rounded-2xl flex flex-col min-h-0" style={{ background: "rgba(8,11,10,0.78)", border: "1px solid var(--hairline)" }}>
      {chatOpen ? (
        <>
          <div className="flex items-center gap-2 px-3 pt-1.5 pb-1">
            <span className="font-body text-[10px] font-bold uppercase tracking-wider flex-1" style={{ color: "var(--text-muted)" }}>Live chat{chat.length ? ` · ${chat.length}` : ""}</span>
            <button onClick={() => setChatOpen(false)} aria-label="Hide live chat" className="p-0.5 press" style={{ color: "var(--text-muted)" }}><ChevronDown size={14} /></button>
          </div>
          {pinnedMessage && (
            <div className="mx-2 mt-1 mb-0.5 rounded-lg px-2 py-1 flex items-start gap-1.5" style={{ background: "var(--accent-soft)" }}>
              <Pin size={11} style={{ color: "var(--glint-1)", marginTop: 2, flexShrink: 0 }} />
              <p className="font-body text-[11px] leading-snug min-w-0 flex-1" style={{ color: "var(--text-primary)" }}>
                <span className="font-semibold" style={{ color: "var(--glint-1)" }}>@{pinnedMessage.username}</span> {pinnedMessage.content}
              </p>
              {mode === "host" && (
                <button onClick={unpinChat} aria-label="Unpin live message" className="p-0.5 press flex-shrink-0" style={{ color: "var(--text-muted)" }}>
                  <X size={11} />
                </button>
              )}
            </div>
          )}
          <div className="min-h-0 max-h-[112px] overflow-y-scroll px-3 pb-1" style={{ scrollbarWidth: "none" }}>
            {chat.length === 0 ? (
              <p className="font-body text-[11px] py-2" style={{ color: "var(--text-muted)" }}>No messages yet. Say hi.</p>
            ) : chat.slice(-6).map((m, i) => (
              <div key={`${m.at}-${m.id}-${i}`} className="flex items-start gap-2 py-1">
                <div className="w-5 h-5 rounded-full overflow-hidden flex-shrink-0 mt-0.5" style={{ background: `linear-gradient(135deg, ${gradientFor(m.userId)[0]}, ${gradientFor(m.userId)[1]})` }}>
                  {avatarSrc(m.avatarUrl) && <img src={avatarSrc(m.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                </div>
                <p className="font-body text-[12px] leading-snug min-w-0 flex-1" style={{ color: "var(--text-primary)" }}>
                  <span className="font-semibold" style={{ color: "var(--glint-1)" }}>@{m.username}</span> {m.content}
                </p>
                {mode === "host" && m.userId !== currentUser?.id && (
                  <button
                    onClick={(e) => { e.stopPropagation(); setModerating(m); }}
                    aria-label={`Moderate ${m.username}`}
                    className="flex-shrink-0 p-1 press"
                    style={{ color: mutedUsers.has(m.userId) ? "var(--danger)" : "var(--text-muted)" }}
                  >
                    <MoreHorizontal size={13} />
                  </button>
                )}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>
          {mode === "watch" && mutedByHost && (
            <p className="font-body text-[10px] px-3 pt-1" style={{ color: "var(--danger)" }}>You’re muted by the host.</p>
          )}
          <div className="flex items-center gap-2 px-2.5 py-2 border-t" style={{ borderColor: "var(--hairline)" }}>
            <input
              value={chatDraft}
              onChange={(e) => setChatDraft(e.target.value)}
              onFocus={() => { chatActivityRef.current = Date.now(); }}
              onKeyDown={(e) => { if (e.key === "Enter") sendChat(); }}
              placeholder={mode === "watch" && mutedByHost ? "Muted by the host" : slowWait > 0 ? `Slow mode · ${slowWait}s` : "Message the live"}
              maxLength={300}
              disabled={mode === "watch" && mutedByHost}
              className="flex-1 min-w-0 bg-transparent outline-none font-body text-[12px] disabled:opacity-50"
              style={{ color: "var(--text-primary)" }}
            />
            <button onClick={sendChat} disabled={!chatDraft.trim() || (mode === "watch" && mutedByHost) || slowWait > 0} aria-label="Send live chat" className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 press" style={{ background: chatDraft.trim() && !(mode === "watch" && mutedByHost) ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "var(--surface-2)", color: chatDraft.trim() && !(mode === "watch" && mutedByHost) ? "var(--void)" : "var(--text-muted)" }}>
              <Send size={14} />
            </button>
          </div>
        </>
      ) : (
        <button onClick={() => setChatOpen(true)} className="flex items-center gap-2 px-3.5 py-2 press" aria-label="Show live chat">
          <MessageCircle size={14} style={{ color: "var(--glint-1)" }} />
          <span className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>Live chat</span>
          {chat.length > 0 && (
            <span className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>{chat.length}</span>
          )}
          <ChevronUp size={14} style={{ color: "var(--text-muted)" }} />
        </button>
      )}
    </div>
  );

  const liveToolsSheet = liveToolsOpen && mode === "host" ? (
    <div className="absolute inset-0 z-[85] flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setLiveToolsOpen(false)}>
      <div className="rounded-t-3xl p-5" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <p className="font-display text-[16px] font-bold" style={{ color: "var(--text-primary)" }}>Live tools</p>
          <button onClick={() => setLiveToolsOpen(false)} aria-label="Close live tools" className="icon-button"><X size={16} style={{ color: "var(--text-primary)" }} /></button>
        </div>

        <p className="font-body text-[10px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--text-muted)" }}>Camera layout</p>
        <div className="flex gap-1.5 mb-4">
          {[["auto", "Auto"], ["grid", "Grid"], ["host", "Host"]].map(([id, label]) => (
            <button
              key={id}
              onClick={() => { setLiveLayout(id); setPinnedGuestId(null); }}
              className="flex-1 rounded-full py-2 font-display text-[12px] font-bold press"
              style={{ background: liveLayout === id ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "var(--void)", color: liveLayout === id ? "var(--void)" : "var(--text-primary)", border: "1px solid var(--hairline)" }}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="font-body text-[11px] -mt-3 mb-4" style={{ color: "var(--text-muted)" }}>Tap a guest tile to pin them full-screen.</p>

        <p className="font-body text-[10px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--text-muted)" }}>Slow mode</p>
        <div className="flex gap-1.5 mb-4">
          {[0, 5, 15, 30].map((seconds) => (
            <button
              key={seconds}
              onClick={() => changeSlowMode(seconds)}
              className="flex-1 rounded-full py-2 font-display text-[12px] font-bold press"
              style={{ background: slowSeconds === seconds ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "var(--void)", color: slowSeconds === seconds ? "var(--void)" : "var(--text-primary)", border: "1px solid var(--hairline)" }}
            >
              {seconds === 0 ? "Off" : `${seconds}s`}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between rounded-xl px-3 py-2.5 mb-3" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
          <div className="min-w-0 flex-1">
            <p className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>Pinned comment</p>
            <p className="font-body text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{pinnedMessage ? `@${pinnedMessage.username}: ${pinnedMessage.content}` : "Pin one from a chat message menu."}</p>
          </div>
          {pinnedMessage && (
            <button onClick={unpinChat} className="rounded-full px-3 py-1.5 font-display text-[11px] font-bold press flex-shrink-0" style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}>Unpin</button>
          )}
        </div>

        <button onClick={() => setLiveToolsOpen(false)} className="w-full rounded-full py-2.5 font-display text-[13px] font-bold press" style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}>Done</button>
      </div>
    </div>
  ) : null;

  const cohostPickerSheet = cohostPickerOpen && mode === "host" ? (
    <div className="absolute inset-0 z-[85] flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setCohostPickerOpen(false)}>
      <div className="rounded-t-3xl p-5 max-h-[70%] flex flex-col" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <p className="font-display text-[16px] font-bold" style={{ color: "var(--text-primary)" }}>Invite guests</p>
          <button onClick={() => setCohostPickerOpen(false)} aria-label="Close guest picker" className="icon-button"><X size={16} style={{ color: "var(--text-primary)" }} /></button>
        </div>
        <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>Up to {MAX_LIVE_GUESTS} guests can join your camera and mic. Viewers see everyone in one stream.</p>
        <div className="overflow-y-scroll flex-1 min-h-0" style={{ scrollbarWidth: "none" }}>
          {cohostLoading ? (
            <p className="font-body text-[12px] py-6 text-center" style={{ color: "var(--text-muted)" }}>loading…</p>
          ) : cohostTargets.length === 0 ? (
            <p className="font-body text-[12px] py-6 text-center" style={{ color: "var(--text-muted)" }}>Follow someone first, then invite them here.</p>
          ) : cohostTargets.map((user) => {
            const joined = guests.some((guest) => guest.id === user.id);
            const invited = invitedIds.has(user.id);
            const full = guests.length + invitedIds.size >= MAX_LIVE_GUESTS;
            const disabled = joined || invited || full;
            return (
              <button key={user.id} onClick={() => inviteCohost(user)} disabled={disabled} aria-label={`Invite @${user.username} as a guest`} className="w-full flex items-center gap-3 px-1 py-2.5 press" style={{ opacity: disabled ? 0.55 : 1 }}>
                <div className="w-9 h-9 rounded-full overflow-hidden flex-shrink-0" style={{ background: `linear-gradient(135deg, ${gradientFor(user.id)[0]}, ${gradientFor(user.id)[1]})` }}>
                  {avatarSrc(user.avatarUrl) && <img src={avatarSrc(user.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                </div>
                <div className="min-w-0 flex-1 text-left">
                  <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{user.displayName || user.username}</p>
                  <p className="font-body text-[11px] truncate" style={{ color: "var(--text-muted)" }}>@{user.username}</p>
                </div>
                <span className="rounded-full px-3 py-1 font-display text-[11px] font-bold flex-shrink-0" style={{ background: joined || invited ? "var(--surface-2)" : full ? "var(--surface-2)" : "var(--glint-1)", color: joined || invited || full ? "var(--text-muted)" : "var(--void)" }}>
                  {joined ? "In live" : invited ? "Invited" : full ? "Full" : "Invite"}
                </span>
              </button>
            );
          })}
        </div>
        <button onClick={() => setCohostPickerOpen(false)} className="w-full rounded-full py-2.5 mt-3 font-display text-[13px] font-bold press" style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}>Done</button>
      </div>
    </div>
  ) : null;

  const moderationSheet = moderating && mode === "host" ? (
    <div className="absolute inset-0 z-[80] flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setModerating(null)}>
      <div className="rounded-t-3xl p-5" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-2">
          <p className="font-display text-[16px] font-bold" style={{ color: "var(--text-primary)" }}>@{moderating.username}</p>
          <button onClick={() => setModerating(null)} aria-label="Close moderation" className="icon-button"><X size={16} style={{ color: "var(--text-primary)" }} /></button>
        </div>
        <p className="font-body text-[12px] mb-4" style={{ color: "var(--text-muted)" }}>“{moderating.content}”</p>
        <button
          onClick={() => {
            if (pinnedMessage?.id === moderating.id) { unpinChat(); setModerating(null); }
            else pinChat(moderating.id);
          }}
          className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press"
          style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}
        >
          <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>{pinnedMessage?.id === moderating.id ? "Unpin from live" : "Pin to live"}</span>
          <Pin size={15} style={{ color: "var(--text-muted)" }} />
        </button>
        <button onClick={muteModerated} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
          <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>{mutedUsers.has(moderating.userId) ? "Unmute in chat" : "Mute in chat"}</span>
          <MicOff size={15} style={{ color: "var(--text-muted)" }} />
        </button>
        <button onClick={kickModerated} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
          <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Kick from live</span>
          <X size={15} style={{ color: "var(--text-muted)" }} />
        </button>
        <button onClick={blockModerated} className="w-full flex items-center justify-between px-4 py-3 rounded-xl mb-2 press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
          <span className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Block account</span>
          <UserPlus size={15} style={{ color: "var(--text-muted)" }} />
        </button>
        <button onClick={reportModerated} className="w-full flex items-center justify-between px-4 py-3 rounded-xl press" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
          <span className="font-body text-[13px] font-semibold" style={{ color: "var(--danger)" }}>Report to moderators</span>
          <Flag size={15} style={{ color: "var(--danger)" }} />
        </button>
      </div>
    </div>
  ) : null;

  if (mode === "host" || mode === "watch" || mode === "cohost") {
    const isHost = mode === "host";
    const isCohost = mode === "cohost";
    const recapSeconds = recap?.startedAt ? Math.max(0, Math.round((Date.now() - recap.startedAt) / 1000)) : 0;
    const recapDuration = `${Math.floor(recapSeconds / 60)}m ${recapSeconds % 60}s`;
    return (
      <div className="absolute inset-0 z-[75] flex flex-col" style={{ background: "#050807" }}>
        {header}
        <div className="relative flex-1 min-h-0">
          {isHost && status === "reconnecting" && (
            <button
              onClick={resumeHostMedia}
              className="absolute left-1/2 top-3 -translate-x-1/2 z-10 flex items-center gap-2 px-3.5 py-2 rounded-full press"
              style={{ background: "rgba(5,8,7,0.82)", border: "1px solid var(--danger)" }}
            >
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--danger)" }} />
              <span className="font-body text-[12px] font-semibold" style={{ color: "#fff" }}>Camera paused — tap to resume</span>
            </button>
          )}
          {isHost && status === "ended" && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 px-6 text-center" style={{ background: "rgba(5,8,7,0.92)" }}>
              <p className="font-display text-[22px] font-bold" style={{ color: "#fff" }}>Live recap</p>
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{recap ? "Thanks for going live." : "The connection dropped while the app was in the background."}</p>
              {recap && (
                <div className="grid grid-cols-2 gap-2 w-full max-w-[320px] my-1">
                  {[["Duration", recapDuration], ["Peak viewers", formatCount(recap.peakViewers)], ["Chat messages", formatCount(recap.chatCount)], ["Guests", formatCount(recap.guestCount)]].map(([label, value]) => (
                    <div key={label} className="rounded-xl px-3 py-2.5" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                      <p className="font-display text-[17px] font-bold" style={{ color: "var(--text-primary)" }}>{value}</p>
                      <p className="font-body text-[10px]" style={{ color: "var(--text-muted)" }}>{label}</p>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2 mt-1">
                <button onClick={() => resetTo("list")} className="rounded-full px-5 py-2.5 font-display text-[13px] font-bold press" style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}>Live centre</button>
                <button
                  onClick={() => { const nextTitle = room?.title; const nextVoice = Boolean(room?.voiceOnly); setRecap(null); startLive(nextTitle, { voiceOnly: nextVoice }); }}
                  className="rounded-full px-5 py-2.5 font-display text-[13px] font-bold press"
                  style={{ background: "var(--gradient)", color: "var(--void)" }}
                >
                  Start another
                </button>
              </div>
            </div>
          )}
          {isHost || isCohost ? (
            <video ref={localVideoRef} autoPlay playsInline muted className={room?.voiceOnly ? "absolute w-px h-px opacity-0 pointer-events-none" : "absolute inset-0 w-full h-full object-cover"} />
          ) : (
            <video ref={remoteVideoRef} autoPlay playsInline className={room?.voiceOnly ? "absolute w-px h-px opacity-0 pointer-events-none" : "absolute inset-0 w-full h-full object-cover"} />
          )}
          {room?.voiceOnly && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center" style={{ background: "radial-gradient(circle at 50% 32%, rgba(63,174,136,0.2), #050807 72%)" }}>
              <div className="w-24 h-24 rounded-full overflow-hidden flex-shrink-0" style={{ background: `linear-gradient(135deg, ${gradientFor((isHost ? currentUser : room?.host)?.id || "voice")[0]}, ${gradientFor((isHost ? currentUser : room?.host)?.id || "voice")[1]})` }}>
                {avatarSrc((isHost ? currentUser : room?.host)?.avatarUrl) && <img src={avatarSrc((isHost ? currentUser : room?.host).avatarUrl)} alt="" className="w-full h-full object-cover" />}
              </div>
              <p className="font-display text-[18px] font-bold" style={{ color: "#fff" }}>@{((isHost ? currentUser : room?.host)?.username) || "host"}</p>
              <p className="font-body text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--glint-1)" }}>Voice live</p>
              <div className="flex items-end gap-1 h-8" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((index) => (
                  <span key={index} className="animate-pulse rounded-full" style={{ width: 4, height: 12 + (index % 3) * 7, background: "var(--glint-1)", animationDelay: `${index * 0.14}s` }} />
                ))}
              </div>
            </div>
          )}
          {isHost && guests.length > 0 && (
            <div className="absolute top-3 right-3 flex flex-col items-end gap-2">
              {guests.map((guest) => (
                <div
                  key={guest.id}
                  onClick={() => togglePinGuest(guest.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") togglePinGuest(guest.id); }}
                  className="relative rounded-xl overflow-hidden press"
                  style={{ width: guests.length === 1 ? 96 : 72, aspectRatio: "3 / 4", border: pinnedGuestId === guest.id ? "2px solid var(--glint-1)" : "1px solid rgba(255,255,255,0.8)", background: "#050807", cursor: "pointer" }}
                  title={pinnedGuestId === guest.id ? "Unpin guest" : "Pin guest"}
                >
                  <video
                    ref={(el) => {
                      const media = guestStreams[guest.id];
                      if (el && media && el.srcObject !== media) {
                        el.srcObject = media;
                        el.play?.().catch(() => {});
                      }
                    }}
                    autoPlay
                    playsInline
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute left-1 bottom-1 px-1.5 py-0.5 rounded-full font-body text-[9px] font-bold text-white" style={{ background: "rgba(5,8,7,0.7)" }}>@{guest.username}</span>
                  {pinnedGuestId === guest.id && (
                    <span className="absolute left-1 top-1 w-4 h-4 rounded-full flex items-center justify-center" style={{ background: "var(--glint-1)", color: "var(--void)" }}>
                      <Pin size={9} />
                    </span>
                  )}
                  <button onClick={(e) => { e.stopPropagation(); removeCohost(guest.id); }} aria-label={`Remove @${guest.username}`} className="absolute top-1 right-1 w-5 h-5 rounded-full flex items-center justify-center press" style={{ background: "rgba(5,8,7,0.78)" }}>
                    <X size={11} color="#fff" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {isHost && guestRequests.length > 0 && (
            <div className="absolute top-3 left-3 flex flex-col gap-2 w-[210px]">
              {guestRequests.map((user) => (
                <div key={user.id} className="rounded-xl p-2" style={{ background: "rgba(8,11,10,0.88)", border: "1px solid var(--hairline)" }}>
                  <div className="flex items-center gap-2 mb-1.5">
                    <div className="w-7 h-7 rounded-full overflow-hidden flex-shrink-0" style={{ background: `linear-gradient(135deg, ${gradientFor(user.id)[0]}, ${gradientFor(user.id)[1]})` }}>
                      {avatarSrc(user.avatarUrl) && <img src={avatarSrc(user.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                    </div>
                    <p className="font-body text-[11px] leading-tight min-w-0 flex-1" style={{ color: "#fff" }}>
                      <span className="font-semibold" style={{ color: "var(--glint-1)" }}>@{user.username}</span> wants to join
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <button onClick={() => acceptGuestRequest(user)} className="flex-1 rounded-full py-1.5 font-display text-[10px] font-bold press" style={{ background: "var(--glint-1)", color: "var(--void)" }}>Accept</button>
                    <button onClick={() => declineGuestRequest(user)} className="flex-1 rounded-full py-1.5 font-display text-[10px] font-bold press" style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}>Decline</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {isCohost && (
            <div className="absolute top-3 right-3 w-24 rounded-xl overflow-hidden" style={{ aspectRatio: "3 / 4", border: "1px solid rgba(255,255,255,0.8)", background: "#050807" }}>
              <video ref={hostRemoteVideoRef} autoPlay playsInline className="w-full h-full object-cover" />
              <span className="absolute left-1 bottom-1 px-1.5 py-0.5 rounded-full font-body text-[9px] font-bold text-white" style={{ background: "rgba(5,8,7,0.7)" }}>@{room?.host?.username || "host"}</span>
            </div>
          )}
          {(!isHost && status !== "live") && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center" style={{ background: "#050807" }}>
              {status === "ended" ? (
                <>
                  <p className="font-display text-[20px] font-bold" style={{ color: "var(--text-primary)" }}>This live has ended</p>
                  <button onClick={leaveLive} className="rounded-full px-5 py-2.5 font-display text-[13px] font-bold" style={{ background: "var(--gradient)", color: "var(--void)" }}>Back to live</button>
                </>
              ) : status === "error" ? (
                <>
                  <p className="font-display text-[20px] font-bold" style={{ color: "var(--text-primary)" }}>Couldn’t join</p>
                  <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{error}</p>
                  <button onClick={leaveLive} className="rounded-full px-5 py-2.5 font-display text-[13px] font-bold" style={{ background: "var(--gradient)", color: "var(--void)" }}>Back to live</button>
                </>
              ) : (
                <>
                  <Loader2 size={22} className="animate-spin" style={{ color: "var(--glint-1)" }} />
                  <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Connecting to @{room?.host?.username || "the host"}…</p>
                </>
              )}
            </div>
          )}
          {isHost && status === "connecting" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3" style={{ background: "rgba(5,8,7,0.72)" }}>
              <Loader2 size={22} className="animate-spin" style={{ color: "var(--glint-1)" }} />
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Starting your live…</p>
            </div>
          )}
          <div className="absolute left-3 right-3 bottom-3 flex flex-col gap-2">
            {chatBox}
            {isHost ? (
              <div className="flex items-center justify-center gap-2.5">
                {!room?.voiceOnly && (
                  <button onClick={openCohostPicker} disabled={guests.length + invitedIds.size >= MAX_LIVE_GUESTS} aria-label={guests.length ? "Manage guests" : "Invite guests"} className="w-11 h-11 rounded-full flex items-center justify-center press" style={{ background: guests.length ? "var(--accent-soft)" : "rgba(8,11,10,0.72)", border: guests.length ? "1px solid var(--glint-1)" : "1px solid var(--hairline)", color: guests.length ? "var(--glint-1)" : "var(--text-primary)", opacity: guests.length + invitedIds.size >= MAX_LIVE_GUESTS ? 0.5 : 1 }}>
                    <UserPlus size={18} />
                  </button>
                )}
                <button onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} className="w-11 h-11 rounded-full flex items-center justify-center press" style={{ background: "rgba(8,11,10,0.72)", border: "1px solid var(--hairline)", color: "var(--text-primary)" }}>
                  {muted ? <MicOff size={18} /> : <Mic size={18} />}
                </button>
                {!room?.voiceOnly && (
                  <>
                    <button onClick={flipLiveCamera} aria-label="Flip camera" className="w-11 h-11 rounded-full flex items-center justify-center press" style={{ background: "rgba(8,11,10,0.72)", border: "1px solid var(--hairline)", color: "var(--text-primary)" }}>
                      <SwitchCamera size={18} />
                    </button>
                    <button onClick={toggleDualCamera} aria-label={dual ? "Use one camera" : "Use both cameras"} className="w-11 h-11 rounded-full flex items-center justify-center press" style={{ background: dual ? "var(--accent-soft)" : "rgba(8,11,10,0.72)", border: dual ? "1px solid var(--glint-1)" : "1px solid var(--hairline)", color: dual ? "var(--glint-1)" : "var(--text-primary)" }}>
                      <Camera size={18} />
                    </button>
                    <button onClick={toggleCamera} aria-label={cameraOn ? "Turn camera off" : "Turn camera on"} className="w-11 h-11 rounded-full flex items-center justify-center press" style={{ background: "rgba(8,11,10,0.72)", border: "1px solid var(--hairline)", color: "var(--text-primary)" }}>
                      {cameraOn ? <Video size={18} /> : <VideoOff size={18} />}
                    </button>
                  </>
                )}
                <button onClick={endLive} className="rounded-full px-5 h-11 font-display text-[13px] font-bold press" style={{ background: "var(--danger)", color: "#fff" }}>End live</button>
              </div>
            ) : isCohost ? (
              <div className="flex items-center justify-center gap-2.5">
                <button onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} className="w-11 h-11 rounded-full flex items-center justify-center press" style={{ background: "rgba(8,11,10,0.72)", border: "1px solid var(--hairline)", color: "var(--text-primary)" }}>
                  {muted ? <MicOff size={18} /> : <Mic size={18} />}
                </button>
                <button onClick={flipLiveCamera} aria-label="Flip camera" className="w-11 h-11 rounded-full flex items-center justify-center press" style={{ background: "rgba(8,11,10,0.72)", border: "1px solid var(--hairline)", color: "var(--text-primary)" }}>
                  <SwitchCamera size={18} />
                </button>
                <button onClick={toggleCamera} aria-label={cameraOn ? "Turn camera off" : "Turn camera on"} className="w-11 h-11 rounded-full flex items-center justify-center press" style={{ background: "rgba(8,11,10,0.72)", border: "1px solid var(--hairline)", color: "var(--text-primary)" }}>
                  {cameraOn ? <Video size={18} /> : <VideoOff size={18} />}
                </button>
                <button onClick={leaveLive} className="rounded-full px-5 h-11 font-display text-[13px] font-bold press" style={{ background: "var(--danger)", color: "#fff" }}>Leave</button>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2">
                {status === "live" && !mutedByHost && !room?.voiceOnly && (
                  <button onClick={askToJoin} className="rounded-full px-4 h-11 font-display text-[12px] font-bold press" style={{ background: joinRequested ? "rgba(8,11,10,0.78)" : "linear-gradient(135deg,var(--glint-1),var(--glint-2))", border: joinRequested ? "1px solid var(--hairline)" : "none", color: joinRequested ? "var(--glint-1)" : "var(--void)" }}>
                    {joinRequested ? "Request sent · cancel" : "Ask to join"}
                  </button>
                )}
                <button onClick={leaveLive} className="rounded-full px-5 h-11 font-display text-[13px] font-bold press" style={{ background: "rgba(8,11,10,0.78)", border: "1px solid var(--hairline)", color: "var(--text-primary)" }}>Leave live</button>
              </div>
            )}
          </div>
        </div>
        {moderationSheet}
        {liveToolsSheet}
        {cohostPickerSheet}
      </div>
    );
  }

  return (
    <div className="absolute inset-0 z-[75] flex flex-col" style={{ background: "var(--void)" }}>
      {header}
      <div className="flex-1 overflow-y-scroll px-4 pt-4 pb-8" style={{ scrollbarWidth: "none" }}>
        <div className="flex gap-2 mb-4">
          {[["now", "Live now"], ["past", "Your past lives"]].map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={`chip !py-1.5 !text-[12px] ${tab === id ? "chip--solid" : ""}`}>{label}</button>
          ))}
        </div>

        {tab === "now" && (
          <>
            <div className="rounded-2xl p-4 mb-4" style={{ background: "linear-gradient(135deg, rgba(194,242,119,0.16), rgba(63,174,136,0.1))", border: "1px solid var(--hairline)" }}>
              <div className="flex items-center gap-2 mb-1">
                <span className="w-2 h-2 rounded-full" style={{ background: "var(--danger)" }} />
                <p className="font-display text-[15px] font-bold" style={{ color: "var(--text-primary)" }}>Go live</p>
              </div>
              <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>{voiceOnly ? "Mic only, straight to the people who follow you. Viewers see your avatar and hear you." : "Camera and mic, straight to the people who follow you. Viewers can watch and chat."}</p>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={80}
                placeholder="What’s the live about?"
                aria-label="Live title"
                className="w-full rounded-xl px-3.5 py-2.5 font-body text-[13px] outline-none mb-2"
                style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              />
              <button
                onClick={() => setVoiceOnly((value) => !value)}
                aria-pressed={voiceOnly}
                className={`chip w-full mb-2 !text-[12px] ${voiceOnly ? "chip--solid" : ""}`}
              >
                <Mic size={13} /> {voiceOnly ? "Voice only · camera off" : "Voice only (no camera)"}
              </button>
              <button onClick={() => startLive()} disabled={!title.trim() || status === "connecting"} className="w-full rounded-full py-2.5 font-display text-[13px] font-bold press" style={{ background: title.trim() && status !== "connecting" ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "var(--surface-2)", color: title.trim() && status !== "connecting" ? "var(--void)" : "var(--text-muted)" }}>
                Start live
              </button>
              <button onClick={onScheduleLive} className="w-full py-2 mt-1 font-body text-[12px] press" style={{ color: "var(--text-muted)" }}>
                Schedule a live instead
              </button>
            </div>

            {error && <p className="font-body text-[12px] mb-3 text-center" style={{ color: "var(--danger)" }}>{error}</p>}
            <div className="flex items-center justify-between mb-2">
              <p className="font-body text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>Following · live now</p>
              <button onClick={loadRooms} className="font-body text-[11px]" style={{ color: "var(--glint-1)" }}>Refresh</button>
            </div>
            {loading ? (
              <p className="font-body text-[12px] py-6 text-center" style={{ color: "var(--text-muted)" }}>loading live rooms…</p>
            ) : rooms.length === 0 ? (
              <div className="rounded-2xl px-4 py-8 text-center" style={{ background: "var(--surface)" }}>
                <Video size={24} style={{ color: "var(--glint-1)", margin: "0 auto 8px" }} />
                <p className="font-body text-[13px] font-semibold mb-1" style={{ color: "var(--text-primary)" }}>No one you follow is live</p>
                <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Start one, or come back when a friend goes live.</p>
              </div>
            ) : rooms.map((r) => (
              <button
                key={r.id}
                onClick={() => joinLive(r)}
                className="relative w-full rounded-2xl overflow-hidden mb-3 text-left press"
                style={{
                  aspectRatio: "16 / 10",
                  background: `linear-gradient(135deg, ${gradientFor(r.host.id)[0]}, ${gradientFor(r.host.id)[1]})`,
                  border: "1px solid var(--hairline)",
                }}
              >
                <div className="absolute inset-0" style={{ background: "linear-gradient(0deg, rgba(5,8,7,0.84), rgba(5,8,7,0.04) 68%)" }} />
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 rounded-full overflow-hidden opacity-90" style={{ background: "rgba(5,8,7,0.2)", border: "1px solid rgba(255,255,255,0.2)" }}>
                  {avatarSrc(r.host.avatarUrl) && <img src={avatarSrc(r.host.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                </div>
                <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 px-2 py-1 rounded-full" style={{ background: "rgba(5,8,7,0.58)", border: "1px solid rgba(255,255,255,0.14)" }}>
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--danger)" }} />
                  <span className="font-body text-[10px] font-bold uppercase tracking-wider text-white">live</span>
                  <span className="flex items-center gap-1 font-body text-[10px] text-white/80"><Eye size={10} /> {formatCount(r.viewerCount)}</span>
                </div>
                <div className="absolute left-3 right-3 bottom-3 flex items-end gap-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-[15px] font-bold truncate text-white">{r.title}</p>
                    <p className="font-body text-[11px] truncate text-white/70">@{r.host.username}</p>
                  </div>
                  <span className="rounded-full px-3 py-1.5 font-display text-[11px] font-bold flex-shrink-0" style={{ background: "var(--glint-1)", color: "var(--void)" }}>Watch</span>
                </div>
              </button>
            ))}
          </>
        )}

        {tab === "past" && (
          <>
            {historyLoading ? (
              <p className="font-body text-[12px] py-6 text-center" style={{ color: "var(--text-muted)" }}>loading your lives…</p>
            ) : history.length === 0 ? (
              <div className="rounded-2xl px-4 py-8 text-center" style={{ background: "var(--surface)" }}>
                <Video size={24} style={{ color: "var(--glint-1)", margin: "0 auto 8px" }} />
                <p className="font-body text-[13px] font-semibold mb-1" style={{ color: "var(--text-primary)" }}>No past lives yet</p>
                <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>When you finish a live, it will show up here with its peak audience.</p>
              </div>
            ) : history.map((h) => (
              <div key={h.id} className="rounded-2xl px-4 py-3 mb-2" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                <div className="flex items-center gap-2 mb-1">
                  <p className="font-body text-[13px] font-semibold flex-1 min-w-0 truncate" style={{ color: "var(--text-primary)" }}>{h.title}</p>
                  <span className="font-body text-[10px] font-semibold uppercase tracking-wide flex-shrink-0" style={{ color: h.status === "LIVE" ? "var(--glint-1)" : "var(--text-muted)" }}>{h.status === "LIVE" ? "live" : "ended"}</span>
                </div>
                <p className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {formatPostedAgo(h.startedAt)} · {formatCount(h.peakViewers)} peak viewers · {formatCount(h.totalJoins)} joins
                </p>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function CallSheet({ session, onClose }) {
  const { callId, partner, type, incoming, offer } = session;
  const [status, setStatus] = useState(incoming ? "ringing" : "calling");
  const [error, setError] = useState(null);
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(type === "video");
  const [facing, setFacing] = useState("user");
  const [minimized, setMinimized] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [reactionOpen, setReactionOpen] = useState(false);
  const [reactionNotice, setReactionNotice] = useState(null);
  const screenStreamRef = useRef(null);
  const reactionTimerRef = useRef(null);
  const [silenced, setSilenced] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("Can’t talk right now — call you back?");
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const pendingIceRef = useRef([]);
  const endedRef = useRef(false);
  const connectedHapticRef = useRef(false);
  const endSoundPlayedRef = useRef(false);

  useEffect(() => {
    stopAllCallSounds();
    endSoundPlayedRef.current = false;
    return () => { stopCallLoops(); };
  }, []);

  useEffect(() => {
    if (status === "active" && !connectedHapticRef.current) {
      connectedHapticRef.current = true;
      hapticSuccess();
    }
  }, [status]);

  useEffect(() => {
    if (incoming && status === "ringing" && !silenced) startRingtoneSound();
    else stopRingtoneSound();
    if (!incoming && (status === "calling" || status === "connecting")) startConnectingSound();
    else stopConnectingSound();
  }, [incoming, status, silenced]);

  useEffect(() => {
    if (!["ended", "declined", "error"].includes(status) || endSoundPlayedRef.current) return;
    endSoundPlayedRef.current = true;
    playCallEndSound();
  }, [status]);

  const cleanup = useCallback((notify = false) => {
    if (endedRef.current) return;
    endedRef.current = true;
    if (!endSoundPlayedRef.current) {
      endSoundPlayedRef.current = true;
      playCallEndSound();
    }
    if (notify) dm.signal({ kind: "call-end", to: partner.id, callId });
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    try { pcRef.current?.close(); } catch { /* already closed */ }
    pcRef.current = null;
    pendingIceRef.current = [];
    onClose?.();
  }, [callId, partner.id, onClose]);

  useEffect(() => {
    const onAnswer = async (msg) => {
      if (msg.callId !== callId || msg.from !== partner.id) return;
      const pc = pcRef.current;
      if (!pc) return;
      try {
        await pc.setRemoteDescription(msg.sdp);
        for (const c of pendingIceRef.current) await pc.addIceCandidate(c).catch(() => {});
        pendingIceRef.current = [];
        setStatus("connecting");
      } catch {
        setError("Couldn’t connect the call");
        setStatus("error");
      }
    };
    const onIce = async (msg) => {
      if (msg.callId !== callId || msg.from !== partner.id) return;
      const candidate = msg.candidate;
      if (!candidate) return;
      const pc = pcRef.current;
      if (pc?.remoteDescription) {
        try { await pc.addIceCandidate(candidate); } catch { /* ignore */ }
      } else {
        pendingIceRef.current.push(candidate);
      }
    };
    const onEnd = (msg) => {
      if (msg.callId !== callId || msg.from !== partner.id) return;
      setStatus("ended");
      setTimeout(() => cleanup(false), 500);
    };
    const onReject = (msg) => {
      if (msg.callId !== callId || msg.from !== partner.id) return;
      setStatus("declined");
      setTimeout(() => cleanup(false), 700);
    };
    const onReaction = (msg) => {
      if (msg.callId !== callId || !msg.emoji) return;
      setReactionNotice({ emoji: msg.emoji, name: `@${partner.username}` });
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = setTimeout(() => setReactionNotice(null), 3200);
    };
    dm.on("call-answer", onAnswer);
    dm.on("call-ice", onIce);
    dm.on("call-end", onEnd);
    dm.on("call-reject", onReject);
    dm.on("call-reaction", onReaction);
    return () => {
      dm.off("call-answer", onAnswer);
      dm.off("call-ice", onIce);
      dm.off("call-end", onEnd);
      dm.off("call-reject", onReject);
      dm.off("call-reaction", onReaction);
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    };
  }, [callId, partner.id, cleanup]);

  const setupPeer = (stream) => {
    const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
    pcRef.current = pc;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    const attachRemote = () => {
      const remote = remoteStreamRef.current;
      if (!remote) return;
      if (remoteVideoRef.current && remoteVideoRef.current.srcObject !== remote) {
        remoteVideoRef.current.srcObject = remote;
        remoteVideoRef.current.play?.().catch(() => {});
      }
      if (remoteAudioRef.current && remoteAudioRef.current.srcObject !== remote) {
        remoteAudioRef.current.srcObject = remote;
        remoteAudioRef.current.play?.().catch(() => {});
      }
    };

    pc.onicecandidate = (e) => {
      if (e.candidate) dm.signal({ kind: "call-ice", to: partner.id, callId, candidate: e.candidate });
    };
    pc.ontrack = (e) => {
      remoteStreamRef.current = e.streams[0] ?? remoteStreamRef.current;
      attachRemote();
      setStatus("active");
    };
    let disconnectTimer = null;
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        if (disconnectTimer) { clearTimeout(disconnectTimer); disconnectTimer = null; }
        attachRemote();
        setStatus("active");
      }
      if (pc.connectionState === "failed") {
        setError("The call dropped");
        setStatus("error");
        setTimeout(() => cleanup(false), 800);
        return;
      }
      // ICE can briefly report "disconnected" when the app is backgrounded,
      // the network changes, or a camera switch swaps tracks. Give it a few
      // seconds to recover before ending the call.
      if (pc.connectionState === "disconnected" && !disconnectTimer) {
        disconnectTimer = setTimeout(() => {
          disconnectTimer = null;
          if (pc.connectionState === "disconnected" || pc.connectionState === "failed") {
            setError("The call dropped");
            setStatus("error");
            setTimeout(() => cleanup(false), 800);
          }
        }, 6000);
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
        attachRemote();
        setStatus("active");
      }
    };
    return pc;
  };

  const getMedia = async () => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This device can’t access the camera or microphone");
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: { ideal: true }, noiseSuppression: { ideal: true }, autoGainControl: { ideal: true } },
      video: type === "video" ? { facingMode: facing } : false,
    });
    localStreamRef.current = stream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
      localVideoRef.current.play?.().catch(() => {});
    }
    return stream;
  };

  const startOutgoing = async () => {
    hapticSelect();
    try {
      setStatus("calling");
      const stream = await getMedia();
      const pc = setupPeer(stream);
      const localOffer = await pc.createOffer();
      await pc.setLocalDescription(localOffer);
      dm.signal({ kind: "call-offer", to: partner.id, callId, callType: type, sdp: pc.localDescription });
    } catch (err) {
      setError(err?.message || "Couldn’t start the call");
      setStatus("error");
    }
  };

  const acceptIncoming = async () => {
    try {
      setStatus("connecting");
      const stream = await getMedia();
      const pc = setupPeer(stream);
      await pc.setRemoteDescription(offer);
      for (const c of pendingIceRef.current) await pc.addIceCandidate(c).catch(() => {});
      pendingIceRef.current = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      dm.signal({ kind: "call-answer", to: partner.id, callId, sdp: pc.localDescription });
    } catch (err) {
      setError(err?.message || "Couldn’t join the call");
      setStatus("error");
    }
  };

  useEffect(() => {
    if (!incoming) startOutgoing();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // iOS may pause a media element that was hidden when srcObject was attached;
  // kick playback again when the remote video becomes visible.
  useEffect(() => {
    if (status !== "active") return;
    const v = remoteVideoRef.current;
    const a = remoteAudioRef.current;
    if (v?.srcObject) v.play?.().catch(() => {});
    if (a?.srcObject) a.play?.().catch(() => {});
  }, [status]);

  // Re-attach media when the sheet expands or the call becomes active. The
  // minimized card reuses the same video and audio elements, so swapping
  // layouts never drops playback.
  useEffect(() => {
    const local = localStreamRef.current;
    if (localVideoRef.current && local && !screenSharing) {
      if (localVideoRef.current.srcObject !== local) localVideoRef.current.srcObject = local;
      localVideoRef.current.play?.().catch(() => {});
    }
    const remote = remoteStreamRef.current;
    if (remoteVideoRef.current && remote) {
      if (remoteVideoRef.current.srcObject !== remote) remoteVideoRef.current.srcObject = remote;
      remoteVideoRef.current.play?.().catch(() => {});
    }
    if (remoteAudioRef.current && remote) {
      if (remoteAudioRef.current.srcObject !== remote) remoteAudioRef.current.srcObject = remote;
      remoteAudioRef.current.play?.().catch(() => {});
    }
  }, [minimized, status, screenSharing]);

  // The default ringtone is handled by callSounds. Vibration stays separate
  // and best-effort because some browsers ignore it.
  useEffect(() => {
    if (!incoming || status !== "ringing" || silenced) return undefined;
    const vibrate = () => navigator.vibrate?.([400, 200, 400, 200, 400]);
    vibrate();
    const vibTimer = setInterval(vibrate, 2600);
    return () => {
      clearInterval(vibTimer);
      navigator.vibrate?.(0);
    };
  }, [incoming, status, silenced]);

  const toggleMute = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !muted;
    stream.getAudioTracks().forEach((t) => { t.enabled = !next; });
    setMuted(next);
  };

  const toggleCamera = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !cameraOn;
    stream.getVideoTracks().forEach((t) => { t.enabled = next; });
    setCameraOn(next);
  };

  const flipCallCamera = async () => {
    if (type !== "video" || !localStreamRef.current) return;
    if (screenStreamRef.current) await stopScreenShare();
    const next = facing === "user" ? "environment" : "user";
    try {
      const video = await navigator.mediaDevices.getUserMedia({ video: { facingMode: next }, audio: false });
      const newTrack = video.getVideoTracks()[0];
      const old = localStreamRef.current;
      const oldTrack = old.getVideoTracks()[0];
      const sender = pcRef.current?.getSenders().find((item) => item.track === oldTrack)
        ?? pcRef.current?.getSenders().find((item) => item.track?.kind === "video");
      if (sender) await sender.replaceTrack(newTrack).catch(() => {});
      newTrack.enabled = cameraOn;
      const combined = new MediaStream([newTrack, ...(old.getAudioTracks() ?? [])]);
      localStreamRef.current = combined;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = combined;
        localVideoRef.current.play?.().catch(() => {});
      }
      oldTrack?.stop();
      setFacing(next);
    } catch {
      toast("Couldn’t switch cameras", { tone: "error" });
    }
  };

  const stopScreenShare = async () => {
    const sender = pcRef.current?.getSenders().find((item) => item.track?.kind === "video");
    const cameraTrack = localStreamRef.current?.getVideoTracks?.()[0];
    if (sender && cameraTrack) await sender.replaceTrack(cameraTrack).catch(() => {});
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current = null;
    setScreenSharing(false);
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play?.().catch(() => {});
    }
  };

  const toggleScreenShare = async () => {
    if (type !== "video") return;
    if (screenStreamRef.current) { await stopScreenShare(); return; }
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Screen sharing isn’t available on this device");
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = display.getVideoTracks()[0];
      if (!track) throw new Error("No screen was shared");
      const sender = pcRef.current?.getSenders().find((item) => item.track?.kind === "video");
      if (sender) await sender.replaceTrack(track);
      screenStreamRef.current = display;
      setScreenSharing(true);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = display;
        localVideoRef.current.play?.().catch(() => {});
      }
      track.addEventListener("ended", () => { void stopScreenShare(); }, { once: true });
    } catch (err) {
      toast(err?.message || "Couldn’t share your screen", { tone: "error" });
    }
  };


  const sendReaction = (emoji) => {
    setReactionOpen(false);
    dm.signal({ kind: "call-reaction", to: partner.id, callId, emoji });
    setReactionNotice({ emoji, name: "You" });
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = setTimeout(() => setReactionNotice(null), 3200);
  };

  const rejectIncoming = () => {
    dm.signal({ kind: "call-reject", to: partner.id, callId });
    cleanup(false);
  };

  const sendReply = () => {
    const text = replyText.trim() || "Can’t talk right now.";
    dm.send(partner.id, text, `call-reply-${Date.now()}`);
    dm.signal({ kind: "call-reject", to: partner.id, callId });
    cleanup(false);
  };

  const end = () => { hapticTap(); cleanup(true); };

  const avatar = avatarSrc(partner.avatarUrl);
  const showRemoteVideo = type === "video" && status === "active";

  return (
    <div className={minimized ? "fixed bottom-24 right-3 z-[70] w-36 rounded-2xl overflow-hidden shadow-2xl" : "absolute inset-0 z-[70] flex flex-col"} style={{ background: "#050807", border: minimized ? "1px solid rgba(255,255,255,0.18)" : undefined }}>
      <div className={minimized ? "relative w-36 h-48" : "relative flex-1 overflow-hidden"}>
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          muted
          className={showRemoteVideo ? "absolute inset-0 w-full h-full object-cover" : "absolute w-px h-px opacity-0 pointer-events-none"}
        />
        <audio
          ref={remoteAudioRef}
          autoPlay
          playsInline
          style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
        />

        {!showRemoteVideo && !minimized && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
            <div className="relative">
              {status === "ringing" && !silenced && (
                <div className="absolute -inset-3 rounded-full" style={{ border: "2px solid rgba(194,242,119,0.4)", animation: "glintPulse 1.6s ease-in-out infinite" }} />
              )}
              <div className="w-28 h-28 rounded-full overflow-hidden flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${gradientFor(partner.id)[0]}, ${gradientFor(partner.id)[1]})` }}>
                {avatar ? <img src={avatar} alt="" className="w-full h-full object-cover" /> : <User size={44} color="var(--void)" />}
              </div>
            </div>
            <p className="font-display text-[20px] font-bold" style={{ color: "#fff" }}>@{partner.username}</p>
            <p className="font-body text-[13px]" style={{ color: "rgba(255,255,255,0.7)" }}>
              {status === "ringing" ? (silenced ? `Silenced ${type} call` : `${partner.displayName || partner.username} is ringing you`) :
               status === "calling" ? "Calling…" :
               status === "connecting" ? "Connecting…" :
               status === "declined" ? "Call declined" :
               status === "ended" ? "Call ended" :
               status === "error" ? (error || "Call failed") :
               type === "video" ? "Video call" : "Audio call"}
            </p>
            {status === "ringing" && type === "video" && (
              <p className="font-body text-[12px]" style={{ color: "rgba(255,255,255,0.55)" }}>Their camera starts when you answer</p>
            )}
          </div>
        )}

        {type === "video" && (
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            className={minimized ? "absolute top-2 right-2 w-10 h-14 rounded-lg object-cover" : "absolute top-4 right-4 w-24 h-32 rounded-2xl object-cover"}
            style={{ background: "#000", border: "1px solid rgba(255,255,255,0.18)" }}
          />
        )}

        {reactionNotice && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-3 py-2 rounded-full" style={{ background: "rgba(5,8,7,0.84)", border: "1px solid var(--hairline)" }} aria-label={`${reactionNotice.name} reacted ${reactionNotice.emoji}`}>
            <span className="text-[20px] leading-none">{reactionNotice.emoji}</span>
            <span className="font-body text-[11px] font-semibold" style={{ color: "var(--text-primary)" }}>{reactionNotice.name}</span>
          </div>
        )}

        {minimized && !showRemoteVideo && (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
            <div className="w-10 h-10 rounded-full overflow-hidden mb-1" style={{ background: `linear-gradient(135deg, ${gradientFor(partner.id)[0]}, ${gradientFor(partner.id)[1]})` }}>
              {avatar ? <img src={avatar} alt="" className="w-full h-full object-cover" /> : <User size={18} color="var(--void)" />}
            </div>
            <p className="font-body text-[10px] font-semibold" style={{ color: "#fff" }}>
              {status === "calling" ? "Calling…" : status === "connecting" ? "Connecting…" : status === "ended" ? "Call ended" : status === "declined" ? "Declined" : status === "error" ? "Call failed" : "@" + partner.username}
            </p>
          </div>
        )}

        {status === "ringing" && (
          <>
            <div className="absolute inset-x-0 bottom-28 flex items-center justify-center gap-5">
              <button onClick={rejectIncoming} aria-label="Decline call" className="w-16 h-16 rounded-full flex items-center justify-center" style={{ background: "#FF5A5F" }}>
                <PhoneOff size={26} color="#fff" />
              </button>
              <button onClick={acceptIncoming} aria-label="Answer call" className="w-16 h-16 rounded-full flex items-center justify-center" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
                {type === "video" ? <Video size={26} color="var(--void)" /> : <Phone size={26} color="var(--void)" />}
              </button>
            </div>
            <div className="absolute inset-x-0 bottom-10 flex items-center justify-center gap-3">
              <button
                onClick={() => setSilenced(true)}
                disabled={silenced}
                className="px-4 py-2 rounded-full font-body text-[12px] font-semibold"
                style={{ background: "rgba(255,255,255,0.12)", color: silenced ? "rgba(255,255,255,0.4)" : "#fff" }}
              >
                {silenced ? "Silenced" : "Silence"}
              </button>
              <button
                onClick={() => setReplyOpen(true)}
                className="px-4 py-2 rounded-full font-body text-[12px] font-semibold"
                style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}
              >
                Reply with message
              </button>
            </div>
          </>
        )}

        {reactionOpen && !minimized && (
          <div className="absolute inset-x-0 bottom-28 z-10 flex items-center justify-center gap-1.5">
            {["👍", "❤️", "😂", "👏", "🔥"].map((emoji) => (
              <button key={emoji} onClick={() => sendReaction(emoji)} aria-label={`React ${emoji}`} className="w-10 h-10 rounded-full flex items-center justify-center text-[20px] press" style={{ background: "rgba(255,255,255,0.16)" }}>
                {emoji}
              </button>
            ))}
          </div>
        )}
        {!minimized && status !== "ringing" && status !== "ended" && status !== "declined" && status !== "error" && (
          <div className="absolute inset-x-0 bottom-8 flex items-center justify-center gap-4">
            <button onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} className="w-14 h-14 rounded-full flex items-center justify-center" style={{ background: "rgba(255,255,255,0.12)" }}>
              {muted ? <MicOff size={22} color="#fff" /> : <Mic size={22} color="#fff" />}
            </button>
            {type === "video" && (
              <button onClick={toggleCamera} aria-label={cameraOn ? "Turn camera off" : "Turn camera on"} className="w-14 h-14 rounded-full flex items-center justify-center" style={{ background: "rgba(255,255,255,0.12)" }}>
                {cameraOn ? <Video size={22} color="#fff" /> : <VideoOff size={22} color="#fff" />}
              </button>
            )}
            {type === "video" && (
              <button onClick={flipCallCamera} aria-label="Flip camera" className="w-14 h-14 rounded-full flex items-center justify-center" style={{ background: "rgba(255,255,255,0.12)" }}>
                <SwitchCamera size={22} color="#fff" />
              </button>
            )}
            {type === "video" && Boolean(navigator.mediaDevices?.getDisplayMedia) && (
              <button onClick={toggleScreenShare} aria-label={screenSharing ? "Stop sharing screen" : "Share screen"} className="w-14 h-14 rounded-full flex items-center justify-center" style={{ background: screenSharing ? "var(--glint-1)" : "rgba(255,255,255,0.12)" }}>
                <MonitorSmartphone size={22} color={screenSharing ? "var(--void)" : "#fff"} />
              </button>
            )}
            <button onClick={() => setReactionOpen((open) => !open)} aria-label="Send a reaction" className="w-14 h-14 rounded-full flex items-center justify-center" style={{ background: reactionOpen ? "var(--glint-1)" : "rgba(255,255,255,0.12)" }}>
              <Smile size={22} color={reactionOpen ? "var(--void)" : "#fff"} />
            </button>
            <button onClick={() => setMinimized(true)} aria-label="Minimize call" className="w-14 h-14 rounded-full flex items-center justify-center" style={{ background: "rgba(255,255,255,0.12)" }}>
              <Minimize2 size={22} color="#fff" />
            </button>
            <button onClick={end} aria-label="End call" className="w-16 h-16 rounded-full flex items-center justify-center" style={{ background: "#FF5A5F" }}>
              <PhoneOff size={24} color="#fff" />
            </button>
          </div>
        )}

        {minimized && (
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 p-1.5" style={{ background: "linear-gradient(0deg, rgba(5,8,7,0.92), transparent)" }}>
            <button onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: muted ? "var(--danger)" : "rgba(255,255,255,0.18)" }}>
              {muted ? <MicOff size={14} color="#fff" /> : <Mic size={14} color="#fff" />}
            </button>
            <button onClick={() => setMinimized(false)} aria-label="Expand call" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(255,255,255,0.18)" }}>
              <Maximize2 size={14} color="#fff" />
            </button>
            <button onClick={end} aria-label="End call" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "#FF5A5F" }}>
              <PhoneOff size={14} color="#fff" />
            </button>
          </div>
        )}

        {(status === "ended" || status === "declined" || status === "error") && !minimized && (
          <div className="absolute inset-x-0 bottom-10 flex items-center justify-center">
            <button onClick={() => cleanup(false)} className="chip chip--solid px-6 h-12">Close</button>
          </div>
        )}

        {replyOpen && (
          <div className="absolute inset-0 z-20 flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setReplyOpen(false)}>
            <div className="rounded-t-3xl p-5" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
              <h3 className="font-display text-[18px] font-bold mb-1" style={{ color: "var(--text-primary)" }}>Reply to @{partner.username}</h3>
              <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>They’ll get a message and the call will decline.</p>
              <textarea
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                rows={3}
                maxLength={280}
                className="w-full rounded-2xl px-3.5 py-3 font-body text-[13px] outline-none resize-none mb-3"
                style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              />
              <div className="flex flex-wrap gap-2 mb-3">
                {["Can’t talk right now", "Call you back?", "In a meeting"].map((preset) => (
                  <button key={preset} onClick={() => setReplyText(preset)} className="chip !py-1 !text-[12px]">{preset}</button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => setReplyOpen(false)} className="chip flex-1 h-11">Cancel</button>
                <button onClick={sendReply} className="chip chip--solid flex-1 h-11">Send &amp; decline</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function NotificationsPanel({ onClose, onOpenPulse, onOpenComment }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const data = await api.getNotifications();
      setItems(data.notifications ?? []);
      // Opening the feed auto-reads it, matching every mainstream activity
      // feed. Only clear the "unread" styling after we've shown the rows.
      setItems((prev) => prev.map((n) => ({ ...n, isUnread: false })));
      await api.markNotificationsRead();
    } catch {
      /* feed is best-effort */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    dm.on("notify", load);
    dm.on("open", load);
    return () => {
      dm.off("notify", load);
      dm.off("open", load);
    };
  }, [load]);

  const handleTap = async (n) => {
    if (n.isUnread) {
      await api.markNotificationsRead(n.id);
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, isUnread: false } : x)));
    }
    if (n.comment?.id && n.pulse?.id && onOpenComment) {
      onOpenComment(n.pulse.id, n.comment.id);
    } else if (n.pulse?.id) {
      onOpenPulse(n.pulse.id);
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-1 px-3 pt-3 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Close" className="icon-button"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <div className="flex-1">
          <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>Notifications</h2>
        </div>
        {items.length > 0 && (
          <span className="chip" style={{ height: 28, padding: "0 10px" }}>{items.length}</span>
        )}
      </div>
      <div className="flex-1 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
        {loading && <p className="font-body text-xs px-4 py-6" style={{ color: "var(--text-muted)" }}>Loading notifications…</p>}
        {!loading && items.length === 0 && (
          <p className="font-body text-xs px-4 py-6 leading-relaxed" style={{ color: "var(--text-muted)" }}>
            Nothing here yet. Likes, comments, and follows will show up the
            moment they happen.
          </p>
        )}
        {items.map((n) => {
          const meta = NOTIFICATION_META[n.type] ?? { icon: CircleDashed, color: "var(--glint-2)", text: () => "Something happened" };
          const Icon = meta.icon;
          return (
            <button
              key={n.id}
              onClick={() => handleTap(n)}
              className="w-full text-left flex items-start gap-3 px-4 py-3"
              style={{ background: n.isUnread ? "var(--accent-faint)" : "transparent" }}
            >
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0"
                style={{ background: `linear-gradient(135deg, var(--glint-1), var(--glint-2))` }}
              >
                <div className="w-[30px] h-[30px] rounded-full flex items-center justify-center" style={{ background: "var(--void)" }}>
                  <Icon size={15} color={n.isUnread ? meta.color : "var(--text-muted)"} />
                </div>
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-body text-[12px] leading-snug" style={{ color: "var(--text-primary)" }}>
                  {n.actor ? meta.text(n.actor) : meta.text({ displayName: "Someone" })}
                </p>
                {n.comment && n.comment.type === "TEXT" && (
                  <p className="font-body text-[12px] mt-0.5 truncate" style={{ color: "var(--text-muted)" }}>
                    “{n.comment.content}”
                  </p>
                )}
                {n.comment && n.comment.type !== "TEXT" && (
                  <p className="font-body text-[12px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                    {n.comment.type === "GIF" ? "sent a GIF" : "sent a sticker"}
                  </p>
                )}
                {n.pulse?.caption && (
                  <p className="font-body text-[12px] mt-0.5 truncate" style={{ color: "var(--glint-2)" }}>
                    on “{n.pulse.caption}”
                  </p>
                )}
                <p className="font-body text-[12px] mt-0.5" style={{ color: "var(--text-muted)" }}>{timeAgo(n.createdAt)}</p>
              </div>
              {n.isUnread && <span className="w-2 h-2 rounded-full mt-1.5 flex-shrink-0" style={{ background: "var(--glint-1)" }} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Comments — real thread, text/GIF/sticker. Reachable from the comment icon
// on any Pulse.
// ---------------------------------------------------------------------------

function timeAgo(dateString) {
  const diffMs = Date.now() - new Date(dateString).getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function CommentContent({ comment, hiddenWords = [] }) {
  const [revealed, setRevealed] = useState(false);
  const hiddenMatch = comment.type === "TEXT" && hiddenWords.find((word) => word && comment.content?.toLowerCase().includes(word.toLowerCase()));
  if (hiddenMatch && !revealed) {
    return (
      <button onClick={() => setRevealed(true)} className="font-body text-[12px] mt-1 px-2.5 py-1 rounded-full" style={{ background: "var(--surface-2)", color: "var(--text-muted)", border: "1px solid var(--hairline)" }}>
        Hidden by your word filter · Show
      </button>
    );
  }
  if (comment.type === "GIF") {
    return <img src={comment.content} alt="" className="rounded-xl mt-1 max-w-[160px]" />;
  }
  if (comment.type === "STICKER") {
    if (giphyStickerUrl(comment.content)) {
      return <img src={comment.content} alt="" className="rounded-xl mt-1 max-w-[180px] max-h-[180px] object-contain" />;
    }
    const sticker = STICKER_MAP[comment.content];
    return (
      <div
        className="w-12 h-12 rounded-full flex items-center justify-center mt-1 p-0.5"
        style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}
      >
        <div className="w-full h-full rounded-full flex items-center justify-center text-xl" style={{ background: "var(--void)" }}>
          {sticker?.emoji ?? "?"}
</div>
    </div>
  );
}

const parts = comment.content.split(/(@[a-z0-9_.]{3,20})/gi);
return (
  <p className="font-body text-[13px]" style={{ color: "var(--text-primary)" }}>
    {parts.map((part, i) => (/^@[a-z0-9_.]{3,20}$/i.test(part)
      ? <span key={i} style={{ color: "var(--glint-1)", fontWeight: 600 }}>{part}</span>
      : part))}
  </p>
);
}

function GifPicker({ onSelect, onClose }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const configured = isGifSearchConfigured();

  useEffect(() => {
    if (!configured) return;
    let cancelled = false;
    setLoading(true);
    const fetcher = query.trim() ? searchGifs(query) : trendingGifs();
    fetcher
      .then((r) => { if (!cancelled) setResults(r); })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [query, configured]);

  return (
    <div className="absolute inset-0 z-50 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
        <button onClick={onClose} aria-label="Close" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <div className="flex-1 flex items-center gap-2 rounded-full px-3.5 py-2" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
          <Search size={15} style={{ color: "var(--text-muted)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search GIFs"
            autoFocus
            className="flex-1 bg-transparent outline-none font-body text-[13px]"
            style={{ color: "var(--text-primary)" }}
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-scroll px-2" style={{ scrollbarWidth: "none" }}>
        {!configured && (
          <p className="font-body text-xs text-center px-6 py-8" style={{ color: "var(--text-muted)" }}>
            GIF search isn’t set up yet — add VITE_GIPHY_API_KEY to .env (free key from GIPHY's developer dashboard).
          </p>
        )}
        {configured && error && (
          <p className="font-body text-xs text-center px-6 py-8" style={{ color: "var(--text-muted)" }}>couldn’t load GIFs: {error}</p>
        )}
        {configured && loading && (
          <p className="font-body text-xs text-center py-8" style={{ color: "var(--text-muted)" }}>searching…</p>
        )}
        {configured && !loading && !error && (
          <div className="grid grid-cols-2 gap-1.5 py-2">
            {results.map((g) => (
              <button key={g.id} onClick={() => onSelect(g.url)} className="rounded-xl overflow-hidden">
                <img src={g.previewUrl} alt="" className="w-full h-24 object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StickerPicker({ onSelect, onClose }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const configured = isStickerSearchConfigured();

  useEffect(() => {
    if (!configured) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const fetcher = query.trim() ? searchStickers(query) : trendingStickers();
    fetcher
      .then((r) => { if (!cancelled) setResults(r); })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [query, configured]);

  return (
    <div className="absolute inset-0 z-50 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
        <button onClick={onClose} aria-label="Close" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <div className="flex-1 flex items-center gap-2 rounded-full px-3.5 py-2" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
          <Search size={15} style={{ color: "var(--text-muted)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search stickers"
            aria-label="Search stickers"
            autoFocus
            className="flex-1 bg-transparent outline-none font-body text-[13px]"
            style={{ color: "var(--text-primary)" }}
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-scroll px-2" style={{ scrollbarWidth: "none" }}>
        {!configured && (
          <p className="font-body text-xs text-center px-6 py-8" style={{ color: "var(--text-muted)" }}>
            Sticker search isn’t set up yet — add VITE_GIPHY_API_KEY to .env.
          </p>
        )}
        {configured && error && (
          <p className="font-body text-xs text-center px-6 py-8" style={{ color: "var(--text-muted)" }}>couldn’t load stickers: {error}</p>
        )}
        {configured && loading && (
          <p className="font-body text-xs text-center py-8" style={{ color: "var(--text-muted)" }}>loading stickers…</p>
        )}
        {configured && !loading && !error && (
          <div className="grid grid-cols-3 gap-1.5 py-2">
            {results.map((s) => (
              <button
                key={s.id}
                onClick={() => onSelect(s.url)}
                className="rounded-xl overflow-hidden p-1.5 flex items-center justify-center"
                style={{ background: "var(--surface)", minHeight: 128 }}
                aria-label={`Send ${s.title}`}
              >
                <img src={s.previewUrl} alt="" className="w-full h-28 object-contain" loading="lazy" />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+18px)] text-center">
        <a href="https://giphy.com" target="_blank" rel="noreferrer" className="font-body text-[10px] font-semibold uppercase" style={{ color: "var(--text-muted)", letterSpacing: "0.12em" }}>
          Powered by GIPHY
        </a>
      </div>
    </div>
  );
}

// Keep bottom sheets above the on-screen keyboard. visualViewport shrinks on
// both iOS and Android when the keyboard opens; the gap is the inset we lift.
function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const update = () => {
      const gap = Math.max(0, window.innerHeight - vv.height - (vv.offsetTop || 0));
      setInset(gap > 80 ? Math.round(gap) : 0);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    window.addEventListener("orientationchange", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);
  return inset;
}

function CommentsPanel({ pulseId, currentUser, onClose, onCommentCountChange, initialCommentId }) {
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [picker, setPicker] = useState(null); // 'gif' | 'sticker' | null
  const [posting, setPosting] = useState(false);
  const [reportingCommentId, setReportingCommentId] = useState(null);
  const [replyingTo, setReplyingTo] = useState(null); // { id, username } | null
  const [quickStickers, setQuickStickers] = useState([]);
  const stickersConfigured = isStickerSearchConfigured();
  const commentInputRef = useRef(null);
  const keyboardInset = useKeyboardInset();

  useEffect(() => {
    let cancelled = false;
    api.getComments(pulseId)
      .then((c) => { if (!cancelled) setComments(c); })
      .catch((err) => { console.error("Failed to load comments:", err); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [pulseId]);

  // A few trending GIPHY stickers make the quick-reaction row useful without
  // opening the full picker. The module caches the result for five minutes.
  useEffect(() => {
    if (!stickersConfigured) return undefined;
    let cancelled = false;
    trendingStickers(4)
      .then((items) => { if (!cancelled) setQuickStickers(items); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [stickersConfigured]);

  // Deep link from a comment notification: scroll the target into view and
  // flash it briefly so the person knows exactly which comment was meant.
  useEffect(() => {
    if (!initialCommentId || loading) return undefined;
    const timer = setTimeout(() => {
      const el = document.getElementById(`comment-${initialCommentId}`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("comment-highlight");
      setTimeout(() => el.classList.remove("comment-highlight"), 2600);
    }, 120);
    return () => clearTimeout(timer);
  }, [initialCommentId, loading, comments]);

  const submit = async (content, type = "TEXT", parentId = replyingTo?.id ?? null) => {
    if (posting) return;
    hapticSend();
    setPosting(true);
    try {
      const comment = await api.postComment(pulseId, { content, type, parentId });
      setComments((c) => [...c, comment]);
      onCommentCountChange(1);
      if (type === "TEXT") setText("");
      setPicker(null);
      setReplyingTo(null);
    } catch (err) {
      hapticWarning();
      console.error("Failed to post comment:", err);
      toast(err.message || "Couldn’t post that comment", { tone: "error" });
    } finally {
      setPosting(false);
    }
  };

  const handleDelete = async (comment) => {
    try {
      await api.deleteComment(comment.id);
      const removedReplies = comments.filter((x) => x.parentId === comment.id).length;
      setComments((c) => c.filter((x) => x.id !== comment.id && x.parentId !== comment.id));
      onCommentCountChange(-(1 + removedReplies));
    } catch (err) {
      console.error("Failed to delete comment:", err);
      toast("Couldn’t delete that comment", { tone: "error" });
    }
  };

  const startReply = (comment) => {
    setReplyingTo({ id: comment.parentId ?? comment.id, username: comment.user.username });
    setTimeout(() => commentInputRef.current?.focus(), 0);
  };

  const toggleCommentLike = async (comment) => {
    hapticTap();
    const nextLiked = !comment.likedByMe;
    setComments((list) => list.map((c) => c.id === comment.id
      ? { ...c, likedByMe: nextLiked, likesCount: Math.max(0, (c.likesCount ?? 0) + (nextLiked ? 1 : -1)) }
      : c));
    try {
      const result = await api.toggleCommentLike(comment.id);
      setComments((list) => list.map((c) => c.id === comment.id
        ? { ...c, likedByMe: result.liked, likesCount: result.likesCount }
        : c));
    } catch (err) {
      setComments((list) => list.map((c) => c.id === comment.id
        ? { ...c, likedByMe: comment.likedByMe, likesCount: comment.likesCount }
        : c));
      toast(err.message || "Couldn't update that like", { tone: "error" });
    }
  };

  const renderComment = (c, isReply = false) => (
    <div key={c.id} id={`comment-${c.id}`} data-comment-id={c.id} className={`flex items-start gap-3 py-2.5 ${isReply ? "ml-10" : ""}`}>
      <div className={`${isReply ? "w-7 h-7" : "w-9 h-9"} rounded-full flex-shrink-0 overflow-hidden`} style={{ background: `linear-gradient(135deg, ${gradientFor(c.user.id)[0]}, ${gradientFor(c.user.id)[1]})` }}>
        {avatarSrc(c.user.avatarUrl) && <img src={avatarSrc(c.user.avatarUrl)} alt="" className="w-full h-full object-cover" />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>@{c.user.username}{c.user.verifiedAt && <VerifiedBadge size={12} />}</span>
          <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{timeAgo(c.createdAt)}</span>
        </div>
        <CommentContent comment={c} hiddenWords={currentUser?.hiddenWords ?? []} />
        <div className="flex items-center gap-3 mt-1">
          <button onClick={() => startReply(c)} className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
            Reply
          </button>
          <button
            onClick={() => toggleCommentLike(c)}
            aria-label={c.likedByMe ? "Unlike comment" : "Like comment"}
            aria-pressed={!!c.likedByMe}
            className="press flex items-center gap-1 font-body text-[12px]"
            style={{ color: c.likedByMe ? "var(--glint-1)" : "var(--text-muted)" }}
          >
            <Heart size={13} fill={c.likedByMe ? "currentColor" : "none"} />
            {(c.likesCount ?? 0) > 0 && <span>{c.likesCount}</span>}
          </button>
        </div>
      </div>
      {c.user.id === currentUser.id ? (
        <button onClick={() => handleDelete(c)} aria-label="Delete comment" className="flex-shrink-0 p-2" style={{ color: "var(--text-muted)" }}>
          <Trash2 size={14} />
        </button>
      ) : (
        <button onClick={() => setReportingCommentId(c.id)} aria-label="Report comment" className="flex-shrink-0 p-2" style={{ color: "var(--text-muted)" }}>
          <Flag size={14} />
        </button>
      )}
    </div>
  );

  return (
    <div className="absolute inset-0 z-30 flex flex-col justify-end">
      <button
        aria-label="Close comments"
        onClick={onClose}
        className="absolute inset-0 overlay-in"
        style={{ background: "var(--scrim)" }}
      />
      <div
        className="relative bottom-sheet flex flex-col max-h-[82%] sheet-in"
        style={{
          background: "var(--void)",
          marginBottom: keyboardInset ? keyboardInset : undefined,
          maxHeight: keyboardInset ? `calc(100dvh - ${keyboardInset + 12}px)` : undefined,
          transition: "margin-bottom 160ms ease",
        }}
      >
        <div className="px-4 pt-3">
          <div className="sheet-grabber" />
        </div>
        <div className="flex items-center justify-between px-4 pb-2">
          <h2 className="font-display text-[16px] font-bold" style={{ color: "var(--text-primary)" }}>Comments</h2>
          <button onClick={onClose} aria-label="Close" className="icon-button" style={{ width: 40, height: 40 }}>
            <X size={20} style={{ color: "var(--text-primary)" }} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto sheet-scroll px-4 pb-3">
          {loading && <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>loading…</p>}
          {!loading && comments.length === 0 && (
            <p className="font-body text-xs py-8 text-center" style={{ color: "var(--text-muted)" }}>no comments yet — tap a reaction or say something first</p>
          )}
          {comments.filter((c) => !c.parentId).map((parent) => (
            <div key={parent.id}>
              {renderComment(parent)}
              {comments.filter((c) => c.parentId === parent.id).map((reply) => renderComment(reply, true))}
            </div>
          ))}
        </div>

        {replyingTo && (
          <div className="flex items-center gap-2 px-4 pb-1">
            <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Replying to @{replyingTo.username}</span>
            <button onClick={() => setReplyingTo(null)} aria-label="Cancel reply" className="press p-0.5">
              <X size={12} style={{ color: "var(--text-muted)" }} />
            </button>
          </div>
        )}
        <div className="border-t" style={{ borderColor: "var(--hairline)", background: "var(--void)" }}>
          <div className="reactions" role="group" aria-label="Quick stickers">
            {stickersConfigured ? (
              <>
                {quickStickers.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => submit(s.url, "STICKER", null)}
                    disabled={posting}
                    aria-label={`Send ${s.title}`}
                    className="reaction-chip reaction-chip--sticker overflow-hidden"
                    style={{ padding: 0 }}
                  >
                    <img src={s.previewUrl} alt="" className="w-10 h-10 object-contain" loading="lazy" />
                  </button>
                ))}
                <button onClick={() => setPicker("sticker")} disabled={posting} aria-label="More stickers" className="reaction-chip reaction-chip--sticker">
                  <Plus size={20} style={{ color: "var(--text-muted)" }} />
                </button>
                <a
                  href="https://giphy.com"
                  target="_blank"
                  rel="noreferrer"
                  className="font-body text-[9px] font-semibold self-center flex-shrink-0 pr-1"
                  style={{ color: "var(--text-muted)" }}
                >
                  GIPHY
                </a>
              </>
            ) : (
              STICKERS.map((s) => (
                <button
                  key={s.id}
                  onClick={() => submit(s.id, "STICKER", null)}
                  disabled={posting}
                  aria-label={`Send ${s.label} reaction`}
                  className="reaction-chip"
                >
                  {s.emoji}
                </button>
              ))
            )}
          </div>
          <div className="flex items-center gap-1.5 px-3 pb-3 safe-bottom">
            <button onClick={() => setPicker("sticker")} className="icon-button flex-shrink-0" style={{ width: 38, height: 38 }} aria-label="Sticker picker">
              <Smile size={20} style={{ color: "var(--text-muted)" }} />
            </button>
            <button onClick={() => setPicker("gif")} className="icon-button flex-shrink-0" style={{ width: 38, height: 38 }} aria-label="GIF picker">
              <ImageIcon size={18} style={{ color: "var(--text-muted)" }} />
            </button>
            <input
              ref={commentInputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) submit(text.trim()); }}
              placeholder={replyingTo ? `Reply to @${replyingTo.username}…` : "Add a comment or @tag"}
              maxLength={300}
              className="flex-1 min-w-0 rounded-full px-3.5 py-2.5 font-body text-[16px] outline-none"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <button
              onClick={() => text.trim() && submit(text.trim())}
              disabled={!text.trim() || posting}
              aria-label="Post comment"
              className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 press"
              style={{
                background: text.trim() && !posting ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "var(--surface-2)",
                color: text.trim() && !posting ? "var(--void)" : "var(--text-muted)",
              }}
            >
              {posting ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
            </button>
          </div>
        </div>
      </div>

      {picker === "gif" && <GifPicker onSelect={(url) => submit(url, "GIF")} onClose={() => setPicker(null)} />}
      {picker === "sticker" && <StickerPicker onSelect={(id) => submit(id, "STICKER")} onClose={() => setPicker(null)} />}
      {reportingCommentId && (
        <ReportSheet resource="Comment" resourceId={reportingCommentId} onClose={() => setReportingCommentId(null)} />
      )}
    </div>
  );
}

// Settings — personal content controls. "Ultimate control over your
// experience" starts here: mute a whole topic and it’s gone from Pulse,
// enforced server-side, not just hidden client-side. Also: appearance
// (a fully user-editable color theme, applied app-wide instantly), font
// pairs, feed mode, and hiding engagement counts.
// ---------------------------------------------------------------------------

function SettingsPanel({ currentUser, onClose, onSettingsChange, onOpenMyModeration, onOpenTwoFactor, onOpenSessions, onOpenFollowRequests, onOpenBlocksMutes, onAccountDeleted, onOpenOwnerConsole, onOpenStampSubmit, onOpenLiveCentre, applyFontPair, applyTheme, applyProfileStyle, uploadBanner, clearBanner, appConfig }) {
  const [muted, setMuted] = useState(() => new Set(currentUser.mutedTopics ?? []));
  const [feedMode, setFeedMode] = useState(currentUser.feedMode ?? "ALL");
  const [feedOrder, setFeedOrder] = useState(currentUser.feedOrder ?? "CHRONOLOGICAL");
  const [hideEngagementCounts, setHideEngagementCounts] = useState(currentUser.hideEngagementCounts ?? false);
  const [isPrivate, setIsPrivate] = useState(currentUser.isPrivate ?? false);
  const [showOnlineStatus, setShowOnlineStatus] = useState(currentUser.showOnlineStatus !== false);
  const [lastSeenVisibility, setLastSeenVisibility] = useState(currentUser.lastSeenVisibility ?? "RECENT");
  const [searchableFollowLists, setSearchableFollowLists] = useState(currentUser.searchableFollowLists !== false);
  const [notificationPrefs, setNotificationPrefs] = useState(() => ({
    follows: true,
    likes: true,
    comments: true,
    messages: true,
    ...(currentUser.notificationPrefs ?? {}),
  }));
  const [pollIntervalSeconds, setPollIntervalSeconds] = useState(currentUser.pollIntervalSeconds ?? "");
  const [hapticsOn, setHapticsOn] = useState(() => isHapticsEnabled());
  const [emailDraft, setEmailDraft] = useState(currentUser.email ?? "");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMessage, setEmailMessage] = useState(null);
  const [emailError, setEmailError] = useState(null);
  const [emailNotifications, setEmailNotifications] = useState(currentUser.emailNotifications !== false);
  const [audiences, setAudiences] = useState([]);
  const [following, setFollowing] = useState([]);
  const [audienceName, setAudienceName] = useState("");
  const [selectedMembers, setSelectedMembers] = useState(() => new Set());
  const [audienceBusy, setAudienceBusy] = useState(false);
  const [audienceError, setAudienceError] = useState(null);
  const [pendingRequests, setPendingRequests] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [mediaDownloading, setMediaDownloading] = useState(false);
  const [mediaGone, setMediaGone] = useState(false);
  const [mediaError, setMediaError] = useState(null);
  const [dataGone, setDataGone] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [qrScanOpen, setQrScanOpen] = useState(false);
  const [subPage, setSubPage] = useState(null); // null = main list, 'appearance', 'feed', 'privacy', 'security', 'data', 'reports', 'analytics', 'about', 'care-centre'
  const [returnTo, setReturnTo] = useState(null); // when a Care Centre control opens a subpage

  useEffect(() => {
    api.getFollowRequests()
      .then((r) => setPendingRequests(r.length))
      .catch(() => setPendingRequests(null));
  }, []);

  const toggle = (topicId) => {    setSaved(false);
    setMuted((m) => {
      const next = new Set(m);
      if (next.has(topicId)) next.delete(topicId);
      else next.add(topicId);
      return next;
    });
  };

  // Notification prefs save immediately — a push toggle shouldn't require a
  // separate "save" step. The server only gates push delivery; the in-app
  // activity feed keeps recording everything.
  const toggleNotificationPref = async (key) => {
    const next = { ...notificationPrefs, [key]: !notificationPrefs[key] };
    setNotificationPrefs(next);
    setSaved(false);
    try {
      await api.updateSettings({ notificationPrefs: next });
      onSettingsChange({ notificationPrefs: next });
      setSaved(true);
    } catch (err) {
      console.error("Failed to save notification preferences:", err);
      setNotificationPrefs((prev) => ({ ...prev, [key]: !next[key] }));
    }
  };

  // Email is a separate, opt-in channel. The address stays private; adding one
  // sends a verification link, and activity mail only starts after it's
  // confirmed.
  const saveEmail = async () => {
    const address = emailDraft.trim();
    if (!address) { setEmailError("Enter an email address first"); return; }
    setEmailBusy(true); setEmailError(null); setEmailMessage(null);
    try {
      const result = await api.setEmail(address);
      onSettingsChange({ email: result.email, emailVerifiedAt: result.emailVerifiedAt });
      setEmailMessage(result.mailConfigured === false
        ? "Saved. Mail is not configured on this server yet, so the verification link will follow once SMTP is live."
        : "Saved. Check your inbox for the verification link.");
    } catch (err) {
      setEmailError(err.message || "Couldn't save that address");
    } finally {
      setEmailBusy(false);
    }
  };

  const resendEmail = async () => {
    setEmailBusy(true); setEmailError(null); setEmailMessage(null);
    try {
      await api.resendEmailVerification();
      setEmailMessage("Verification email sent. Check your inbox and spam folder.");
    } catch (err) {
      setEmailError(err.message || "Couldn't send that email");
    } finally {
      setEmailBusy(false);
    }
  };

  const clearEmail = async () => {
    setEmailBusy(true); setEmailError(null); setEmailMessage(null);
    try {
      await api.removeEmail();
      setEmailDraft("");
      onSettingsChange({ email: null, emailVerifiedAt: null });
      setEmailMessage("Email removed. Account mail is off.");
    } catch (err) {
      setEmailError(err.message || "Couldn't remove that address");
    } finally {
      setEmailBusy(false);
    }
  };

  const toggleEmailNotifications = async () => {    const next = !emailNotifications;
    setEmailNotifications(next);
    try {
      await api.updateSettings({ emailNotifications: next });
      onSettingsChange({ emailNotifications: next });
    } catch (err) {
      console.error("Failed to save email notification preference:", err);
      setEmailNotifications(!next);
    }
  };

  const toggleOnlineStatus = async () => {
    const next = !showOnlineStatus;
    setShowOnlineStatus(next);
    try {
      await api.updateSettings({ showOnlineStatus: next });
      onSettingsChange({ showOnlineStatus: next });
    } catch (err) {
      console.error("Failed to save online status visibility:", err);
      setShowOnlineStatus(!next);
    }
  };

  const chooseLastSeen = async (value) => {
    const previous = lastSeenVisibility;
    setLastSeenVisibility(value);
    try {
      await api.updateSettings({ lastSeenVisibility: value });
      onSettingsChange({ lastSeenVisibility: value });
    } catch (err) {
      console.error("Failed to save last seen visibility:", err);
      setLastSeenVisibility(previous);
    }
  };

  const toggleSearchableFollowLists = async () => {
    const next = !searchableFollowLists;
    setSearchableFollowLists(next);
    try {
      await api.updateSettings({ searchableFollowLists: next });
      onSettingsChange({ searchableFollowLists: next });
    } catch (err) {
      console.error("Failed to save follower list search setting:", err);
      setSearchableFollowLists(!next);
    }
  };

  const savePollInterval = async (value) => {
    const next = value === "" || value === null ? null : Math.max(5, Math.min(120, Number(value)));
    setPollIntervalSeconds(next ?? "");
    setSaved(false);
    try {
      await api.updateSettings({ pollIntervalSeconds: next });
      onSettingsChange({ pollIntervalSeconds: next });
      setSaved(true);
    } catch (err) {
      console.error("Failed to save polling interval:", err);
    }
  };

  const loadAudiences = async () => {
    setAudienceError(null);
    try {
      const [aud, fol] = await Promise.all([api.getAudiences(), api.getFollowing(currentUser.id)]);
      setAudiences(Array.isArray(aud?.audiences) ? aud.audiences : []);
      setFollowing(Array.isArray(fol) ? fol : []);
    } catch (err) {
      setAudienceError(err.message || "Couldn’t load your circles");
    }
  };

  const createAudience = async () => {
    if (!audienceName.trim() || audienceBusy) return;
    setAudienceBusy(true);
    setAudienceError(null);
    try {
      const audience = await api.createAudience({ name: audienceName.trim(), memberIds: [...selectedMembers] });
      setAudiences((prev) => [...prev, audience]);
      setAudienceName("");
      setSelectedMembers(new Set());
    } catch (err) {
      setAudienceError(err.message || "Couldn’t create that circle");
    } finally {
      setAudienceBusy(false);
    }
  };

  const removeAudience = async (id) => {
    try {
      await api.deleteAudience(id);
      setAudiences((prev) => prev.filter((a) => a.id !== id));
    } catch (err) {
      setAudienceError(err.message || "Couldn’t delete that circle");
    }
  };

  useEffect(() => {
    if (subPage === "audiences") loadAudiences();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subPage]);

  // Appearance persistence (theme, profile style, banner) moved to the App
  // level — the same handlers now serve the Edit Profile/Appearance sheet on
  // the profile screen — and arrive here as props.

  const handleSave = async () => {
    setSaving(true);
    try {
      const list = Array.from(muted);
      await api.updateSettings({ mutedTopics: list, feedMode, feedOrder, hideEngagementCounts, isPrivate });
      onSettingsChange({ mutedTopics: list, feedMode, feedOrder, hideEngagementCounts, isPrivate });
      setSaved(true);
    } catch (err) {
      console.error("Failed to save settings:", err);
    } finally {
      setSaving(false);
    }
  };

  // Builds the JSON blob in the browser and triggers a file download — the
  // data never travels through a third party, matching the export's privacy
  // intent (the API hands back a plain JSON bundle of everything on you).
  const handleDownloadData = async () => {
    setDownloading(true);
    try {
      const data = await api.exportMyData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `glint-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setDataGone(true);
    } catch (err) {
      setDeleteError(err.message ?? "Couldn’t export your data");
    } finally {
      setDownloading(false);
    }
  };

  // Media export is a short-lived token + browser download so a large ZIP
  // never has to sit in a JavaScript Blob. The token is single-use.
  const handleDownloadMedia = async () => {
    setMediaDownloading(true);
    setMediaError(null);
    try {
      const { token } = await api.createMediaExportToken();
      window.location.href = api.mediaExportUrl(token);
      setMediaGone(true);
    } catch (err) {
      setMediaError(err.message ?? "Couldn’t prepare your media export");
    } finally {
      setTimeout(() => setMediaDownloading(false), 2500);
    }
  };

  const handleDelete = async () => {
    if (!deletePassword) {
      setDeleteError("Enter your password to continue.");
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteAccount(deletePassword);
      onAccountDeleted?.();
    } catch (err) {
      setDeleteError(err.message ?? "Couldn’t delete your account");
      setDeleting(false);
    }
  };

  // Dispatches a settings sub-page to its renderer. The six renderers below
  // are free functions taking the pieces of state they need — this is the one
  // place that wires SettingsPanel's locals to them.
  const renderSubPage = (page) => {
    switch (page) {
      case "feed":
        return renderFeedSubPage({ feedMode, feedOrder, hideEngagementCounts, muted, setFeedMode, setFeedOrder, setHideEngagementCounts, setSaved, toggle });
      case "privacy":
        return renderPrivacySubPage({ isPrivate, pendingRequests, setIsPrivate, setSaved, onOpenFollowRequests, onOpenBlocksMutes, showOnlineStatus, toggleOnlineStatus, lastSeenVisibility, chooseLastSeen, searchableFollowLists, toggleSearchableFollowLists });
      case "notifications":
        return renderNotificationsSubPage({ notificationPrefs, toggleNotificationPref, pollIntervalSeconds, globalPollInterval: appConfig?.pollIntervalSeconds ?? 20, savePollInterval, hapticsOn, emailDraft, setEmailDraft, emailBusy, emailMessage, emailError, saveEmail, resendEmail, clearEmail, emailNotifications, toggleEmailNotifications, emailVerified: Boolean(currentUser.emailVerifiedAt), savedEmail: currentUser.email ?? null, mailConfigured: appConfig?.mailConfigured !== false, onToggleHaptics: () => {
          const next = !hapticsOn;
          setHapticsOn(next);
          setHapticsEnabled(next);
          if (next) hapticSuccess();
        } });
      case "audiences":
        return renderAudiencesSubPage({ audiences, following, audienceName, setAudienceName, selectedMembers, setSelectedMembers, audienceBusy, audienceError, createAudience, removeAudience, currentUser });
      case "security":
        return renderSecuritySubPage({ onOpenTwoFactor, onOpenSessions, onOpenQrScan: () => setQrScanOpen(true) });
      case "data":
        return renderDataSubPage({ downloading, dataGone, mediaDownloading, mediaGone, mediaError, deleteOpen, setDeleteOpen, deletePassword, setDeletePassword, deleteConfirm, setDeleteConfirm, deleteError, setDeleteError, deleting, handleDownloadData, handleDownloadMedia, handleDelete, currentUser });
      case "reports":
        return renderReportsSubPage({ onOpenMyModeration });
      case "analytics":
        return <CreatorAnalytics />;
      case "about":
        return <AboutYouSettings currentUser={currentUser} onSettingsChange={onSettingsChange} />;
      case "wellbeing":
        return <WellbeingSettings currentUser={currentUser} onSettingsChange={onSettingsChange} />;
      case "care-centre":
        return (
          <CareCentreBody
            embedded
            onOpenMyModeration={onOpenMyModeration}
            onNavigate={(page) => { setReturnTo("care-centre"); setSubPage(page); }}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)" }}>
      {qrScanOpen && (
        <QrScanner
          title="Scan a sign-in code"
          hint="Point the camera at the QR on the signed-out device."
          onClose={() => setQrScanOpen(false)}
          onScan={async (raw) => {
            const code = extractQrLoginCode(raw);
            if (!code) { toast("That QR isn’t a Sprkl sign-in code", { tone: "error" }); return; }
            try {
              await api.approveQrLogin(code);
              setQrScanOpen(false);
              toast("Signed in on the other device");
            } catch (err) {
              toast(err.message || "Couldn’t approve that sign-in", { tone: "error" });
            }
          }}
        />
      )}
      {subPage ? (
        // Sub-page view
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
            <button onClick={() => { if (returnTo) { setSubPage(returnTo); setReturnTo(null); } else { setSubPage(null); } }} aria-label="Back" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
            <h2 className="font-display text-base font-bold" style={{ color: "var(--text-primary)" }}>{getSubPageTitle(subPage)}</h2>
          </div>
          <div className="flex-1 overflow-y-scroll px-4 pt-4 pb-6 no-scrollbar">
            {renderSubPage(subPage)}
          </div>
        </div>
      ) : (
        // Main category list
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
            <button onClick={onClose} aria-label="Close" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
            <h2 className="font-display text-base font-bold" style={{ color: "var(--text-primary)" }}>Settings</h2>
          </div>

          <div className="flex-1 overflow-y-scroll px-4 pt-4 pb-6 no-scrollbar">
            <p className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] mb-2 mt-1" style={{ color: "var(--text-muted)" }}>Insights & care</p>
            <SettingsCategory
              featured
              icon={<BarChart3 size={15} style={{ color: "var(--glint-1)" }} />}
              title="Creator analytics"
              description="Views, audience and active times"
              onClick={() => setSubPage("analytics")}
            />
            <SettingsCategory
              featured
              icon={<LifeBuoy size={15} style={{ color: "var(--glint-1)" }} />}
              title="Care Centre"
              description="Reports, support, security and data"
              onClick={() => setSubPage("care-centre")}
            />

            <p className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] mb-2 mt-5" style={{ color: "var(--text-muted)" }}>Account</p>
            <SettingsCategory
              icon={<HeartHandshake size={14} style={{ color: "var(--text-muted)" }} />}
              title="About you"
              description="Private details for inclusive analytics"
              onClick={() => setSubPage("about")}
            />
            <SettingsCategory
              icon={<Video size={14} style={{ color: "var(--text-muted)" }} />}
              title="Live centre"
              description="Go live and watch followed creators"
              onClick={onOpenLiveCentre}
            />
            <SettingsCategory
              icon={<Bell size={14} style={{ color: "var(--text-muted)" }} />}
              title="Notifications"
              description="Push, email and polling"
              onClick={() => setSubPage("notifications")}
            />
            <SettingsCategory
              icon={<Users size={14} style={{ color: "var(--text-muted)" }} />}
              title="Custom circles"
              description="Private groups for your circle posts"
              onClick={() => setSubPage("audiences")}
            />

            {currentUser?.role === "ADMIN" && (
              <>
                <p className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] mb-2 mt-5" style={{ color: "var(--text-muted)" }}>Admin</p>
                <SettingsCategory
                  icon={<Crown size={14} style={{ color: "var(--glint-1)" }} />}
                  title="Owner console"
                  description="Verification, roles and users"
                  onClick={onOpenOwnerConsole}
                />
              </>
            )}

            <p className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] mb-2 mt-5" style={{ color: "var(--text-muted)" }}>Contribute</p>
            <SettingsCategory
              icon={<Bookmark size={14} style={{ color: "var(--text-muted)" }} />}
              title="Submit a stamp design"
              description="Send artwork to the passport collection"
              onClick={onOpenStampSubmit}
            />
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// OwnerConsole — ADMIN-only user management. Verification is the headline:
// one tap grants the checkmark, another revokes it. Also promotes/demotes
// moderators and suspends/unsuspends users (reusing the moderation endpoints),
// all against the real API with no local pretend state.
// ---------------------------------------------------------------------------
function OwnerConsole({ currentUser, onClose, onToast, onMeUpdated, onOpenUser, onOpenAnalytics }) {
  const [users, setUsers] = useState([]);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [resetLink, setResetLink] = useState(null);
  const [resetBusyId, setResetBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [designs, setDesigns] = useState([]);
  const [designsOpen, setDesignsOpen] = useState(false);
  const [businessApps, setBusinessApps] = useState([]);
  const [businessOpen, setBusinessOpen] = useState(false);
  const [designName, setDesignName] = useState("");
  const [designCode, setDesignCode] = useState("");
  const [designFile, setDesignFile] = useState(null);
  const [suspendFor, setSuspendFor] = useState(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("7");
  const [pollDefault, setPollDefault] = useState(20);
  const [pollSaving, setPollSaving] = useState(false);

  useEffect(() => {
    api.getConfig().then((config) => setPollDefault(config?.pollIntervalSeconds ?? 20)).catch(() => {});
  }, []);

  const savePollDefault = async () => {
    setPollSaving(true);
    try {
      await api.updateAdminConfig({ pollIntervalSeconds: Math.max(5, Math.min(120, Number(pollDefault) || 20)) });
      onToast?.(`Polling default set to ${Math.max(5, Math.min(120, Number(pollDefault) || 20))}s`);
    } catch (err) {
      setError(err.message || "Couldn’t save the polling default");
    } finally {
      setPollSaving(false);
    }
  };

  const load = useCallback(async (query, nextPage) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.adminListUsers(query, nextPage);
      setUsers(data.users);
      setHasMore(data.hasMore);
      setPage(data.page);
    } catch (err) {
      setError(err.message || "Couldn’t load users");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load("", 0); }, [load]);

  // Search on a short debounce, so typing feels instant but doesn’t hammer
  // the console's list endpoint.
  useEffect(() => {
    const timer = setTimeout(() => load(q, 0), 300);
    return () => clearTimeout(timer);
  }, [q, load]);

  const mutate = async (user, action, fn, patch) => {
    setBusyId(user.id);
    setError(null);
    try {
      await fn();
      setUsers((list) => list.map((u) => (u.id === user.id ? { ...u, ...patch } : u)));
      if (user.id === currentUser.id) onMeUpdated?.({ ...currentUser, ...patch });
      onToast?.(action);
    } catch (err) {
      setError(err.message || "That didn’t work");
    } finally {
      setBusyId(null);
    }
  };

  const doVerify = (user) => mutate(
    user,
    user.verifiedAt ? `Checkmark removed from @${user.username}` : `@${user.username} is verified`,
    () => api.adminSetVerified(user.id, !!user.verifiedAt),
    { verifiedAt: user.verifiedAt ? null : new Date().toISOString() }
  );

  const doRole = (user) => {
    const next = user.role === "MODERATOR" ? "USER" : "MODERATOR";
    return mutate(
      user,
      `@${user.username} is now ${next === "MODERATOR" ? "a moderator" : "a member"}`,
      () => api.adminSetRole(user.id, next),
      { role: next }
    );
  };

  const doSuspend = async (user) => {
    if (!reason.trim()) return;
    await mutate(
      user,
      `@${user.username} suspended`,
      () => api.suspendUser(user.id, reason.trim(), Number(days) || 0),
      { suspendedUntil: new Date(Date.now() + (Number(days) || 0) * 86400000).toISOString(), suspensionReason: reason.trim() }
    );
    setSuspendFor(null);
    setReason("");
  };

  const doUnsuspend = (user) => mutate(
    user,
    `@${user.username} unsuspended`,
    () => api.unsuspendUser(user.id),
    { suspendedUntil: null, suspensionReason: null }
  );

  const doResetLink = async (user) => {
    setResetBusyId(user.id);
    setError(null);
    try {
      const data = await api.adminCreateResetLink(user.id);
      setResetLink({ ...data, username: user.username });
    } catch (err) {
      setError(err.message || "Couldn't create a reset link");
    } finally {
      setResetBusyId(null);
    }
  };

  const loadDesigns = () => api.getAdminStampDesigns()
    .then((data) => {
      const list = Array.isArray(data?.designs) ? data.designs : [];
      setDesigns(list.map((d) => ({ ...d, imageUrl: api.mediaUrl(d.imageKey) || d.imageUrl })));
    })
    .catch(() => {});
  useEffect(() => { loadDesigns(); }, []);

  const loadBusinessApps = () => api.adminListBusinessApplications()
    .then((data) => setBusinessApps(Array.isArray(data?.applications) ? data.applications : []))
    .catch(() => {});
  useEffect(() => { loadBusinessApps(); }, []);

  const reviewBusiness = async (application, status) => {
    setBusyId(application.id);
    try {
      await api.reviewBusinessApplication(application.id, status);
      await loadBusinessApps();
      onToast?.(status === "APPROVED" ? `${application.businessName} approved` : `${application.businessName} declined`);
    } catch (err) {
      setError(err.message || "Couldn't review that application");
    } finally {
      setBusyId(null);
    }
  };

  const uploadDesign = async () => {
    if (!designFile || !designName.trim() || !designCode.trim()) return;
    setBusyId("design-upload");
    setError(null);
    try {
      const { imageKey } = await api.uploadStampDesign(designFile);
      await api.submitStampDesign({ name: designName.trim(), code: designCode.trim(), imageKey });
      const pending = (await api.getAdminStampDesigns()).designs.find((d) => d.code === designCode.trim());
      if (pending) await api.reviewStampDesign(pending.id, "APPROVED");
      setDesignName(""); setDesignCode(""); setDesignFile(null);
      loadDesigns();
    } catch (err) {
      setError(err.message || "Couldn't upload that design");
    } finally { setBusyId(null); }
  };

  const reviewDesign = async (design, status) => {
    setBusyId(design.id);
    try {
      await api.reviewStampDesign(design.id, status);
      loadDesigns();
    } catch (err) {
      setError(err.message || "Couldn't review that design");
    } finally { setBusyId(null); }
  };

  const approvedDesigns = designs.filter((d) => d.status === "APPROVED");
  const verifiedCount = users.filter((u) => u.verifiedAt).length;

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Close owner console" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <h2 className="font-display text-base font-bold text-balance flex items-center gap-1.5" style={{ color: "var(--text-primary)" }}>
          <Crown size={15} style={{ color: "var(--glint-1)" }} /> Owner console
        </h2>
        <span className="ml-auto font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{verifiedCount} verified here</span>
        <button onClick={onOpenAnalytics} aria-label="Open app analytics" className="icon-button" title="App analytics"><BarChart3 size={18} style={{ color: "var(--glint-1)" }} /></button>
      </div>

      <div className="px-4 pt-3">
        <button onClick={() => setDesignsOpen((v) => !v)} aria-expanded={designsOpen} className="press w-full flex items-center gap-2 px-3.5 py-2.5 rounded-2xl" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
          <Bookmark size={15} style={{ color: "var(--glint-1)" }} />
          <span className="flex-1 text-left font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Stamp designs</span>
          <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
            {designs.filter((d) => d.status === "PENDING").length} pending · {approvedDesigns.length} approved
          </span>
          {designsOpen ? <ChevronUp size={14} style={{ color: "var(--text-muted)" }} /> : <ChevronDown size={14} style={{ color: "var(--text-muted)" }} />}
        </button>
        {designsOpen && (
          <div className="mt-2 rounded-2xl p-3" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
            <div className="flex flex-col gap-2 mb-3">
              <input value={designName} onChange={(e) => setDesignName(e.target.value)} placeholder="Design name" aria-label="Stamp design name" className="w-full rounded-full px-3 py-2 font-body text-[12px] outline-none" style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
              <input value={designCode} onChange={(e) => setDesignCode(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""))} placeholder="code (e.g. hello)" aria-label="Stamp design code" className="w-full rounded-full px-3 py-2 font-body text-[12px] outline-none" style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
              <label className="chip w-full justify-start cursor-pointer">
                <ImageIcon size={13} /> {designFile ? designFile.name : "Choose PNG artwork"}
                <input type="file" accept="image/png" className="hidden" onChange={(e) => setDesignFile(e.target.files?.[0] || null)} />
              </label>
              <button onClick={uploadDesign} disabled={!designFile || !designName.trim() || !designCode.trim() || busyId === "design-upload"} className="chip chip--solid w-full !text-[12px]">Upload &amp; approve design</button>
            </div>
            {designs.length === 0 && <p className="font-body text-[12px] text-center py-3" style={{ color: "var(--text-muted)" }}>No designs yet.</p>}
            {designs.map((d) => (
              <div key={d.id} className="flex items-center gap-2.5 py-2 border-t first:border-0" style={{ borderColor: "var(--hairline)" }}>
                <img src={d.imageUrl} alt="" className="w-10 h-10 rounded-lg object-cover flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{d.name}</p>
                  <p className="font-body text-[12px]" style={{ color: d.status === "APPROVED" ? "var(--glint-1)" : "var(--text-muted)" }}>{d.code} · {d.status.toLowerCase()}{d.submitter ? ` · @${d.submitter.username}` : ""}</p>
                </div>
                {d.status === "PENDING" ? (
                  <button onClick={() => reviewDesign(d, "APPROVED")} disabled={busyId === d.id} className="chip !py-1 !px-2 !text-[12px]">Approve</button>
                ) : d.status === "APPROVED" ? (
                  <button onClick={() => reviewDesign(d, "REJECTED")} disabled={busyId === d.id} className="chip !py-1 !px-2 !text-[12px]">Retire</button>
                ) : (
                  <button onClick={() => reviewDesign(d, "APPROVED")} disabled={busyId === d.id} className="chip !py-1 !px-2 !text-[12px]">Restore</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="px-4 pt-3">
        <button onClick={() => setBusinessOpen((v) => !v)} aria-expanded={businessOpen} className="press w-full flex items-center gap-2 px-3.5 py-2.5 rounded-2xl" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
          <Briefcase size={15} style={{ color: "var(--glint-1)" }} />
          <span className="flex-1 text-left font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Business accounts</span>
          <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
            {businessApps.filter((a) => a.status === "PENDING").length} pending · {businessApps.length} total
          </span>
          {businessOpen ? <ChevronUp size={14} style={{ color: "var(--text-muted)" }} /> : <ChevronDown size={14} style={{ color: "var(--text-muted)" }} />}
        </button>
        {businessOpen && (
          <div className="mt-2 rounded-2xl p-3" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
            {businessApps.length === 0 && <p className="font-body text-[12px] text-center py-3" style={{ color: "var(--text-muted)" }}>No applications yet.</p>}
            {businessApps.map((a) => (
              <div key={a.id} className="py-2.5 border-t first:border-0" style={{ borderColor: "var(--hairline)" }}>
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
                      {a.businessName} <span className="font-normal" style={{ color: "var(--text-muted)" }}>· {a.category || "uncategorized"}</span>
                    </p>
                    <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{a.contactName} · {a.email}</p>
                    {a.desiredUsername && <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>@{a.desiredUsername}</p>}
                    {(a.website || a.social) && <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{[a.website, a.social].filter(Boolean).join(" · ")}</p>}
                    {a.note && <p className="font-body text-[12px] mt-1" style={{ color: "var(--text-primary)" }}>“{a.note}”</p>}
                  </div>
                  <span className="font-body text-[11px] uppercase tracking-wide flex-shrink-0" style={{ color: a.status === "APPROVED" ? "var(--glint-1)" : a.status === "DECLINED" ? "var(--danger)" : "var(--text-muted)" }}>
                    {a.status.toLowerCase()}
                  </span>
                </div>
                <div className="flex gap-2 mt-2">
                  {a.status === "PENDING" ? (
                    <>
                      <button onClick={() => reviewBusiness(a, "APPROVED")} disabled={busyId === a.id} className="chip chip--solid !py-1 !px-2.5 !text-[12px]">Approve</button>
                      <button onClick={() => reviewBusiness(a, "DECLINED")} disabled={busyId === a.id} className="chip !py-1 !px-2.5 !text-[12px]">Decline</button>
                    </>
                  ) : (
                    <button onClick={() => reviewBusiness(a, "PENDING")} disabled={busyId === a.id} className="chip !py-1 !px-2.5 !text-[12px]">Reopen</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="px-4 pt-3">
        <div className="rounded-2xl p-3" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
          <div className="flex items-center gap-2 mb-1">
            <Clock size={14} style={{ color: "var(--glint-1)" }} />
            <p className="font-body text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>Polling default</p>
          </div>
          <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
            Messages and notifications check this often for everyone unless a person overrides it in their own Settings.
          </p>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min="5"
              max="120"
              value={pollDefault}
              onChange={(e) => setPollDefault(Number(e.target.value))}
              aria-label="Global polling interval in seconds"
              className="w-20 rounded-full px-3 py-2 font-body text-[12px] outline-none"
              style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>seconds</span>
            <button onClick={savePollDefault} disabled={pollSaving} className="chip chip--solid ml-auto !py-1.5 !text-[12px]">
              {pollSaving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </div>

      <div className="px-4 pt-3 pb-2">
        <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-full" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
          <Search size={15} style={{ color: "var(--text-muted)" }} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search usernames or names"
            aria-label="Search users"
            className="flex-1 min-w-0 bg-transparent outline-none font-body text-[13px]"
            style={{ color: "var(--text-primary)" }}
          />
          {q && <button onClick={() => setQ("")} aria-label="Clear search" className="press"><X size={14} style={{ color: "var(--text-muted)" }} /></button>}
        </div>
        {error && <p className="font-body text-[12px] mt-2" style={{ color: "#FF7A7A" }}>{error}</p>}
      </div>

      <div className="flex-1 min-h-0 overflow-y-scroll px-4 pb-6 no-scrollbar">
        {loading && users.length === 0 ? (
          <div className="flex justify-center py-10"><Loader2 size={22} className="animate-spin" style={{ color: "var(--glint-1)" }} /></div>
        ) : users.length === 0 ? (
          <p className="font-body text-[13px] text-center py-10" style={{ color: "var(--text-muted)" }}>No users found.</p>
        ) : users.map((u) => {
          const suspended = u.suspendedUntil && new Date(u.suspendedUntil) > new Date();
          return (
            <div key={u.id} className="rounded-2xl p-3 mb-2.5" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
              <div className="flex items-center gap-2.5">
                <button onClick={() => onOpenUser?.(u.id)} className="w-10 h-10 rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center" style={{ background: "var(--surface-3)" }} aria-label={`View @${u.username}'s profile`}>
                  {avatarSrc(u.avatarUrl) ? <img src={avatarSrc(u.avatarUrl)} className="w-full h-full object-cover" alt="" /> : <User size={17} style={{ color: "var(--text-muted)" }} />}
                </button>
                <button onClick={() => onOpenUser?.(u.id)} className="flex-1 min-w-0 text-left">
                  <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                    @{u.username}{u.verifiedAt && <VerifiedBadge size={13} />}
                  </p>
                  <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>
                    {u.displayName} · {u.role.toLowerCase()}{suspended ? " · suspended" : ""}
                  </p>
                </button>
                <button
                  onClick={() => doVerify(u)}
                  disabled={busyId === u.id}
                  aria-label={u.verifiedAt ? `Remove checkmark from @${u.username}` : `Verify @${u.username}`}
                  className="w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0 press"
                  style={{ background: u.verifiedAt ? "var(--accent-faint)" : "rgba(255,255,255,0.05)" }}
                >
                  <BadgeCheck size={19} style={{ color: u.verifiedAt ? "var(--glint-1)" : "var(--text-muted)" }} />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-2.5">
                <label className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5" style={{ background: "var(--void)", border: "1px solid var(--hairline-strong)" }}>
                  <Bookmark size={12} style={{ color: u.stampCode ? "var(--glint-1)" : "var(--text-muted)" }} />
                  <select
                    aria-label={`Stamp design for @${u.username}`}
                    value={u.stampCode || ""}
                    disabled={busyId === u.id}
                    onChange={async (e) => {
                      const code = e.target.value;
                      try {
                        await api.adminSetStamp(u.id, !!code, code || undefined);
                        setUsers((list) => list.map((x) => (x.id === u.id ? { ...x, stampCode: code || null } : x)));
                      } catch (err) { setError(err.message || "Couldn't set that stamp"); }
                    }}
                    className="bg-transparent outline-none font-body text-[12px] max-w-[160px]"
                    style={{ color: "var(--text-primary)" }}
                  >
                    <option value="">No stamp</option>
                    {approvedDesigns.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
                  </select>
                </label>
                {u.role !== "ADMIN" ? (
                  <button onClick={() => doRole(u)} disabled={busyId === u.id} className="chip !py-1.5 !text-[12px]">
                    {u.role === "MODERATOR" ? <ShieldAlert size={12} /> : <ShieldCheck size={12} />}
                    {u.role === "MODERATOR" ? "Demote" : "Make moderator"}
                  </button>
                ) : (
                  <span className="chip !py-1.5 !text-[12px]" style={{ color: "var(--glint-1)" }}><Crown size={12} /> Owner</span>
                )}
                <button
                  onClick={() => doResetLink(u)}
                  disabled={busyId === u.id || resetBusyId === u.id}
                  className="chip !py-1.5 !text-[12px]"
                  title={`Create a one-time password reset link for @${u.username}`}
                >
                  {resetBusyId === u.id ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />}
                  Reset link
                </button>
                {suspended ? (
                  <button onClick={() => doUnsuspend(u)} disabled={busyId === u.id} className="chip !py-1.5 !text-[12px]">Unsuspend</button>
                ) : u.role !== "ADMIN" && u.role !== "MODERATOR" ? (
                  <button onClick={() => { setSuspendFor(suspendFor === u.id ? null : u.id); setReason(""); }} disabled={busyId === u.id} className="chip !py-1.5 !text-[12px]">
                    <Clock size={12} /> Suspend
                  </button>
                ) : null}
              </div>
              {!u.email && (
                <p className="font-body text-[11px] mt-1.5" style={{ color: "#e6b566" }}>
                  No recovery email. Use Reset link to issue a one-time password link.
                </p>
              )}
              {suspended && u.suspensionReason && (
                <p className="font-body text-[12px] mt-2" style={{ color: "var(--text-muted)" }}>Reason: {u.suspensionReason}</p>
              )}
              {suspendFor === u.id && (
                <div className="mt-2.5 pt-2.5 border-t" style={{ borderColor: "var(--hairline)" }}>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason (the user sees this)"
                    className="w-full rounded-full px-3 py-2 font-body text-[12px] outline-none mb-2"
                    style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                  />
                  <div className="flex items-center gap-2">
                    <input
                      value={days}
                      onChange={(e) => setDays(e.target.value)}
                      type="number"
                      min="1"
                      max="365"
                      aria-label="Suspension days"
                      className="w-20 rounded-full px-3 py-2 font-body text-[12px] outline-none"
                      style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                    />
                    <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>days (1–365)</span>
                    <button onClick={() => doSuspend(u)} disabled={!reason.trim()} className="chip chip--solid ml-auto !py-1.5 !text-[12px]">Suspend</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {hasMore && (
          <button onClick={() => load(q, page + 1)} className="chip mx-auto mt-2 flex">Load more</button>
        )}
      </div>
      {resetLink && (
        <div className="absolute inset-0 z-50 flex items-end sm:items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.72)" }} role="dialog" aria-modal="true" aria-label="Password reset link">
          <div className="w-full max-w-md rounded-2xl p-4" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
            <div className="flex items-center gap-2 mb-2">
              <KeyRound size={16} style={{ color: "var(--glint-1)" }} />
              <h3 className="font-display text-[16px] font-bold" style={{ color: "var(--text-primary)" }}>Password reset link</h3>
              <button onClick={() => setResetLink(null)} aria-label="Close reset link" className="ml-auto press p-1"><X size={16} style={{ color: "var(--text-muted)" }} /></button>
            </div>
            <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
              Send this one-time link to <strong style={{ color: "var(--text-primary)" }}>@{resetLink.username}</strong>. It expires in one hour.
            </p>
            <textarea
              readOnly
              value={resetLink.url}
              rows={3}
              onFocus={(e) => e.target.select()}
              className="w-full rounded-xl px-3 py-2 font-mono text-[11px] outline-none"
              style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <p className="font-body text-[11px] mt-2" style={{ color: resetLink.emailSent ? "var(--glint-1)" : "#e6b566" }}>
              {resetLink.emailSent
                ? `Also emailed to ${resetLink.email}.`
                : resetLink.email
                  ? `Could not email ${resetLink.email}. Send the link directly.`
                  : "No recovery email on file. Send the link directly."}
            </p>
            <div className="flex gap-2 mt-3">
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(resetLink.url);
                    onToast?.("Reset link copied");
                  } catch {
                    onToast?.("Couldn't copy. Select the link manually.");
                  }
                }}
                className="chip chip--solid flex-1 justify-center"
              >
                Copy link
              </button>
              <button onClick={() => setResetLink(null)} className="chip flex-1 justify-center">Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Helper: Settings category row
function SettingsCategory({ icon, title, description, onClick, featured = false }) {
  return (
    <button
      onClick={onClick}
      className="press flex items-center gap-3 w-full px-3.5 py-3.5 rounded-xl mb-2 text-left"
      style={{
        background: featured ? "linear-gradient(135deg, rgba(194,242,119,0.10), rgba(63,174,136,0.05))" : "var(--surface)",
        border: featured ? "1px solid rgba(194,242,119,0.28)" : "1px solid transparent",
      }}
    >
      <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: featured ? "rgba(194,242,119,0.14)" : "rgba(255,255,255,0.06)" }}>
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-body text-[12px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{title}</p>
        <p className="font-body text-[12px] leading-snug" style={{ color: "var(--text-muted)" }}>{description}</p>
      </div>
      <ChevronRight size={16} style={{ color: "var(--text-muted)" }} />
    </button>
  );
}

// Sub-page renderers
function renderAppearanceSubPage({ currentUser, activeGlint1, activeGlint2, applyTheme, applyFontPair, applyProfileStyle, uploadBanner, clearBanner }) {
  return (
    <>
      <div className="flex gap-3 mb-3">
        {THEME_PRESETS.map((p) => {
          const isActive = activeGlint1.toLowerCase() === p.glint1.toLowerCase() && activeGlint2.toLowerCase() === p.glint2.toLowerCase();
          return (
            <button key={p.id} onClick={() => applyTheme(p.glint1, p.glint2)} className="flex flex-col items-center gap-1">
              <div
                className="w-10 h-10 rounded-full"
                style={{
                  background: `linear-gradient(135deg, ${p.glint1}, ${p.glint2})`,
                  border: isActive ? "2px solid var(--text-primary)" : "2px solid transparent",
                }}
              />
              <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{p.label}</span>
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-3 mb-4 px-3.5 py-2.5 rounded-xl" style={{ background: "var(--surface)" }}>
        <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Custom</span>
        <input type="color" aria-label="Custom first colour" value={activeGlint1} onChange={(e) => applyTheme(e.target.value, activeGlint2)} className="glint-color-input" />
        <input type="color" aria-label="Custom second colour" value={activeGlint2} onChange={(e) => applyTheme(activeGlint1, e.target.value)} className="glint-color-input" />
        <span className="font-body text-[12px] ml-auto" style={{ color: "var(--text-muted)" }}>pick your own two colors</span>
      </div>

      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <span style={{ fontFamily: "var(--font-display)", fontSize: "14px", fontWeight: 500 }} className="font-display text-[12px] font-semibold">Aa</span>
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Font style</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Choose a font pair for headings and body text. Changes apply instantly.
      </p>
      <div className="flex flex-col gap-2 mb-4">
        {FONT_PAIRS.map((fp) => {
          const isActive = currentUser.fontDisplay === fp.display && currentUser.fontBody === fp.body;
          return (
            <button
              key={fp.id}
              onClick={() => applyFontPair(fp.display, fp.body)}
              className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl"
              style={{ background: isActive ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "var(--surface)", color: isActive ? "var(--void)" : "var(--text-primary)" }}
            >
              <div className="flex items-center gap-2">
                <span style={{ fontFamily: fp.display }} className="font-display text-sm font-medium">Aa</span>
                <span style={{ fontFamily: fp.body }} className="font-body text-sm">Aa</span>
              </div>
              <span className="font-body text-[12px]">{fp.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <User size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Profile style</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Make your profile yours — pick an avatar frame and a banner. Changes apply everywhere instantly.
      </p>

      <p className="font-body text-[12px] uppercase tracking-wide mb-1.5" style={{ color: "var(--text-muted)" }}>Avatar frame</p>
      <div className="flex gap-2.5 mb-4 overflow-x-auto no-scrollbar">
        {FRAME_PRESETS.map((f) => {
          const active = (currentUser.frame || "circle") === f.id;
          return (
            <button
              key={f.id}
              onClick={() => applyProfileStyle({ frame: f.id })}
              aria-pressed={active}
              className="flex flex-col items-center gap-1.5 flex-shrink-0"
            >
              <AvatarFrame frame={f.id} className="w-11 h-11" style={{ "--avatar-core": "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
                <div className="w-11 h-11 rounded-full" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }} />
              </AvatarFrame>
              <span className="font-body text-[12px]" style={{ color: active ? "var(--text-primary)" : "var(--text-muted)" }}>{f.label}</span>
            </button>
          );
        })}
      </div>

      <p className="font-body text-[12px] uppercase tracking-wide mb-1.5" style={{ color: "var(--text-muted)" }}>Banner</p>
      <div className="flex gap-2.5 mb-4 overflow-x-auto no-scrollbar">
        {BANNER_PRESETS.map((b) => {
          const active = (currentUser.banner || "none") === b.id;
          return (
            <button
              key={b.id}
              onClick={() => applyProfileStyle({ banner: b.id === "none" ? null : b.id })}
              aria-pressed={active}
              className="flex flex-col items-center gap-1.5 flex-shrink-0"
            >
              <span className={`profile-banner profile-banner--${b.id} w-16 h-11 rounded-lg overflow-hidden block`} style={{ height: 44 }} aria-hidden="true" />
              <span className="font-body text-[12px]" style={{ color: active ? "var(--text-primary)" : "var(--text-muted)" }}>{b.label}</span>
            </button>
          );
        })}
      </div>

      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Banner art is edited right on your profile — tap the <Pencil size={11} className="inline -mt-0.5" /> pencil in the banner's corner to upload, crop and zoom it.
      </p>
    </>
  );
}

function renderFeedSubPage({ feedMode, feedOrder, hideEngagementCounts, muted, setFeedMode, setFeedOrder, setHideEngagementCounts, setSaved, toggle }) {
  return (
    <>
      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Clock size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Feed order</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Choose what order your Pulse feed uses. Sprkl is built to be the antidote to the endless scroll. Chronological is always available and never hidden.
      </p>

      <div className="flex flex-col gap-2 mb-4">
        <button
          onClick={() => { setSaved(false); setFeedOrder("CHRONOLOGICAL"); }}
          aria-pressed={feedOrder === "CHRONOLOGICAL"}
          className="flex items-start gap-3 w-full px-3.5 py-3 rounded-xl text-left"
          style={{ background: feedOrder === "CHRONOLOGICAL" ? "var(--accent-soft)" : "var(--surface)", border: feedOrder === "CHRONOLOGICAL" ? "1px solid var(--glint-1)" : "1px solid var(--hairline)" }}
        >
          <Clock size={16} style={{ color: feedOrder === "CHRONOLOGICAL" ? "var(--glint-1)" : "var(--text-muted)", marginTop: 1 }} />
          <span className="flex-1 min-w-0">
            <span className="font-body text-[12px] font-semibold block" style={{ color: "var(--text-primary)" }}>Chronological</span>
            <span className="font-body text-[12px] block mt-0.5" style={{ color: "var(--text-muted)" }}>Newest posts first, exactly as they were posted. No ranking, no reshuffling.</span>
          </span>
        </button>
        <button
          onClick={() => { setSaved(false); setFeedOrder("RECOMMENDED"); }}
          aria-pressed={feedOrder === "RECOMMENDED"}
          className="flex items-start gap-3 w-full px-3.5 py-3 rounded-xl text-left"
          style={{ background: feedOrder === "RECOMMENDED" ? "var(--accent-soft)" : "var(--surface)", border: feedOrder === "RECOMMENDED" ? "1px solid var(--glint-1)" : "1px solid var(--hairline)", opacity: 0.9 }}
        >
          <Sparkles size={16} style={{ color: feedOrder === "RECOMMENDED" ? "var(--glint-1)" : "var(--text-muted)", marginTop: 1 }} />
          <span className="flex-1 min-w-0">
            <span className="font-body text-[12px] font-semibold flex items-center gap-1.5" style={{ color: "var(--text-primary)" }}>
              For you <span className="font-body text-[12px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: "var(--accent-soft)", color: "var(--glint-1)" }}>coming soon</span>
            </span>
            <span className="font-body text-[12px] block mt-0.5" style={{ color: "var(--text-muted)" }}>Recommendations once Sprkl's ranking ships. Until then it behaves like Chronological.</span>
          </span>
        </button>
      </div>

      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Users size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Who’s in your feed</p>
      </div>
      <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
        Turn discovery off to see only people you follow. A calm, chronological circle with nothing wider mixed in.
      </p>
      <button
        onClick={() => { setSaved(false); setFeedMode(feedMode === "FOLLOWING_ONLY" ? "ALL" : "FOLLOWING_ONLY"); }}
        aria-pressed={feedMode === "FOLLOWING_ONLY"}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-4"
        style={{ background: "var(--surface)" }}
      >
        <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Following only</span>
        <div className="w-9 h-5 rounded-full flex items-center px-0.5" style={{ background: feedMode === "FOLLOWING_ONLY" ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.12)", justifyContent: feedMode === "FOLLOWING_ONLY" ? "flex-end" : "flex-start" }}>
          <div className="w-4 h-4 rounded-full" style={{ background: "var(--void)" }} />
        </div>
      </button>

      <div className="flex items-center gap-2 mb-1">
        <EyeOff size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>Engagement counts</p>
      </div>
      <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
        Hide like/comment/share numbers. See a pulse for what it is, not how many people reacted.
      </p>
      <button
        onClick={() => { setSaved(false); setHideEngagementCounts((v) => !v); }}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-4"
        style={{ background: "var(--surface)" }}
      >
        <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Hide counts</span>
        <div className="w-9 h-5 rounded-full flex items-center px-0.5" style={{ background: hideEngagementCounts ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.12)", justifyContent: hideEngagementCounts ? "flex-end" : "flex-start" }}>
          <div className="w-4 h-4 rounded-full" style={{ background: "var(--void)" }} />
        </div>
      </button>

      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <EyeOff size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Muted topics</p>
      </div>
      <p className="font-body text-[12px] mb-4" style={{ color: "var(--text-muted)" }}>
        Pulses tagged with a muted topic are removed from your feed entirely. Not just hidden, filtered out before it ever reaches you.
      </p>
      <div className="flex flex-wrap gap-2">
        {TOPICS.map((t) => {
          const isMuted = muted.has(t.id);
          return (
            <button
              key={t.id}
              onClick={() => toggle(t.id)}
              aria-pressed={isMuted}
              className={`chip ${isMuted ? "" : "chip--solid"}`}
            >
              {isMuted ? `${t.label} · muted` : t.label}
            </button>
          );
        })}
      </div>
    </>
  );
}

function renderAudiencesSubPage({ audiences, following, audienceName, setAudienceName, selectedMembers, setSelectedMembers, audienceBusy, audienceError, createAudience, removeAudience, currentUser }) {
  const toggleMember = (id) => {
    setSelectedMembers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  return (
    <>
      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Users size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Your custom circles</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Post a circle to a specific group instead of everyone who follows you. Only people you follow can be added.
      </p>
      {audiences.length === 0 && (
        <p className="font-body text-[12px] mb-4" style={{ color: "var(--text-muted)" }}>No custom circles yet.</p>
      )}
      <div className="flex flex-col gap-2 mb-5">
        {audiences.map((a) => (
          <div key={a.id} className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl" style={{ background: "var(--surface)" }}>
            <div className="flex-1 min-w-0">
              <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{a.name}</p>
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{a.members?.length ?? 0} {a.members?.length === 1 ? "person" : "people"}</p>
            </div>
            <button onClick={() => removeAudience(a.id)} className="chip !py-1 !text-[12px]" style={{ color: "var(--danger)" }}>Delete</button>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Plus size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>New circle</p>
      </div>
      <input
        value={audienceName}
        onChange={(e) => setAudienceName(e.target.value)}
        placeholder="Circle name (e.g. close friends)"
        maxLength={40}
        aria-label="New circle name"
        className="w-full rounded-full px-3.5 py-2.5 font-body text-[13px] outline-none mb-3"
        style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
      />
      <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>Add people you follow</p>
      {following.length === 0 ? (
        <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>Follow some people first, then come back.</p>
      ) : (
        <div className="flex flex-wrap gap-2 mb-3">
          {following.map((u) => {
            const on = selectedMembers.has(u.id);
            return (
              <button
                key={u.id}
                onClick={() => toggleMember(u.id)}
                aria-pressed={on}
                className={`chip !py-1.5 !text-[12px] ${on ? "chip--solid" : ""}`}
              >
                @{u.username}
              </button>
            );
          })}
        </div>
      )}
      {audienceError && <p className="font-body text-[12px] mb-2" style={{ color: "var(--danger)" }}>{audienceError}</p>}
      <button
        onClick={createAudience}
        disabled={!audienceName.trim() || audienceBusy}
        className="chip chip--solid w-full h-11"
        style={{ opacity: !audienceName.trim() || audienceBusy ? 0.5 : 1 }}
      >
        {audienceBusy ? "Creating…" : `Create circle${selectedMembers.size ? ` · ${selectedMembers.size} selected` : ""}`}
      </button>
      <p className="font-body text-[12px] mt-2" style={{ color: "var(--text-muted)" }}>
        Posting to a custom circle keeps it out of everyone else's Circles tab.
      </p>
    </>
  );
}

function renderNotificationsSubPage({ notificationPrefs, toggleNotificationPref, pollIntervalSeconds, globalPollInterval, savePollInterval, hapticsOn, emailDraft, setEmailDraft, emailBusy, emailMessage, emailError, saveEmail, resendEmail, clearEmail, emailNotifications, toggleEmailNotifications, emailVerified, savedEmail, mailConfigured, onToggleHaptics }) {
  const kinds = [
    { key: "follows", title: "Follows", description: "New followers and follow requests" },
    { key: "likes", title: "Likes", description: "Someone likes your pulse" },
    { key: "comments", title: "Comments", description: "Someone comments on your pulse" },
    { key: "messages", title: "Messages", description: "New direct messages" },
  ];
  const currentPoll = pollIntervalSeconds === "" || pollIntervalSeconds == null ? globalPollInterval : Number(pollIntervalSeconds);
  return (
    <>
      <div className="flex items-center gap-2 mb-1 pt-2">
        <Mail size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Email notifications</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Optional. Activity and system mail go to this address, never to anyone else. Messages are batched so one busy pulse can't flood your inbox.
      </p>
      <div className="flex flex-col gap-2 px-3.5 py-3 rounded-xl mb-2" style={{ background: "var(--surface)" }}>
        <div className="flex items-center gap-2">
          <input
            type="email"
            inputMode="email"
            autoComplete="email"
            value={emailDraft}
            onChange={(e) => setEmailDraft(e.target.value)}
            placeholder="you@example.com"
            aria-label="Email address"
            className="flex-1 min-w-0 rounded-lg px-3 py-2 font-body text-[12px] outline-none"
            style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
          />
          {savedEmail ? (
            <button onClick={clearEmail} disabled={emailBusy} className="press px-3 py-2 rounded-lg font-body text-[11px] font-semibold flex-shrink-0" style={{ background: "rgba(255,255,255,0.08)", color: "var(--text-muted)" }}>
              Remove
            </button>
          ) : null}
          <button onClick={saveEmail} disabled={emailBusy} className="press px-3 py-2 rounded-lg font-body text-[11px] font-bold flex-shrink-0" style={{ background: emailBusy ? "rgba(255,255,255,0.12)" : "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}>
            {emailBusy ? "Saving" : savedEmail ? "Update" : "Add"}
          </button>
        </div>
        {savedEmail ? (
          <div className="flex items-center justify-between gap-2">
            <span className="font-body text-[11px]" style={{ color: emailVerified ? "var(--glint-1)" : "#e6b566" }}>
              {emailVerified ? "Verified" : mailConfigured ? "Not verified yet" : "Saved, waiting on SMTP"}
            </span>
            {!emailVerified && mailConfigured ? (
              <button onClick={resendEmail} disabled={emailBusy} className="press font-body text-[11px] font-semibold underline" style={{ color: "var(--text-primary)" }}>
                Resend link
              </button>
            ) : null}
          </div>
        ) : null}
        {emailMessage ? <p className="font-body text-[11px]" style={{ color: "var(--glint-1)" }}>{emailMessage}</p> : null}
        {emailError ? <p className="font-body text-[11px]" style={{ color: "#ff8a7a" }}>{emailError}</p> : null}
      </div>
      <button
        onClick={toggleEmailNotifications}
        aria-pressed={emailNotifications && emailVerified}
        disabled={!emailVerified}
        className="flex items-center justify-between w-full px-3.5 py-3 rounded-xl mb-2 text-left"
        style={{ background: "var(--surface)", opacity: emailVerified ? 1 : 0.6 }}
      >
        <span className="flex-1 min-w-0">
          <span className="font-body text-[12px] font-semibold block" style={{ color: "var(--text-primary)" }}>Email me about activity</span>
          <span className="font-body text-[12px] block mt-0.5" style={{ color: "var(--text-muted)" }}>{emailVerified ? "Follows, likes, comments, and messages, honoring the toggles below" : "Verify an email address first"}</span>
        </span>
        <div className="w-9 h-5 rounded-full flex items-center px-0.5 flex-shrink-0 ml-3" style={{ background: emailNotifications && emailVerified ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.12)", justifyContent: emailNotifications && emailVerified ? "flex-end" : "flex-start" }}>
          <div className="w-4 h-4 rounded-full" style={{ background: "var(--void)" }} />
        </div>
      </button>

      <div className="flex items-center gap-2 mb-1 mt-5 pt-4 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Bell size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Push notifications</p>
      </div>
      <p className="font-body text-[12px] mb-4" style={{ color: "var(--text-muted)" }}>
        Choose what can reach your phone. Your in-app activity feed always keeps the full history.
      </p>
      <div className="flex flex-col gap-2">
        {kinds.map(({ key, title, description }) => {
          const enabled = notificationPrefs[key] !== false;
          return (
            <button
              key={key}
              onClick={() => toggleNotificationPref(key)}
              aria-pressed={enabled}
              className="flex items-center justify-between w-full px-3.5 py-3 rounded-xl text-left"
              style={{ background: "var(--surface)" }}
            >
              <span className="flex-1 min-w-0">
                <span className="font-body text-[12px] font-semibold block" style={{ color: "var(--text-primary)" }}>{title}</span>
                <span className="font-body text-[12px] block mt-0.5" style={{ color: "var(--text-muted)" }}>{description}</span>
              </span>
              <div className="w-9 h-5 rounded-full flex items-center px-0.5 flex-shrink-0 ml-3" style={{ background: enabled ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.12)", justifyContent: enabled ? "flex-end" : "flex-start" }}>
                <div className="w-4 h-4 rounded-full" style={{ background: "var(--void)" }} />
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 mb-1 mt-6 pt-4 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Zap size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>Haptics</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        A light pulse when a feed item snaps into place, a button is pressed, or a message sends. Off means no vibration at all.
      </p>
      <button
        onClick={onToggleHaptics}
        aria-pressed={hapticsOn}
        className="flex items-center justify-between w-full px-3.5 py-3 rounded-xl mb-4 text-left"
        style={{ background: "var(--surface)" }}
      >
        <span className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>Haptic feedback</span>
        <div className="w-9 h-5 rounded-full flex items-center px-0.5 flex-shrink-0 ml-3" style={{ background: hapticsOn ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.12)", justifyContent: hapticsOn ? "flex-end" : "flex-start" }}>
          <div className="w-4 h-4 rounded-full" style={{ background: "var(--void)" }} />
        </div>
      </button>

      <div className="flex items-center gap-2 mb-1 mt-6 pt-4 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Clock size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>Check for new activity</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Sprkl pings the server for messages and notifications on this interval. The owner default is {globalPollInterval}s.
      </p>
      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl mb-2" style={{ background: "var(--surface)" }}>
        <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Every {currentPoll}s</span>
        <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
          {pollIntervalSeconds === "" || pollIntervalSeconds == null ? "using default" : "custom"}
        </span>
      </div>
      <input
        type="range"
        min="5"
        max="120"
        step="5"
        value={currentPoll}
        onChange={(e) => savePollInterval(Number(e.target.value))}
        aria-label="Message and notification polling interval in seconds"
        className="w-full mb-2"
        style={{ accentColor: "var(--glint-1)", height: 32 }}
      />
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => savePollInterval("")}
          className={`chip !py-1.5 !text-[12px] ${pollIntervalSeconds === "" || pollIntervalSeconds == null ? "chip--solid" : ""}`}
        >
          Use default ({globalPollInterval}s)
        </button>
        {[10, 20, 30, 60].map((secs) => (
          <button
            key={secs}
            onClick={() => savePollInterval(secs)}
            className={`chip !py-1.5 !text-[12px] ${Number(pollIntervalSeconds) === secs ? "chip--solid" : ""}`}
          >
            {secs}s
          </button>
        ))}
      </div>
    </>
  );
}

function renderPrivacySubPage({ isPrivate, pendingRequests, setIsPrivate, setSaved, onOpenFollowRequests, onOpenBlocksMutes, showOnlineStatus, toggleOnlineStatus, lastSeenVisibility, chooseLastSeen, searchableFollowLists, toggleSearchableFollowLists }) {
  return (
    <>
      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Lock size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Privacy</p>
      </div>
      <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
        {isPrivate ? "Private account — new followers get a request they must approve, and your posts only reach accepted followers." : "Public account — anyone can follow you and see your posts."}
      </p>
      <button
        onClick={() => { setSaved(false); setIsPrivate((v) => !v); }}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-2"
        style={{ background: "var(--surface)" }}
      >
        <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Private account</span>
        <div className="w-9 h-5 rounded-full flex items-center px-0.5" style={{ background: isPrivate ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.12)", justifyContent: isPrivate ? "flex-end" : "flex-start" }}>
          <div className="w-4 h-4 rounded-full" style={{ background: "var(--void)" }} />
        </div>
      </button>
      <button
        onClick={onOpenFollowRequests}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-2"
        style={{ background: "var(--surface)" }}
      >
        <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Follow requests</span>
        <span className="font-body text-[12px]" style={{ color: pendingRequests ? "var(--glint-1)" : "var(--text-muted)" }}>
          {pendingRequests === null ? "…" : pendingRequests > 0 ? `${pendingRequests} pending` : "none"}
        </span>
      </button>
      <button
        onClick={onOpenBlocksMutes}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-4"
        style={{ background: "var(--surface)" }}
      >
        <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Blocked & muted accounts</span>
        <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>manage</span>
      </button>

      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <EyeOff size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Presence</p>
      </div>
      <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
        You control what other people see. Hiding presence does not stop messages or calls.
      </p>
      <button
        onClick={toggleOnlineStatus}
        aria-pressed={showOnlineStatus}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-2"
        style={{ background: "var(--surface)" }}
      >
        <span className="flex-1 min-w-0">
          <span className="font-body text-[12px] font-semibold block" style={{ color: "var(--text-primary)" }}>Show online status</span>
          <span className="font-body text-[12px] block mt-0.5" style={{ color: "var(--text-muted)" }}>{showOnlineStatus ? "The live dot appears in chats, calls, and your profile" : "The live dot is hidden everywhere"}</span>
        </span>
        <div className="w-9 h-5 rounded-full flex items-center px-0.5 flex-shrink-0 ml-3" style={{ background: showOnlineStatus ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.12)", justifyContent: showOnlineStatus ? "flex-end" : "flex-start" }}>
          <div className="w-4 h-4 rounded-full" style={{ background: "var(--void)" }} />
        </div>
      </button>
      <p className="font-body text-[12px] font-semibold mb-2" style={{ color: "var(--text-primary)" }}>Last seen</p>
      <div className="flex flex-wrap gap-2 mb-4">
        {[
          ["NOW", "Only while online", "No timestamp after you leave"],
          ["RECENT", "Recent time", "Active 5m ago, and so on"],
          ["HIDDEN", "Hidden", "Never show a timestamp"],
        ].map(([value, label, hint]) => (
          <button
            key={value}
            onClick={() => chooseLastSeen(value)}
            aria-pressed={lastSeenVisibility === value}
            className={`chip !py-1.5 !text-[12px] ${lastSeenVisibility === value ? "chip--solid" : ""}`}
            title={hint}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2 mb-1 pt-4 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Search size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Follower lists</p>
      </div>
      <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
        Let people search your followers and following lists by name or username. You can always search your own lists.
      </p>
      <button
        onClick={toggleSearchableFollowLists}
        aria-pressed={searchableFollowLists}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-4"
        style={{ background: "var(--surface)" }}
      >
        <span className="flex-1 min-w-0">
          <span className="font-body text-[12px] font-semibold block" style={{ color: "var(--text-primary)" }}>Searchable follower lists</span>
          <span className="font-body text-[12px] block mt-0.5" style={{ color: "var(--text-muted)" }}>{searchableFollowLists ? "Search is available on your lists" : "Search is hidden on your lists"}</span>
        </span>
        <div className="w-9 h-5 rounded-full flex items-center px-0.5 flex-shrink-0 ml-3" style={{ background: searchableFollowLists ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.12)", justifyContent: searchableFollowLists ? "flex-end" : "flex-start" }}>
          <div className="w-4 h-4 rounded-full" style={{ background: "var(--void)" }} />
        </div>
      </button>
    </>
  );
}

function formatHour(hour) {
  const suffix = hour < 12 ? "am" : "pm";
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}${suffix}`;
}

function AnalyticsSection({ title, hint, children }) {
  return (
    <div className="rounded-2xl p-4 mb-3" style={{ background: "var(--surface)" }}>
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <p className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>{title}</p>
        {hint && <p className="font-body text-[10px]" style={{ color: "var(--text-muted)" }}>{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function AnalyticsBar({ label, value, max }) {
  return (
    <div className="flex items-center gap-2.5 mb-2 last:mb-0">
      <span className="font-body text-[11px] w-24 flex-shrink-0 truncate" style={{ color: "var(--text-muted)" }}>{label}</span>
      <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.07)" }}>
        <div className="h-full rounded-full" style={{ width: `${Math.max(4, (value / Math.max(1, max)) * 100)}%`, background: "linear-gradient(90deg,var(--glint-1),var(--glint-2))" }} />
      </div>
      <span className="font-body text-[11px] font-semibold w-8 text-right flex-shrink-0" style={{ color: "var(--text-primary)" }}>{formatCount(value)}</span>
    </div>
  );
}

// Creator analytics: first-party views, engagement, top pulses, viewer
// countries, inclusive age/gender buckets, and the hours viewers are active.
// Demographic charts are suppressed below a minimum cohort so a creator can't
// infer one person's details.
function CreatorAnalytics() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.getMyAnalytics(days)
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e) => { if (!cancelled) setError(e.message || "Couldn’t load analytics"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [days]);

  const windowChips = [7, 30, 90];
  const exportCsv = () => {
    if (!data) return;
    const rows = [["section", "key", "value"]];
    Object.entries(data.totals).forEach(([key, value]) => rows.push(["total", key, value]));
    data.topPulses.forEach((pulse, index) => rows.push(["topPulse", index + 1, `${pulse.caption || "Untitled"} | views=${pulse.views} likes=${pulse.likesCount} comments=${pulse.commentsCount}`]));
    data.locations.forEach((row) => rows.push(["location", row.country, row.count]));
    data.age.forEach((row) => rows.push(["age", row.bucket, row.count]));
    data.gender.forEach((row) => rows.push(["gender", row.bucket, row.count]));
    data.activeHours.forEach((row) => rows.push(["activeHour", row.hour, row.count]));
    data.series.forEach((row) => rows.push(["viewsPerDay", row.date, row.views]));
    const csv = rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sprkl-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("Analytics CSV downloaded");
  };
  const maxSeries = data ? Math.max(1, ...data.series.map((p) => p.views)) : 1;
  const maxHour = data ? Math.max(1, ...data.activeHours.map((h) => h.count)) : 1;
  const maxLocation = data ? Math.max(1, ...data.locations.map((l) => l.count)) : 1;
  const maxAge = data ? Math.max(1, ...data.age.map((a) => a.count)) : 1;
  const maxGender = data ? Math.max(1, ...data.gender.map((g) => g.count)) : 1;
  const peakHour = data ? data.activeHours.reduce((best, h) => (h.count > best.count ? h : best), data.activeHours[0]) : null;

  return (
    <div className="pb-4">
      <div className="flex items-center gap-2 mb-4">
        {windowChips.map((d) => (
          <button key={d} onClick={() => setDays(d)} className={`chip !py-1.5 !text-[12px] ${days === d ? "chip--solid" : ""}`}>{d} days</button>
        ))}
        <button onClick={exportCsv} disabled={!data} className="chip !py-1.5 !text-[12px] ml-auto" style={{ opacity: data ? 1 : 0.45 }}>Export CSV</button>
      </div>

      {loading && !data && <p className="font-body text-xs py-8 text-center" style={{ color: "var(--text-muted)" }}>loading analytics…</p>}
      {error && <p className="font-body text-xs py-6 text-center" style={{ color: "var(--danger)" }}>{error}</p>}

      {data && (
        <>
          {data.totals.pulses === 0 && (
            <div className="rounded-2xl p-4 mb-4" style={{ background: "var(--surface)" }}>
              <p className="font-body text-[13px] font-semibold mb-1" style={{ color: "var(--text-primary)" }}>Nothing in this window yet</p>
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Post a pulse and its views, viewers, and audience breakdown will appear here.</p>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2 mb-4">
            {[
              ["Views", data.totals.views],
              ["Viewers", data.totals.uniqueViewers],
              ["Followers", data.totals.followers],
              ["Likes", data.totals.likes],
              ["Comments", data.totals.comments],
              ["Shares", data.totals.shares],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl px-3 py-2.5" style={{ background: "var(--surface)" }}>
                <p className="font-display text-[20px] font-bold" style={{ color: "var(--text-primary)" }}>{formatCount(value ?? 0)}</p>
                <p className="font-body text-[10px] uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>{label}</p>
              </div>
            ))}
          </div>

          <AnalyticsSection title="Views over time" hint={`last ${data.days} days`}>
            {data.totals.views === 0 && <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>No views yet. They appear once someone scrolls onto a pulse.</p>}
            <div className="flex items-end gap-[3px] h-20">
              {data.series.map((p) => (
                <div
                  key={p.date}
                  className="flex-1 rounded-t"
                  title={`${p.date}: ${p.views} view${p.views === 1 ? "" : "s"}`}
                  style={{ minHeight: 2, height: `${Math.max(2, (p.views / maxSeries) * 100)}%`, background: "linear-gradient(180deg,var(--glint-1),var(--glint-2))", opacity: p.views ? 1 : 0.22 }}
                />
              ))}
            </div>
            <div className="flex justify-between font-body text-[9px] mt-1.5" style={{ color: "var(--text-muted)" }}>
              <span>{data.series[0]?.date.slice(5)}</span>
              <span>{data.series[data.series.length - 1]?.date.slice(5)}</span>
            </div>
          </AnalyticsSection>

          <AnalyticsSection title="Most active viewers" hint={peakHour && peakHour.count > 0 ? `peak ${formatHour(peakHour.hour)}` : "no views yet"}>
            {data.totals.views === 0 && <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>Activity appears after the first views land.</p>}
            <div className="flex items-end gap-[2px] h-20">
              {data.activeHours.map((h) => (
                <div key={h.hour} className="flex-1 flex flex-col justify-end h-full" title={`${String(h.hour).padStart(2, "0")}:00 · ${h.count} view${h.count === 1 ? "" : "s"}`}>
                  <div className="rounded-t" style={{ height: `${Math.max(2, (h.count / maxHour) * 100)}%`, background: "linear-gradient(180deg,var(--glint-1),var(--glint-2))", opacity: h.count ? 1 : 0.22 }} />
                </div>
              ))}
            </div>
            <div className="flex justify-between font-body text-[9px] mt-1.5" style={{ color: "var(--text-muted)" }}>
              <span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>11p</span>
            </div>
            <p className="font-body text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>
              Times are each viewer’s local hour when they first saw the post.
            </p>
          </AnalyticsSection>

          <AnalyticsSection title="Where your viewers are" hint="country">
            {data.locations.length === 0 ? (
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>No viewer locations yet.</p>
            ) : data.locations.map((l) => (
              <AnalyticsBar key={l.country} label={countryName(l.country)} value={l.count} max={maxLocation} />
            ))}
          </AnalyticsSection>

          <AnalyticsSection title="Age" hint="optional profile data">
            {data.demographicsSuppressed ? (
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Hidden until at least {data.minCohort} people have viewed. Small cohorts stay private.</p>
            ) : data.age.length === 0 ? (
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Not enough ages shared in this window.</p>
            ) : data.age.map((a) => <AnalyticsBar key={a.bucket} label={a.bucket} value={a.count} max={maxAge} />)}
          </AnalyticsSection>

          <AnalyticsSection title="Gender" hint="self-described, inclusive">
            {data.demographicsSuppressed ? (
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Hidden until at least {data.minCohort} people have viewed. Small cohorts stay private.</p>
            ) : data.gender.length === 0 ? (
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Not enough people shared a gender identity in this window.</p>
            ) : data.gender.map((g) => <AnalyticsBar key={g.bucket} label={g.bucket} value={g.count} max={maxGender} />)}
          </AnalyticsSection>

          <AnalyticsSection title="Top pulses" hint="by views">
            {data.topPulses.filter((p) => p.views > 0).length === 0 ? (
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>No views recorded in this window.</p>
            ) : data.topPulses.filter((p) => p.views > 0).map((p) => {
              const thumb = api.mediaUrl(p.thumbnailKey);
              return (
                <div key={p.id} className="flex items-center gap-3 py-2 border-b last:border-0" style={{ borderColor: "var(--hairline)" }}>
                  <div className="w-10 h-14 rounded-lg overflow-hidden flex-shrink-0 flex items-center justify-center" style={{ background: "linear-gradient(135deg,var(--glint-2),var(--glint-1))" }}>
                    {thumb && <img src={thumb} alt="" className="w-full h-full object-cover" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-body text-[12px] truncate" style={{ color: "var(--text-primary)" }}>{p.caption || "Untitled pulse"}</p>
                    <p className="font-body text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                      {formatCount(p.views)} view{p.views === 1 ? "" : "s"} · {formatCount(p.likesCount)} likes · {formatCount(p.commentsCount)} comments
                    </p>
                  </div>
                </div>
              );
            })}
          </AnalyticsSection>

          <p className="font-body text-[10px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
            Views are first-party: one per person per pulse, no IP addresses or device IDs. Age and gender come only from optional profile fields and are grouped; buckets under {data.minBucket} are hidden, and all demographics stay hidden below {data.minCohort} viewers.
          </p>
        </>
      )}
    </div>
  );
}

const GENDER_PRESETS = ["Woman", "Man", "Non-binary", "Genderqueer", "Agender", "Prefer not to say"];

function AboutYouSettings({ currentUser, onSettingsChange }) {
  const [value, setValue] = useState(currentUser?.genderIdentity ?? "");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const save = async (next) => {
    setBusy(true);
    setMessage(null);
    try {
      await api.updateSettings({ genderIdentity: next || null });
      onSettingsChange({ genderIdentity: next || null });
      setValue(next);
      setMessage("Saved");
    } catch (err) {
      setMessage(err.message || "Couldn’t save");
    } finally {
      setBusy(false);
    }
  };

  const isCustom = Boolean(value) && !GENDER_PRESETS.includes(value);

  return (
    <>
      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <HeartHandshake size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Gender identity</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Optional and private. Never shown on your profile. Used only for grouped, inclusive audience demographics.
      </p>
      <div className="flex flex-wrap gap-2 mb-3">
        {GENDER_PRESETS.map((preset) => (
          <button
            key={preset}
            onClick={() => { setDraft(""); save(preset); }}
            disabled={busy}
            aria-pressed={value === preset}
            className={`chip !py-1.5 !text-[12px] ${value === preset ? "chip--solid" : ""}`}
          >
            {preset}
          </button>
        ))}
        {isCustom && <span className="chip chip--solid !py-1.5 !text-[12px]">{value}</span>}
      </div>
      <label className="font-body text-[11px] font-semibold uppercase tracking-wide block mb-1.5" style={{ color: "var(--text-muted)" }}>Or describe it your way</label>
      <div className="flex gap-2 mb-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={40}
          placeholder="e.g. they/them, two-spirit, genderfluid"
          className="flex-1 min-w-0 rounded-xl px-3.5 py-2.5 font-body text-[13px] outline-none"
          style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
        />
        <button
          onClick={() => { if (draft.trim()) { save(draft.trim()); setDraft(""); } }}
          disabled={busy || !draft.trim()}
          className="font-display text-[12px] font-bold px-4 rounded-xl flex-shrink-0"
          style={{ background: draft.trim() ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "var(--surface-2)", color: draft.trim() ? "var(--void)" : "var(--text-muted)" }}
        >
          Save
        </button>
      </div>
      <button onClick={() => { setDraft(""); save(""); }} disabled={busy || !value} className="font-body text-[11px] mb-2" style={{ color: "var(--text-muted)" }}>
        Clear my answer
      </button>
      {message && <p className="font-body text-[11px]" style={{ color: message === "Saved" ? "var(--glint-1)" : "var(--danger)" }}>{message}</p>}
    </>
  );
}

function renderSecuritySubPage({ onOpenTwoFactor, onOpenSessions, onOpenQrScan }) {
  return (
    <>
      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <KeyRound size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Security</p>
      </div>
      <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
        Protect your account and see where you’re signed in.
      </p>
      <button
        onClick={onOpenTwoFactor}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-2"
        style={{ background: "var(--surface)" }}
      >
        <div className="flex items-center gap-2">
          <KeyRound size={14} style={{ color: "var(--text-muted)" }} />
          <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Two-factor authentication</span>
        </div>
        <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>manage</span>
      </button>
      <button
        onClick={onOpenSessions}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-2"
        style={{ background: "var(--surface)" }}
      >
        <div className="flex items-center gap-2">
          <MonitorSmartphone size={14} style={{ color: "var(--text-muted)" }} />
          <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Active sessions</span>
        </div>
        <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>view</span>
      </button>
      <button
        onClick={onOpenQrScan}
        className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-4"
        style={{ background: "var(--surface)" }}
      >
        <div className="flex items-center gap-2">
          <ScanLine size={14} style={{ color: "var(--glint-1)" }} />
          <span className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>Scan a sign-in code</span>
        </div>
        <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>scan</span>
      </button>
      <p className="font-body text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
        Signing in on a computer or another phone? Open the QR on that device, then scan it here. The code is single-use and expires in two minutes.
      </p>
    </>
  );
}

function renderDataSubPage({ downloading, dataGone, mediaDownloading, mediaGone, mediaError, deleteOpen, setDeleteOpen, deletePassword, setDeletePassword, deleteConfirm, setDeleteConfirm, deleteError, setDeleteError, deleting, handleDownloadData, handleDownloadMedia, handleDelete, currentUser }) {
  return (
    <>
      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Download size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Your data</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Download your media or account data. Deletion is permanent.
      </p>

      <button
        onClick={handleDownloadMedia}
        disabled={mediaDownloading}
        className="flex items-center justify-between gap-3 w-full px-3.5 py-3 rounded-xl mb-2"
        style={{ background: "var(--surface)", opacity: mediaDownloading ? 0.6 : 1 }}
      >
        <span className="min-w-0 text-left">
          <span className="font-body text-[13px] font-semibold block" style={{ color: "var(--text-primary)" }}>Download all videos and photos</span>
          <span className="font-body text-[11px] block mt-0.5" style={{ color: "var(--text-muted)" }}>ZIP · includes profile media and a manifest</span>
        </span>
        <span className="font-body text-[12px] flex-shrink-0" style={{ color: mediaGone ? "var(--glint-1)" : "var(--glint-1)" }}>
          {mediaDownloading ? "Preparing…" : mediaGone ? "started" : "ZIP"}
        </span>
      </button>

      <button
        onClick={handleDownloadData}
        disabled={downloading}
        className="flex items-center justify-between gap-3 w-full px-3.5 py-3 rounded-xl mb-2"
        style={{ background: "var(--surface)", opacity: downloading ? 0.6 : 1 }}
      >
        <span className="min-w-0 text-left">
          <span className="font-body text-[13px] font-semibold block" style={{ color: "var(--text-primary)" }}>Download account data</span>
          <span className="font-body text-[11px] block mt-0.5" style={{ color: "var(--text-muted)" }}>JSON · profile, posts, comments, likes, follows, settings</span>
        </span>
        <span className="font-body text-[12px] flex-shrink-0" style={{ color: dataGone ? "var(--glint-1)" : "var(--text-muted)" }}>
          {downloading ? "…" : dataGone ? "downloaded" : "JSON"}
        </span>
      </button>

      {mediaError && <p className="font-body text-[11px] mb-2" style={{ color: "var(--danger)" }}>{mediaError}</p>}

      <div className="mt-6 pt-4 border-t" style={{ borderColor: "color-mix(in srgb, var(--danger) 30%, transparent)" }}>
        <p className="font-display text-[14px] font-bold mb-2" style={{ color: "var(--danger)" }}>Delete account</p>
        <button
          onClick={() => setDeleteOpen((v) => !v)}
          className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl mb-4"
          style={{ background: "color-mix(in srgb, var(--danger) 8%, transparent)", border: "1px solid color-mix(in srgb, var(--danger) 22%, transparent)" }}
        >
          <span className="font-body text-[12px] font-semibold" style={{ color: "var(--danger)" }}>Delete account</span>
          <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{deleteOpen ? "close" : "permanent"}</span>
        </button>
        {deleteOpen && (
          <div className="mb-4 rounded-xl p-3.5" style={{ background: "var(--surface)", border: "1px solid color-mix(in srgb, var(--danger) 25%, transparent)" }}>
            <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
              Type your password and username to confirm. There is no recovery.
            </p>
            <input
              type="password"
              placeholder="Password"
              value={deletePassword}
              onChange={(e) => { setDeleteError(null); setDeletePassword(e.target.value); }}
              className="w-full mb-2 rounded-lg px-3 py-2 font-body text-[12px] outline-none"
              style={{ background: "rgba(0,0,0,0.3)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <input
              placeholder={`Type ${currentUser.username} to confirm`}
              value={deleteConfirm}
              onChange={(e) => { setDeleteError(null); setDeleteConfirm(e.target.value); }}
              className="w-full mb-2 rounded-lg px-3 py-2 font-body text-[12px] outline-none"
              style={{ background: "rgba(0,0,0,0.3)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            {deleteError && <p className="font-body text-[12px] mb-2" style={{ color: "var(--danger)" }}>{deleteError}</p>}
            <button
              onClick={handleDelete}
              disabled={deleting || deleteConfirm !== currentUser.username || !deletePassword}
              className="w-full rounded-full py-2.5 font-display text-xs font-bold"
              style={{ background: "linear-gradient(135deg,var(--danger-2),var(--danger))", color: "var(--void)", opacity: deleting || deleteConfirm !== currentUser.username || !deletePassword ? 0.45 : 1 }}
            >
              {deleting ? "Deleting…" : "Permanently delete account"}
            </button>
          </div>
        )}
      </div>
    </>
  );
}

const QUIET_PRESETS = [
  ["Off", "off"],
  ["1 hour", "1h"],
  ["8 hours", "8h"],
  ["Until 7am", "7am"],
];

function quietUntilFor(preset) {
  if (preset === "off") return null;
  const now = new Date();
  if (preset === "1h") return new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  if (preset === "8h") return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString();
  const seven = new Date(now);
  seven.setHours(7, 0, 0, 0);
  if (seven.getTime() <= now.getTime()) seven.setDate(seven.getDate() + 1);
  return seven.toISOString();
}

function WellbeingSettings({ currentUser, onSettingsChange }) {
  const [quietUntil, setQuietUntil] = useState(currentUser?.quietModeUntil ?? null);
  const [quietPreset, setQuietPreset] = useState(() => {
    if (!currentUser?.quietModeUntil || new Date(currentUser.quietModeUntil).getTime() <= Date.now()) return "off";
    return localStorage.getItem("sprkl.quiet.preset") || "custom";
  });
  const [screenLimit, setScreenLimit] = useState(currentUser?.dailyScreenTimeMinutes ?? null);
  const [words, setWords] = useState(currentUser?.hiddenWords ?? []);
  const [draftWord, setDraftWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const save = async (patch, next) => {
    setBusy(true);
    setMessage(null);
    try {
      await api.updateSettings(patch);
      onSettingsChange(patch);
      if (next) next();
      setMessage("Saved");
    } catch (err) {
      setMessage(err.message || "Couldn’t save");
    } finally {
      setBusy(false);
    }
  };

  const setQuiet = (preset) => {
    const until = quietUntilFor(preset);
    setQuietUntil(until);
    setQuietPreset(preset);
    localStorage.setItem("sprkl.quiet.preset", preset);
    save({ quietModeUntil: until });
  };

  const setLimit = (minutes) => {
    setScreenLimit(minutes);
    save({ dailyScreenTimeMinutes: minutes });
  };

  const addWord = () => {
    const word = draftWord.trim();
    if (!word) return;
    const next = Array.from(new Set([...words, word.slice(0, 40)]));
    setWords(next);
    setDraftWord("");
    save({ hiddenWords: next });
  };

  const removeWord = (word) => {
    const next = words.filter((w) => w !== word);
    setWords(next);
    save({ hiddenWords: next });
  };

  const quietActive = quietUntil && new Date(quietUntil).getTime() > Date.now();
  const quietLabel = quietActive
    ? `Quiet until ${new Date(quietUntil).toLocaleString([], { hour: "numeric", minute: "2-digit" })}`
    : "Off";

  return (
    <>
      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <Moon size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Wellbeing</p>
      </div>
      <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
        Quiet mode pauses push and email while still keeping in-app activity. Screen time and hidden words are local controls.
      </p>

      <p className="font-body text-[12px] font-semibold mb-1.5" style={{ color: "var(--text-primary)" }}>Quiet mode</p>
      <div className="flex flex-wrap gap-2 mb-1">
        {QUIET_PRESETS.map(([label, preset]) => (
          <button
            key={preset}
            onClick={() => setQuiet(preset)}
            disabled={busy}
            aria-pressed={quietActive ? quietPreset === preset : preset === "off"}
            className={`chip !py-1.5 !text-[12px] ${(quietActive ? quietPreset === preset : preset === "off") ? "chip--solid" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="font-body text-[11px] mb-4" style={{ color: "var(--text-muted)" }}>{quietLabel}</p>

      <p className="font-body text-[12px] font-semibold mb-1.5" style={{ color: "var(--text-primary)" }}>Daily screen time</p>
      <div className="flex flex-wrap gap-2 mb-4">
        {[[ "Off", null], ["15m", 15], ["30m", 30], ["1h", 60], ["2h", 120]].map(([label, value]) => (
          <button
            key={label}
            onClick={() => setLimit(value)}
            disabled={busy}
            aria-pressed={screenLimit === value}
            className={`chip !py-1.5 !text-[12px] ${screenLimit === value ? "chip--solid" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>

      <p className="font-body text-[12px] font-semibold mb-1.5" style={{ color: "var(--text-primary)" }}>Hidden words</p>
      <p className="font-body text-[11px] mb-2" style={{ color: "var(--text-muted)" }}>
        Comments containing these words are folded behind a “Hidden by your filter” label. You can still reveal them.
      </p>
      <div className="flex gap-2 mb-2">
        <input
          value={draftWord}
          onChange={(e) => setDraftWord(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") addWord(); }}
          maxLength={40}
          placeholder="Add a word or phrase"
          aria-label="Add a hidden word"
          className="flex-1 min-w-0 rounded-xl px-3.5 py-2.5 font-body text-[13px] outline-none"
          style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
        />
        <button onClick={addWord} disabled={busy || !draftWord.trim()} className="font-display text-[12px] font-bold px-4 rounded-xl flex-shrink-0" style={{ background: draftWord.trim() ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "var(--surface-2)", color: draftWord.trim() ? "var(--void)" : "var(--text-muted)" }}>
          Add
        </button>
      </div>
      <div className="flex flex-wrap gap-2 mb-2">
        {words.length === 0 ? (
          <p className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>No hidden words yet.</p>
        ) : words.map((word) => (
          <button key={word} onClick={() => removeWord(word)} className="chip !py-1 !text-[11px]" style={{ color: "var(--text-primary)" }}>
            {word} <X size={10} />
          </button>
        ))}
      </div>
      {message && <p className="font-body text-[11px]" style={{ color: message === "Saved" ? "var(--glint-1)" : "var(--danger)" }}>{message}</p>}
    </>
  );
}

function renderReportsSubPage({ onOpenMyModeration }) {
  return (
    <>
      <div className="flex items-center gap-2 mb-1 pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
        <ShieldAlert size={14} style={{ color: "var(--text-muted)" }} />
        <p className="font-body text-[12px] font-semibold mt-2" style={{ color: "var(--text-primary)" }}>Reports & appeals</p>
      </div>
      <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>
        View and manage your reports and appeals.
      </p>
      <button
        onClick={onOpenMyModeration}
        className="flex items-center justify-between w-full py-3 mt-4 border-t"
        style={{ borderColor: "var(--hairline)" }}
      >
        <div className="flex items-center gap-2">
          <ShieldAlert size={14} style={{ color: "var(--text-muted)" }} />
          <span className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>Reports & appeals</span>
        </div>
        <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>view</span>
      </button>
    </>
  );
}

function getSubPageTitle(page) {
  switch (page) {
    case "feed": return "Feed";
    case "notifications": return "Notifications";
    case "audiences": return "Custom circles";
    case "privacy": return "Privacy";
    case "security": return "Security";
    case "data": return "Your data";
    case "reports": return "Reports & appeals";
    case "analytics": return "Creator analytics";
    case "about": return "About you";
    case "wellbeing": return "Wellbeing";
    case "care-centre": return "Care Centre";
    default: return "Settings";
  }
}

function describeUserAgent(ua) {
  if (!ua) return "Unknown device";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS"
    : /Android/.test(ua) ? "Android"
    : /Mac OS X/.test(ua) ? "macOS"
    : /Windows/.test(ua) ? "Windows"
    : /Linux/.test(ua) ? "Linux"
    : "Unknown OS";
  const browser = /Edg\//.test(ua) ? "Edge"
    : /Chrome\//.test(ua) ? "Chrome"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Safari\//.test(ua) ? "Safari"
    : "Browser";
  return `${browser} on ${os}`;
}

function SecurityHeader({ title, onClose }) {
  return (
    <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
      <button onClick={onClose} aria-label="Close" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
      <h2 className="font-display text-base font-bold" style={{ color: "var(--text-primary)" }}>{title}</h2>
    </div>
  );
}

function CopyField({ value, label }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be blocked (insecure context / permissions) — the value
      // is still on screen to copy by hand, so this is non-fatal.
    }
  };
  return (
    <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl" style={{ background: "var(--surface)" }}>
      <div className="flex-1 min-w-0">
        {label && <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{label}</p>}
        <p className="font-mono text-[12px] break-all" style={{ color: "var(--text-primary)" }}>{value}</p>
      </div>
      <button onClick={copy} className="flex items-center gap-1 shrink-0">
        {copied ? <Check size={14} style={{ color: "var(--glint-1)" }} /> : <Copy size={14} style={{ color: "var(--text-muted)" }} />}
        <span className="font-body text-[12px]" style={{ color: copied ? "var(--glint-1)" : "var(--text-muted)" }}>{copied ? "copied" : "copy"}</span>
      </button>
    </div>
  );
}

function TwoFactorPanel({ onClose }) {
  const [status, setStatus] = useState(null); // { enabled, recoveryCodesRemaining }
  const [view, setView] = useState("overview"); // overview | setup | disable | recovery
  const [setupData, setSetupData] = useState(null); // { secret, otpauthUri }
  const [qrDataUrl, setQrDataUrl] = useState(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.getTwoFactorStatus().then(setStatus).catch((err) => setError(err.message));
  }, []);

  // Render the scanned QR client-side; if it fails we still show the secret.
  useEffect(() => {
    if (!setupData?.otpauthUri) return;
    QRCode.toDataURL(setupData.otpauthUri, { margin: 1, width: 180 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(null));
  }, [setupData]);

  const beginSetup = async () => {
    setBusy(true); setError(null);
    try {
      const data = await api.setupTwoFactor();
      setSetupData(data);
      setView("setup");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmEnable = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const data = await api.enableTwoFactor(code.trim());
      setRecoveryCodes(data.recoveryCodes);
      setStatus({ enabled: true, recoveryCodesRemaining: data.recoveryCodes.length });
      setCode("");
      setView("recovery");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmDisable = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api.disableTwoFactor(password);
      setStatus({ enabled: false, recoveryCodesRemaining: 0 });
      setPassword(""); setSetupData(null); setQrDataUrl(null);
      setView("overview");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
      <SecurityHeader title="Two-factor authentication" onClose={onClose} />
      <div className="flex-1 overflow-y-scroll px-4 pt-4" style={{ scrollbarWidth: "none" }}>
        {view === "overview" && (
          <>
            {status === null ? (
              <p className="font-body text-sm" style={{ color: "var(--text-muted)" }}>…</p>
            ) : status.enabled ? (
              <>
                <div className="flex items-center gap-2 mb-2">
                  <ShieldCheck size={16} style={{ color: "var(--glint-1)" }} />
                  <span className="font-body text-sm font-semibold" style={{ color: "var(--text-primary)" }}>Two-factor is on</span>
                </div>
                <p className="font-body text-[12px] mb-4" style={{ color: "var(--text-muted)" }}>
                  You'll enter a code from your authenticator app each time you log in.{" "}
                  {status.recoveryCodesRemaining > 0
                    ? `${status.recoveryCodesRemaining} recovery code${status.recoveryCodesRemaining === 1 ? "" : "s"} remaining.`
                    : "You have no recovery codes left — consider turning 2FA off and on again to get a fresh set."}
                </p>
                <button
                  onClick={() => { setView("disable"); setError(null); }}
                  className="w-full rounded-full py-3 font-display text-sm font-bold"
                  style={{ background: "var(--surface)", color: "var(--glint-1)" }}
                >
                  Turn off two-factor
                </button>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 mb-2">
                  <KeyRound size={16} style={{ color: "var(--text-muted)" }} />
                  <span className="font-body text-sm font-semibold" style={{ color: "var(--text-primary)" }}>Add a second step</span>
                </div>
                <p className="font-body text-[12px] mb-4" style={{ color: "var(--text-muted)" }}>
                  Use an authenticator app (Google Authenticator, Authy, 1Password) to generate a 6-digit code. Even if someone learns your password, they can’t get in without it.
                </p>
                <button
                  onClick={beginSetup}
                  disabled={busy}
                  className="w-full rounded-full py-3 font-display text-sm font-bold"
                  style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)", opacity: busy ? 0.7 : 1 }}
                >
                  {busy ? "…" : "Set up two-factor"}
                </button>
              </>
            )}
            {error && <p className="font-body text-xs mt-3" style={{ color: "var(--danger)" }}>{error}</p>}
          </>
        )}

        {view === "setup" && setupData && (
          <form onSubmit={confirmEnable} className="flex flex-col gap-3">
            <p className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>1. Scan this with your authenticator app:</p>
            <div className="flex justify-center">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="2FA QR code" className="rounded-xl" style={{ background: "#fff", padding: 8 }} />
              ) : (
                <p className="font-body text-[12px] text-center px-4" style={{ color: "var(--text-muted)" }}>
                  Can't show a QR here — enter the key below manually.
                </p>
              )}
            </div>
            <CopyField value={setupData.secret} label="Or enter this key manually" />
            <p className="font-body text-[12px] mt-2" style={{ color: "var(--text-primary)" }}>2. Enter the 6-digit code it shows:</p>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="000000"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="rounded-full px-4 py-3 font-body text-sm text-center tracking-widest outline-none"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            {error && <p className="font-body text-xs" style={{ color: "var(--danger)" }}>{error}</p>}
            <button
              type="submit"
              disabled={busy || code.trim().length < 6}
              className="rounded-full py-3 font-display text-sm font-bold"
              style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)", opacity: busy || code.trim().length < 6 ? 0.5 : 1 }}
            >
              {busy ? "…" : "Verify & turn on"}
            </button>
            <button type="button" onClick={() => { setView("overview"); setError(null); setSetupData(null); }} className="font-body text-xs text-center" style={{ color: "var(--text-muted)" }}>
              Cancel
            </button>
          </form>
        )}

        {view === "recovery" && recoveryCodes && (
          <>
            <div className="flex items-center gap-2 mb-2">
              <ShieldCheck size={16} style={{ color: "var(--glint-1)" }} />
              <span className="font-body text-sm font-semibold" style={{ color: "var(--text-primary)" }}>Save these recovery codes</span>
            </div>
            <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
              Each works once if you lose access to your authenticator app. This is the only time they're shown.
            </p>
            <div className="grid grid-cols-2 gap-2 mb-3">
              {recoveryCodes.map((c) => (
                <div key={c} className="rounded-xl px-3 py-2 text-center font-mono text-[12px]" style={{ background: "var(--surface)", color: "var(--text-primary)" }}>{c}</div>
              ))}
            </div>
            <CopyField value={recoveryCodes.join("\n")} label="Copy all" />
            <button
              onClick={() => setView("overview")}
              className="w-full rounded-full py-3 mt-3 font-display text-sm font-bold"
              style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}
            >
              Done
            </button>
          </>
        )}

        {view === "disable" && (
          <form onSubmit={confirmDisable} className="flex flex-col gap-3">
            <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
              Enter your password to confirm. Turning off two-factor makes your account easier to break into.
            </p>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="password"
              autoComplete="current-password"
              aria-label="Account password"
              className="rounded-full px-4 py-3 font-body text-sm outline-none"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            {error && <p className="font-body text-xs" style={{ color: "var(--danger)" }}>{error}</p>}
            <button
              type="submit"
              disabled={busy || !password}
              className="rounded-full py-3 font-display text-sm font-bold"
              style={{ background: "var(--surface)", color: "var(--glint-1)", opacity: busy || !password ? 0.5 : 1 }}
            >
              {busy ? "…" : "Turn off two-factor"}
            </button>
            <button type="button" onClick={() => { setView("overview"); setError(null); setPassword(""); }} className="font-body text-xs text-center" style={{ color: "var(--text-muted)" }}>
              Cancel
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function ActiveSessionsPanel({ onClose, onSessionRevoked }) {
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    api.getSessions().then(setSessions).catch((err) => setError(err.message));
  }, []);

  const revoke = async (s) => {
    setBusyId(s.id); setError(null);
    try {
      const res = await api.revokeSession(s.id);
      if (res.wasCurrent) {
        // Revoked the session we're using — hand back to the app to log out.
        onSessionRevoked?.();
        return;
      }
      setSessions((list) => list.filter((x) => x.id !== s.id));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const revokeOthers = async () => {
    setBusyId("others"); setError(null);
    try {
      await api.revokeOtherSessions();
      setSessions((list) => list.filter((x) => x.isCurrent));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const otherCount = sessions ? sessions.filter((s) => !s.isCurrent).length : 0;

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
      <SecurityHeader title="Active sessions" onClose={onClose} />
      <div className="flex-1 overflow-y-scroll px-4 pt-4" style={{ scrollbarWidth: "none" }}>
        <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
          Devices currently signed in to your account. Revoke anything you don't recognise.
        </p>
        {error && <p className="font-body text-xs mb-3" style={{ color: "var(--danger)" }}>{error}</p>}
        {sessions === null ? (
          <p className="font-body text-sm" style={{ color: "var(--text-muted)" }}>…</p>
        ) : (
          <div className="flex flex-col gap-2">
            {sessions.map((s) => (
              <div key={s.id} className="flex items-center gap-3 px-3.5 py-3 rounded-xl" style={{ background: "var(--surface)" }}>
                <MonitorSmartphone size={18} style={{ color: "var(--text-muted)" }} />
                <div className="flex-1 min-w-0">
                  <p className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>
                    {describeUserAgent(s.userAgent)}
                    {s.isCurrent && <span className="ml-2 font-body text-[12px] px-1.5 py-0.5 rounded-full" style={{ background: "var(--accent-soft)", color: "var(--glint-1)" }}>this device</span>}
                  </p>
                  <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
                    {s.ipAddress ? `${s.ipAddress} · ` : ""}active {timeAgo(s.lastUsedAt)} ago
                  </p>
                </div>
                <button
                  onClick={() => revoke(s)}
                  disabled={busyId === s.id}
                  className="font-body text-[12px] shrink-0"
                  style={{ color: "var(--glint-1)", opacity: busyId === s.id ? 0.5 : 1 }}
                >
                  {s.isCurrent ? "log out" : "revoke"}
                </button>
              </div>
            ))}
          </div>
        )}
        {otherCount > 0 && (
          <button
            onClick={revokeOthers}
            disabled={busyId === "others"}
            className="w-full rounded-full py-3 mt-4 font-display text-sm font-bold"
            style={{ background: "var(--surface)", color: "var(--glint-1)", opacity: busyId === "others" ? 0.5 : 1 }}
          >
            {busyId === "others" ? "…" : `Log out all other devices (${otherCount})`}
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Privacy — pending follow requests + blocked/muted account lists
// ---------------------------------------------------------------------------

function FollowRequestsPanel({ onClose, onRequestHandled }) {
  const [requests, setRequests] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = () => api.getFollowRequests().then(setRequests).catch((err) => setError(err.message));
  useEffect(() => { load(); }, []);

  const handle = async (id, action) => {
    setBusyId(id); setError(null);
    try {
      if (action === "accept") await api.acceptFollowRequest(id);
      else await api.rejectFollowRequest(id);
      setRequests((list) => list.filter((r) => r.id !== id));
      onRequestHandled?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
      <SecurityHeader title="Follow requests" onClose={onClose} />
      <div className="flex-1 overflow-y-scroll px-4 pt-4" style={{ scrollbarWidth: "none" }}>
        {error && <p className="font-body text-xs mb-3" style={{ color: "var(--danger)" }}>{error}</p>}
        {requests === null ? (
          <p className="font-body text-sm" style={{ color: "var(--text-muted)" }}>…</p>
        ) : requests.length === 0 ? (
          <p className="font-body text-xs text-center py-12 px-8" style={{ color: "var(--text-muted)" }}>
            No pending follow requests. When a private account you've requested is accepted, it happens automatically — this is for requests coming into your own account.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {requests.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-3.5 py-3 rounded-xl" style={{ background: "var(--surface)" }}>
                <div className="w-10 h-10 rounded-full flex-shrink-0 flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${gradientFor(r.user.id)[0]}, ${gradientFor(r.user.id)[1]})` }}>
                  <User size={16} color="var(--void)" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>@{r.user.username}</p>
                  <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{r.user.displayName}{r.user.bio ? ` · ${r.user.bio}` : ""}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => handle(r.id, "reject")}
                    disabled={busyId === r.id}
                    className="font-display text-[12px] font-bold px-3 py-1.5 rounded-full"
                    style={{ color: "var(--text-primary)", background: "rgba(255,255,255,0.06)" }}
                  >
                    Reject
                  </button>
                  <button
                    onClick={() => handle(r.id, "accept")}
                    disabled={busyId === r.id}
                    className="font-display text-[12px] font-bold px-3 py-1.5 rounded-full"
                    style={{ color: "var(--void)", background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}
                  >
                    Accept
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PrivacyPanel({ onClose, onPrivacyChanged }) {
  const [tab, setTab] = useState("blocked"); // 'blocked' | 'muted'
  const [blocked, setBlocked] = useState(null);
  const [muted, setMuted] = useState(null);
  const [error, setError] = useState(null);

  const load = async () => {
    setError(null);
    try {
      const [b, m] = await Promise.all([api.getBlocks(), api.getMutes()]);
      setBlocked(b);
      setMuted(m);
    } catch (err) {
      setError(err.message);
    }
  };
  useEffect(() => { load(); }, []);

  const removeBlocked = async (id) => {
    setError(null);
    try {
      await api.unblockUser(id);
      setBlocked((list) => list.filter((u) => u.id !== id));
      onPrivacyChanged?.();
    } catch (err) { setError(err.message); }
  };

  const removeMuted = async (id) => {
    setError(null);
    try {
      await api.unmuteUser(id);
      setMuted((list) => list.filter((u) => u.id !== id));
      onPrivacyChanged?.();
    } catch (err) { setError(err.message); }
  };

  const list = tab === "blocked" ? blocked : muted;

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
      <SecurityHeader title="Blocked & muted" onClose={onClose} />
      <div className="flex items-center gap-6 px-4 pb-2 border-b" style={{ borderColor: "var(--hairline)" }}>
        {[["blocked", "Blocked"], ["muted", "Muted"]].map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)} className="pb-2" style={{ borderBottom: tab === key ? "2px solid var(--glint-1)" : "2px solid transparent" }}>
            <span className="font-display text-[12px] font-bold" style={{ color: tab === key ? "var(--text-primary)" : "var(--text-muted)" }}>{label}</span>
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-scroll px-4 pt-4" style={{ scrollbarWidth: "none" }}>
        {error && <p className="font-body text-xs mb-3" style={{ color: "var(--danger)" }}>{error}</p>}
        {list === null ? (
          <p className="font-body text-sm" style={{ color: "var(--text-muted)" }}>…</p>
        ) : list.length === 0 ? (
          <p className="font-body text-xs text-center py-12 px-8" style={{ color: "var(--text-muted)" }}>
            {tab === "blocked"
              ? "No blocked accounts. Blocking hides someone's content from you AND yours from them — their follow and requests are also removed."
              : "No muted accounts. Muting silently hides someone's content from you — they never know, and it doesn’t change who follows who."}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {list.map((u) => (
              <div key={u.id} className="flex items-center gap-3 px-3.5 py-3 rounded-xl" style={{ background: "var(--surface)" }}>
                <div className="w-10 h-10 rounded-full flex-shrink-0 flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${gradientFor(u.id)[0]}, ${gradientFor(u.id)[1]})` }}>
                  <User size={16} color="var(--void)" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>@{u.username}{u.verifiedAt && <VerifiedBadge size={12} />}</p>
                  <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{u.displayName}</p>
                </div>
                <button
                  onClick={() => (tab === "blocked" ? removeBlocked(u.id) : removeMuted(u.id))}
                  className="font-display text-[12px] font-bold px-3.5 py-1.5 rounded-full shrink-0"
                  style={{ color: "var(--text-primary)", background: "rgba(255,255,255,0.06)" }}
                >
                  {tab === "blocked" ? "Unblock" : "Unmute"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reporting — bottom sheet, reused for both Pulses and Comments
// ---------------------------------------------------------------------------

function SupportResources({ reason, compact = false }) {
  const [country, setCountry] = useState(() => detectCountryCode());
  const active = getCountry(country);
  const lines = getResourceLines(country, reason);

  if (!reason || (compact && (reason === "SPAM" || reason === "MISINFORMATION"))) return null;

  const changeCountry = (next) => { setCountry(next); saveCareCountry(next); };

  return (
    <div className="rounded-2xl p-3.5 mb-3" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
      <div className="flex items-center gap-2 mb-2">
        <LifeBuoy size={15} style={{ color: "var(--glint-1)" }} />
        <p className="font-body text-[12px] font-semibold flex-1 min-w-0" style={{ color: "var(--text-primary)" }}>Support in your area</p>
        <select
          value={country}
          onChange={(e) => changeCountry(e.target.value)}
          aria-label="Country for support resources"
          className="font-body text-[11px] rounded-full px-2 py-1 outline-none max-w-[160px]"
          style={{ background: "var(--surface)", color: "var(--text-muted)", border: "1px solid var(--hairline)" }}
        >
          {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      </div>
      {active.emergency && (
        <a href={`tel:${active.emergency}`} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 mb-1.5" style={{ background: "var(--accent-soft)" }}>
          <span className="font-body text-[12px] min-w-0" style={{ color: "var(--text-primary)" }}>Emergency · {active.emergencyLabel}</span>
          <span className="font-display text-[14px] font-bold flex-shrink-0" style={{ color: "var(--glint-1)" }}>{active.emergency}</span>
        </a>
      )}
      {lines.map((line) => (
        <a key={`${line.label}-${line.number}`} href={`tel:${line.tel}`} className="flex items-center justify-between gap-3 px-1 py-1.5">
          <span className="font-body text-[12px] min-w-0" style={{ color: "var(--text-muted)" }}>{line.label}</span>
          <span className="font-body text-[12px] font-semibold flex-shrink-0" style={{ color: "var(--text-primary)" }}>{line.number}</span>
        </a>
      ))}
      <a href={FIND_A_HELPLINE_URL} target="_blank" rel="noreferrer" className="flex items-center gap-1 mt-2 font-body text-[11px]" style={{ color: "var(--glint-1)" }}>
        Find verified helplines in your country <ExternalLink size={11} />
      </a>
      {!compact && (
        <p className="font-body text-[10px] leading-relaxed mt-2" style={{ color: "var(--text-muted)" }}>
          If you are in immediate danger, call your local emergency number. Sprkl is not a crisis service.
        </p>
      )}
    </div>
  );
}

function ReportSheet({ resource, resourceId, onClose, onReported }) {
  const [reason, setReason] = useState(null);
  const [details, setDetails] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    if (!reason) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await api.reportContent({ resource, resourceId, reason, details: details.trim() || undefined });
      onReported?.(result);
      onClose();
      toast("Report submitted. A moderator will review it");
    } catch (err) {
      setError(err.message || "Couldn’t submit report");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end">
      <div className="absolute inset-0 overlay-in" style={{ background: "var(--scrim)" }} onClick={onClose} />
      <div className="relative rounded-t-3xl px-5 pt-3 pb-6 sheet-in" style={{ background: "var(--surface)" }}>
        <div className="w-10 h-1 rounded-full mx-auto mb-4" style={{ background: "rgba(255,255,255,0.15)" }} />
        <h2 className="font-display text-base font-bold mb-1" style={{ color: "var(--text-primary)" }}>Report</h2>
        <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
          A moderator reviews this. Nothing gets automatically removed just for being reported.
        </p>
        <div className="flex flex-col gap-1.5 mb-3">
          {REPORT_REASONS.map((r) => (
            <button
              key={r.id}
              onClick={() => setReason(r.id)}
              className="press flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl text-left"
              style={{ background: reason === r.id ? "var(--accent-soft)" : "transparent", border: reason === r.id ? "1px solid var(--glint-1)" : "1px solid var(--hairline)" }}
            >
              <span className="font-body text-[13px]" style={{ color: "var(--text-primary)" }}>{r.label}</span>
              {reason === r.id && <div className="w-2.5 h-2.5 rounded-full" style={{ background: "var(--glint-1)" }} />}
            </button>
          ))}
        </div>
        <SupportResources reason={reason} compact />
        <textarea
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder="Anything else the reviewer should know? (optional)"
          rows={2}
          className="w-full rounded-xl px-3.5 py-2.5 font-body text-[12px] outline-none mb-3"
          style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)", resize: "none" }}
        />
        {error && <p className="font-body text-xs mb-2" style={{ color: "var(--danger)" }}>{error}</p>}
        <button
          onClick={submit}
          disabled={!reason || submitting}
          className="w-full rounded-full py-3 font-display text-sm font-bold"
          style={{ background: reason ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.06)", color: reason ? "var(--void)" : "var(--text-muted)", opacity: submitting ? 0.7 : 1 }}
        >
          {submitting ? "Submitting…" : "Submit report"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// My Moderation — transparency screen: every report/appeal against your
// own content, with the real reason and (once resolved) the moderator's
// actual reasoning. This is the "100% transparency" requirement made real.
// ---------------------------------------------------------------------------

function MyModerationPanel({ onClose }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [appealDrafts, setAppealDrafts] = useState({});
  const [submittingAppeal, setSubmittingAppeal] = useState(null);

  const load = () => {
    setLoading(true);
    api.getMyModeration().then(setItems).finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const submitAppeal = async (flagId) => {
    const message = (appealDrafts[flagId] || "").trim();
    if (!message) return;
    setSubmittingAppeal(flagId);
    try {
      await api.submitAppeal(flagId, message);
      load();
    } catch (err) {
      console.error("Failed to submit appeal:", err);
    } finally {
      setSubmittingAppeal(null);
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Close" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <h2 className="font-display text-base font-bold" style={{ color: "var(--text-primary)" }}>Reports & appeals</h2>
      </div>

      <div className="flex-1 overflow-y-scroll px-4 pt-3" style={{ scrollbarWidth: "none" }}>
        {loading && <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>loading…</p>}
        {!loading && items.length === 0 && (
          <p className="font-body text-xs py-8 text-center" style={{ color: "var(--text-muted)" }}>nothing here. None of your content has been reported</p>
        )}
        {items.map((f) => (
          <div key={f.id} className="rounded-2xl p-3.5 mb-3" style={{ background: "var(--surface)" }}>
            <div className="flex items-center gap-2 mb-1.5">
              {f.resolved ? (
                f.resolution === "REMOVED"
                  ? <ShieldAlert size={14} color="var(--glint-1)" />
                  : <ShieldCheck size={14} color="var(--glint-1)" />
              ) : (
                <Clock size={14} style={{ color: "var(--text-muted)" }} />
              )}
              <span className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>
                {f.resource} · {REPORT_REASONS.find((r) => r.id === f.reason)?.label ?? f.reason}
              </span>
            </div>
            {f.preview && <p className="font-body text-[12px] mb-1.5" style={{ color: "var(--text-muted)" }}>"{f.preview}"</p>}
            <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
              {!f.resolved
                ? "Pending human review."
                : f.resolution === "REMOVED"
                ? "Removed after review."
                : "Reviewed. No action taken, your content is unaffected."}
            </p>

            {f.resolved && f.resolution === "REMOVED" && f.note && (
              <div className="mt-2.5 px-3 py-2.5 rounded-xl" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                <p className="font-body text-[12px] uppercase tracking-wide mb-0.5" style={{ color: "var(--text-muted)" }}>Why it was removed</p>
                <p className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>{f.note}</p>
              </div>
            )}

            {f.resolved && f.resolution === "REMOVED" && !f.appeal && (
              <div className="mt-2.5">
                <textarea
                  value={appealDrafts[f.id] || ""}
                  onChange={(e) => setAppealDrafts((d) => ({ ...d, [f.id]: e.target.value }))}
                  placeholder="Explain why you think this was removed in error…"
                  rows={2}
                  className="w-full rounded-xl px-3 py-2 font-body text-[12px] outline-none mb-2"
                  style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)", resize: "none" }}
                />
                <button
                  onClick={() => submitAppeal(f.id)}
                  disabled={!appealDrafts[f.id]?.trim() || submittingAppeal === f.id}
                  className="font-display text-[12px] font-bold px-3.5 py-1.5 rounded-full"
                  style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}
                >
                  {submittingAppeal === f.id ? "Submitting…" : "Appeal this"}
                </button>
              </div>
            )}

            {f.appeal && (
              <div className="mt-2.5 pt-2.5 border-t" style={{ borderColor: "var(--hairline)" }}>
                <p className="font-body text-[12px] font-semibold mb-1" style={{ color: "var(--text-primary)" }}>
                  Appeal: {f.appeal.status === "PENDING" ? "under review" : f.appeal.status === "OVERTURNED" ? "granted. Content restored" : "denied"}
                </p>
                {f.appeal.decisionNote && (
                  <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>"{f.appeal.decisionNote}"</p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Care Centre — the standard-user safety hub. One place for the reports a
// person has submitted, country-aware support lines, appeals guidance, and
// links to the public transparency docs. Reports *about* someone's own
// content stay in My Moderation; this is the reporter's side.
// ---------------------------------------------------------------------------
function CareCentreBody({ onOpenMyModeration, onNavigate, embedded = false }) {
  const [tab, setTab] = useState("support");
  const [country, setCountry] = useState(() => detectCountryCode());
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.getMyReports()
      .then((rows) => { if (!cancelled) setReports(rows); })
      .catch((err) => { if (!cancelled) setError(err.message || "Couldn’t load your reports"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const active = getCountry(country);
  const tabs = [["support", "Support"], ["reports", "Your reports"], ["appeals", "Appeals"], ["transparency", "Transparency"], ["controls", "Controls"]];
  const changeCountry = (next) => { setCountry(next); saveCareCountry(next); };

  const statusLabel = (r) => r.status === "PENDING" ? "in review" : r.status === "REMOVED" ? "action taken" : "no action";

  return (
    <div className={embedded ? "" : "absolute inset-0 z-30 flex flex-col"} style={embedded ? undefined : { background: "var(--void)" }}>
      {!embedded && (
        <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
          <button onClick={onClose} aria-label="Close" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
          <h2 className="font-display text-base font-bold" style={{ color: "var(--text-primary)" }}>Care Centre</h2>
        </div>
      )}
      <div className="flex flex-wrap gap-2 px-4 py-2.5 border-b" style={{ borderColor: "var(--hairline)" }}>
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`chip !py-1.5 !text-[12px] flex-shrink-0 ${tab === id ? "chip--solid" : ""}`}>{label}</button>
        ))}
      </div>

      <div className={embedded ? "px-0 pt-4 pb-8" : "flex-1 overflow-y-scroll px-4 pt-4 pb-8"} style={{ scrollbarWidth: "none" }}>
        {tab === "support" && (
          <>
            <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
              Emergency numbers and support lines for your country. If you are in immediate danger, call your local emergency number first.
            </p>
            <label className="font-body text-[11px] font-semibold uppercase tracking-wide block mb-1.5" style={{ color: "var(--text-muted)" }}>Your country</label>
            <select
              value={country}
              onChange={(e) => changeCountry(e.target.value)}
              aria-label="Country for support resources"
              className="w-full rounded-xl px-3.5 py-2.5 font-body text-[13px] outline-none mb-4"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline)" }}
            >
              {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>

            {active.emergency && (
              <a href={`tel:${active.emergency}`} className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 mb-3" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}>
                <span>
                  <span className="font-body text-[11px] font-semibold uppercase tracking-wide block" style={{ opacity: 0.72 }}>Emergency</span>
                  <span className="font-body text-[12px] block mt-0.5" style={{ opacity: 0.82 }}>{active.emergencyLabel}</span>
                </span>
                <span className="font-display text-[24px] font-bold flex-shrink-0">{active.emergency}</span>
              </a>
            )}

            <div className="rounded-2xl overflow-hidden mb-3" style={{ background: "var(--surface)" }}>
              {active.lines.length === 0 && (
                <p className="font-body text-[12px] px-4 py-4" style={{ color: "var(--text-muted)" }}>
                  We don’t keep a verified list for every country. Find A Helpline has one for yours.
                </p>
              )}
              {active.lines.map((line, i) => (
                <a key={`${line.label}-${line.number}`} href={`tel:${line.tel}`} className="flex items-center justify-between gap-3 px-4 py-3" style={{ borderTop: i === 0 ? "none" : "1px solid var(--hairline)" }}>
                  <span className="font-body text-[12px] min-w-0" style={{ color: "var(--text-muted)" }}>{line.label}</span>
                  <span className="font-body text-[13px] font-semibold flex-shrink-0" style={{ color: "var(--text-primary)" }}>{line.number}</span>
                </a>
              ))}
            </div>

            <a href={FIND_A_HELPLINE_URL} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3 mb-3" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
              <span className="flex items-center gap-2 font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>
                <Globe size={15} style={{ color: "var(--glint-1)" }} /> Find A Helpline
              </span>
              <span className="flex items-center gap-1 font-body text-[11px]" style={{ color: "var(--glint-1)" }}>175+ countries <ExternalLink size={11} /></span>
            </a>
            <p className="font-body text-[10px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
              Country lists are reviewed periodically and are not exhaustive. Find A Helpline is maintained by ThroughLine and verifies local services directly. Sprkl is not a crisis service.
            </p>
          </>
        )}

        {tab === "reports" && (
          <>
            <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
              Everything you’ve reported, newest first. A person reviews each one; reports never auto-remove content on their own.
            </p>
            {loading && <p className="font-body text-xs py-6 text-center" style={{ color: "var(--text-muted)" }}>loading your reports…</p>}
            {!loading && error && <p className="font-body text-xs py-6 text-center" style={{ color: "var(--danger)" }}>{error}</p>}
            {!loading && !error && reports.length === 0 && (
              <div className="rounded-2xl px-4 py-8 text-center" style={{ background: "var(--surface)" }}>
                <ShieldCheck size={24} style={{ color: "var(--glint-1)", margin: "0 auto 8px" }} />
                <p className="font-body text-[13px] font-semibold mb-1" style={{ color: "var(--text-primary)" }}>No reports yet</p>
                <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>When you flag a post or comment, it will show up here with its review status.</p>
              </div>
            )}
            {reports.map((r) => (
              <div key={r.id} className="rounded-2xl p-3.5 mb-3" style={{ background: "var(--surface)" }}>
                <div className="flex items-center gap-2 mb-1.5">
                  {r.status === "PENDING" ? <Clock size={14} style={{ color: "var(--text-muted)" }} /> : r.status === "REMOVED" ? <ShieldAlert size={14} style={{ color: "var(--glint-1)" }} /> : <ShieldCheck size={14} style={{ color: "var(--glint-1)" }} />}
                  <span className="font-body text-[12px] font-semibold flex-1 min-w-0 truncate" style={{ color: "var(--text-primary)" }}>
                    {r.resource} · {REPORT_REASONS.find((x) => x.id === r.reason)?.label ?? r.reason}
                  </span>
                  <span className="font-body text-[10px] font-semibold uppercase tracking-wide flex-shrink-0" style={{ color: r.status === "PENDING" ? "var(--text-muted)" : "var(--glint-1)" }}>{statusLabel(r)}</span>
                </div>
                {r.authorUsername && <p className="font-body text-[11px] mb-1" style={{ color: "var(--text-muted)" }}>@{r.authorUsername}</p>}
                {r.preview && <p className="font-body text-[12px] mb-1.5 line-clamp-2" style={{ color: "var(--text-muted)" }}>“{r.preview}”</p>}
                <p className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {formatPostedAgo(r.createdAt)} · {r.status === "PENDING" ? "Waiting for a moderator." : r.status === "REMOVED" ? "Content was removed." : "No change was made."}
                </p>
              </div>
            ))}
          </>
        )}

        {tab === "appeals" && (
          <>
            <div className="rounded-2xl p-4 mb-3" style={{ background: "var(--surface)" }}>
              <p className="font-display text-[15px] font-bold mb-2" style={{ color: "var(--text-primary)" }}>If your content was removed</p>
              <ul className="flex flex-col gap-2">
                {[
                  "Open Reports & appeals on your content. Every removal shows the moderator’s written reason.",
                  "You can appeal a removal once. Explain what you think was missed; new context helps.",
                  "A different moderator reviews the appeal. If it’s granted, the content is restored.",
                  "Appeals are never decided silently. The outcome and any note appear in the same screen.",
                ].map((line) => (
                  <li key={line} className="flex gap-2 font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
                    <span style={{ color: "var(--glint-1)" }}>•</span><span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
            <button onClick={onOpenMyModeration} className="w-full rounded-full py-3 font-display text-[13px] font-bold press" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}>
              Open reports & appeals on your content
            </button>
            <a href={APPEALS_URL} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1 mt-3 font-body text-[11px]" style={{ color: "var(--glint-1)" }}>
              Read the full appeals policy <ExternalLink size={11} />
            </a>
          </>
        )}

        {tab === "controls" && (
          <>
            <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
              Account, privacy, feed and data controls.
            </p>
            {[
              ["security", KeyRound, "Security", "Two-factor auth, active sessions, QR sign-in"],
              ["privacy", Lock, "Privacy", "Private account, presence, blocked & muted, follower-list search"],
              ["feed", Clock, "Feed & algorithm", "Chronological order, muted topics, hide counts"],
              ["wellbeing", Moon, "Wellbeing", "Quiet mode, screen time and hidden words"],
              ["data", Download, "Your data", "Download media and account data"],
            ].map(([page, Icon, title, hint]) => (
              <button
                key={page}
                onClick={() => onNavigate?.(page)}
                className="flex items-center justify-between gap-3 w-full px-4 py-3.5 rounded-2xl mb-2 text-left press"
                style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon size={15} style={{ color: "var(--glint-1)", flexShrink: 0 }} />
                  <span className="min-w-0">
                    <span className="font-body text-[13px] font-semibold block" style={{ color: "var(--text-primary)" }}>{title}</span>
                    <span className="font-body text-[11px] block mt-0.5" style={{ color: "var(--text-muted)" }}>{hint}</span>
                  </span>
                </span>
                <ChevronRight size={16} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
              </button>
            ))}

            <div className="rounded-2xl p-4 mt-4" style={{ background: "rgba(255, 90, 90, 0.07)", border: "1px solid rgba(255, 90, 90, 0.28)" }}>
              <p className="font-display text-[14px] font-bold mb-1" style={{ color: "var(--danger)" }}>Danger zone</p>
              <p className="font-body text-[12px] leading-relaxed mb-3" style={{ color: "var(--text-muted)" }}>
                These actions are permanent or sign you out everywhere. Take your time.
              </p>
              <button
                onClick={() => onNavigate?.("security")}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl mb-2 press"
                style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}
              >
                <span className="font-body text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>Advanced security</span>
                <span className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>2FA, sessions</span>
              </button>
              <button
                onClick={() => onNavigate?.("data")}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl press"
                style={{ background: "rgba(255, 90, 90, 0.12)", border: "1px solid rgba(255, 90, 90, 0.35)" }}
              >
                <span className="font-body text-[12px] font-semibold" style={{ color: "var(--danger)" }}>Delete my account</span>
                <span className="font-body text-[11px]" style={{ color: "var(--danger)" }}>permanent</span>
              </button>
            </div>
          </>
        )}

        {tab === "transparency" && (
          <>
            <div className="rounded-2xl p-4 mb-3" style={{ background: "var(--surface)" }}>
              <p className="font-display text-[15px] font-bold mb-2" style={{ color: "var(--text-primary)" }}>How moderation works here</p>
              <ul className="flex flex-col gap-2">
                {[
                  "Reports go to a human queue. Report count does not decide an outcome.",
                  "A moderator writes a reason for every removal, and the author always sees it.",
                  "Removals can be appealed, and a different moderator reviews the appeal.",
                  "The public server publishes the same rules for everyone. No secret demotions.",
                ].map((line) => (
                  <li key={line} className="flex gap-2 font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
                    <span style={{ color: "var(--glint-1)" }}>•</span><span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
            {[
              ["Transparency report and moderation policy", "Exactly what we take down, why, and how appeals work.", TRANSPARENCY_URL],
              ["Community guidelines", "The short version of what belongs on Sprkl.", GUIDELINES_URL],
              ["Why content gets removed", "The report reasons, the thresholds, and the human review step.", `${TRANSPARENCY_URL}#removal-reasons`],
            ].map(([title, hint, href]) => (
              <a key={title} href={href} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3 mb-2" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                <span className="min-w-0">
                  <span className="font-body text-[12px] font-semibold block" style={{ color: "var(--text-primary)" }}>{title}</span>
                  <span className="font-body text-[11px] block mt-0.5" style={{ color: "var(--text-muted)" }}>{hint}</span>
                </span>
                <ExternalLink size={14} className="flex-shrink-0" style={{ color: "var(--glint-1)" }} />
              </a>
            ))}
            <p className="font-body text-[10px] leading-relaxed mt-2" style={{ color: "var(--text-muted)" }}>
              These documents live in the public repository so they can be read, diffed, and forked with the code. The public server follows them exactly.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Moderation queue — MODERATOR/ADMIN only. Grouped review + a required
// decision note on every resolution, so nothing gets decided silently.
// ---------------------------------------------------------------------------

// Moderation console — dashboard + reports + appeals + user actions. All data
// comes from the real moderation endpoints; a resolution actually removes or
// restores content, a suspension actually blocks writes.
function ModerationQueuePanel({ currentUser, onClose, onOpenPulse, onOpenProfile, initialTab = "overview" }) {
  const [tab, setTab] = useState(initialTab); // overview | reports | appeals | users
  const [reports, setReports] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [stats, setStats] = useState(null);
  const [users, setUsers] = useState([]);
  const [userQuery, setUserQuery] = useState("");
  const [sort, setSort] = useState("oldest");
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState({});
  const [busyKey, setBusyKey] = useState(null);
  const [suspendFor, setSuspendFor] = useState(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("7");
  const [error, setError] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [analyticsDays, setAnalyticsDays] = useState(30);
  const [analyticsSeries, setAnalyticsSeries] = useState("users");

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.getModerationQueue(),
      api.getModerationAppeals(),
      api.getModerationStats().catch(() => null),
    ])
      .then(([r, a, st]) => { setReports(r); setAppeals(a); setStats(st); })
      .catch((err) => setError(err.message || "Couldn't load the moderation queue"))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  // Owner-only analytics: fetched when the tab opens or the window changes.
  useEffect(() => {
    if (tab !== "analytics" || currentUser?.role !== "ADMIN") return undefined;
    let cancelled = false;
    setAnalytics(null);
    api.getAdminAnalytics(analyticsDays)
      .then((data) => { if (!cancelled) setAnalytics(data); })
      .catch((err) => { if (!cancelled) setError(err.message || "Couldn't load analytics"); });
    return () => { cancelled = true; };
  }, [tab, analyticsDays, currentUser?.role]);

  // Moderator-level user search (debounced), only mounted when the tab is open.
  useEffect(() => {
    if (tab !== "users") return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      api.getModerationUsers(userQuery.trim())
        .then((list) => { if (!cancelled) setUsers(Array.isArray(list) ? list : []); })
        .catch(() => { if (!cancelled) setUsers([]); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [tab, userQuery]);

  const resolveReport = async (flagIds, resolution) => {
    setBusyKey(flagIds[0]); setError(null);
    try {
      await api.resolveFlag(flagIds[0], resolution, notes[flagIds[0]] || "");
      load();
    } catch (err) {
      setError(err.message || "Couldn't resolve that report");
    } finally {
      setBusyKey(null);
    }
  };

  const resolveAppeal = async (appealId, status) => {
    const note = notes[appealId];
    if (!note?.trim()) return;
    setBusyKey(appealId); setError(null);
    try {
      await api.resolveAppeal(appealId, status, note.trim());
      load();
    } catch (err) {
      setError(err.message || "Couldn't resolve that appeal");
    } finally {
      setBusyKey(null);
    }
  };

  const doSuspend = async (user) => {
    if (!reason.trim()) return;
    setBusyKey(user.id); setError(null);
    try {
      await api.suspendUser(user.id, reason.trim(), Number(days) || 1);
      setUsers((list) => list.map((u) => (u.id === user.id
        ? { ...u, suspendedUntil: new Date(Date.now() + (Number(days) || 1) * 86400000).toISOString(), suspensionReason: reason.trim() }
        : u)));
      setSuspendFor(null); setReason("");
      load();
    } catch (err) {
      setError(err.message || "Couldn't suspend that user");
    } finally {
      setBusyKey(null);
    }
  };

  const doUnsuspend = async (user) => {
    setBusyKey(user.id); setError(null);
    try {
      await api.unsuspendUser(user.id);
      setUsers((list) => list.map((u) => (u.id === user.id ? { ...u, suspendedUntil: null, suspensionReason: null } : u)));
      load();
    } catch (err) {
      setError(err.message || "Couldn't lift that suspension");
    } finally {
      setBusyKey(null);
    }
  };

  const sortedReports = [...reports].sort((a, b) =>
    sort === "most" ? b.reportCount - a.reportCount : new Date(a.earliestReport) - new Date(b.earliestReport)
  );

  const reasonLabel = (r) => (r === "AI_CONTENT_SCAN" ? "AI scan" : REPORT_REASONS.find((x) => x.id === r)?.label ?? r);
  const isSevere = (r) => ["HATE_SPEECH", "VIOLENCE", "NUDITY_SEXUAL_CONTENT", "HARASSMENT_BULLYING"].includes(r);

  const preview = (content) => content ? (
    <div className="flex items-start gap-2.5 mb-2 p-2 rounded-xl" style={{ background: "var(--void)" }}>
      {content.resource === "Pulse" && content.thumbnailKey && (
        <img src={api.mediaUrl(content.thumbnailKey)} alt="" className="w-12 h-14 rounded-lg object-cover flex-shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <p className="font-body text-[12px] leading-[1.4] text-pretty" style={{ color: "var(--text-primary)" }}>
          “{content.preview ?? "(content unavailable)"}”
        </p>
        <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
          {content.resource} · {timeAgo(content.createdAt ?? new Date().toISOString())} ago · {content.status?.toLowerCase()}
        </p>
      </div>
    </div>
  ) : null;

  const viewContent = (content) => {
    if (!content?.authorId) return;
    if (content.resource === "Pulse") onOpenPulse?.(content.id);
    else onOpenProfile?.(content.authorId);
  };

  const TABS = [
    ["overview", "Overview"],
    ...(currentUser?.role === "ADMIN" ? [["analytics", "Analytics"]] : []),
    ["reports", `Reports (${reports.length})`],
    ["appeals", `Appeals (${appeals.length})`],
    ["users", "Users"],
  ];

  return (
    <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Close" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>Moderation</h2>
        <ShieldAlert size={16} style={{ color: "var(--glint-1)", marginLeft: "auto" }} />
      </div>

      <div className="flex items-center gap-4 px-4 pb-2 overflow-x-auto no-scrollbar border-b" style={{ borderColor: "var(--hairline)" }}>
        {TABS.map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)} className="pb-2 flex-shrink-0" style={{ borderBottom: tab === key ? "2px solid var(--glint-1)" : "2px solid transparent" }}>
            <span className="font-display text-[12px] font-bold" style={{ color: tab === key ? "var(--text-primary)" : "var(--text-muted)" }}>{label}</span>
          </button>
        ))}
      </div>

      {error && <p className="font-body text-[12px] px-4 pt-2" style={{ color: "var(--danger)" }}>{error}</p>}

      <div className="flex-1 overflow-y-scroll px-4 pt-3 pb-6" style={{ scrollbarWidth: "none" }}>
        {loading && <p className="font-body text-[12px] py-4 text-center" style={{ color: "var(--text-muted)" }}>loading…</p>}

        {tab === "overview" && !loading && (
          <>
            <div className="grid grid-cols-2 gap-2.5 mb-4">
              {[
                ["Open reports", stats?.openReports ?? reports.length, "var(--glint-1)", Flag],
                ["AI pending review", stats?.pendingReview ?? 0, "var(--glint-2)", Sparkles],
                ["Open appeals", stats?.openAppeals ?? appeals.length, "#F2B84B", Clock],
                ["Resolved today", stats?.resolvedToday ?? 0, "var(--text-primary)", Check],
                ["Suspended users", stats?.suspendedUsers ?? 0, "var(--danger)", ShieldAlert],
                ["Verified users", stats?.verifiedUsers ?? 0, "var(--glint-1)", BadgeCheck],
              ].map(([label, value, color, Icon]) => (
                <div key={label} className="rounded-2xl p-3" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                  <Icon size={15} style={{ color }} />
                  <p className="font-display text-[24px] font-bold mt-1.5" style={{ color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>{value}</p>
                  <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{label}</p>
                </div>
              ))}
            </div>
            {[
              ...(currentUser?.role === "ADMIN" ? [["analytics", BarChart3, "Read app-wide analytics", `${analyticsDays}-day window`]] : []),
              ["reports", Flag, "Review the report queue", reports.length ? `${reports.length} items waiting` : "all clear"],
              ["appeals", Clock, "Read user appeals", appeals.length ? `${appeals.length} waiting` : "none pending"],
              ["users", Users, "Find a user to suspend", "search by name or handle"],
            ].map(([key, Icon, title, sub]) => (
              <button key={key} onClick={() => setTab(key)} className="list-row w-full text-left">
                <span className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "var(--accent-faint)" }}>
                  <Icon size={17} style={{ color: "var(--glint-1)" }} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="font-body text-[13px] font-semibold block" style={{ color: "var(--text-primary)" }}>{title}</span>
                  <span className="font-body text-[12px] block" style={{ color: "var(--text-muted)" }}>{sub}</span>
                </span>
                <ChevronRight size={16} style={{ color: "var(--text-muted)" }} />
              </button>
            ))}
          </>
        )}

        {tab === "analytics" && (
          <>
            <div className="flex items-center gap-2 mb-3">
              <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Window</span>
              {[7, 30, 90].map((d) => (
                <button key={d} onClick={() => setAnalyticsDays(d)} className="chip !py-1.5 !text-[12px]" style={analyticsDays === d ? { color: "var(--glint-1)", borderColor: "var(--glint-1)" } : undefined}>{d}d</button>
              ))}
            </div>
            {!analytics ? (
              <p className="font-body text-[12px] py-8 text-center" style={{ color: "var(--text-muted)" }}>Counting…</p>
            ) : (
              <>
                <p className="font-display text-[12px] font-bold uppercase tracking-[0.05em] mb-2" style={{ color: "var(--text-muted)" }}>
                  Health · last {analytics.days} days
                </p>
                <div className="grid grid-cols-2 gap-2.5 mb-4">
                  {[
                    ["New people", analytics.period.newUsers, "Accounts created in this window", UserPlus],
                    ["New pulses", analytics.period.newPulses, "Active uploads in this window", Video],
                    ["New follows", analytics.period.newFollows, "Follows created in this window", Users],
                    ["Engagement actions", analytics.period.newLikes + analytics.period.newComments + analytics.period.newReposts, "Likes + comments + reposts in this window", Heart],
                  ].map(([label, value, definition, Icon]) => (
                    <div key={label} className="rounded-2xl p-3" title={definition} style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                      <Icon size={15} style={{ color: "var(--glint-1)" }} />
                      <p className="font-display text-[24px] font-bold mt-1.5 tabular-nums" style={{ color: "var(--text-primary)" }}>{value}</p>
                      <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{label}</p>
                    </div>
                  ))}
                </div>

                <p className="font-display text-[12px] font-bold uppercase tracking-[0.05em] mb-2" style={{ color: "var(--text-muted)" }}>Activity over time</p>
                <div className="rounded-2xl p-3 mb-4" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                  <div className="flex items-center gap-2 mb-3">
                    {[["users", "People"], ["pulses", "Pulses"], ["likes", "Likes"], ["follows", "Follows"]].map(([key, label]) => (
                      <button key={key} onClick={() => setAnalyticsSeries(key)} className="chip !py-1 !px-2.5 !text-[12px]" style={analyticsSeries === key ? { color: "var(--glint-1)", borderColor: "var(--glint-1)" } : undefined}>{label}</button>
                    ))}
                  </div>
                  {(() => {
                    const rows = analytics.series?.[analyticsSeries] ?? [];
                    const max = Math.max(1, ...rows.map((r) => r.count));
                    return rows.length ? (
                      <>
                        <div className="flex items-end gap-1 h-24">
                          {rows.map((r) => (
                            <div key={r.day} className="flex-1 h-full flex items-end" title={`${r.day}: ${r.count}`}>
                              <div className="w-full rounded-t-md" style={{ height: `${Math.max(4, (r.count / max) * 100)}%`, background: "var(--glint-1)", opacity: 0.85 }} />
                            </div>
                          ))}
                        </div>
                        <div className="flex justify-between font-body text-[12px] mt-1" style={{ color: "var(--text-muted)" }}>
                          <span>{rows[0].day}</span><span>{rows[rows.length - 1].day}</span>
                        </div>
                      </>
                    ) : (
                      <p className="font-body text-[12px] py-6 text-center" style={{ color: "var(--text-muted)" }}>No activity in this window.</p>
                    );
                  })()}
                </div>

                <p className="font-display text-[12px] font-bold uppercase tracking-[0.05em] mb-2" style={{ color: "var(--text-muted)" }}>Signal, not vanity</p>
                <div className="rounded-2xl p-3 mb-4" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                  {[
                    ["Engagement per pulse", analytics.engagementPerPulse, "Likes + comments + reposts ÷ new pulses in this window"],
                    ["Shares", analytics.totals.pulses ? Math.round(analytics.topPulses.reduce((n, p) => n + p.sharesCount, 0)) : 0, "Shares on the top pulses — stored per upload, all-time"],
                    ["Saves", analytics.totals.bookmarks, "Bookmarks across all pulses, all-time (no timestamp available)"],
                    ["Median report resolution", analytics.period.medianResolutionMinutes === null ? "—" : `${analytics.period.medianResolutionMinutes}m`, "Time from report to decision for reports resolved in this window"],
                  ].map(([label, value, definition]) => (
                    <div key={label} className="flex items-center justify-between py-2 border-b last:border-0" style={{ borderColor: "var(--hairline)" }} title={definition}>
                      <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{label}</span>
                      <span className="font-display text-[13px] font-bold tabular-nums" style={{ color: "var(--text-primary)" }}>{value}</span>
                    </div>
                  ))}
                </div>

                {analytics.reportReasons.length > 0 && (
                  <>
                    <p className="font-display text-[12px] font-bold uppercase tracking-[0.05em] mb-2" style={{ color: "var(--text-muted)" }}>Why people report</p>
                    <div className="rounded-2xl p-3 mb-4" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                      {analytics.reportReasons.map((r) => {
                        const max = analytics.reportReasons[0].count || 1;
                        return (
                          <div key={r.reason} className="mb-2 last:mb-0">
                            <div className="flex justify-between font-body text-[12px] mb-1">
                              <span style={{ color: "var(--text-primary)" }}>{reasonLabel(r.reason)}</span>
                              <span className="tabular-nums" style={{ color: "var(--text-muted)" }}>{r.count}</span>
                            </div>
                            <div className="h-1.5 rounded-full" style={{ background: "rgba(255,255,255,0.06)" }}>
                              <div className="h-full rounded-full" style={{ width: `${(r.count / max) * 100}%`, background: "var(--glint-1)" }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {analytics.topPulses.length > 0 && (
                  <>
                    <p className="font-display text-[12px] font-bold uppercase tracking-[0.05em] mb-2" style={{ color: "var(--text-muted)" }}>Most shared in this window</p>
                    {analytics.topPulses.map((pulse) => (
                      <button key={pulse.id} onClick={() => onOpenPulse?.(pulse.id)} className="list-row w-full text-left">
                        <span className="flex-1 min-w-0">
                          <span className="font-body text-[13px] block truncate" style={{ color: "var(--text-primary)" }}>{pulse.caption || "untitled pulse"}</span>
                          <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
                            {pulse.sharesCount} shares · {pulse.likesCount} likes · {pulse.commentsCount} comments · {pulse.repostsCount} reposts
                          </span>
                        </span>
                        <ChevronRight size={16} style={{ color: "var(--text-muted)" }} />
                      </button>
                    ))}
                  </>
                )}

                <p className="font-body text-[12px] mt-3 mb-2 text-pretty" style={{ color: "var(--text-muted)" }}>
                  Every figure is counted from sprkl’s own database. No estimated reach, no invented demographics, no third-party pixels.
                </p>
              </>
            )}
          </>
        )}

        {tab === "reports" && !loading && reports.length > 0 && (
          <div className="flex items-center gap-2 mb-3">
            <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Sort</span>
            {[["oldest", "Waiting longest"], ["most", "Most reports"]].map(([key, label]) => (
              <button key={key} onClick={() => setSort(key)} className="chip !py-1.5 !text-[12px]" style={sort === key ? { color: "var(--glint-1)", borderColor: "var(--glint-1)" } : undefined}>{label}</button>
            ))}
          </div>
        )}
        {tab === "reports" && !loading && reports.length === 0 && (
          <p className="font-body text-[12px] py-8 text-center" style={{ color: "var(--text-muted)" }}>queue is empty. Nothing to review</p>
        )}
        {tab === "reports" && sortedReports.map((g) => (
          <div key={`${g.resource}:${g.resourceId}`} className="rounded-2xl p-3.5 mb-3" style={{ background: "var(--surface)", border: g.reportCount > 1 || g.reasons.includes("AI_CONTENT_SCAN") ? "1px solid var(--glint-1)" : "1px solid var(--hairline)" }}>
            <div className="flex items-center gap-2 mb-1.5">
              <AlertTriangle size={14} style={{ color: g.reportCount > 1 ? "var(--glint-1)" : "var(--text-muted)" }} />
              <p className="font-body text-[13px] font-semibold flex-1 min-w-0 truncate" style={{ color: "var(--text-primary)" }}>
                {g.content?.authorUsername ? `@${g.content.authorUsername}` : "unknown author"}
                <span className="font-normal" style={{ color: "var(--text-muted)" }}> · {g.resource.toLowerCase()}</span>
              </p>
              {g.reportCount > 0 && (
                <span className="font-display text-[12px] font-bold tabular-nums px-2 py-0.5 rounded-full" style={{ background: "var(--accent-faint)", color: "var(--glint-1)" }}>
                  {g.reportCount} report{g.reportCount === 1 ? "" : "s"}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {g.reasons.map((r, i) => (
                <span key={`${r}-${i}`} className="font-body text-[12px] px-2 py-0.5 rounded-full" style={{
                  background: isSevere(r) ? "rgba(255,107,97,0.14)" : "rgba(255,255,255,0.06)",
                  color: isSevere(r) ? "var(--danger)" : "var(--text-muted)",
                }}>{reasonLabel(r)}</span>
              ))}
            </div>
            {preview(g.content)}
            {g.content?.authorId && (
              <button onClick={() => viewContent(g.content)} className="font-body text-[12px] underline mb-2" style={{ color: "var(--glint-1)" }}>
                View {g.resource === "Pulse" ? "pulse" : "author profile"}
              </button>
            )}
            <textarea
              value={notes[g.flagIds[0]] || ""}
              onChange={(e) => setNotes((n) => ({ ...n, [g.flagIds[0]]: e.target.value }))}
              placeholder="Note for the author — required to remove, they see this"
              rows={2}
              className="w-full rounded-xl px-3 py-2 font-body text-[12px] outline-none mb-2"
              style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)", resize: "none" }}
            />
            <div className="flex gap-2">
              <button
                onClick={() => resolveReport(g.flagIds, "NO_ACTION")}
                disabled={busyKey === g.flagIds[0]}
                className="flex-1 font-display text-[12px] font-bold py-2 rounded-full"
                style={{ background: "rgba(255,255,255,0.06)", color: "var(--text-primary)" }}
              >
                No action
              </button>
              <button
                onClick={() => resolveReport(g.flagIds, "REMOVED")}
                disabled={busyKey === g.flagIds[0] || !notes[g.flagIds[0]]?.trim() || g.flagIds.length === 0}
                className="flex-1 font-display text-[12px] font-bold py-2 rounded-full"
                style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)", opacity: notes[g.flagIds[0]]?.trim() && g.flagIds.length ? 1 : 0.5 }}
              >
                Remove
              </button>
            </div>
          </div>
        ))}

        {tab === "appeals" && !loading && appeals.length === 0 && (
          <p className="font-body text-[12px] py-8 text-center" style={{ color: "var(--text-muted)" }}>no pending appeals</p>
        )}
        {tab === "appeals" && appeals.map((a) => (
          <div key={a.id} className="rounded-2xl p-3.5 mb-3" style={{ background: "var(--surface)" }}>
            <p className="font-body text-[13px] font-semibold mb-1" style={{ color: "var(--text-primary)" }}>
              @{a.submittedBy?.username ?? "someone"} is appealing a removal
            </p>
            {preview(a.content)}
            <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>their message: “{a.message}”</p>
            <textarea
              value={notes[a.id] || ""}
              onChange={(e) => setNotes((n) => ({ ...n, [a.id]: e.target.value }))}
              placeholder="Decision note — required, this is what the author sees"
              rows={2}
              className="w-full rounded-xl px-3 py-2 font-body text-[12px] outline-none mb-2"
              style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)", resize: "none" }}
            />
            <div className="flex gap-2">
              <button
                onClick={() => resolveAppeal(a.id, "UPHELD")}
                disabled={!notes[a.id]?.trim() || busyKey === a.id}
                className="flex-1 font-display text-[12px] font-bold py-2 rounded-full"
                style={{ background: "rgba(255,255,255,0.06)", color: "var(--text-primary)" }}
              >
                Uphold removal
              </button>
              <button
                onClick={() => resolveAppeal(a.id, "OVERTURNED")}
                disabled={!notes[a.id]?.trim() || busyKey === a.id}
                className="flex-1 font-display text-[12px] font-bold py-2 rounded-full"
                style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}
              >
                Restore content
              </button>
            </div>
          </div>
        ))}

        {tab === "users" && (
          <>
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-full mb-3" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
              <Search size={15} style={{ color: "var(--text-muted)" }} />
              <input
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="Search usernames or names"
                aria-label="Search users to moderate"
                className="flex-1 min-w-0 bg-transparent outline-none font-body text-[13px]"
                style={{ color: "var(--text-primary)" }}
              />
            </div>
            {users.length === 0 && <p className="font-body text-[12px] py-8 text-center" style={{ color: "var(--text-muted)" }}>No users found.</p>}
            {users.map((u) => {
              const suspended = u.suspendedUntil && new Date(u.suspendedUntil) > new Date();
              const protectedUser = u.role === "ADMIN" || u.role === "MODERATOR";
              return (
                <div key={u.id} className="rounded-2xl p-3 mb-2.5" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                  <div className="flex items-center gap-2.5">
                    <button onClick={() => onOpenProfile?.(u.id)} className="w-10 h-10 rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center" style={{ background: "var(--surface-3)" }} aria-label={`View @${u.username}'s profile`}>
                      {avatarSrc(u.avatarUrl) ? <img src={avatarSrc(u.avatarUrl)} alt="" className="w-full h-full object-cover" /> : <User size={17} style={{ color: "var(--text-muted)" }} />}
                    </button>
                    <div className="flex-1 min-w-0">
                      <p className="font-body text-[13px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                        @{u.username}{u.verifiedAt && <VerifiedBadge size={12} />}
                      </p>
                      <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>
                        {u.displayName} · {u.role.toLowerCase()}{suspended ? " · suspended" : ""}
                      </p>
                    </div>
                  </div>
                  {suspended && u.suspensionReason && (
                    <p className="font-body text-[12px] mt-2" style={{ color: "var(--danger)" }}>Reason: {u.suspensionReason}</p>
                  )}
                  <div className="flex gap-2 mt-2.5">
                    {suspended ? (
                      <button onClick={() => doUnsuspend(u)} disabled={busyKey === u.id} className="chip !py-1.5 !text-[12px]">Lift suspension</button>
                    ) : !protectedUser ? (
                      <button onClick={() => { setSuspendFor(suspendFor === u.id ? null : u.id); setReason(""); }} disabled={busyKey === u.id} className="chip !py-1.5 !text-[12px]">
                        <Clock size={12} /> Suspend
                      </button>
                    ) : null}
                  </div>
                  {suspendFor === u.id && (
                    <div className="mt-2.5 pt-2.5 border-t" style={{ borderColor: "var(--hairline)" }}>
                      <input
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Reason (the user sees this)"
                        className="w-full rounded-full px-3 py-2 font-body text-[12px] outline-none mb-2"
                        style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                      />
                      <div className="flex items-center gap-2">
                        <input
                          value={days}
                          onChange={(e) => setDays(e.target.value)}
                          type="number"
                          min="1"
                          max="365"
                          aria-label="Suspension days"
                          className="w-20 rounded-full px-3 py-2 font-body text-[12px] outline-none"
                          style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                        />
                        <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>days (1–365)</span>
                        <button onClick={() => doSuspend(u)} disabled={!reason.trim()} className="chip chip--solid ml-auto !py-1.5 !text-[12px]">Suspend</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CameraCapture — the in-app camera that opens when you tap Create. Real
// getUserMedia → MediaRecorder → a recorded clip handed straight to the
// composer. Shaped like every short-video camera: full-bleed live preview,
// front/back flip, torch when the hardware has one, a selectable clip length
// (10/30/60/120s) with a progress ring, a review step, and a gallery escape
// hatch (desktop with no webcam, denied permission, an insecure origin) so the
// create flow can never dead-end.
// ---------------------------------------------------------------------------

// Preference order: MP4/H.264 first (Safari and Chrome 130+) — most broadly
// decodable and closest to the server's locked spec — then WebM/VP9→VP8 as the
// universal MediaRecorder fallback. Probing with isTypeSupported can throw
// under hardened privacy settings, hence the guard.
// Firefox's MediaRecorder is unreliable here (reports codec support, yields
// no data). Recording is blocked with a clear message; gallery upload still
// works so people can post video made elsewhere.
const IS_FIREFOX = typeof navigator !== "undefined" && /firefox/i.test(navigator.userAgent);

const RECORDER_MIME_CANDIDATES = [
  // WebM first: Firefox reports MP4 support but its MediaRecorder can produce
  // zero chunks with it. Our ffmpeg pipeline accepts both, so prefer the one
  // that actually records reliably across browsers.
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=vp9,opus",
  "video/webm",
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
];

function pickRecorderMime() {
  if (typeof MediaRecorder === "undefined") return null;
  for (const mime of RECORDER_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // treated as unsupported
    }
  }
  return "";
}

const RECORD_RING_RADIUS = 45;
const RECORD_RING_CIRCUMFERENCE = 2 * Math.PI * RECORD_RING_RADIUS;

function CameraCapture({ mode, onChangeMode, onCaptured, onDraftSaved, onClose, onPhotoPicked, onGoLive }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  // Preview zoom/pan, in canvas pixels. zoom 1 = cover (what the viewfinder
  // shows by default); it can go down to the "contain" scale so people can
  // pinch out and see the whole sensor frame.
  const viewRef = useRef({ zoom: 1, x: 0, y: 0 });
  const drawRef = useRef(() => {});
  const pointersRef = useRef(new Map());
  const gestureRef = useRef(null);
  // Canvas-composited stream handed to MediaRecorder, so the file is exactly
  // the frame the user framed (including pinch zoom) and comes out portrait.
  const composedRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const segmentsRef = useRef([]);
  const timerRef = useRef(null);
  const fileRef = useRef(null);
  const photoRef = useRef(null);
  const previewUrlRef = useRef(null);
  // Seconds already banked by finished segments, and when the current one began.
  // Splitting them keeps the clock honest across "Add more", which pauses and
  // resumes a single recorder rather than stitching separate files together —
  // one recorder in, one valid file out, no container-merge guesswork.
  const elapsedBaseRef = useRef(0);
  const segStartRef = useRef(0);
  const clipLengthRef = useRef(CLIP_LENGTH_DEFAULT);
  const pendingActionRef = useRef("post"); // 'post' | 'draft' | 'discard'
  const pauseRef = useRef(() => {});

  const [facing, setFacing] = useState("user");
  const [attempt, setAttempt] = useState(0); // bump to retry getUserMedia
  const [status, setStatus] = useState("starting"); // 'starting' | 'live' | 'recording' | 'review'
  const [problem, setProblem] = useState(null); // { title, hint } | null
  const [softNotice, setSoftNotice] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [clipLength, setClipLength] = useState(CLIP_LENGTH_DEFAULT);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [segments, setSegments] = useState([]); // finished takes: [{ id, file, duration, url }]
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  // 'video' | 'photo' — Photo snaps the composited viewfinder canvas directly,
  // so pinch-zoom and framing carry into the still the same way they do in video.
  const [shootKind, setShootKind] = useState("video");
  const [snappedPhotos, setSnappedPhotos] = useState([]); // [{ id, file, url }]
  const [liveTitle, setLiveTitle] = useState("");
  const [liveVoiceOnly, setLiveVoiceOnly] = useState(false);
  const [liveError, setLiveError] = useState(null);
  const [flash, setFlash] = useState(false);
  const snappedRef = useRef(snappedPhotos);
  snappedRef.current = snappedPhotos;

  useEffect(() => () => {
    snappedRef.current.forEach((p) => { try { URL.revokeObjectURL(p.url); } catch { /* ignore */ } });
  }, []);

  useEffect(() => {
    clipLengthRef.current = clipLength;
  }, [clipLength]);

  const stopTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const clearPreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
    setPreviewFailed(false);
  };

  // --- Viewfinder composition ---------------------------------------------
  // Everything visible (and recorded) is drawn here, not by CSS object-fit.
  // The old preview painted the raw stream with `object-cover`, which on a
  // portrait phone kept only ~27% of a 16:9 frame — the "why is the camera so
  // zoomed in" bug. One draw path also means pinch-zoom shows up in the file.
  const fitScales = () => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v?.videoWidth || !c?.width) return null;
    const cover = Math.max(c.width / v.videoWidth, c.height / v.videoHeight);
    const contain = Math.min(c.width / v.videoWidth, c.height / v.videoHeight);
    return { sw: v.videoWidth, sh: v.videoHeight, cw: c.width, ch: c.height, cover, contain };
  };

  drawRef.current = () => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c || !v.videoWidth) return;
    const g = fitScales();
    if (!g) return;
    const ctx = c.getContext("2d");
    // Never zoom out past "whole frame visible".
    const zoom = Math.max(viewRef.current.zoom, g.contain / g.cover);
    const scale = g.cover * zoom;
    const dw = g.sw * scale;
    const dh = g.sh * scale;
    const maxX = Math.max(0, (dw - g.cw) / 2);
    const maxY = Math.max(0, (dh - g.ch) / 2);
    const x = Math.min(maxX, Math.max(-maxX, viewRef.current.x));
    const y = Math.min(maxY, Math.max(-maxY, viewRef.current.y));
    viewRef.current = { zoom, x, y };
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, g.cw, g.ch);
    ctx.drawImage(v, (g.cw - dw) / 2 + x, (g.ch - dh) / 2 + y, dw, dh);
  };

  useEffect(() => {
    let raf = 0;
    const tick = () => { drawRef.current(); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // 1080×1920 portrait keeps the feed's shape and the encoder inside the 4 Mbps
  // budget; desktop (landscape) gets 1920×1080 so a webcam fills the frame.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const portrait = window.innerHeight >= window.innerWidth;
    c.width = portrait ? 1080 : 1920;
    c.height = portrait ? 1920 : 1080;
  }, []);

  // Pointer position in canvas space, relative to the canvas centre. That is
  // the same space viewRef.x/y live in, so the pinch anchor maths stays simple.
  const canvasPoint = (e) => {
    const c = canvasRef.current;
    const r = c.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width - 0.5) * c.width,
      y: ((e.clientY - r.top) / r.height - 0.5) * c.height,
    };
  };

  const onPreviewPointerDown = (e) => {
    if (status !== "live" && status !== "recording") return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* optional */ }
    pointersRef.current.set(e.pointerId, canvasPoint(e));
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      gestureRef.current = {
        mode: "pinch",
        startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        startZoom: viewRef.current.zoom,
        startPan: { ...viewRef.current },
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    } else if (pointersRef.current.size === 1) {
      gestureRef.current = { mode: "pan", last: pointersRef.current.get(e.pointerId) };
    }
  };

  const onPreviewPointerMove = (e) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, canvasPoint(e));
    const g = gestureRef.current;
    if (!g) return;
    if (g.mode === "pinch" && pointersRef.current.size >= 2) {
      const [a, b] = [...pointersRef.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const fit = fitScales();
      const minZoom = fit ? fit.contain / fit.cover : 1;
      const zoom = Math.min(4, Math.max(minZoom, g.startZoom * (dist / g.startDist)));
      // Keep the point between the fingers anchored while the scale changes,
      // so the picture grows under the gesture instead of sliding away.
      const k = zoom / g.startZoom;
      viewRef.current = {
        zoom,
        x: g.mid.x - (g.mid.x - g.startPan.x) * k,
        y: g.mid.y - (g.mid.y - g.startPan.y) * k,
      };
    } else if (g.mode === "pan") {
      const p = pointersRef.current.get(e.pointerId);
      const dx = p.x - g.last.x;
      const dy = p.y - g.last.y;
      viewRef.current = { ...viewRef.current, x: viewRef.current.x + dx, y: viewRef.current.y + dy };
      g.last = p;
    }
  };

  const onPreviewPointerEnd = (e) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 1) {
      const [p] = [...pointersRef.current.values()];
      gestureRef.current = { mode: "pan", last: { ...p } };
    } else if (pointersRef.current.size === 0) {
      gestureRef.current = null;
    }
  };

  // Start (and tear down) the camera whenever facing or the retry counter
  // changes. The `cancelled` flag plus the locally owned track list keep this
  // correct under StrictMode's double-invoke: a stream that resolves after
  // unmount is stopped rather than leaked.
  useEffect(() => {
    if (IS_FIREFOX) {
      setStatus("live");
      setProblem({
        title: "Recording isn’t supported in Firefox",
        hint: "Firefox’s video recorder doesn’t work reliably here. Use Safari or Chrome to record, or choose a video from your gallery below.",
      });
      return undefined;
    }
    let cancelled = false;
    let owned = [];
    setStatus("starting");
    setProblem(null);

    const stopOwned = () => {
      owned.forEach((t) => t.stop());
      owned = [];
    };

    (async () => {
      const md = navigator.mediaDevices;
      if (!md?.getUserMedia) {
        setProblem({
          title: "Camera isn’t available here",
          hint: "Browsers only open the camera on https:// or localhost. Pick a video from your gallery instead — or reopen Sprkl over a secure origin.",
        });
        return;
      }
      // Ask for landscape on purpose: Chromium reports camera buffers against
      // the sensor's axes and rotates them to the display, so on Android this
      // yields an upright 1080×1920 portrait buffer. Asking for 1080×1920
      // instead returned 1920×1080, which the viewfinder then had to crop hard.
      const constraints = { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } };
      try {
        let stream;
        try {
          // Audio is best-effort: a desktop with no microphone must still be
          // able to film, so fall back to video-only rather than failing.
          stream = await md.getUserMedia({ video: constraints, audio: true });
        } catch (err) {
          if (err?.name === "NotAllowedError" || err?.name === "SecurityError") throw err;
          stream = await md.getUserMedia({ video: constraints });
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        owned = stream.getTracks();
        streamRef.current = stream;
        // A new stream means a new composition: drop the old recorder source
        // and re-centre the viewfinder.
        if (composedRef.current) {
          composedRef.current.stream.getTracks().forEach((t) => t.stop());
          composedRef.current = null;
        }
        viewRef.current = { zoom: 1, x: 0, y: 0 };
        gestureRef.current = null;
        pointersRef.current.clear();
        const el = videoRef.current;
        if (el) {
          el.srcObject = stream;
          await el.play().catch(() => {});
        }
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() ?? {};
        setTorchAvailable(!!caps.torch);
        setTorchOn(!!track?.getSettings?.()?.torch);
        if (!cancelled) setStatus("live");
      } catch (err) {
        if (cancelled) return;
        stopOwned();
        streamRef.current = null;
        const name = err?.name || "";
        const denied = name === "NotAllowedError" || name === "SecurityError";
        const missing = name === "NotFoundError" || name === "OverconstrainedError";
        setProblem({
          title: denied ? "Camera access is off" : "Couldn’t start the camera",
          hint: missing
            ? "No camera was found on this device. You can still pick a video from your gallery."
            : denied
              ? "Allow camera access for this site in your browser, then try again — or pick a video from your gallery."
              : "Something blocked the camera. Try again, or pick a video from your gallery.",
        });
      }
    })();

    return () => {
      cancelled = true;
      stopOwned();
      streamRef.current = null;
      if (composedRef.current) {
        composedRef.current.stream.getTracks().forEach((t) => t.stop());
        composedRef.current = null;
      }
    };
  }, [facing, attempt]);

  // Never leave a recorder or timer running if the screen goes away mid-take —
  // and never let that teardown look like a finished take to `onstop`, which
  // would yank the user into the composer from a plain close.
  useEffect(() => () => {
    stopTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      pendingActionRef.current = "discard";
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    segmentsRef.current.forEach((x) => URL.revokeObjectURL(x.url));
  }, []);

  const startTimer = () => {
    stopTimer();
    timerRef.current = setInterval(() => {
      const secs = elapsedBaseRef.current + (Date.now() - segStartRef.current) / 1000;
      setElapsed(secs);
      if (secs >= clipLengthRef.current) pauseRef.current();
    }, 100);
  };

  const stoppingRef = useRef(false);
  const recordingRef = useRef(false);
  const stopWatchdogRef = useRef(null);
  const firstChunkTimerRef = useRef(null);
  const finalizedRef = useRef(false);

  // Capture a still from the live camera at the moment a segment stops. A
  // partially written MediaRecorder WebM has no duration/Cues and Firefox can
  // hang trying to loop it in a <video>, so review UI uses these stills.
  const capturePoster = () => {
    try {
      // The canvas already holds the framed (and zoomed) shot, so a poster is
      // just a downscale of it — no second crop calculation to drift out of
      // sync with what the camera showed.
      const c = canvasRef.current;
      if (!c?.width) return null;
      const out = document.createElement("canvas");
      out.width = 144;
      out.height = 256;
      out.getContext("2d").drawImage(c, 0, 0, out.width, out.height);
      return out.toDataURL("image/jpeg", 0.7);
    } catch {
      return null;
    }
  };

  // MediaRecorder source. Prefer the composited canvas so the clip is portrait
  // and matches the viewfinder (zoom included); fall back to the raw camera
  // stream where canvas.captureStream isn't available.
  const recorderStream = () => {
    const raw = streamRef.current;
    if (!raw) return null;
    if (composedRef.current?.raw === raw) return composedRef.current.stream;
    const c = canvasRef.current;
    if (typeof c?.captureStream !== "function") {
      composedRef.current = { raw, stream: raw };
      return raw;
    }
    const stream = new MediaStream([
      ...c.captureStream(30).getVideoTracks(),
      ...raw.getAudioTracks().map((t) => t.clone()),
    ]);
    composedRef.current = { raw, stream };
    return stream;
  };

  // Finalize a segment. Called from MediaRecorder.onstop AND from a watchdog
  // if a browser fails to fire onstop (seen in some Firefox recordings): the
  // stop button must never leave the camera stuck.
  const finishSegment = (recorder, chunks, force = false) => {

      const action = pendingActionRef.current;
      chunksRef.current = [];
      // onstop can fire before the final dataavailable reaches us. Don't burn
      // the segment on an empty chunk list — let the watchdog pick up the data.
      if (chunks.length === 0 && !force) return;
      if (stopWatchdogRef.current) { clearTimeout(stopWatchdogRef.current); stopWatchdogRef.current = null; }
      if (firstChunkTimerRef.current) { clearTimeout(firstChunkTimerRef.current); firstChunkTimerRef.current = null; }
      if (finalizedRef.current) return;
      finalizedRef.current = true;
      recorderRef.current = null;
      recordingRef.current = false;
      stoppingRef.current = false;
      if (action === "discard") { resetToLive(); return; }
      if (chunks.length === 0) {
        if (segmentsRef.current.length === 0) {
          setSoftNotice("That take was too short — hold record a little longer");
          setTimeout(() => setSoftNotice(null), 2600);
          resetToLive();
        } else setStatus("review");
        return;
      }
      const type = recorder.mimeType || "video/webm";
      const blob = new Blob(chunks, { type });
      const ext = type.includes("mp4") ? "mp4" : "webm";
      const file = new File([blob], `sprkl-clip-${segmentsRef.current.length + 1}.${ext}`, { type });
      // Real elapsed time of THIS segment — each stop creates a separate file.
      const duration = Math.max(0.1, (Date.now() - segStartRef.current) / 1000);
      const url = URL.createObjectURL(blob);
      const poster = capturePoster();
      const segment = { id: `${Date.now()}-${Math.random()}`, file, duration, url, poster };
      segmentsRef.current = [...segmentsRef.current, segment];
      setSegments(segmentsRef.current);
      elapsedBaseRef.current += duration;
      setElapsed(elapsedBaseRef.current);
      if (previewUrlRef.current && !segmentsRef.current.some((x) => x.url === previewUrlRef.current)) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      previewUrlRef.current = url;
      setPreviewFailed(false);
      setPreviewUrl(url);

      if (action === "add") {
        setStatus("live");
      } else if (action === "draft") {
        onDraftSaved(segmentsRef.current.map((x) => ({ file: x.file, duration: x.duration, poster: x.poster })));
      } else {
        setStatus("review");
      }
  };

  const beginRecording = (force = false) => {
    if (IS_FIREFOX) {
      setProblem({
        title: "Recording isn’t supported in Firefox",
        hint: "Firefox’s video recorder doesn’t work reliably here. Use Safari or Chrome to record, or choose a video from your gallery below.",
      });
      return;
    }
    if (recordingRef.current) return;
    stoppingRef.current = false;
    finalizedRef.current = false;
    const stream = recorderStream();
    if (!stream || (!force && status !== "live")) return;
    if (elapsedBaseRef.current >= clipLengthRef.current - 0.05) {
      setStatus("review");
      return;
    }
    const mime = pickRecorderMime();
    if (mime === null) {
      setProblem({ title: "Recording isn’t supported here", hint: "This browser can’t record video. Pick one from your gallery instead." });
      return;
    }
    let recorder;
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 }) : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch {
        setProblem({ title: "Recording isn’t supported here", hint: "This browser can’t record video. Pick one from your gallery instead." });
        return;
      }
    }

    chunksRef.current = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunksRef.current.push(e.data);
        if (firstChunkTimerRef.current) { clearTimeout(firstChunkTimerRef.current); firstChunkTimerRef.current = null; }
      }
    };
    recorder.onstop = () => finishSegment(recorder, chunksRef.current);

    recorderRef.current = recorder;
    recordingRef.current = true;
    try {
      recorder.start(250);
    } catch {
      recorderRef.current = null;
      recordingRef.current = false;
      setProblem({ title: "Couldn’t start recording", hint: "Try again, or pick a video from your gallery." });
      return;
    }
    // If the browser reports support for a codec but produces no data, say so
    // immediately instead of letting the user record a long empty take.
    firstChunkTimerRef.current = setTimeout(() => {
      if (chunksRef.current.length === 0 && recorderRef.current === recorder && recordingRef.current) {
        pendingActionRef.current = "discard";
        resetToLive();
        setProblem({
          title: "This browser’s recorder isn’t producing video",
          hint: "Try again once, or pick a video from your gallery — the post will work the same way.",
        });
        try { recorder.stop(); } catch { /* ignore */ }
      }
    }, 1400);

    pendingActionRef.current = "post";
    segStartRef.current = Date.now();
    setStatus("recording");
    startTimer();
  };

  // Stop the current segment (if any) and either append another, save drafts,
  // or hand the whole deck to the editor. Nothing is stitched in the browser —
  // the server bakes once from the validated timeline.
  const stopSegment = (action) => {
    if (stoppingRef.current) return;
    stopTimer();
    pendingActionRef.current = action;
    const recorder = recorderRef.current;
    if (recordingRef.current && recorder && recorder.state !== "inactive") {
      try {
        stoppingRef.current = true;
        // Respond instantly; some browsers never fire onstop after stop().
        setStatus("review");
        try { recorder.requestData?.(); } catch { /* optional */ }
        recorder.stop();
        stopWatchdogRef.current = setTimeout(() => {
          if (!stoppingRef.current || finalizedRef.current) return;
          finishSegment(recorder, chunksRef.current, true);
        }, 1800);
        return;
      } catch {
        stoppingRef.current = false;
        // fall through — act on the segments we already have
      }
    }
    const deck = segmentsRef.current.map((x) => ({ file: x.file, duration: x.duration, poster: x.poster }));
    if (action === "add") {
      setStatus("live");
      return;
    }
    if (deck.length === 0) return;
    if (action === "draft") onDraftSaved(deck);
    else if (action === "post") onCaptured(deck);
  };

  pauseRef.current = () => stopSegment("post");

  const clearSegments = () => {
    segmentsRef.current.forEach((x) => URL.revokeObjectURL(x.url));
    segmentsRef.current = [];
    setSegments([]);
  };

  const resetToLive = () => {
    stopTimer();
    if (stopWatchdogRef.current) { clearTimeout(stopWatchdogRef.current); stopWatchdogRef.current = null; }
    recorderRef.current = null;
    recordingRef.current = false;
    stoppingRef.current = false;
    chunksRef.current = [];
    elapsedBaseRef.current = 0;
    segStartRef.current = 0;
    clearPreview();
    clearSegments();
    setElapsed(0);
    setStatus("live");
  };

  const discardTake = () => {
    if (stopWatchdogRef.current) { clearTimeout(stopWatchdogRef.current); stopWatchdogRef.current = null; }
    if (firstChunkTimerRef.current) { clearTimeout(firstChunkTimerRef.current); firstChunkTimerRef.current = null; }
    if (stoppingRef.current) return;
    recordingRef.current = false;
    pendingActionRef.current = "discard";
    stopTimer();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch { /* ignore */ }
    }
    chunksRef.current = [];
    elapsedBaseRef.current = 0;
    clearPreview();
    clearSegments();
    setElapsed(0);
    setStatus("live");
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch {
      setTorchAvailable(false);
    }
  };

  const flip = () => {
    if (status !== "live") return;
    setFacing((f) => (f === "user" ? "environment" : "user"));
  };

  const handleFile = (e) => {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (picked) onCaptured([{ file: picked, duration: null }]);
  };

  const handlePhotoPick = (e) => {
    const picked = [...(e.target.files || [])].filter((f) => f.type.startsWith("image/")).slice(0, 10);
    e.target.value = "";
    if (picked.length) onPhotoPicked?.(picked, mode);
  };

  // Snap a still from the composited viewfinder canvas. Because the canvas
  // already holds the framed (and pinch-zoomed) 1080×1920 image, the photo is
  // byte-for-byte what the user saw — no second crop path.
  const snapPhoto = () => {
    if (status !== "live") return;
    if (snappedPhotos.length >= 10) {
      setSoftNotice("Up to 10 photos per post");
      return;
    }
    const c = canvasRef.current;
    const v = videoRef.current;
    if (!c?.width || !v?.videoWidth) return;
    drawRef.current();
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    c.toBlob((blob) => {
      if (!blob) return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const file = new File([blob], `sprkl-${id}.jpg`, { type: "image/jpeg" });
      const url = URL.createObjectURL(blob);
      setSnappedPhotos((list) => (list.length >= 10 ? list : [...list, { id, file, url }]));
    }, "image/jpeg", 0.92);
  };

  const removeSnapped = (id) => {
    setSnappedPhotos((list) => {
      const dead = list.find((p) => p.id === id);
      if (dead) { try { URL.revokeObjectURL(dead.url); } catch { /* ignore */ } }
      return list.filter((p) => p.id !== id);
    });
  };

  const finishPhotos = () => {
    if (snappedPhotos.length === 0) return;
    onPhotoPicked?.(snappedPhotos.map((p) => p.file), mode);
  };

  const isRecording = status === "recording";
  const isReview = status === "review";
  const progress = Math.min(1, elapsed / clipLength);
  const secondsLeft = Math.max(0, Math.ceil(clipLength - elapsed));
  const showControls = (status === "live" || isRecording) && !problem;
  const atCap = elapsed >= clipLength - 0.05;

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "#000" }}>
      {/* Hidden camera source. Every visible pixel — and every recorded frame —
          is composited onto the canvas below, so what you frame is what you
          get. Keeping it in the tree (rather than display:none) is what keeps
          Chromium decoding frames for drawImage. */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        aria-hidden="true"
        className="absolute pointer-events-none"
        style={{ width: 1, height: 1, opacity: 0, left: -2, top: -2 }}
      />

      {/* Viewfinder. Pinch/drag here changes the composition (and therefore
          the recording); the controls are siblings, so the UI never moves. */}
      <canvas
        ref={canvasRef}
        aria-label="Camera preview — pinch to zoom, drag to reposition"
        onPointerDown={onPreviewPointerDown}
        onPointerMove={onPreviewPointerMove}
        onPointerUp={onPreviewPointerEnd}
        onPointerCancel={onPreviewPointerEnd}
        className="absolute inset-0 w-full h-full"
        style={{
          objectFit: "cover",
          touchAction: "none",
          transform: facing === "user" ? "scaleX(-1)" : undefined,
          cursor: status === "live" ? "grab" : "default",
        }}
      />

      {/* Still frame from the last take, layered over the live camera feed.
          Never play the partial recorder blob here: it has no duration and
          Firefox can hang decoding it. */}
      {isReview && segments.length > 0 && segments[segments.length - 1].poster && (
        <img
          src={segments[segments.length - 1].poster}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover"
        />
      )}

      {/* Top bar — pushed down off the very top edge so the controls breathe. */}
      <div
        className="relative flex items-center justify-between px-4 pt-7"
        style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.7), transparent)", paddingBottom: "24px" }}
      >
        {isReview ? (
          <>
            <button
              onClick={discardTake}
              aria-label="Discard this take and record again"
              className="cam-action"
            >
              <Trash2 size={19} />
            </button>
            <span className="cam-chip tabular-nums">{segments.length} clip{segments.length === 1 ? "" : "s"} · {elapsed.toFixed(1)}s</span>
            <div style={{ width: 44 }} aria-hidden="true" />
          </>
        ) : (
          <>
            <button onClick={onClose} aria-label="Close camera" className="cam-action">
              <X size={20} />
            </button>

            <div className="cam-switch" role="group" aria-label="Post to">
              {[["pulse", "Pulse"], ["circle", "Circles"], ["live", "Live"]].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => onChangeMode(key)}
                  disabled={isRecording}
                  aria-pressed={mode === key}
                  className={`cam-switch__opt ${mode === key ? "is-active" : ""}`}
                  style={{ opacity: isRecording ? 0.5 : 1 }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => (shootKind === "photo" ? photoRef.current?.click() : fileRef.current?.click())}
                aria-label="Open photo library"
                className="cam-action"
              >
                <Images size={19} />
              </button>
              {torchAvailable && (
                <button
                  onClick={toggleTorch}
                  aria-label={torchOn ? "Turn off light" : "Turn on light"}
                  aria-pressed={torchOn}
                  className="cam-action"
                >
                  {torchOn ? <Flashlight size={19} /> : <FlashlightOff size={19} />}
                </button>
              )}
              <button
                onClick={flip}
                disabled={status !== "live"}
                aria-label="Flip camera"
                className="cam-action"
                style={{ opacity: status === "live" ? 1 : 0.4 }}
              >
                <SwitchCamera size={19} />
              </button>
            </div>
          </>
        )}
      </div>

      <div className="flex-1" />

      {softNotice && (
        <div className="relative mx-auto mb-3 px-4 py-2 rounded-full w-fit" style={{ background: "rgba(13,20,16,0.85)", border: "1px solid var(--hairline-strong)" }}>
          <p className="font-body text-[12px]" style={{ color: "var(--text-primary)" }}>{softNotice}</p>
        </div>
      )}

      {status === "starting" && !problem && mode !== "live" && (
        <div className="relative mx-6 mb-8 rounded-2xl p-4 text-center" style={{ background: "rgba(0,0,0,0.72)" }}>
          <p className="font-display text-sm font-bold mb-1" style={{ color: "#fff" }}>Starting camera…</p>
          <p className="font-body text-[12px] mb-3" style={{ color: "rgba(255,255,255,0.7)" }}>
            If the camera doesn’t start, you can still upload from your library.
          </p>
          <div className="flex items-center justify-center gap-2">
            <button onClick={() => fileRef.current?.click()} className="press font-body text-[12px] font-semibold px-4 py-2 rounded-full" style={{ color: "#fff", background: "rgba(255,255,255,0.16)" }}>
              Upload video
            </button>
            <button onClick={() => photoRef.current?.click()} className="press font-body text-[12px] font-semibold px-4 py-2 rounded-full" style={{ color: "var(--void)", background: "#fff" }}>
              Upload photo
            </button>
          </div>
          <button onClick={() => setAttempt((a) => a + 1)} className="press mt-2 font-body text-[11px] font-semibold" style={{ color: "rgba(255,255,255,0.7)" }}>
            Try the camera again
          </button>
        </div>
      )}

      {problem && (
        <div className="relative mx-6 mb-8 rounded-2xl p-4 text-center" style={{ background: "rgba(0,0,0,0.72)" }}>
          <p className="font-display text-sm font-bold mb-1" style={{ color: "#fff" }}>{problem.title}</p>
          <p className="font-body text-[12px] mb-3" style={{ color: "rgba(255,255,255,0.7)" }}>{problem.hint}</p>
          <div className="flex items-center justify-center gap-2">
            {!IS_FIREFOX && (
              <button onClick={() => setAttempt((a) => a + 1)} className="press font-body text-[12px] font-semibold px-4 py-2 rounded-full" style={{ color: "var(--void)", background: "#fff" }}>
                Try again
              </button>
            )}
            <button onClick={() => fileRef.current?.click()} className="press font-body text-[12px] font-semibold px-4 py-2 rounded-full" style={{ color: "#fff", background: "rgba(255,255,255,0.16)" }}>
              Choose from gallery
            </button>
          </div>
        </div>
      )}

      {isRecording && !problem && (
        <div className="relative flex items-center justify-center gap-2 mb-4">
          <div className="w-2 h-2 rounded-full" style={{ background: "#FF5A5F" }} />
          <span className="font-display text-[13px] font-bold tabular-nums" style={{ color: "#fff" }}>
            {secondsLeft}s left
          </span>
        </div>
      )}

      {flash && (
        <div className="absolute inset-0 pointer-events-none" style={{ background: "rgba(255,255,255,0.68)", zIndex: 5 }} />
      )}

      {mode === "live" && !isRecording && (
        <div className="relative px-6 pb-8" style={{ background: "linear-gradient(0deg, rgba(0,0,0,0.82), transparent)", paddingTop: "24px" }}>
          <p className="font-display text-[18px] font-bold mb-1" style={{ color: "#fff" }}>Set up your live</p>
          <p className="font-body text-[12px] mb-3" style={{ color: "rgba(255,255,255,0.7)" }}>
            Your followers can watch and chat. You can end it anytime, and only your camera and mic are broadcast.
          </p>
          <input
            value={liveTitle}
            onChange={(e) => { setLiveTitle(e.target.value); setLiveError(null); }}
            maxLength={80}
            placeholder="What’s the live about?"
            aria-label="Live title"
            className="w-full rounded-xl px-3.5 py-2.5 font-body text-[13px] outline-none mb-2"
            style={{ background: "rgba(0,0,0,0.45)", color: "#fff", border: "1px solid rgba(255,255,255,0.2)" }}
          />
          {liveError && <p className="font-body text-[11px] mb-2" style={{ color: "#ff8a7a" }}>{liveError}</p>}
          <button
            onClick={() => setLiveVoiceOnly((value) => !value)}
            aria-pressed={liveVoiceOnly}
            className="chip mb-2 !text-[12px]"
            style={{ background: liveVoiceOnly ? "var(--glint-1)" : "rgba(255,255,255,0.1)", color: liveVoiceOnly ? "var(--void)" : "#fff", borderColor: "transparent" }}
          >
            <Mic size={13} /> {liveVoiceOnly ? "Voice only · camera off" : "Voice only (no camera)"}
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="rounded-full px-4 py-3 font-display text-[13px] font-bold"
              style={{ background: "rgba(255,255,255,0.1)", color: "#fff", border: "1px solid rgba(255,255,255,0.16)" }}
            >
              Cancel
            </button>
            <button
              onClick={() => {
                if (!liveTitle.trim()) { setLiveError("Give your live a title first"); return; }
                onGoLive?.({ title: liveTitle.trim(), voiceOnly: liveVoiceOnly });
              }}
              disabled={!liveTitle.trim()}
              className="flex-1 rounded-full py-3 font-display text-[13px] font-bold"
              style={{
                background: liveTitle.trim() ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "rgba(255,255,255,0.12)",
                color: liveTitle.trim() ? "var(--void)" : "rgba(255,255,255,0.5)",
              }}
            >
              Go live
            </button>
          </div>
          <p className="font-body text-[10px] mt-2 text-center" style={{ color: "rgba(255,255,255,0.5)" }}>
            Tap the flip button above to switch camera. Your stream starts when you tap Go live.
          </p>
        </div>
      )}

      {showControls && mode !== "live" && (
        <div className="relative px-6 pb-8" style={{ background: "linear-gradient(0deg, rgba(0,0,0,0.65), transparent)", paddingTop: "24px" }}>
          {/* Video vs Photo mode switch — Circles get the same stills ability. */}
          <div className="flex items-center justify-center mb-3">
            <div className="feed-switch">
              <button
                onClick={() => setShootKind("video")}
                disabled={isRecording}
                aria-pressed={shootKind === "video"}
                className={`feed-switch__option ${shootKind === "video" ? "is-active" : ""}`}
              >
                Video
              </button>
              <button
                onClick={() => setShootKind("photo")}
                disabled={isRecording}
                aria-pressed={shootKind === "photo"}
                className={`feed-switch__option ${shootKind === "photo" ? "is-active" : ""}`}
              >
                Photo{snappedPhotos.length > 0 ? ` (${snappedPhotos.length})` : ""}
              </button>
            </div>
          </div>

          {/* Snapped photo tray — tap a thumbnail to remove it. Next lives at the bottom. */}
          {shootKind === "photo" && snappedPhotos.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar mb-3">
              {snappedPhotos.map((p, i) => (
                <button
                  key={p.id}
                  onClick={() => removeSnapped(p.id)}
                  aria-label={`Remove snapped photo ${i + 1}`}
                  className="relative flex-shrink-0 rounded-xl overflow-hidden"
                  style={{ width: 52, height: 68, border: "2px solid var(--glint-1)" }}
                >
                  <img src={p.url} alt="" className="w-full h-full object-cover" />
                  <span className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.65)" }}>
                    <X size={10} color="#fff" />
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Clip length — sits directly above the shutter. */}
          <div className="flex items-center justify-center gap-2 mb-5" style={{ opacity: shootKind === "photo" ? 0.35 : 1 }}>
            {CLIP_LENGTH_CHOICES.map((secs) => {
              const active = clipLength === secs;
              return (
                <button
                  key={secs}
                  onClick={() => { setShootKind("video"); setClipLength(secs); }}
                  disabled={isRecording}
                  aria-pressed={active}
                  aria-label={`Record up to ${secs} seconds`}
                  className={`cam-chip ${active ? "cam-chip--active" : ""}`}
                  style={{ opacity: isRecording ? 0.5 : 1 }}
                >
                  {secs}s
                </button>
              );
            })}
          </div>

          <div className="relative flex items-center justify-center" style={{ height: 84 }}>
            <button
              onClick={() => (shootKind === "photo" ? photoRef.current?.click() : fileRef.current?.click())}
              disabled={isRecording}
              aria-label={shootKind === "photo" ? "Choose photos from your gallery" : "Choose a video from your gallery"}
              className="cam-action absolute left-0"
              style={{ width: 48, height: 48, borderRadius: 16, opacity: isRecording ? 0.4 : 1 }}
            >
              <ImageIcon size={20} />
            </button>

            <button
              onClick={() => {
                if (shootKind === "photo") {
                  snapPhoto();
                } else if (recordingRef.current) {
                  stopSegment("post");
                } else {
                  beginRecording();
                }
              }}
              aria-label={shootKind === "photo" ? "Take photo" : isRecording ? "Finish this clip" : "Start recording"}
              className="relative flex items-center justify-center"
              style={{ width: 84, height: 84 }}
            >
              <svg viewBox="0 0 100 100" width="84" height="84" className="absolute inset-0" aria-hidden="true" style={{ transform: "rotate(-90deg)" }}>
                <circle cx="50" cy="50" r={RECORD_RING_RADIUS} fill="none" stroke={shootKind === "photo" ? "var(--glint-1)" : "rgba(255,255,255,0.3)"} strokeWidth="4" />
                {shootKind === "video" && (isRecording || elapsed > 0) && (
                  <circle
                    cx="50"
                    cy="50"
                    r={RECORD_RING_RADIUS}
                    fill="none"
                    stroke="var(--glint-1)"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={RECORD_RING_CIRCUMFERENCE}
                    strokeDashoffset={(1 - progress) * RECORD_RING_CIRCUMFERENCE}
                  />
                )}
              </svg>
              <span
                className="flex items-center justify-center"
                style={
                  isRecording
                    ? { width: 30, height: 30, borderRadius: 8, background: "#FF5A5F" }
                    : { width: 62, height: 62, borderRadius: "50%", background: "#fff" }
                }
              >
                {shootKind === "photo" && <Camera size={22} color="#0A0A0A" />}
              </span>
            </button>

            {shootKind === "photo" && snappedPhotos.length > 0 && (
              <button
                onClick={finishPhotos}
                className="press absolute right-0 h-11 px-4 rounded-full font-display text-[13px] font-bold"
                style={{ background: "var(--glint-1)", color: "var(--void)" }}
              >
                Next ({snappedPhotos.length})
              </button>
            )}
            {shootKind === "video" && !isRecording && segments.length > 0 && (
              <button
                onClick={() => setStatus("review")}
                className="press absolute right-0 h-11 px-4 rounded-full font-display text-[13px] font-bold"
                style={{ background: "var(--glint-1)", color: "var(--void)" }}
              >
                Next
              </button>
            )}
          </div>
        </div>
      )}

      {isReview && (
        <div className="relative px-5 pb-8" style={{ background: "linear-gradient(0deg, rgba(0,0,0,0.75), transparent)", paddingTop: "28px" }}>
          {segments.length > 0 && (
            <div className="flex gap-2 overflow-x-auto no-scrollbar mb-3">
              {segments.map((seg, i) => (
                <button
                  key={seg.id}
                  onClick={() => {
                    const next = segmentsRef.current.filter((x) => x.id !== seg.id);
                    segmentsRef.current = next;
                    setSegments(next);
                    elapsedBaseRef.current = next.reduce((n, x) => n + x.duration, 0);
                    setElapsed(elapsedBaseRef.current);
                    if (previewUrlRef.current === seg.url) {
                      previewUrlRef.current = next[next.length - 1]?.url ?? null;
                      setPreviewUrl(previewUrlRef.current);
                    }
                    URL.revokeObjectURL(seg.url);
                  }}
                  aria-label={`Remove clip ${i + 1}`}
                  className="relative flex-shrink-0 rounded-xl overflow-hidden"
                  style={{ width: 56, height: 72, border: "2px solid var(--glint-1)" }}
                >
                  {seg.poster
                    ? <img src={seg.poster} alt="" className="w-full h-full object-cover" />
                    : <span className="w-full h-full flex items-center justify-center font-display text-[18px] font-bold" style={{ color: "#fff" }}>{i + 1}</span>}
                  <span className="absolute bottom-0 left-0 right-0 text-center font-body text-[10px] tabular-nums py-0.5" style={{ background: "rgba(0,0,0,0.6)", color: "#fff" }}>
                    {seg.duration.toFixed(1)}s
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              onClick={() => stopSegment("draft")}
              className="press flex-1 h-12 rounded-full font-display text-[13px] font-bold"
              style={{ color: "#fff", background: "rgba(255,255,255,0.16)" }}
            >
              Drafts
            </button>
            <button
              onClick={() => stopSegment("add")}
              disabled={atCap}
              className="press flex-1 h-12 rounded-full font-display text-[13px] font-bold"
              style={{ color: "#fff", background: "rgba(255,255,255,0.16)", opacity: atCap ? 0.45 : 1 }}
            >
              Add another
            </button>
            <button
              onClick={() => stopSegment("post")}
              className="press flex-1 h-12 rounded-full font-display text-[13px] font-bold"
              style={{ color: "#0A0A0A", background: "#fff" }}
            >
              Next
            </button>
          </div>
          <p className="font-body text-[12px] text-center mt-3" style={{ color: "rgba(255,255,255,0.6)" }}>
            {atCap ? "That's the full clip length" : "Each tap records a separate clip · posts need 5s minimum"}
          </p>
        </div>
      )}

      <input ref={fileRef} type="file" accept="video/*" onChange={handleFile} className="hidden" />
      <input ref={photoRef} type="file" accept="image/*" multiple onChange={handlePhotoPick} className="hidden" />
    </div>
  );
}
// ---------------------------------------------------------------------------
// CreateComposer — caption/sound/topics form for a recorded or picked clip. The
// video goes through the real media pipeline (transcoded server-side to the
// locked 120s/720p/9:16/H.264-High spec), then posts as a Pulse or a 24h circle
// post.
// ---------------------------------------------------------------------------

// Mirrors the server's limits so obviously-invalid files get caught before the
// upload starts (the server re-checks everything — this is UX, not security).
// These are the same numbers the server locks: SPEC.maxDurationSeconds and
// MAX_UPLOAD_BYTES in server/media.ts.
const MAX_UPLOAD_MB = 500;
const MAX_VIDEO_SECONDS = 120;
const MIN_VIDEO_SECONDS = 5; // matches TikTok/Instagram's minimum postable length

// Clip lengths offered above the shutter. The platform maximum is the largest
// of these — recording auto-stops at whichever one is selected.
const CLIP_LENGTH_CHOICES = [10, 30, 60, 120];
const CLIP_LENGTH_DEFAULT = 30;

// ---------------------------------------------------------------------------
// Editor looks. Each one is declared twice: once as a CSS filter for the live
// preview in the composer, and once as an id that the server maps to a fixed
// ffmpeg chain (LENS_FILTERS in server/media.ts) and bakes into the upload.
//
// The two are built from the same primitives — saturation, contrast,
// brightness, hue rotation, desaturation — so the preview genuinely predicts
// the baked result rather than being decorative. The client sends only the id;
// the ffmpeg string never leaves the server.
// ---------------------------------------------------------------------------
const LENSES = [
  { id: "none", label: "Original", css: "none" },
  { id: "vivid", label: "Vivid", css: "saturate(1.35) contrast(1.12)" },
  { id: "warm", label: "Warm", css: "sepia(0.3) saturate(1.5) contrast(1.06)" },
  { id: "cool", label: "Cool", css: "hue-rotate(-12deg) saturate(1.15)" },
  { id: "fade", label: "Fade", css: "contrast(0.88) brightness(1.08) saturate(0.82)" },
  { id: "mono", label: "Mono", css: "grayscale(1) contrast(1.12)" },
  { id: "noir", label: "Noir", css: "grayscale(1) contrast(1.35) brightness(0.94)" },
];

const SPEED_CHOICES = [0.5, 1, 1.5, 2];
const STICKER_CHOICES = ["✨", "🔥", "💚", "😎", "🎉", "🫶", "⭐", "🌙", "🍀", "👀"];
const TEXT_COLORS = ["#FFFFFF", "#C2F277", "#3FAE88", "#FFC24B", "#FF6B61"];
const TEXT_FONTS = [
  { id: "display", label: "Display", family: "var(--font-display)" },
  { id: "body", label: "Body", family: "var(--font-body)" },
  { id: "serif", label: "Serif", family: "Georgia, serif" },
  { id: "mono", label: "Mono", family: "ui-monospace, monospace" },
];
const fontFor = (id) => (TEXT_FONTS.find((f) => f.id === id) || TEXT_FONTS[0]).family;

// Canvas 2D doesn't understand CSS variables in ctx.font. Resolve the app's
// --font-display/--font-body vars to their real font stacks before drawing.
function canvasFontFamily(id) {
  const family = fontFor(id);
  const match = /^var\((--[^)]+)\)$/.exec(family);
  if (match) {
    const resolved = typeof document !== "undefined"
      ? getComputedStyle(document.documentElement).getPropertyValue(match[1]).trim()
      : "";
    return resolved || "sans-serif";
  }
  return family;
}

const canvasFontCache = new Map();
function primeCanvasFonts() {
  if (typeof document === "undefined") return;
  const styles = getComputedStyle(document.documentElement);
  for (const f of TEXT_FONTS) {
    const match = /^var\((--[^)]+)\)$/.exec(f.family);
    canvasFontCache.set(f.id, match ? (styles.getPropertyValue(match[1]).trim() || "sans-serif") : f.family);
  }
}

function cachedCanvasFontFamily(id) {
  if (!canvasFontCache.has(id)) primeCanvasFonts();
  return canvasFontCache.get(id) || "sans-serif";
}

const lensCss = (id) => LENSES.find((l) => l.id === id)?.css ?? "none";

function formatSeconds(value) {
  if (!Number.isFinite(value)) return "0:00";
  const total = Math.max(0, Math.round(value));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function readVideoDuration(url) {
  return new Promise((resolve) => {
    const el = document.createElement("video");
    el.preload = "metadata";
    el.onloadedmetadata = () => resolve(el.duration);
    el.onerror = () => resolve(NaN);
    el.src = url;
  });
}

// ---------------------------------------------------------------------------
// SoundPicker — search Sprkl's sound library. There is no licensed catalogue,
// so the library is genuinely every sound already posted to the platform,
// served by GET /sounds with usage counts. Typing filters it (debounced); if
// nothing matches, the typed text can be used as a custom label, so a missing
// track never blocks a post.
// ---------------------------------------------------------------------------
function SoundPicker({ current, currentUser, onSelect, onClose }) {
  const [query, setQuery] = useState("");
  const [sounds, setSounds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  // The picker sits above the composer, so Escape should close the picker and
  // stop there rather than also closing the composer underneath it. A capture
  // listener fires before the shell's window listener.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const handle = setTimeout(() => {
      api
        .getSounds(query.trim() || undefined)
        .then((list) => {
          if (cancelled) return;
          setSounds(list);
          setFailed(false);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, query ? 200 : 0);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [query]);

  const trimmed = query.trim();
  const ownSound = `original sound — @${currentUser?.username ?? "you"}`;

  const rowClass = "press flex items-center gap-3 w-full py-3 text-left";

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end">
      <div className="absolute inset-0 overlay-in" style={{ background: "var(--scrim)" }} onClick={onClose} />
      <div className="relative rounded-t-3xl sheet-in flex flex-col" style={{ background: "var(--surface)", maxHeight: "78%" }}>
        <div className="px-5 pt-3 pb-3 flex-shrink-0">
          <div className="w-10 h-1 rounded-full mx-auto mb-4" style={{ background: "rgba(255,255,255,0.15)" }} />
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-bold" style={{ color: "var(--text-primary)" }}>Add sound</h2>
            <button onClick={onClose} aria-label="Close sound picker" className="press p-1 -m-1">
              <X size={18} style={{ color: "var(--text-muted)" }} />
            </button>
          </div>
          <div className="flex items-center gap-2 rounded-full px-3.5 py-2.5" style={{ background: "var(--surface-3)" }}>
            <Search size={15} style={{ color: "var(--text-muted)" }} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Sprkl's sounds"
              aria-label="Search sounds"
              className="flex-1 bg-transparent outline-none font-body text-sm"
              style={{ color: "var(--text-primary)" }}
            />
          </div>
          <p className="font-body text-[12px] mt-2" style={{ color: "var(--text-muted)" }}>
            Sprkl's library is every sound already posted here.
          </p>
        </div>

        <div className="flex-1 min-h-0 overflow-y-scroll no-scrollbar px-5 pb-6">
          {trimmed !== "" && (
            <button onClick={() => onSelect(trimmed)} className={rowClass} style={{ borderBottom: "1px solid var(--hairline)" }}>
              <div className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "rgba(255,255,255,0.06)" }}>
                <Music2 size={16} style={{ color: "var(--text-primary)" }} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-body text-[13px] truncate" style={{ color: "var(--text-primary)" }}>Use "{trimmed}"</p>
                <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>label the sound yourself</p>
              </div>
            </button>
          )}

          <button onClick={() => onSelect(ownSound)} className={rowClass} style={{ borderBottom: "1px solid var(--hairline)" }}>
            <div className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
              <AudioLines size={16} color="var(--void)" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-body text-[13px] truncate" style={{ color: "var(--text-primary)" }}>{ownSound}</p>
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>use the audio from your clip</p>
            </div>
            {current === ownSound && <Check size={16} style={{ color: "var(--glint-1)" }} />}
          </button>

          {loading && (
            <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>Loading sounds…</p>
          )}

          {!loading && failed && (
            <p className="font-body text-xs py-4" style={{ color: "var(--text-muted)" }}>
              Couldn’t reach the sound library — you can still label it yourself above.
            </p>
          )}

          {!loading && !failed && (
            <>
              <p className="font-body text-[12px] uppercase tracking-wide mt-4 mb-1" style={{ color: "var(--text-muted)" }}>Used on Sprkl</p>
              {sounds.length === 0 && (
                <p className="font-body text-xs py-3" style={{ color: "var(--text-muted)" }}>
                  {trimmed ? `no sounds match "${trimmed}"` : "no sounds posted yet — start one with your original sound"}
                </p>
              )}
              {sounds.map((s) => (
                <button key={s.audio} onClick={() => onSelect(s.audio)} className={rowClass}>
                  <div className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
                    <Music2 size={16} color="var(--void)" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-body text-[13px] truncate" style={{ color: "var(--text-primary)" }}>{s.audio}</p>
                    <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>used in {s.count} pulse{s.count === 1 ? "" : "s"}</p>
                  </div>
                  {current === s.audio && <Check size={16} style={{ color: "var(--glint-1)" }} />}
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function CreateComposer({ mode, initialClips, initialProject, initialCaption, initialAudioLabel, currentUser, onClose, onReady, onSaveDraft, background = false, onBackground, onUploadError }) {
  const isCircle = mode === "circle";
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  // The timeline: every recorded/picked segment with its own trim + speed.
  const [deck, setDeck] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [replaceId, setReplaceId] = useState(null); // clip to swap when the picker returns
  const [dragId, setDragId] = useState(null);
  // Text / sticker layers are rendered to transparent full-frame PNGs on the
  // client, then composited for their time window by the stitch bake.
  const [layers, setLayers] = useState([]);
  const [selectedLayerId, setSelectedLayerId] = useState(null);
  const previewBoxRef = useRef(null);
  const layerCanvasRef = useRef(null);
  const layersRef = useRef(layers);
  useEffect(() => { layersRef.current = layers; }, [layers]);
  const layerPinchRef = useRef(null);
  const pinchingRef = useRef(false);
  const [editorTool, setEditorTool] = useState(null); // 'looks' | 'speed' | 'trim' | 'text' | 'sticker' | 'audio'
  const [previewTime, setPreviewTime] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewMuted, setPreviewMuted] = useState(true);
  // Coordinate-based timeline state (CapCut/Reels style).
  const [pxPerSecond, setPxPerSecond] = useState(60);
  const [currentTime, setCurrentTime] = useState(0);
  const [guides, setGuides] = useState(false);
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [snapLine, setSnapLine] = useState(null);
  const [trimDrag, setTrimDrag] = useState(null);
  const [projectPlaying, setProjectPlaying] = useState(false);
  const currentTimeRef = useRef(0);
  const pendingSeekRef = useRef(null);
  const syncRef = useRef(() => {});
  const timelineRef = useRef(null);
  const [textValue, setTextValue] = useState("");
  const [textColor, setTextColor] = useState("#FFFFFF");
  const [textFont, setTextFont] = useState("display");
  // Real audio: uploaded music + recorded voiceover, mixed into the stitch.
  const [audioTracks, setAudioTracks] = useState([]);
  const [voiceState, setVoiceState] = useState("idle");
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const audioFileRef = useRef(null);
  const voiceRecorderRef = useRef(null);
  const voiceChunksRef = useRef([]);
  const voiceStreamRef = useRef(null);
  const voiceTimerRef = useRef(null);
  const voiceStartRef = useRef(0);
  const [caption, setCaption] = useState(initialCaption ?? "");
  const [audioLabel, setAudioLabel] = useState(initialAudioLabel ?? "");
  const [soundOpen, setSoundOpen] = useState(false);
  const [topics, setTopics] = useState([]);
  const [hashtags, setHashtags] = useState([]);
  const [tagInput, setTagInput] = useState("");
  // "pick" → "uploading" → "processing" (server transcoding) → "saving"
  const [phase, setPhase] = useState("pick");
  const [uploadPct, setUploadPct] = useState(0);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const inputRef = useRef(null);
  const busy = phase !== "pick";

  // Resolve the app's font CSS variables once for canvas text rendering.
  useEffect(() => { primeCanvasFonts(); }, []);

  // --- Editor state ---------------------------------------------------------
  // These are the choices that get baked server-side during the upload
  // transcode (see api.uploadVideo). The preview applies the same look in CSS
  // so the user is looking at roughly what will be posted.
  const [lens, setLens] = useState("none");
  const [speed, setSpeed] = useState(1);
  const [flip, setFlip] = useState(false);
  const [trimOpen, setTrimOpen] = useState(false);
  const [sourceSeconds, setSourceSeconds] = useState(null);
  const [windowStart, setWindowStart] = useState(0);
  const [windowEnd, setWindowEnd] = useState(null);
  const videoRef = useRef(null);

  // Autoplay the selected clip. Muted autoplay is allowed on mobile; the
  // speaker/play controls unmute on a real gesture. Without this effect the
  // preview can sit on the first frame and look frozen.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = previewMuted;
    if (v.ended || (v.duration && v.currentTime >= v.duration - 0.05)) {
      try { v.currentTime = 0; } catch { /* metadata not ready */ }
    }
    v.play().catch(() => {});
  }, [previewUrl, previewMuted]);

  const unmutePreview = () => {
    const v = videoRef.current;
    setPreviewMuted(false);
    if (v) {
      v.muted = false;
      v.play().catch(() => {});
    }
  };
  const togglePreviewMute = () => {
    if (previewMuted) {
      unmutePreview();
    } else {
      const v = videoRef.current;
      setPreviewMuted(true);
      if (v) v.muted = true;
    }
  };

  // A clip recorded in the in-app camera (or chosen straight from the gallery)
  // arrives pre-loaded, so the composer opens on the editing step rather than an
  // empty picker. The ref guard keeps StrictMode's double-invoke from creating
  // two object URLs for the same clip.
  const initialLoadedRef = useRef(false);
  useEffect(() => {
    if (initialLoadedRef.current) return;
    const projectClips = initialProject?.clips;
    const sourceClips = projectClips?.length ? projectClips : initialClips;
    if (!sourceClips?.length) return;
    initialLoadedRef.current = true;
    const items = sourceClips.map((clip, i) => {
      const duration = Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : null;
      return {
        id: `${Date.now()}-${i}-${Math.random()}`,
        file: clip.file,
        url: URL.createObjectURL(clip.file),
        poster: clip.poster || null,
        duration,
        start: Number.isFinite(clip.start) ? clip.start : 0,
        end: Number.isFinite(clip.end) ? clip.end : duration,
        speed: Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1,
      };
    });
    setDeck(items);
    const first = items[0];
    setSelectedId(first.id);
    setFile(first.file);
    setPreviewUrl(first.url);
    setSourceSeconds(first.duration);
    setWindowStart(first.start ?? 0);
    setWindowEnd(first.end);
    if (initialProject) {
      setLayers(Array.isArray(initialProject.layers) ? initialProject.layers : []);
      setAudioTracks((Array.isArray(initialProject.audioTracks) ? initialProject.audioTracks : []).map((track) => ({
        ...track,
        url: track.file ? URL.createObjectURL(track.file) : track.url,
      })));
      setLens(initialProject.lens || "none");
      setFlip(Boolean(initialProject.flip));
      setCaption(initialProject.caption ?? initialCaption ?? "");
      setAudioLabel(initialProject.audioLabel ?? initialAudioLabel ?? "");
      setTopics(Array.isArray(initialProject.topics) ? initialProject.topics : []);
      setHashtags(Array.isArray(initialProject.hashtags) ? initialProject.hashtags : []);
    }
    if (items.length > 1) setNotice(`${items.length} clips in your timeline — trim and reorder them below`);
  }, [initialClips, initialProject]);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (voiceTimerRef.current) clearInterval(voiceTimerRef.current);
    if (voiceRecorderRef.current) {
      voiceRecorderRef.current.onstop = null;
      if (voiceRecorderRef.current.state !== "inactive") voiceRecorderRef.current.stop();
    }
    voiceStreamRef.current?.getTracks?.().forEach((t) => t.stop());
  }, [previewUrl]);

  // --- Timeline helpers ------------------------------------------------------
  const updateSelected = (patch) => {
    if (!selectedId) return;
    setDeck((d) => d.map((c) => (c.id === selectedId ? { ...c, ...patch } : c)));
    if (patch.duration !== undefined) setSourceSeconds(patch.duration);
    if (patch.start !== undefined) setWindowStart(patch.start);
    if (patch.end !== undefined) setWindowEnd(patch.end);
    if (patch.speed !== undefined) setSpeed(patch.speed);
  };

  const selectClip = (clip) => {
    setSelectedId(clip.id);
    setFile(clip.file);
    setPreviewUrl(clip.url);
    setSourceSeconds(clip.duration);
    setWindowStart(clip.start);
    setWindowEnd(clip.end);
    setSpeed(clip.speed ?? 1);
    setTrimOpen(false);
    if (videoRef.current) {
      try { videoRef.current.currentTime = clip.start || 0; } catch { /* metadata not ready */ }
    }
  };

  const removeClip = (id) => {
    const target = deck.find((c) => c.id === id);
    const next = deck.filter((c) => c.id !== id);
    setDeck(next);
    if (target) URL.revokeObjectURL(target.url);
    if (id === selectedId) {
      if (next.length) selectClip(next[0]);
      else { setSelectedId(null); setFile(null); setPreviewUrl(null); setSourceSeconds(null); setWindowStart(0); setWindowEnd(null); }
    }
  };

  const moveClip = (id, targetId) => {
    if (!id || id === targetId) return;
    setDeck((d) => {
      const from = d.findIndex((c) => c.id === id);
      const to = d.findIndex((c) => c.id === targetId);
      if (from < 0 || to < 0) return d;
      const next = [...d];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setDragId(null);
  };

  // --- Timeline math -------------------------------------------------------
  // Each deck entry owns a source trim (start/end); its slot on the timeline
  // is derived from cumulative output durations. Nothing is laid out in flex.
  let cursor = 0;
  const laidOut = deck.map((c) => {
    const timelineDuration = Math.max(0.1, ((c.end ?? c.duration ?? 0) - (c.start ?? 0)) / (c.speed ?? 1));
    const item = { ...c, timelineStart: cursor, timelineDuration };
    cursor += timelineDuration;
    return item;
  });
  const totalTimeline = cursor;

  // Playhead is authoritative: switch the preview to whichever clip the
  // playhead is over and seek to the matching source frame. Playback therefore
  // runs across the whole project, not just the selected clip.
  const syncProject = (t, play) => {
    const clip = laidOut.find((c) => t >= c.timelineStart && t < c.timelineStart + c.timelineDuration) || laidOut[laidOut.length - 1];
    if (!clip) return;
    const at = Math.max(0, Math.min((clip.end ?? clip.duration ?? 0) - 0.02, clip.start + (t - clip.timelineStart) * (clip.speed ?? 1)));
    const rate = Math.max(0.25, Math.min(2, clip.speed ?? 1));
    if (clip.url !== previewUrl) {
      pendingSeekRef.current = { at, rate, play };
      setPreviewUrl(clip.url);
      setSelectedId(clip.id);
    } else {
      const v = videoRef.current;
      if (v) {
        try { v.currentTime = at; } catch { /* metadata not ready */ }
        v.playbackRate = rate;
        if (play) v.play().catch(() => {});
      }
    }
  };
  syncRef.current = syncProject;

  useEffect(() => { currentTimeRef.current = currentTime; }, [currentTime]);

  useEffect(() => {
    if (!projectPlaying) return undefined;
    let last = Date.now();
    const id = setInterval(() => {
      const now = Date.now();
      const dt = (now - last) / 1000;
      last = now;
      const next = currentTimeRef.current + dt;
      if (next >= totalTimeline) {
        currentTimeRef.current = totalTimeline;
        setCurrentTime(totalTimeline);
        setProjectPlaying(false);
        videoRef.current?.pause();
        return;
      }
      currentTimeRef.current = next;
      setCurrentTime(next);
      syncRef.current(next, true);
    }, 100);
    return () => clearInterval(id);
  }, [projectPlaying, totalTimeline]);

  const commitDeck = (next) => {
    setPast((p) => [...p.slice(-19), deck]);
    setFuture([]);
    setDeck(next);
  };

  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [deck, ...f]);
    setDeck(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
  };

  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, deck]);
    setDeck(future[0]);
    setFuture((f) => f.slice(1));
  };

  const splitAtPlayhead = () => {
    const clip = laidOut.find((c) => currentTime >= c.timelineStart && currentTime < c.timelineStart + c.timelineDuration);
    if (!clip) return;
    const splitSource = clip.start + (currentTime - clip.timelineStart) * (clip.speed ?? 1);
    if (splitSource <= clip.start + 0.1 || splitSource >= clip.end - 0.1) return;
    const idA = `${clip.id}-a-${Date.now()}`;
    const idB = `${clip.id}-b-${Date.now()}`;
    commitDeck(deck.flatMap((c) => (c.id === clip.id
      ? [{ ...c, id: idA, end: splitSource }, { ...c, id: idB, start: splitSource }]
      : [c])));
    setSelectedId(idB);
  };

  // Trim handles: 8px grips on the active clip. 6px magnetic snapping to the
  // playhead and neighbouring clip edges, with a guide line while snapped.
  useEffect(() => {
    if (!trimDrag) return undefined;
    let lastSnapped = null;
    const move = (e) => {
      const speed = trimDrag.speed;
      const delta = ((e.clientX - trimDrag.startX) / pxPerSecond) * speed;
      let s = trimDrag.origStart;
      let en = trimDrag.origEnd;
      if (trimDrag.side === "left") s = Math.max(0, Math.min(en - 0.5, trimDrag.origStart + delta));
      else en = Math.min(trimDrag.maxEnd, Math.max(s + 0.5, trimDrag.origEnd + delta));
      const value = trimDrag.side === "left" ? s : en;
      const targets = trimDrag.targets;
      let snapped = null;
      for (const t of targets) {
        if (Math.abs(value - t) * pxPerSecond <= 6) { snapped = t; break; }
      }
      if (snapped !== null) {
        if (trimDrag.side === "left") s = snapped;
        else en = snapped;
        // Light haptic tick the moment a handle locks onto a snap point.
        if (snapped !== lastSnapped) navigator.vibrate?.(8);
      }
      lastSnapped = snapped;
      setSnapLine(snapped);
      setDeck((list) => list.map((c) => (c.id === trimDrag.id ? { ...c, start: s, end: en } : c)));
    };
    const up = () => { setTrimDrag(null); setSnapLine(null); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [trimDrag, pxPerSecond]);

  const addLayer = (type, value) => {
    const text = String(value ?? "").trim();
    if (!text || layers.length >= 10) return;
    const span = Math.max(0.5, projectSeconds || 3);
    const id = `${Date.now()}-${Math.random()}`;
    setLayers((list) => [...list, {
      id,
      type,
      value: text,
      x: 0.5,
      y: type === "text" ? 0.22 : 0.5,
      size: type === "text" ? 110 : 160,
      color: type === "text" ? textColor : "#FFFFFF",
      font: type === "text" ? textFont : "display",
      start: 0,
      end: span,
    }]);
    setSelectedLayerId(id);
    setTextValue("");
  };

  const updateLayer = (id, patch) => setLayers((list) => list.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const removeLayer = (id) => {
    setLayers((list) => list.filter((l) => l.id !== id));
    if (selectedLayerId === id) setSelectedLayerId(null);
  };

  // Drag a layer in normalised 0–1 coordinates. The canvas and the hit target
  // are moved directly during the gesture (no React state per frame); the new
  // position is committed to state once, on pointerup.
  const startLayerDrag = (e, layer, target) => {
    e.stopPropagation();
    const box = previewBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    setSelectedLayerId(layer.id);
    const startX = e.clientX, startY = e.clientY;
    const originX = layer.x, originY = layer.y;
    let latest = { x: originX, y: originY };
    const move = (ev) => {
      if (pinchingRef.current) return;
      latest = {
        x: Math.max(0.06, Math.min(0.94, originX + (ev.clientX - startX) / rect.width)),
        y: Math.max(0.06, Math.min(0.94, originY + (ev.clientY - startY) / rect.height)),
      };
      drawLayersToCanvas(layerCanvasRef.current, layersRef.current.map((x) => (x.id === layer.id ? { ...x, ...latest } : x)), currentTimeRef.current);
      if (target) {
        target.style.left = `${latest.x * 100}%`;
        target.style.top = `${latest.y * 100}%`;
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!pinchingRef.current) updateLayer(layer.id, latest);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // Pinch-to-zoom a text/sticker layer. Touch events only — mouse users have
  // the size slider in the text drawer.
  const startLayerPinch = (e, layer) => {
    if (e.touches.length !== 2) return;
    e.stopPropagation();
    const target = layer
      || layersRef.current.find((l) => l.id === selectedLayerId)
      || layersRef.current.find((l) => currentTimeRef.current >= l.start && currentTimeRef.current < l.end);
    if (!target) return;
    pinchingRef.current = true;
    const [a, b] = e.touches;
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
    layerPinchRef.current = { id: target.id, startDist: dist, startSize: target.size, size: target.size };
    setSelectedLayerId(target.id);
  };
  const moveLayerPinch = (e) => {
    const pinch = layerPinchRef.current;
    if (!pinch || e.touches.length !== 2) return;
    const [a, b] = e.touches;
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
    const size = Math.max(24, Math.min(900, pinch.startSize * (dist / pinch.startDist)));
    pinch.size = size;
    drawLayersToCanvas(layerCanvasRef.current, layersRef.current.map((l) => (l.id === pinch.id ? { ...l, size } : l)), currentTimeRef.current);
  };
  const endLayerPinch = () => {
    const pinch = layerPinchRef.current;
    layerPinchRef.current = null;
    pinchingRef.current = false;
    if (pinch) updateLayer(pinch.id, { size: Math.round(pinch.size) });
  };

  // Draw the layer onto a full-frame transparent canvas. Coordinates are
  // normalised in the preview, so the preview and the baked video agree.
  const renderLayerFile = async (layer) => {
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 1280;
    const ctx = canvas.getContext("2d");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${layer.size}px ${cachedCanvasFontFamily(layer.font)}`;
    ctx.shadowColor = "rgba(0,0,0,0.85)";
    ctx.shadowBlur = 14;
    ctx.fillStyle = layer.color;
    ctx.fillText(layer.value, layer.x * canvas.width, layer.y * canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    return new File([blob], `sprkl-layer-${layer.id}.png`, { type: "image/png" });
  };

  const readAudioDuration = (url) => new Promise((resolve) => {
    const el = document.createElement("audio");
    el.preload = "metadata";
    el.onloadedmetadata = () => resolve(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0);
    el.onerror = () => resolve(0);
    el.src = url;
  });

  const handleAudioPick = async (e) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    setError(null);
    for (const f of files) {
      if (!f.type.startsWith("audio/")) { setError("that's not an audio file"); continue; }
      if (f.size > 20 * 1024 * 1024) { setError("audio files must be under 20MB"); continue; }
      const url = URL.createObjectURL(f);
      const duration = await readAudioDuration(url);
      if (!duration) { URL.revokeObjectURL(url); setError("couldn't read that audio file"); continue; }
      if (audioTracks.length >= 3) { URL.revokeObjectURL(url); setError("up to 3 audio layers per post"); continue; }
      setAudioTracks((list) => [...list, {
        id: `${Date.now()}-${Math.random()}`,
        kind: "music", name: f.name.replace(/\.[^.]+$/, ""), file: f, url,
        duration, sourceStart: 0, timelineStart: 0, gain: 1, duck: true,
      }]);
    }
  };

  const startVoiceover = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/webm", "audio/mp4", "audio/ogg"].find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      voiceStreamRef.current = stream;
      voiceChunksRef.current = [];
      voiceStartRef.current = Date.now();
      recorder.ondataavailable = (ev) => { if (ev.data?.size) voiceChunksRef.current.push(ev.data); };
      recorder.onstop = () => {
        const type = recorder.mimeType || "audio/webm";
        const blob = new Blob(voiceChunksRef.current, { type });
        const duration = Math.max(0.2, (Date.now() - voiceStartRef.current) / 1000);
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const file = new File([blob], `voiceover.${ext}`, { type });
        setAudioTracks((list) => [...list, {
          id: `${Date.now()}-voice`, kind: "voice", name: "Voiceover",
          file, url: URL.createObjectURL(blob), duration,
          sourceStart: 0, timelineStart: 0, gain: 1.3, duck: true,
        }]);
        stream.getTracks().forEach((t) => t.stop());
        voiceStreamRef.current = null;
        voiceRecorderRef.current = null;
        setVoiceState("idle");
      };
      recorder.start(250);
      voiceRecorderRef.current = recorder;
      setVoiceSeconds(0);
      setVoiceState("recording");
      voiceTimerRef.current = setInterval(() => setVoiceSeconds((Date.now() - voiceStartRef.current) / 1000), 100);
    } catch {
      setError("couldn't start voiceover — check microphone permission");
      setVoiceState("idle");
    }
  };

  const stopVoiceover = () => {
    if (voiceTimerRef.current) { clearInterval(voiceTimerRef.current); voiceTimerRef.current = null; }
    const recorder = voiceRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    else setVoiceState("idle");
  };

  // --- Derived editor values ------------------------------------------------
  // The trim window is kept in source seconds; the server converts it to
  // whatever the output length becomes after the speed change.
  const clipSeconds = sourceSeconds ?? 0;
  const hasWindow = Number.isFinite(clipSeconds) && clipSeconds > 1;
  const end = Math.min(windowEnd ?? clipSeconds, clipSeconds);
  const start = Math.min(windowStart, Math.max(0, end - 0.5));
  const windowSeconds = Math.max(0, end - start);
  const outputSeconds = windowSeconds / speed;
  const trimmed = hasWindow && (start > 0.05 || end < clipSeconds - 0.05);
  // The cap applies to the stitched project, not just the selected clip.
  const projectSeconds = deck.reduce((n, c) => n + Math.max(0, (c.end ?? c.duration ?? 0) - (c.start ?? 0)) / (c.speed ?? 1), 0);
  const overCap = projectSeconds > MAX_VIDEO_SECONDS + 0.25;
  const underMin = deck.length > 0 && projectSeconds + 0.05 < MIN_VIDEO_SECONDS;

  const effects = {
    lens,
    speed,
    flip,
    // Only sent when the user actually trimmed — an untrimmed clip needs no
    // start/end at all, which keeps the upload URL honest.
    start: trimmed ? Math.round(start * 100) / 100 : null,
    end: trimmed ? Math.round(end * 100) / 100 : null,
  };

  // MediaRecorder output and some container variants report duration as
  // Infinity until they've been seeked, which is why the camera hands us its
  // own measured duration as a prop. Prefer that; fall back to the element.
  const handleMetadata = (e) => {
    const d = e.currentTarget.duration;
    if (pendingSeekRef.current) {
      const { at, rate, play } = pendingSeekRef.current;
      pendingSeekRef.current = null;
      try { e.currentTarget.currentTime = at; } catch { /* ignore */ }
      e.currentTarget.playbackRate = rate;
      if (play) e.currentTarget.play().catch(() => {});
    }
    if (!Number.isFinite(d) || d <= 0) return;
    const selected = deck.find((c) => c.id === selectedId);
    if (!Number.isFinite(sourceSeconds) || sourceSeconds <= 0) {
      setSourceSeconds(d);
      updateSelected({ duration: d, end: selected?.end == null ? d : selected.end });
    } else if (selected && !Number.isFinite(selected.end)) {
      updateSelected({ end: d });
    }
  };

  // Preview honesty: while a trim is active the preview loops over just the
  // selected window, so the user sees exactly what they're keeping.
  const handleTimeUpdate = (e) => {
    const v = e.currentTarget;
    setPreviewTime(v.currentTime || 0);
    if (!trimmed) return;
    if (v.currentTime > end || v.currentTime < start - 0.75) v.currentTime = start;
  };

  const seekTo = (seconds) => {
    const v = videoRef.current;
    if (v && Number.isFinite(seconds)) v.currentTime = seconds;
  };

  const toggleTopic = (id) => {
    setTopics((t) => (t.includes(id) ? t.filter((x) => x !== id) : t.length >= 3 ? t : [...t, id]));
  };

  const addHashtag = () => {
    const tag = tagInput.trim().replace(/^#+/, "").toLowerCase();
    if (!/^[a-z0-9_]{1,30}$/.test(tag)) return;
    if (hashtags.includes(tag) || hashtags.length >= 5) return;
    setHashtags((h) => [...h, tag]);
    setTagInput("");
  };
  const removeHashtag = (tag) => setHashtags((h) => h.filter((x) => x !== tag));

  const handlePick = async (e) => {
    const picked = [...(e.target.files ?? [])];
    e.target.value = "";
    if (!picked.length) return;
    setError(null);
    const valid = [];
    for (const f of picked) {
      if (!f.type.startsWith("video/")) { setError("that's not a video file — pick an MP4 or MOV"); continue; }
      if (f.size > MAX_UPLOAD_MB * 1024 * 1024) { setError(`that file is ${Math.round(f.size / (1024 * 1024))}MB — the limit is ${MAX_UPLOAD_MB}MB`); continue; }
      valid.push(f);
    }
    if (!valid.length) return;
    const items = await Promise.all(valid.map(async (f, i) => {
      const url = URL.createObjectURL(f);
      const d = await readVideoDuration(url);
      const duration = Number.isFinite(d) && d > 0 ? d : null;
      const tooLong = duration && duration > MAX_VIDEO_SECONDS + 0.25;
      return {
        id: `${Date.now()}-${i}-${Math.random()}`,
        file: f,
        url,
        duration: tooLong ? MAX_VIDEO_SECONDS : duration,
        start: 0,
        end: tooLong ? MAX_VIDEO_SECONDS : duration,
        speed: 1,
      };
    }));
    if (items.some((x) => x.duration === null)) {
      // Duration-less containers are still valid: the server probes them, but
      // the timeline needs a number, so use the platform maximum as the bound.
      items.forEach((x) => { if (x.duration === null) { x.duration = MAX_VIDEO_SECONDS; x.end = MAX_VIDEO_SECONDS; } });
      setNotice("couldn’t read one clip’s length — its full duration is selected; trim if needed");
    }
    // "Replace" on the contextual clip rail reuses the picked file for the
    // selected clip instead of appending it to the timeline.
    if (replaceId) {
      const replacement = { ...items[0], id: replaceId };
      setDeck(deck.map((c) => (c.id === replaceId ? replacement : c)));
      setReplaceId(null);
      selectClip(replacement);
      setNotice("clip replaced");
      return;
    }
    const next = [...deck, ...items];
    setDeck(next);
    selectClip(items[0]);
    setNotice((prev) => prev || (items.length > 1 ? `${items.length} clips added to your timeline` : null));
  };

  const handleDone = async () => {
    if (!deck.length) {
      setError("choose a video first");
      return;
    }
    if (underMin) {
      setError(`that project is only ${projectSeconds.toFixed(1)}s — posts need at least ${MIN_VIDEO_SECONDS}s. Add another clip or extend the trim.`);
      return;
    }
    if (overCap) {
      setError(`that project comes out to ${projectSeconds.toFixed(0)}s — Sprkl accepts up to ${MAX_VIDEO_SECONDS}s. Trim a clip or use a faster speed.`);
      return;
    }
    setPhase("uploading");
    onBackground?.();
    setUploadPct(0);
    setError(null);
    try {
      // Raw segments first, then one server-side bake from the validated deck.
      const keys = [];
      for (let i = 0; i < deck.length; i += 1) {
        const clip = deck[i];
        const { clipKey } = await api.uploadClip(clip.file, (pct) => {
          setUploadPct(Math.round(((i + pct / 100) / deck.length) * 90));
        });
        keys.push(clipKey);
      }
      const overlayEdits = [];
      for (const layer of layers) {
        const file = await renderLayerFile(layer);
        const { overlayKey } = await api.uploadOverlay(file);
        overlayEdits.push({ key: overlayKey, start: layer.start, end: Math.min(layer.end, projectSeconds) });
      }
      const audioEdits = [];
      for (const track of audioTracks) {
        const { audioKey } = await api.uploadAudio(track.file);
        audioEdits.push({
          key: audioKey,
          sourceStart: track.sourceStart,
          duration: track.duration,
          timelineStart: track.timelineStart,
          gain: track.gain,
          duck: track.duck,
        });
      }
      setUploadPct(92);
      setPhase("processing");
      const uploaded = await api.stitchClips(deck.map((c, i) => ({
        key: keys[i],
        start: Math.round((c.start ?? 0) * 100) / 100,
        end: Math.round((c.end ?? c.duration ?? MAX_VIDEO_SECONDS) * 100) / 100,
        speed: c.speed ?? 1,
        lens,
        flip,
      })), overlayEdits, audioEdits);
      setUploadPct(100);
      onReady?.(uploaded, {
        mode,
        caption: caption.trim() || null,
        audioLabel: audioLabel.trim() || null,
        topics: isCircle ? [] : topics,
        hashtags,
      });
    } catch (err) {
      setError(err.message || "Couldn’t finish the video — try again");
      setPhase("pick");
      onUploadError?.(err);
    }
  };

  const statusLabel =
    phase === "uploading" ? `Uploading… ${uploadPct}%`
    : phase === "processing" ? "Processing video…"
    : phase === "saving" ? "Posting…"
    : "Done";

  const buildProject = () => ({
    clips: deck.map((clip) => ({ file: clip.file, duration: clip.duration, start: clip.start, end: clip.end, speed: clip.speed, poster: clip.poster })),
    layers,
    audioTracks: audioTracks.map((track) => ({
      id: track.id, kind: track.kind, name: track.name, file: track.file,
      duration: track.duration, sourceStart: track.sourceStart, timelineStart: track.timelineStart,
      gain: track.gain, duck: track.duck,
    })),
    lens,
    flip,
    caption,
    audioLabel,
    topics,
    hashtags,
  });

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)", display: background ? "none" : undefined }}>
      <div className="flex items-center justify-between px-3 pt-3 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <div className="flex items-center gap-1">
          <button onClick={busy ? undefined : onClose} aria-label="Close" className="icon-button" style={{ opacity: busy ? 0.4 : 1 }}><X size={20} style={{ color: "var(--text-primary)" }} /></button>
          <button onClick={() => onSaveDraft?.(buildProject())} disabled={busy || !deck.length} aria-label="Save draft" className="icon-button" style={{ opacity: busy || !deck.length ? 0.4 : 1 }}>
            <Bookmark size={18} style={{ color: "var(--text-primary)" }} />
          </button>
        </div>
        <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>{isCircle ? "New circle post" : "New pulse"}</h2>
        <button
          onClick={handleDone}
          disabled={busy || !deck.length || overCap || underMin}
          className="font-display text-[16px] font-bold px-2"
          style={{ color: "var(--glint-1)", opacity: busy || !deck.length || overCap || underMin ? 0.5 : 1 }}
        >
          {statusLabel}
        </button>
      </div>

      <div className="flex-1 overflow-y-scroll px-4 py-4" style={{ scrollbarWidth: "none" }}>
        <input ref={inputRef} type="file" accept="video/*" multiple onChange={handlePick} className="hidden" />

        {previewUrl ? (
          <div className="relative flex items-center justify-center" style={{ height: "48vh", minHeight: 300, background: "#000" }}>
            <div ref={previewBoxRef} className="relative h-full" style={{ aspectRatio: "9 / 16", maxWidth: "100%", touchAction: "none", boxShadow: selectedId ? "0 0 0 2px #FFFFFF" : "none" }}
              onTouchStart={(e) => startLayerPinch(e)}
              onTouchMove={moveLayerPinch}
              onTouchEnd={endLayerPinch}
              onTouchCancel={endLayerPinch}
            >
              <video
                ref={videoRef}
                src={previewUrl}
                muted={previewMuted}
                loop
                playsInline
                autoPlay
                onLoadedMetadata={handleMetadata}
                onLoadedData={() => { const v = videoRef.current; if (v && v.paused) v.play().catch(() => {}); }}
                onCanPlay={() => { const v = videoRef.current; if (v && v.paused) v.play().catch(() => {}); }}
                onTimeUpdate={handleTimeUpdate}
                onPlay={() => setPreviewPlaying(true)}
                onPause={() => setPreviewPlaying(false)}
                className="absolute inset-0 w-full h-full object-cover"
                style={{ filter: lensCss(lens), transform: flip ? "scaleX(-1)" : undefined }}
              />
              {/* Text/stickers are drawn in the same 720×1280 space as the
                  baked overlay, then get invisible drag targets on top. */}
              <LayerCanvas layers={layers} time={currentTime} canvasRef={layerCanvasRef} />
              {layers.filter((l) => currentTime >= l.start && currentTime < l.end).map((l) => {
                const selected = selectedLayerId === l.id;
                return (
                  <div
                    key={l.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Move ${l.type} layer ${l.value}`}
                    title="Drag to reposition"
                    onPointerDown={(e) => startLayerDrag(e, l, e.currentTarget)}
                    onKeyDown={(e) => {
                      if (e.key === "Delete" || e.key === "Backspace") removeLayer(l.id);
                      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
                        e.preventDefault();
                        const d = e.shiftKey ? 0.05 : 0.01;
                        updateLayer(l.id, {
                          x: Math.max(0.06, Math.min(0.94, l.x + (e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0))),
                          y: Math.max(0.06, Math.min(0.94, l.y + (e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0))),
                        });
                      }
                    }}
                    className="absolute cursor-move touch-none"
                    style={{
                      left: `${l.x * 100}%`, top: `${l.y * 100}%`,
                      transform: "translate(-50%,-50%)",
                      width: l.type === "text"
                        ? `${Math.min(96, 24 + l.value.length * 3.5 + Math.max(0, l.size - 76) * 0.25)}%`
                        : `${Math.min(90, Math.max(12, (l.size / 720) * 100))}%`,
                      height: l.type === "text"
                        ? `${Math.min(90, Math.max(14, (l.size / 1280) * 100 * 1.8))}%`
                        : `${Math.min(90, Math.max(12, (l.size / 720) * 100))}%`,
                      border: selected ? "1px dashed var(--glint-1)" : "1px dashed transparent",
                      borderRadius: 6,
                    }}
                  />
                );
              })}
              {guides && (
                <>
                  <div className="absolute inset-x-0 bottom-0 pointer-events-none" style={{ height: "22%", borderTop: "1px dashed rgba(255,255,255,0.5)", background: "rgba(255,255,255,0.04)" }} />
                  <div className="absolute top-0 bottom-0 pointer-events-none" style={{ right: 0, width: "18%", borderLeft: "1px dashed rgba(255,255,255,0.5)", background: "rgba(255,255,255,0.04)" }} />
                </>
              )}
              <button
                onClick={() => setGuides((g) => !g)}
                aria-label="Toggle safe-zone guides"
                aria-pressed={guides}
                className="absolute top-2 left-2 w-8 h-8 rounded-full flex items-center justify-center"
                style={{ background: "rgba(8,11,10,0.7)", border: "1px solid var(--hairline-strong)" }}
              >
                <Maximize2 size={13} style={{ color: guides ? "var(--glint-1)" : "#fff" }} />
              </button>
              {outputSeconds > 0 && (
                <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full font-body text-[12px] font-semibold" style={{ background: "rgba(0,0,0,0.55)", color: "#fff" }}>
                  {outputSeconds.toFixed(1)}s
                </div>
              )}
              {busy && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2" style={{ background: "rgba(0,0,0,0.55)" }}>
                  <p className="font-display text-sm font-bold" style={{ color: "#fff" }}>{statusLabel}</p>
                  {phase === "uploading" && (
                    <div className="w-40 h-1.5 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.25)" }}>
                      <div className="h-full rounded-full" style={{ width: `${uploadPct}%`, background: "linear-gradient(90deg,var(--glint-1),var(--glint-2))" }} />
                    </div>
                  )}
                </div>
              )}
              {previewMuted && !busy && (
                <button
                  onClick={unmutePreview}
                  aria-label="Unmute preview audio"
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3 py-1.5 rounded-full font-body text-[12px]"
                  style={{ background: "rgba(8,11,10,0.72)", border: "1px solid rgba(255,255,255,0.18)", color: "#fff", zIndex: 25 }}
                >
                  <VolumeX size={13} /> Tap for sound
                </button>
              )}
            </div>
          </div>
        ) : (
          <button
            onClick={() => inputRef.current?.click()}
            className="w-full rounded-2xl mb-3 flex flex-col items-center justify-center gap-2 mx-auto"
            style={{ aspectRatio: "9/16", maxHeight: "340px", background: "var(--surface)", border: "1.5px dashed rgba(255,255,255,0.18)" }}
          >
            <div className="w-14 h-14 rounded-full flex items-center justify-center" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
              <Video size={24} color="var(--void)" />
            </div>
            <p className="font-body text-sm font-semibold" style={{ color: "var(--text-primary)" }}>Choose a video</p>
            <p className="font-body text-[12px] text-center px-8" style={{ color: "var(--text-muted)" }}>
              up to {MAX_VIDEO_SECONDS}s · on mobile this opens your camera or gallery
            </p>
          </button>
        )}

        {previewUrl && (
          <div className="flex items-center gap-2 h-11 px-2" style={{ borderBottom: "1px solid var(--hairline)" }}>
            <span className="font-body text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>
              {formatSeconds(currentTime)} / {formatSeconds(totalTimeline || outputSeconds)}
            </span>
            <button onClick={() => {
              if (projectPlaying) { setProjectPlaying(false); videoRef.current?.pause(); return; }
              if (!totalTimeline) return;
              const t = currentTime >= totalTimeline - 0.1 ? 0 : Math.min(currentTime, totalTimeline - 0.05);
              currentTimeRef.current = t;
              setCurrentTime(t);
              setPreviewMuted(false);
              syncProject(t, true);
              setProjectPlaying(true);
            }} aria-label={projectPlaying ? "Pause preview" : "Play preview"} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(255,255,255,0.08)" }}>
              {projectPlaying ? <Pause size={13} style={{ color: "#fff" }} /> : <Play size={13} style={{ color: "#fff", marginLeft: 2 }} />}
            </button>
            <button onClick={togglePreviewMute} aria-label={previewMuted ? "Unmute preview" : "Mute preview"} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(255,255,255,0.08)" }}>
              {previewMuted ? <VolumeX size={13} style={{ color: "#fff" }} /> : <Volume2 size={13} style={{ color: "#fff" }} />}
            </button>
            <button onClick={undo} disabled={!past.length} aria-label="Undo" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ opacity: past.length ? 1 : 0.35 }}><Undo2 size={14} style={{ color: "#fff" }} /></button>
            <button onClick={redo} disabled={!future.length} aria-label="Redo" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ opacity: future.length ? 1 : 0.35 }}><Redo2 size={14} style={{ color: "#fff" }} /></button>
            <button onClick={() => videoRef.current?.requestFullscreen?.().catch?.(() => {})} aria-label="Fullscreen preview" className="ml-auto w-8 h-8 rounded-full flex items-center justify-center"><Maximize2 size={14} style={{ color: "#fff" }} /></button>
          </div>
        )}

        {deck.length > 0 && (
          <div className="relative" style={{ height: 188, minHeight: 188, background: "#0F0F12", borderBottom: "1px solid #2A2A30" }}>
            <div className="flex items-center gap-2 h-10 px-2" style={{ borderBottom: "1px solid #2A2A30" }}>
              <span className="font-body text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                {deck.length} clips · {totalTimeline.toFixed(1)}s
              </span>
              <input type="range" min="20" max="200" step="10" value={pxPerSecond} onChange={(e) => setPxPerSecond(Number(e.target.value))} aria-label="Timeline zoom" className="glint-range w-24" />
              <span className="font-body text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>{pxPerSecond}px/s</span>
              <button onClick={() => inputRef.current?.click()} disabled={busy} aria-label="Add clip" className="ml-auto press"><Plus size={14} style={{ color: "var(--glint-1)" }} /></button>
            </div>

            <div
              ref={timelineRef}
              className="relative overflow-x-auto overflow-y-hidden no-scrollbar"
              style={{ height: "calc(100% - 40px)" }}
              onScroll={(e) => {
                const t = e.currentTarget.scrollLeft / pxPerSecond;
                setCurrentTime(Math.max(0, Math.min(totalTimeline, t)));
              }}
            >
              <div className="relative h-full" style={{ width: totalTimeline * pxPerSecond + 44, marginLeft: "50%", marginRight: "50%" }}>
                {/* time ruler: 24px, ticks every second, labels every 5s */}
                <div className="absolute top-0 left-0 right-0" style={{ height: 24, borderBottom: "1px solid #222228" }}>
                  {Array.from({ length: Math.ceil(totalTimeline) + 1 }).map((_, i) => (
                    <div key={i} className="absolute top-0 h-full" style={{ left: i * pxPerSecond, borderLeft: i % 5 === 0 ? "1px solid #44444C" : "1px solid #2A2A30" }}>
                      {i % 5 === 0 && <span className="absolute top-0.5 left-1 font-body text-[12px] tabular-nums" style={{ color: "#8A8A94" }}>{i}s</span>}
                    </div>
                  ))}
                </div>

                {/* overlay / text lane, 28px */}
                <div className="absolute left-0 right-0" style={{ top: 28, height: 28, borderBottom: "1px solid #1C1C22" }}>
                  {layers.map((l) => (
                    <button
                      key={l.id}
                      onClick={() => { setEditorTool(l.type === "text" ? "text" : "sticker"); setSelectedLayerId(l.id); }}
                      className="absolute overflow-hidden rounded-sm px-1 text-left"
                      style={{ left: l.start * pxPerSecond, width: Math.max(8, (l.end - l.start) * pxPerSecond), height: 24, top: 2, background: selectedLayerId === l.id ? "rgba(194,242,119,0.4)" : "rgba(194,242,119,0.18)", color: "#C2F277" }}
                      aria-label={`Edit ${l.type} layer`}
                    >
                      <span className="block truncate font-body text-[12px]">{l.value}</span>
                    </button>
                  ))}
                </div>

                {/* main video lane, 44px — absolute clip positions, filmstrip fill */}
                <div className="absolute left-0 right-0" style={{ top: 60, height: 44, borderBottom: "1px solid #1C1C22" }}>
                  {laidOut.map((c) => {
                    const active = c.id === selectedId;
                    return (
                      <div
                        key={c.id}
                        role="button"
                        tabIndex={0}
                        draggable
                        onClick={() => selectClip(c)}
                        onKeyDown={(e) => { if (e.key === "Enter") selectClip(c); }}
                        onDragStart={() => setDragId(c.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => { e.preventDefault(); if (dragId && dragId !== c.id) moveClip(dragId, c.id); }}
                        onDragEnd={() => setDragId(null)}
                        aria-label={`Timeline clip ${c.id}`}
                        className="absolute overflow-hidden cursor-grab"
                        style={{
                          left: c.timelineStart * pxPerSecond,
                          width: c.timelineDuration * pxPerSecond,
                          height: 44,
                          backgroundImage: c.poster ? `url(${c.poster})` : undefined,
                          backgroundSize: "auto 100%",
                          backgroundRepeat: "repeat-x",
                          backgroundColor: "#202028",
                          border: active ? "1px solid var(--glint-1)" : "1px solid #33333B",
                        }}
                      >
                        <span className="absolute bottom-0 left-0 right-0 font-body text-[12px] tabular-nums text-center" style={{ background: "rgba(0,0,0,0.6)", color: "#fff" }}>
                          {c.timelineDuration.toFixed(1)}s
                        </span>
                        {active && (
                          <>
                            <div
                              role="slider"
                              aria-label="Trim clip start"
                              aria-valuenow={c.start}
                              className="absolute top-0 left-0 h-full w-5 flex items-center justify-center cursor-ew-resize"
                              style={{ background: "#FFFFFF", borderTopLeftRadius: 5, borderBottomLeftRadius: 5, boxShadow: "1px 0 0 rgba(0,0,0,0.3)" }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                const targets = [0, currentTime, ...laidOut.flatMap((x) => [x.timelineStart, x.timelineStart + x.timelineDuration])];
                                setTrimDrag({ id: c.id, side: "left", startX: e.clientX, origStart: c.start, origEnd: c.end, speed: c.speed ?? 1, maxEnd: sourceSeconds ?? c.end ?? c.end, targets });
                              }}
                            >
                              <ChevronLeft size={12} strokeWidth={3} color="#111111" />
                            </div>
                            <div
                              role="slider"
                              aria-label="Trim clip end"
                              aria-valuenow={c.end}
                              className="absolute top-0 right-0 h-full w-5 flex items-center justify-center cursor-ew-resize"
                              style={{ background: "#FFFFFF", borderTopRightRadius: 5, borderBottomRightRadius: 5, boxShadow: "-1px 0 0 rgba(0,0,0,0.3)" }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                const targets = [0, currentTime, ...laidOut.flatMap((x) => [x.timelineStart, x.timelineStart + x.timelineDuration])];
                                setTrimDrag({ id: c.id, side: "right", startX: e.clientX, origStart: c.start, origEnd: c.end, speed: c.speed ?? 1, maxEnd: sourceSeconds ?? c.end ?? c.end, targets });
                              }}
                            >
                              <ChevronRight size={12} strokeWidth={3} color="#111111" />
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                  {/* "+" block to append another clip, matching the real
                      timeline's separate add tile after the last clip. */}
                  <button
                    onClick={() => inputRef.current?.click()}
                    disabled={busy}
                    aria-label="Add clip to timeline"
                    className="absolute flex items-center justify-center cursor-pointer"
                    style={{ left: totalTimeline * pxPerSecond + 6, top: 0, width: 32, height: 44, background: "rgba(255,255,255,0.07)", border: "1px dashed #55555E", borderRadius: 6 }}
                  >
                    <Plus size={16} style={{ color: "var(--glint-1)" }} />
                  </button>
                </div>

                {/* audio lane, 32px */}
                <div className="absolute left-0 right-0" style={{ top: 108, height: 32 }}>
                  {audioTracks.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => setEditorTool("audio")}
                      className="absolute flex items-center gap-1 overflow-hidden rounded-sm px-1.5"
                      style={{
                        left: a.timelineStart * pxPerSecond,
                        width: Math.max(10, a.duration * pxPerSecond),
                        height: 28, top: 2,
                        background: "rgba(63,174,136,0.22)",
                        border: "1px solid rgba(63,174,136,0.5)",
                      }}
                      aria-label={`Edit audio ${a.name}`}
                    >
                      <Music2 size={11} style={{ color: "#3FAE88" }} />
                      <span className="truncate font-body text-[12px]" style={{ color: "#DCE6DF" }}>{a.name}</span>
                    </button>
                  ))}
                </div>

                {snapLine !== null && (
                  <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: snapLine * pxPerSecond, width: 1, background: "var(--glint-1)", zIndex: 25 }} />
                )}
              </div>
            </div>

            {/* center-locked playhead */}
            <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: "50%", width: 2, background: "var(--glint-1)", zIndex: 30 }}>
              <div
                role="slider"
                aria-label="Playhead"
                aria-valuenow={currentTime}
                className="absolute -top-0.5 -left-2 w-6 h-4 rounded-sm pointer-events-auto cursor-ew-resize"
                style={{ background: "var(--glint-1)" }}
                onPointerDown={(e) => {
                  const startX = e.clientX;
                  const startT = currentTime;
                  const move = (ev) => {
                    const t = Math.max(0, Math.min(totalTimeline, startT + (ev.clientX - startX) / pxPerSecond));
                    currentTimeRef.current = t;
                    setCurrentTime(t);
                    syncProject(t, projectPlaying);
                    if (timelineRef.current) timelineRef.current.scrollLeft = t * pxPerSecond;
                  };
                  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
                  window.addEventListener("pointermove", move);
                  window.addEventListener("pointerup", up);
                }}
              />
            </div>
          </div>
        )}

        {underMin && (
          <p className="font-body text-[12px] my-2" style={{ color: "var(--danger)" }}>
            Needs {MIN_VIDEO_SECONDS}s minimum to post — currently {projectSeconds.toFixed(1)}s. Add a clip or trim less.
          </p>
        )}

        {/* One rail for everything: clip actions + creative tools. Clip-only
            buttons dim when nothing is selected. Only one drawer opens at a
            time, and every control still bakes into the final file. */}
        {previewUrl && (
          <div className="mb-4">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 pb-3" aria-label="Editor tools">
              {[
                { key: "done", Icon: Check, label: "Done", aria: "Confirm clip", color: "var(--glint-1)", clip: true, action: () => setSelectedId(null) },
                { key: "split", Icon: Scissors, label: "Split", aria: "Split at playhead", color: "var(--glint-1)", clip: true, action: splitAtPlayhead },
                { key: "replace", Icon: Repeat2, label: "Replace", aria: "Replace clip", color: "var(--text-muted)", clip: true, action: () => { setReplaceId(selectedId); inputRef.current?.click(); } },
                { key: "delete", Icon: Trash2, label: "Delete", aria: "Delete clip", color: "var(--danger)", clip: true, action: () => removeClip(selectedId) },
                { key: "speed", Icon: AudioLines, label: "Speed", aria: "Speed", color: "var(--text-muted)", clip: true, tool: true, action: () => setEditorTool("speed") },
                { key: "crop", Icon: Crop, label: "Crop", aria: "Crop", color: "var(--text-muted)", clip: true, action: () => setGuides((g) => !g) },
                { key: "looks", Icon: Sparkles, label: "Looks", aria: "Looks", color: "var(--text-muted)", tool: true, action: () => setEditorTool("looks") },
                { key: "text", Icon: Type, label: "Text", aria: "Text", color: "var(--text-muted)", tool: true, action: () => setEditorTool("text") },
                { key: "sticker", Icon: Smile, label: "Stickers", aria: "Stickers", color: "var(--text-muted)", tool: true, action: () => setEditorTool("sticker") },
                { key: "audio", Icon: Music2, label: "Audio", aria: "Audio", color: "var(--text-muted)", tool: true, action: () => setEditorTool("audio") },
              ].map(({ key, Icon, label, aria, color, clip, tool, action }) => {
                const active = (tool && editorTool === key) || (key === "crop" && guides);
                const disabled = busy || (clip && !selectedId);
                return (
                  <button
                    key={key}
                    onClick={() => {
                      if (tool) setEditorTool(active ? null : key);
                      else if (key === "done") setSelectedId(null);
                      else if (key === "crop") setGuides((g) => !g);
                      else action();
                    }}
                    disabled={disabled}
                    aria-label={aria}
                    aria-pressed={tool ? active : key === "crop" ? guides : undefined}
                    className="press flex flex-col items-center justify-center gap-1 flex-shrink-0 rounded-2xl w-[68px] h-[54px]"
                    style={{ background: active ? "var(--accent-soft)" : "rgba(255,255,255,0.07)", opacity: disabled ? 0.4 : 1 }}
                  >
                    <Icon size={16} style={{ color: active ? "var(--glint-1)" : color }} />
                    <span className="font-body text-[12px]" style={{ color: active ? "var(--text-primary)" : "var(--text-muted)" }}>{label}</span>
                  </button>
                );
              })}
            </div>

            {editorTool === "looks" && (
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1 pt-1">
                {LENSES.map((l) => {
                  const active = l.id === lens;
                  return (
                    <button
                      key={l.id}
                      onClick={() => setLens(l.id)}
                      disabled={busy}
                      aria-pressed={active}
                      aria-label={`${l.label} look`}
                      className="press flex flex-col items-center gap-1.5 flex-shrink-0"
                      style={{ width: 56, opacity: busy ? 0.5 : 1 }}
                    >
                      <span className="w-12 h-12 rounded-full block" style={{
                        background: "linear-gradient(150deg,#9fd8b4 0%,#4a8f7c 45%,#e8b96a 100%)",
                        filter: l.css,
                        boxShadow: active ? "0 0 0 2px var(--glint-1)" : "0 0 0 1px var(--hairline-strong)",
                      }} />
                      <span className="font-body text-[12px]" style={{ color: active ? "var(--text-primary)" : "var(--text-muted)" }}>{l.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {editorTool === "speed" && (
              <div className="flex items-center gap-2 pt-1">
                <div className="seg-tabs flex-1 justify-between" role="group" aria-label="Playback speed">
                  {SPEED_CHOICES.map((s) => {
                    const active = s === speed;
                    return (
                      <button key={s} onClick={() => updateSelected({ speed: s })} disabled={busy} aria-pressed={active} aria-label={`${s} times speed`} className={`seg-tab flex-1 ${active ? "is-active" : ""}`}>
                        {s}×
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => setFlip((f) => !f)}
                  disabled={busy}
                  aria-pressed={flip}
                  aria-label="Mirror video"
                  className={`chip flex-shrink-0 ${flip ? "chip--solid" : ""}`}
                >
                  <FlipHorizontal size={14} /> Mirror
                </button>
              </div>
            )}

            {editorTool === "trim" && (
              <div className="pt-1 flex items-center gap-2">
                <button onClick={splitAtPlayhead} disabled={busy} aria-label="Cut here" className="chip chip--solid flex-1 !text-[12px]">
                  <Scissors size={13} /> Cut here
                </button>
                <button onClick={undo} disabled={!past.length || busy} aria-label="Undo cut" className="chip flex-1 !text-[12px]" style={{ opacity: past.length ? 1 : 0.4 }}>
                  <Undo2 size={13} /> Undo
                </button>
                <p className="font-body text-[12px] flex-1" style={{ color: "var(--text-muted)" }}>Drag the clip edges on the timeline to trim</p>
              </div>
            )}

            {(editorTool === "text" || editorTool === "sticker") && (
              <div className="pt-1">
                {editorTool === "text" ? (
                  <>
                    <input
                      value={textValue}
                      onChange={(e) => setTextValue(e.target.value)}
                      placeholder="Type on your video"
                      aria-label="Layer text"
                      maxLength={80}
                      className="w-full rounded-full px-3 py-2 font-body text-[13px] outline-none mb-2"
                      style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                    />
                    <div className="flex items-center gap-2 mb-2">
                      {TEXT_COLORS.map((c) => (
                        <button key={c} onClick={() => setTextColor(c)} aria-label={`Text colour ${c}`} className="w-8 h-8 rounded-full" style={{ background: c, outline: textColor === c ? "2px solid var(--glint-1)" : "none", outlineOffset: 2 }} />
                      ))}
                      <button onClick={() => addLayer("text", textValue)} disabled={!textValue.trim() || layers.length >= 10} className="chip chip--solid ml-auto !text-[12px]">Add text</button>
                    </div>
                    <div className="flex items-center gap-1.5 mb-2 overflow-x-auto no-scrollbar">
                      {TEXT_FONTS.map((f) => (
                        <button
                          key={f.id}
                          onClick={() => setTextFont(f.id)}
                          aria-pressed={textFont === f.id}
                          aria-label={`Font ${f.label}`}
                          className={`chip flex-shrink-0 !text-[12px] ${textFont === f.id ? "chip--solid" : ""}`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="grid grid-cols-6 gap-2 mb-2">
                    {STICKER_CHOICES.map((st) => (
                      <button key={st} onClick={() => addLayer("sticker", st)} aria-label={`Add ${st} sticker`} className="w-10 h-10 rounded-xl flex items-center justify-center text-2xl" style={{ background: "var(--void)" }}>{st}</button>
                    ))}
                  </div>
                )}
                {layers.length > 0 && (
                  <p className="font-body text-[12px] pb-2" style={{ color: "var(--text-muted)" }}>
                    Tap a layer to select it, then drag it in the preview to place it.
                  </p>
                )}
                {layers.map((l) => (
                  <div key={l.id} className="py-2 border-t first:border-0" style={{ borderColor: selectedLayerId === l.id ? "var(--glint-1)" : "var(--hairline)" }}>
                    <div className="flex items-center justify-between mb-1">
                      <button onClick={() => setSelectedLayerId(l.id)} className="flex-1 min-w-0 text-left" aria-label={`Select ${l.type} layer ${l.value}`}>
                        <span className="font-body text-[12px] font-semibold truncate block" style={{ color: l.color }}>{l.type === "text" ? `“${l.value}”` : l.value}</span>
                      </button>
                      <button onClick={() => removeLayer(l.id)} aria-label="Remove layer" className="press p-1"><X size={13} style={{ color: "var(--text-muted)" }} /></button>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-body text-[12px] w-7 flex-shrink-0" style={{ color: "var(--text-muted)" }}>In</span>
                      <input type="range" min="0" max={Math.max(0.1, projectSeconds - 0.1)} step="0.1" value={Math.min(l.start, projectSeconds)} aria-label="Layer start time"
                        onChange={(e) => { const v = Number(e.target.value); updateLayer(l.id, { start: v, end: Math.max(v + 0.2, l.end) }); }}
                        className="glint-range flex-1 min-w-0" />
                      <span className="font-body text-[12px] tabular-nums w-8 text-right" style={{ color: "var(--text-muted)" }}>{l.start.toFixed(1)}s</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-body text-[12px] w-7 flex-shrink-0" style={{ color: "var(--text-muted)" }}>Out</span>
                      <input type="range" min="0.2" max={Math.max(0.2, projectSeconds)} step="0.1" value={Math.max(l.end, l.start + 0.2)} aria-label="Layer end time"
                        onChange={(e) => { const v = Number(e.target.value); updateLayer(l.id, { end: v, start: Math.min(l.start, v - 0.2) }); }}
                        className="glint-range flex-1 min-w-0" />
                      <span className="font-body text-[12px] tabular-nums w-8 text-right" style={{ color: "var(--text-muted)" }}>{l.end.toFixed(1)}s</span>
                    </div>
                    {selectedLayerId === l.id && (
                      <>
                        <div className="flex items-center gap-2 pt-1">
                          <span className="font-body text-[12px] w-7 flex-shrink-0" style={{ color: "var(--text-muted)" }}>Size</span>
                          <input type="range" min="24" max="900" step="2" value={l.size} aria-label="Layer size"
                            onChange={(e) => updateLayer(l.id, { size: Number(e.target.value) })}
                            className="glint-range flex-1 min-w-0" />
                          <span className="font-body text-[12px] tabular-nums w-8 text-right" style={{ color: "var(--text-muted)" }}>{l.size}</span>
                        </div>
                        <div className="flex items-center gap-1.5 pt-1 overflow-x-auto no-scrollbar">
                          {TEXT_FONTS.map((f) => (
                            <button
                              key={f.id}
                              onClick={() => updateLayer(l.id, { font: f.id })}
                              aria-pressed={l.font === f.id}
                              aria-label={`Font ${f.label}`}
                              className={`chip flex-shrink-0 !text-[12px] ${l.font === f.id ? "chip--solid" : ""}`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            {editorTool === "audio" && (
              <div className="pt-1">
                <input ref={audioFileRef} type="file" accept="audio/*" multiple onChange={handleAudioPick} className="hidden" />
                <div className="flex gap-2">
                  <button onClick={() => audioFileRef.current?.click()} disabled={busy} className="chip flex-1 !text-[12px]"><AudioLines size={13} /> Music file</button>
                  <button
                    onClick={voiceState === "recording" ? stopVoiceover : startVoiceover}
                    disabled={busy || (voiceState === "idle" && audioTracks.length >= 3)}
                    className="chip flex-1 !text-[12px]"
                    style={voiceState === "recording" ? { color: "var(--danger)", borderColor: "var(--danger)" } : undefined}
                  >
                    <span className="w-2 h-2 rounded-full" style={{ background: voiceState === "recording" ? "var(--danger)" : "var(--glint-1)" }} />
                    {voiceState === "recording" ? `Stop · ${voiceSeconds.toFixed(1)}s` : "Voiceover"}
                  </button>
                </div>
                {audioTracks.map((track) => (
                  <div key={track.id} className="py-2 border-t" style={{ borderColor: "var(--hairline)" }}>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="chip !py-0.5 !px-2 !text-[12px]">{track.kind === "voice" ? "Voice" : "Music"}</span>
                      <span className="flex-1 min-w-0 truncate font-body text-[12px]" style={{ color: "var(--text-primary)" }}>{track.name}</span>
                      <button onClick={() => { setAudioTracks((list) => list.filter((t) => t.id !== track.id)); URL.revokeObjectURL(track.url); }} aria-label={`Remove ${track.name}`} className="press p-1"><X size={13} style={{ color: "var(--text-muted)" }} /></button>
                    </div>
                    <audio controls src={track.url} preload="metadata" className="w-full mb-1.5" style={{ height: 30 }} />
                    <div className="flex items-center gap-2">
                      <span className="font-body text-[12px] w-9 flex-shrink-0" style={{ color: "var(--text-muted)" }}>Cut in</span>
                      <input type="range" min="0" max={Math.max(0.1, track.duration - 0.1)} step="0.1" value={track.sourceStart} disabled={busy} aria-label={`Start point in ${track.name}`}
                        onChange={(e) => setAudioTracks((list) => list.map((t) => (t.id === track.id ? { ...t, sourceStart: Number(e.target.value) } : t)))}
                        className="glint-range flex-1 min-w-0" />
                      <span className="font-body text-[12px] w-9 flex-shrink-0" style={{ color: "var(--text-muted)" }}>At</span>
                      <input type="range" min="0" max={Math.max(0.1, projectSeconds)} step="0.1" value={Math.min(track.timelineStart, projectSeconds)} disabled={busy} aria-label={`Timeline start for ${track.name}`}
                        onChange={(e) => setAudioTracks((list) => list.map((t) => (t.id === track.id ? { ...t, timelineStart: Number(e.target.value) } : t)))}
                        className="glint-range flex-1 min-w-0" />
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="font-body text-[12px] w-9 flex-shrink-0" style={{ color: "var(--text-muted)" }}>Volume</span>
                      <input type="range" min="0" max="2" step="0.1" value={track.gain} disabled={busy} aria-label={`Volume for ${track.name}`}
                        onChange={(e) => setAudioTracks((list) => list.map((t) => (t.id === track.id ? { ...t, gain: Number(e.target.value) } : t)))}
                        className="glint-range flex-1 min-w-0" />
                      <button
                        onClick={() => setAudioTracks((list) => list.map((t) => (t.id === track.id ? { ...t, duck: !t.duck } : t)))}
                        aria-pressed={track.duck}
                        aria-label={`Lower original sound under ${track.name}`}
                        className="chip !py-1 !px-2 !text-[12px] flex-shrink-0"
                        style={track.duck ? { color: "var(--glint-1)", borderColor: "var(--glint-1)" } : undefined}
                      >
                        Duck original
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {overCap && (
              <p className="font-body text-[12px] mt-2" style={{ color: "var(--danger)" }}>
                At {speed}× this comes out {outputSeconds.toFixed(0)}s — the limit is {MAX_VIDEO_SECONDS}s.
              </p>
            )}
          </div>
        )}

        {notice && <p className="font-body text-xs mt-3" style={{ color: "var(--text-muted)" }}>{notice}</p>}
        {error && <p className="font-body text-xs mt-3" style={{ color: "var(--danger)" }}>{error}</p>}
      </div>

      {soundOpen && (
        <SoundPicker
          current={audioLabel}
          currentUser={currentUser}
          onClose={() => setSoundOpen(false)}
          onSelect={(label) => {
            setAudioLabel(label);
            setSoundOpen(false);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Profile — the user's own uploads, plus what they've bookmarked from Pulse
// ---------------------------------------------------------------------------

// --- Theme "vibe" for visited profiles --------------------------------------
// The colour derivation from the app shell, shared so a profile owner's theme
// travels with their profile: visitors see the owner's colours, fonts, frame
// and banner. Falls back to the default palette when the owner never picked
// one, and only touches fonts when the owner chose a pair.
const DEFAULT_GLINT1 = "#C2F277";
const DEFAULT_GLINT2 = "#3FAE88";

function profileThemeVars(glint1, glint2, fontDisplay, fontBody) {
  const vars = {
    ["--glint-1"]: glint1 || DEFAULT_GLINT1,
    ["--glint-2"]: glint2 || DEFAULT_GLINT2,
    ["--gradient"]: "linear-gradient(135deg, var(--glint-1), var(--glint-2))",
    // Derived accent tints — color-mix resolves against THIS element's
    // --glint-1/--glint-2, so the canvas/surfaces/hairlines re-tint with the
    // owner's palette while staying dark enough to keep text legible.
    ["--accent-faint"]: "color-mix(in srgb, var(--glint-1) 7%, transparent)",
    ["--accent-soft"]: "color-mix(in srgb, var(--glint-1) 16%, transparent)",
    ["--accent-strong"]: "color-mix(in srgb, var(--glint-1) 22%, transparent)",
    ["--accent-glow"]: "color-mix(in srgb, var(--glint-1) 42%, transparent)",
    ["--void"]: "color-mix(in srgb, var(--glint-2) 9%, #0A0C0B)",
    ["--surface"]: "color-mix(in srgb, var(--glint-2) 16%, #101410)",
    ["--surface-2"]: "color-mix(in srgb, var(--glint-2) 20%, #161c16)",
    ["--surface-3"]: "color-mix(in srgb, var(--glint-2) 25%, #1d241d)",
    ["--hairline"]: "color-mix(in srgb, var(--glint-2) 16%, transparent)",
    ["--hairline-strong"]: "color-mix(in srgb, var(--glint-2) 28%, transparent)",
    ["--ring-muted"]: "color-mix(in srgb, var(--glint-2) 45%, transparent)",
    ["--nav-bg"]: "linear-gradient(180deg, color-mix(in srgb, var(--glint-2) 20%, rgba(8,10,9,0.7)), color-mix(in srgb, var(--glint-2) 24%, rgba(8,10,9,0.94)))",
  };
  if (fontDisplay) vars["--font-display"] = fontDisplay;
  if (fontBody) vars["--font-body"] = fontBody;
  return vars;
}

// --- Profile anthem ---------------------------------------------------------
// A MySpace-style profile song with a 2026 spine: the track is chosen by
// pasting a Spotify link. Playback is Sprkl's own glass player on the
// 30-second preview MP3 the server snapshotted from Spotify's public embed
// page at save time — no iframe, no third-party layout. The full track is a
// link out to Spotify (the caption says exactly that).

// The anthem card on a profile. `anthem` is { trackId, title, artist, artwork, preview }
// or null. Tapping play starts our <audio> on the preview; the disc spins
// while audio actually plays.
function AnthemCard({ anthem }) {
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(30);
  const audioRef = useRef(null);

  // Tapping play opens the card AND starts audio — one tap, sound.
  useEffect(() => {
    if (open && anthem.preview) {
      audioRef.current?.play().catch(() => {});
    }
  }, [open, anthem.preview]);

  // Stop + unwind when the card collapses.
  const close = () => {
    setOpen(false);
    setPlaying(false);
    setElapsed(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  };

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      a.pause();
    } else {
      a.play().catch(() => setPlaying(false));
    }
  };

  const seek = (t) => {
    const a = audioRef.current;
    if (!a) return;
    a.currentTime = t;
    setElapsed(t);
  };

  if (!anthem?.trackId) return null;

  return (
    <div className="anthem-card w-full text-left mt-4">
      <div className="flex items-center gap-3">
        <div className={`anthem-disc ${playing ? "is-playing" : ""}`} aria-hidden="true">
          {anthem.artwork ? (
            <img src={anthem.artwork} alt="" referrerPolicy="no-referrer" />
          ) : (
            <Music2 size={20} style={{ color: "var(--text-muted)" }} />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <p className="anthem-label">Anthem</p>
          <p className="font-display text-[13px] font-bold truncate" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>{anthem.title}</p>
          {anthem.artist && (
            <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{anthem.artist}</p>
          )}
        </div>
        {!open ? (
          <button
            onClick={() => { setOpen(true); }}
            aria-label={`Play anthem: ${anthem.title}`}
            className="w-11 h-11 rounded-full flex-shrink-0 flex items-center justify-center"
            style={{ background: "var(--accent-faint)" }}
          >
            <Music2 size={18} style={{ color: "var(--glint-1)" }} />
          </button>
        ) : (
          <button
            onClick={close}
            aria-label="Close anthem player"
            className="w-9 h-9 rounded-full flex-shrink-0 flex items-center justify-center"
            style={{ background: "rgba(255,255,255,0.06)" }}
          >
            <X size={15} style={{ color: "var(--text-primary)" }} />
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3">
          {anthem.preview ? (
            <>
              <audio
                key={anthem.trackId}
                ref={audioRef}
                src={anthem.preview}
                preload="metadata"
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => { setPlaying(false); setElapsed(0); }}
                onTimeUpdate={(e) => setElapsed(e.target.currentTime)}
                onLoadedMetadata={(e) => setDuration(e.target.duration || 30)}
                className="hidden"
              />
              <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl" style={{ background: "var(--void)" }}>
                <button
                  onClick={toggle}
                  aria-label={playing ? `Pause ${anthem.title}` : `Play ${anthem.title}`}
                  className="w-11 h-11 rounded-full flex-shrink-0 flex items-center justify-center"
                  style={{ background: "var(--accent-faint)" }}
                >
                  {playing ? <Pause size={17} style={{ color: "var(--glint-1)" }} /> : <Play size={17} style={{ color: "var(--glint-1)", marginLeft: 2 }} />}
                </button>
                <input
                  type="range"
                  min="0"
                  max={duration}
                  step="0.1"
                  value={elapsed}
                  onChange={(e) => seek(Number(e.target.value))}
                  aria-label={`Seek through the ${anthem.title} preview`}
                  className="flex-1 min-w-0"
                  style={{ accentColor: "var(--glint-1)", height: 32 }}
                />
                <span className="font-body text-[12px] tabular-nums flex-shrink-0" style={{ color: "var(--text-muted)" }}>
                  {Math.round(elapsed)}s
                </span>
              </div>
            </>
          ) : (
            <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
              No preview available for this track — hear it on Spotify.
            </p>
          )}
          <a
            href={`https://open.spotify.com/track/${anthem.trackId}`}
            target="_blank"
            rel="noreferrer"
            className="font-body text-[12px] underline inline-flex items-center gap-1 mt-2"
            style={{ color: "var(--text-muted)" }}
          >
            Open in Spotify
          </a>
          <p className="font-body text-[12px] mt-1" style={{ color: "var(--text-muted)" }}>
            30-second preview · full track on Spotify
          </p>
        </div>
      )}
    </div>
  );
}

// Banner editor — opened from the pencil button in the banner's corner (the
// controls used to sit at the bottom of the appearance sheet where they were
// easy to miss). It shows the full image as a mini-map with a dashed window
// over the part that survives the crop on the real banner; everything outside
// the lines is dimmed — the same visual language as cover-photo editors. The
// window's position follows the crop sliders and its size follows zoom, all
// applied live to the profile behind the sheet.
// Profile-photo editor — opened from the pencil on your avatar, mirroring the
// banner editor's pattern. Upload (JPEG/PNG/GIF/WebP, 5MB) or remove; the photo
// shows up everywhere your avatar renders (profiles, lists, compose sheet).
function AvatarEditor({ currentUser, onClose, uploadAvatar, clearAvatar }) {
  const src = avatarSrc(currentUser.avatarUrl);
  const gradient = gradientFor(currentUser.id);
  const BOX = 260;
  const [cropSrc, setCropSrc] = useState(null);
  const [dims, setDims] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const dragRef = useRef(null);
  const imgRef = useRef(null);
  const cropUrlRef = useRef(null);

  const revokeCrop = () => {
    if (cropUrlRef.current) {
      URL.revokeObjectURL(cropUrlRef.current);
      cropUrlRef.current = null;
    }
  };
  useEffect(() => () => revokeCrop(), []);

  const baseScale = dims ? Math.max(BOX / dims.nw, BOX / dims.nh) : 1;
  const baseW = dims ? dims.nw * baseScale : BOX;
  const baseH = dims ? dims.nh * baseScale : BOX;
  const maxX = Math.max(0, (baseW * zoom - BOX) / 2);
  const maxY = Math.max(0, (baseH * zoom - BOX) / 2);
  const clamp = (v, max) => Math.max(-max, Math.min(max, v));
  const ox = clamp(offset.x, maxX);
  const oy = clamp(offset.y, maxY);

  const onPick = (file) => {
    if (!file) return;
    setError(null);
    revokeCrop();
    const url = URL.createObjectURL(file);
    cropUrlRef.current = url;
    const img = new Image();
    img.onload = () => {
      setCropSrc(url);
      setDims({ nw: img.naturalWidth, nh: img.naturalHeight });
      setZoom(1);
      setOffset({ x: 0, y: 0 });
    };
    img.onerror = () => {
      revokeCrop();
      setError("That image couldn’t be read. Try a JPEG, PNG, GIF or WebP.");
    };
    img.src = url;
  };

  const onPointerDown = (e) => {
    dragRef.current = { x: e.clientX, y: e.clientY, ox, oy };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    setOffset({
      x: clamp(d.ox + (e.clientX - d.x), maxX),
      y: clamp(d.oy + (e.clientY - d.y), maxY),
    });
  };
  const onPointerUp = () => { dragRef.current = null; };

  const changeZoom = (next) => {
    const v = Math.max(1, Math.min(3, next));
    setZoom(v);
    const nx = Math.max(0, (baseW * v - BOX) / 2);
    const ny = Math.max(0, (baseH * v - BOX) / 2);
    setOffset((o) => ({ x: clamp(o.x, nx), y: clamp(o.y, ny) }));
  };

  const saveCrop = async () => {
    if (!dims || !cropSrc || busy) return;
    setBusy(true);
    setError(null);
    try {
      const img = imgRef.current;
      if (!img) throw new Error("The crop preview isn’t ready");
      const k = baseScale * zoom;
      const imgX = (BOX - dims.nw * k) / 2 + ox;
      const imgY = (BOX - dims.nh * k) / 2 + oy;
      const sx = (0 - imgX) / k;
      const sy = (0 - imgY) / k;
      const sw = BOX / k;
      const sh = BOX / k;
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#0A0A0A";
      ctx.fillRect(0, 0, 512, 512);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 512, 512);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error("Couldn’t crop that image");
      const file = new File([blob], "avatar.jpg", { type: "image/jpeg" });
      await uploadAvatar(file);
      revokeCrop();
      onClose();
    } catch (err) {
      setError(err.message || "Couldn’t save that crop");
    } finally {
      setBusy(false);
    }
  };

  const cancelCrop = () => {
    revokeCrop();
    setCropSrc(null);
    setDims(null);
    setError(null);
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end" style={{ background: "rgba(8, 11, 10, 0.62)" }} onClick={onClose}>
      <div
        className="relative rounded-t-3xl px-5 pt-3 pb-6 sheet-in"
        style={{ background: "var(--surface)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full mx-auto mb-4 flex-shrink-0" style={{ background: "rgba(255,255,255,0.15)" }} />
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)" }}>
            {cropSrc ? "Crop profile photo" : "Profile photo"}
          </h2>
          <button onClick={cropSrc ? cancelCrop : onClose} aria-label={cropSrc ? "Cancel crop" : "Close profile photo editor"} className="icon-button"><X size={18} style={{ color: "var(--text-primary)" }} /></button>
        </div>

        {cropSrc && dims ? (
          <div className="flex flex-col items-center">
            <div
              role="application"
              aria-label="Drag to reposition, use the slider to zoom"
              className="relative overflow-hidden rounded-2xl mx-auto"
              style={{ width: BOX, height: BOX, background: "#0A0A0A", touchAction: "none", cursor: "grab" }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            >
              <img
                ref={imgRef}
                src={cropSrc}
                alt=""
                draggable={false}
                className="absolute left-1/2 top-1/2 max-w-none select-none"
                style={{
                  width: baseW,
                  height: baseH,
                  transform: `translate(-50%, -50%) translate(${ox}px, ${oy}px) scale(${zoom})`,
                  transformOrigin: "center center",
                  pointerEvents: "none",
                }}
              />
              <div className="absolute inset-0 pointer-events-none" style={{ boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.18)", borderRadius: 16 }} />
            </div>
            <p className="font-body text-[12px] mt-3 text-center" style={{ color: "var(--text-muted)" }}>
              Drag to reposition · pinch or use the slider to zoom
            </p>
            <input
              type="range"
              min="1"
              max="3"
              step="0.01"
              value={zoom}
              onChange={(e) => changeZoom(Number(e.target.value))}
              aria-label="Crop zoom"
              className="w-full mt-2"
              style={{ accentColor: "var(--glint-1)", height: 32 }}
            />
            {error && <p className="font-body text-[12px] mt-2" style={{ color: "var(--danger)" }}>{error}</p>}
            <div className="flex items-center gap-2 mt-3 w-full">
              <button onClick={cancelCrop} disabled={busy} className="chip flex-1 h-11">Cancel</button>
              <button onClick={saveCrop} disabled={busy} className="chip chip--solid flex-1 h-11" style={{ opacity: busy ? 0.5 : 1 }}>
                {busy ? "Saving…" : "Save crop"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center">
              <AvatarFrame frame={currentUser.frame} style={{ "--avatar-core": `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})` }}>
                <div className="w-24 h-24 rounded-full overflow-hidden flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})` }}>
                  {src ? <img src={src} alt="Your current profile photo" className="w-full h-full object-cover" /> : <User size={34} color="var(--void)" />}
                </div>
              </AvatarFrame>
              <p className="font-body text-[12px] mt-3 text-center" style={{ color: "var(--text-muted)" }}>
                Square crops work best · JPEG, PNG, GIF or WebP · up to 5MB
              </p>
            </div>
            {error && <p className="font-body text-[12px] mt-2 text-center" style={{ color: "var(--danger)" }}>{error}</p>}
            <div className="flex items-center gap-2 mt-4">
              <label className="chip chip--solid flex-1">
                <Camera size={14} />
                {src ? "Replace photo" : "Upload photo"}
                <input
                  type="file"
                  accept="image/gif,image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); }}
                />
              </label>
              {src && <button onClick={clearAvatar} className="chip">Remove</button>}
              <button onClick={onClose} className="chip">Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function BannerEditor({ currentUser, applyProfileStyle, uploadBanner, clearBanner, onClose }) {
  const bannerUrl = currentUser.bannerUrl;
  const isUpload = !!bannerUrl;
  const boxRef = useRef(null);
  const [dims, setDims] = useState(null);
  const [boxSize, setBoxSize] = useState({ w: 350, h: 226 });

  useEffect(() => {
    if (!bannerUrl) return undefined;
    let cancelled = false;
    const img = new Image();
    img.onload = () => { if (!cancelled) setDims({ nw: img.naturalWidth, nh: img.naturalHeight }); };
    img.src = api.mediaUrl(bannerUrl);
    return () => { cancelled = true; };
  }, [bannerUrl]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) setBoxSize({ w: r.width, h: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const z = (currentUser.bannerZoom ?? 100) / 100;
  const fx = (currentUser.bannerFocusX ?? 50) / 100;
  const fy = (currentUser.bannerFocus ?? 50) / 100;

  // The banner is 390x252; under "cover" the visible window is a fraction of
  // the image, positioned by the focus values. Clamped to 1 when zoomed out
  // (the whole image fits, banding instead).
  let guide = null;
  if (dims) {
    const s = Math.max(boxSize.w / dims.nw, boxSize.h / dims.nh);
    const visW = Math.min(1, boxSize.w / (dims.nw * s * z));
    const visH = Math.min(1, boxSize.h / (dims.nh * s * z));
    const ba = boxSize.w / boxSize.h;
    const aw = dims.nw / dims.nh;
    let wfrac = 1, hfrac = 1;
    if (aw > ba) hfrac = ba / aw;
    else wfrac = aw / ba;
    const x0 = (1 - wfrac) / 2, y0 = (1 - hfrac) / 2;
    guide = {
      left: (x0 + (1 - visW) * fx * wfrac) * 100,
      top: (y0 + (1 - visH) * fy * hfrac) * 100,
      width: visW * wfrac * 100,
      height: visH * hfrac * 100,
      roomX: visW < 0.999,
      roomY: visH < 0.999,
    };
  }

  const cropSlider = (axis) => (
    <div key={axis} className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl mb-3" style={{ background: "var(--void)" }}>
      <span className="font-body text-[12px] flex-shrink-0" style={{ color: "var(--text-primary)" }}>Crop position</span>
      <input
        type="range"
        min="0"
        max="100"
        step="1"
        value={axis === "x" ? (currentUser.bannerFocusX ?? 50) : (currentUser.bannerFocus ?? 50)}
        onChange={(e) => applyProfileStyle(axis === "x" ? { bannerFocusX: Number(e.target.value) } : { bannerFocus: Number(e.target.value) })}
        aria-label={`Banner crop position, ${axis === "x" ? "left to right" : "top to bottom"}`}
        className="flex-1 min-w-0"
        style={{ accentColor: "var(--glint-1)", height: 32 }}
      />
      <span className="font-body text-[12px] flex-shrink-0" style={{ color: "var(--text-muted)" }}>
        {axis === "x" ? "left–right" : "top–bottom"}
      </span>
    </div>
  );

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end" style={{ background: "rgba(8, 11, 10, 0.62)" }} onClick={onClose}>
      <div
        className="relative rounded-t-3xl px-5 pt-3 pb-6 sheet-in max-h-[88%] overflow-y-scroll"
        style={{ background: "var(--surface)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full mx-auto mb-4 flex-shrink-0" style={{ background: "rgba(255,255,255,0.15)" }} />
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-base font-bold" style={{ color: "var(--text-primary)" }}>Edit banner</h2>
          <button onClick={onClose} aria-label="Close banner editor" className="icon-button"><X size={18} style={{ color: "var(--text-primary)" }} /></button>
        </div>

        <div ref={boxRef} className="relative w-full overflow-hidden rounded-2xl mb-3" style={{ aspectRatio: "390 / 252", background: "var(--void)" }}>
          {isUpload ? (
            <>
              <img src={api.mediaUrl(bannerUrl)} className="absolute inset-0 w-full h-full" style={{ objectFit: "contain" }} alt="" aria-hidden="true" />
              {guide && (
                <div
                  className="absolute"
                  style={{
                    left: `${guide.left}%`,
                    top: `${guide.top}%`,
                    width: `${guide.width}%`,
                    height: `${guide.height}%`,
                    border: "2px dashed var(--glint-1)",
                    borderRadius: 10,
                    boxShadow: "0 0 0 9999px rgba(8, 11, 10, 0.62)",
                  }}
                />
              )}
            </>
          ) : (
            <div className={`profile-banner profile-banner--${currentUser.banner || "none"}`} style={{ position: "absolute", inset: 0, height: "auto" }} aria-hidden="true" />
          )}
        </div>
        <p className="font-body text-[12px] mb-4" style={{ color: "var(--text-muted)" }}>
          {isUpload
            ? "Everything outside the dashed lines gets cropped off your profile — the profile banner behind this sheet updates as you move things."
            : "Solid colour banners always fill — no cropping needed. Upload your own art to crop and zoom it."}
        </p>

        {isUpload && guide && guide.roomX && cropSlider("x")}
        {isUpload && guide && guide.roomY && cropSlider("y")}

        {isUpload && (
          <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl mb-4" style={{ background: "var(--void)" }}>
            <span className="font-body text-[12px] flex-shrink-0" style={{ color: "var(--text-primary)" }}>Zoom</span>
            <input
              type="range"
              min="50"
              max="200"
              step="5"
              value={currentUser.bannerZoom ?? 100}
              onChange={(e) => applyProfileStyle({ bannerZoom: Number(e.target.value) })}
              aria-label="Banner zoom — shrink to show more of the image, grow to fill"
              className="flex-1 min-w-0"
              style={{ accentColor: "var(--glint-1)", height: 32 }}
            />
            <span className="font-body text-[12px] flex-shrink-0 tabular-nums" style={{ color: "var(--text-muted)" }}>{currentUser.bannerZoom ?? 100}%</span>
          </div>
        )}

        <div className="flex items-center gap-2">
          <label className="chip chip--solid">
            <ImageIcon size={14} />
            {bannerUrl ? "Replace image" : "Upload image"}
            <input
              type="file"
              accept="image/gif,image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadBanner(f); }}
            />
          </label>
          {bannerUrl && <button onClick={clearBanner} className="chip">Remove</button>}
          <button onClick={onClose} className="chip ml-auto">Done</button>
        </div>
      </div>
    </div>
  );
}

// A user-made stamp design sent to the owner for review. The image is uploaded
// as a real media key; only approved designs can be assigned to profiles.
function StampSubmitSheet({ onClose, onSubmitted }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    if (!file || !name.trim() || !code.trim()) return;
    setBusy(true); setError(null);
    try {
      const { imageKey } = await api.uploadStampDesign(file);
      await api.submitStampDesign({ name: name.trim(), code: code.trim(), imageKey });
      onSubmitted?.();
      onClose();
    } catch (err) {
      setError(err.message || "Couldn't send that design");
    } finally { setBusy(false); }
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end" style={{ background: "rgba(8,11,10,0.62)" }} onClick={onClose}>
      <div className="relative rounded-t-3xl px-5 pt-3 pb-6 sheet-in" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
        <div className="w-10 h-1 rounded-full mx-auto mb-4" style={{ background: "rgba(255,255,255,0.15)" }} />
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)" }}>Submit a stamp design</h2>
          <button onClick={onClose} aria-label="Close" className="icon-button"><X size={18} style={{ color: "var(--text-primary)" }} /></button>
        </div>
        <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
          Make a square PNG postcard stamp and send it in. The owner reviews submissions before they go live.
        </p>
        <div className="flex flex-col gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Design name" aria-label="Design name" className="w-full rounded-full px-3 py-2 font-body text-[13px] outline-none" style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
          <input value={code} onChange={(e) => setCode(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""))} placeholder="code (e.g. night-market)" aria-label="Design code" className="w-full rounded-full px-3 py-2 font-body text-[13px] outline-none" style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
          <label className="chip w-full justify-start cursor-pointer">
            <ImageIcon size={14} /> {file ? file.name : "Choose PNG artwork"}
            <input type="file" accept="image/png" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>
          {error && <p className="font-body text-[12px]" style={{ color: "var(--danger)" }}>{error}</p>}
          <button onClick={submit} disabled={busy || !file || !name.trim() || !code.trim()} className="chip chip--solid w-full" style={{ opacity: busy || !file || !name.trim() || !code.trim() ? 0.5 : 1 }}>
            {busy ? "Sending…" : "Send for review"}
          </button>
        </div>
      </div>
    </div>
  );
}

// The passport postcard that sits just to the right of the avatar. On your own
// profile it opens your passport; on a stamp-stop profile it collects the stamp
// (one per profile, enforced server-side by a unique constraint).
function StampWidget({ profile, isOwn, passport, stampDesigns, onCollect, onOpenPassport }) {
  const [busy, setBusy] = useState(false);
  const offering = !!profile?.stampCode;
  if (!isOwn && !offering) return null;
  const collected = passport.some((s) => s.targetId === profile?.id);
  const design = (stampDesigns || []).find((d) => d.code === profile?.stampCode);
  const image = design?.imageUrl || "/stamps.png";
  const handle = async () => {
    if (busy) return;
    setBusy(true);
    try { await onCollect?.(profile.id); } finally { setBusy(false); }
  };
  return (
    <button
      onClick={isOwn ? onOpenPassport : handle}
      disabled={busy || (!isOwn && collected)}
      aria-label={isOwn ? `Open passport, ${passport.length} stamps` : collected ? "Stamp already collected" : "Collect passport stamp"}
      className="absolute left-full top-1/2 -translate-y-1/2 ml-4 z-10 flex flex-col items-center gap-1 press"
      style={{ width: 84, opacity: busy ? 0.6 : 1 }}
    >
      <img
        src={isOwn ? "/passport-closed.png" : image}
        alt=""
        className="w-[72px] h-[72px]"
        style={{
          objectFit: isOwn ? "contain" : "cover",
          borderRadius: isOwn ? 0 : 12,
          border: !isOwn && collected ? "1.5px solid var(--glint-1)" : "none",
          filter: "drop-shadow(0 4px 10px rgba(0,0,0,0.55))",
        }}
      />
      <span className="font-body text-[12px] font-semibold text-center leading-tight" style={{ color: isOwn ? "var(--glint-1)" : collected ? "var(--glint-1)" : "var(--text-muted)" }}>
        {isOwn ? (passport.length === 0 ? "tap me!" : `${passport.length} stamp${passport.length === 1 ? "" : "s"}`) : collected ? "Collected" : "Collect"}
      </span>
    </button>
  );
}

function PassportSheet({ passport, stampDesigns, onClose }) {
  const [page, setPage] = useState(0);
  const [turning, setTurning] = useState(null); // 'next' | 'prev' | null
  const perPage = 6;
  const pages = Math.max(1, Math.ceil(passport.length / perPage));
  const visible = passport.slice(page * perPage, (page + 1) * perPage);
  const leftStamps = visible.slice(0, 3);
  const rightStamps = visible.slice(3, 6);

  const turn = (direction) => {
    if (turning) return;
    if (direction === "next" && page >= pages - 1) return;
    if (direction === "prev" && page <= 0) return;
    setTurning(direction);
    setTimeout(() => {
      setPage((p) => p + (direction === "next" ? 1 : -1));
      setTurning(null);
    }, 620);
  };

  const Stamp = ({ stamp, index, side }) => {
    const design = (stampDesigns || []).find((d) => d.code === stamp.code);
    const rotation = [-7, 5, -4, 8, -6, 4][(index + page * perPage) % 6];
    const col = index % 3;
    return (
      <div
        className="absolute flex flex-col items-center"
        style={{
          left: `${26 + col * 20}%`,
          top: `${32 + Math.floor(index / 3) * 20}%`,
          width: "19%",
          transform: `rotate(${rotation}deg)`,
        }}
        title={`@${stamp.target?.username ?? "unknown"} · ${new Date(stamp.collectedAt).toLocaleDateString()}`}
      >
        <img
          src={design?.imageUrl || "/stamps.png"}
          alt=""
          className="passport-stamp-img w-full"
          style={{ mixBlendMode: "multiply", opacity: 0.9, animationDelay: `${index * 0.28}s` }}
        />
        <span
          className="mt-0.5 max-w-full truncate rounded-full px-1.5 font-body text-[10px] font-semibold"
          style={{ background: "rgba(8,11,10,0.72)", color: "#F5F7F4" }}
        >
          @{stamp.target?.username ?? "unknown"}
        </span>
      </div>
    );
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end" style={{ background: "rgba(8,11,10,0.72)" }} onClick={onClose}>
      <div className="relative rounded-t-3xl px-5 pt-3 pb-6 sheet-in max-h-[90%] overflow-y-scroll" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
        <div className="w-10 h-1 rounded-full mx-auto mb-4" style={{ background: "rgba(255,255,255,0.15)" }} />
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)" }}>Your passport</h2>
          <button onClick={onClose} aria-label="Close passport" className="icon-button"><X size={18} style={{ color: "var(--text-primary)" }} /></button>
        </div>
        <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>
          {passport.length === 0
            ? "No stamps yet — visit profiles with a postcard and tap it to collect one."
            : `${passport.length} stamp${passport.length === 1 ? "" : "s"} from profiles you’ve visited.`}
        </p>

        {/* Two halves of the artwork are separate 3D pages; the right one turns
            over the spine when you move to the next set of stamps. */}
        <div className="passport-spread relative w-full mx-auto mb-2 flex" style={{ maxWidth: 360, aspectRatio: "1 / 1" }}>
          <div className={`passport-page passport-page--left ${turning === "prev" ? "is-turning-prev" : ""}`}>
            {leftStamps.map((stamp, i) => <Stamp key={`${stamp.targetId}-${stamp.collectedAt}`} stamp={stamp} index={i} side="left" />)}
          </div>
          <div className={`passport-page passport-page--right ${turning === "next" ? "is-turning-next" : ""}`}>
            {rightStamps.map((stamp, i) => <Stamp key={`${stamp.targetId}-${stamp.collectedAt}`} stamp={stamp} index={i + 3} side="right" />)}
          </div>
        </div>

        {pages > 1 && (
          <div className="flex items-center justify-center gap-4 mb-3">
            <button onClick={() => turn("prev")} disabled={page === 0 || !!turning} aria-label="Previous passport page" className="chip !py-1.5 !px-3 !text-[12px]" style={{ opacity: page === 0 || turning ? 0.4 : 1 }}>← Previous</button>
            <span className="font-body text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>Page {page + 1} of {pages}</span>
            <button onClick={() => turn("next")} disabled={page >= pages - 1 || !!turning} aria-label="Next passport page" className="chip !py-1.5 !px-3 !text-[12px]" style={{ opacity: page >= pages - 1 || turning ? 0.4 : 1 }}>Next →</button>
          </div>
        )}

        {passport.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {passport.map((stamp) => (
              <div key={`row-${stamp.targetId}-${stamp.collectedAt}`} className="flex items-center gap-2 rounded-xl px-2.5 py-1.5" style={{ background: "var(--void)" }}>
                <img src={(stampDesigns || []).find((d) => d.code === stamp.code)?.imageUrl || "/stamps.png"} alt="" className="w-7 h-7 rounded object-cover" />
                <span className="flex-1 font-body text-[12px]" style={{ color: "var(--text-primary)" }}>@{stamp.target?.username ?? "unknown"}</span>
                <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{new Date(stamp.collectedAt).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// Tap-to-watch viewer for uploads/profile tiles. The real stored video plays
// with native controls; the feed's tap-through scroll behaviour is not needed.
// Direct video view — full-bleed 9:16 playback with the same shape as the
// app's feed item: right action rail, bottom-left caption, thin scrub line.
// Every control calls a real API action from the parent; nothing is mocked.
function VideoViewer({ pulse, onClose, liked, bookmarked, onToggleLike, onToggleBookmark, onOpenComments, onOpenShare, onOpenProfile, onOpenAudio, onOpenAudioLibrary, currentUser }) {
  const isPhoto = pulse?.mediaType === "PHOTO" && (pulse?.photoUrls?.length ?? 0) > 0;
  const src = pulse?.videoUrl || api.mediaUrl(pulse?.videoKey);
  const videoRef = useRef(null);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [burst, setBurst] = useState(false);
  const lastTapRef = useRef(0);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = true;
    v.play().catch(() => {});
  }, [src]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  };

  const handleTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      if (!liked) onToggleLike?.(pulse.id);
      setBurst(true);
      setTimeout(() => setBurst(false), 550);
    } else togglePlay();
    lastTapRef.current = now;
  };

  const seek = (e) => {
    const v = videoRef.current;
    if (!v?.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    v.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * v.duration;
  };

  return (
    <div className="video-viewer absolute inset-0 z-50" style={{ background: "#000" }} onContextMenu={(e) => e.preventDefault()}>
      {isPhoto ? (
        <div className="absolute inset-0" onClick={handleTap}>
          <PhotoCarousel photos={pulse.photoUrls} alt={pulse.caption || "Photo post"} className="absolute inset-0" />
        </div>
      ) : src ? (
        <video
          ref={videoRef}
          src={src}
          poster={pulse?.thumbnailUrl || undefined}
          autoPlay
          loop
          playsInline
          muted={muted}
          onClick={handleTap}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            setProgress(v.duration ? v.currentTime / v.duration : 0);
          }}
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2" style={{ color: "var(--text-muted)" }}>
          <Video size={30} />
          <p className="font-body text-[12px]">This post has no stored video.</p>
        </div>
      )}

      {/* legibility wash, same gradient as the feed */}
      <div className="absolute inset-0 pointer-events-none" style={{ background: "linear-gradient(0deg, var(--overlay-bottom) 0%, var(--overlay-top) 38%, var(--overlay-mid) 100%)" }} />

      {burst && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <Heart size={90} fill="var(--glint-1)" color="var(--glint-1)" style={{ animation: "burst 0.55s ease-out forwards" }} />
        </div>
      )}

      {/* top bar: back, author, sound toggle */}
      <div className="absolute top-0 inset-x-0 z-10 flex items-center gap-3 px-3 pb-3" style={{ paddingTop: "calc(env(safe-area-inset-top) + 14px)", background: "linear-gradient(180deg,rgba(0,0,0,0.65),transparent)" }}>
        <button onClick={onClose} aria-label="Close video" className="icon-button"><ArrowLeft size={20} style={{ color: "#fff" }} /></button>
        <p className="font-body text-[13px] font-semibold truncate" style={{ color: "#fff" }}>{pulse?.user || "Pulse"}</p>
        {isPhoto ? (
          <span className="ml-auto font-body text-[12px] px-2 py-1 rounded-full" style={{ color: "rgba(255,255,255,0.8)", background: "rgba(255,255,255,0.12)" }}>
            {pulse.photoUrls.length > 1 ? `${pulse.photoUrls.length} photos` : "photo"}
          </span>
        ) : (
          <button onClick={() => setMuted((m) => !m)} aria-label={muted ? "Unmute video" : "Mute video"} className="ml-auto icon-button">
            {muted ? <VolumeX size={18} style={{ color: "#fff" }} /> : <Volume2 size={18} style={{ color: "#fff" }} />}
          </button>
        )}
      </div>

      {/* right action rail — real like/comment/bookmark/share counts */}
      <div className="absolute right-3 z-10 pulse-rail" style={{ bottom: "calc(env(safe-area-inset-bottom) + 92px)" }}>
        <button onClick={() => onOpenProfile?.(pulse.userId)} aria-label={`View ${pulse?.user || "author"}'s profile`} className="pulse-author press">
          <span className="pulse-author__core" style={{ background: `linear-gradient(135deg, ${pulse?.gradient?.[0] || "#C2F277"}, ${pulse?.gradient?.[1] || "#3FAE88"})` }}>
            {avatarSrc(pulse?.avatarUrl) && <img src={avatarSrc(pulse?.avatarUrl)} alt="" className="w-full h-full object-cover" />}
          </span>
        </button>
        <button onClick={() => onToggleLike?.(pulse.id)} aria-label={liked ? "Unlike" : "Like"} aria-pressed={!!liked} className={`pulse-action press ${liked ? "is-active" : ""}`}>
          <span className="media-control"><Heart size={24} strokeWidth={2.2} fill={liked ? "currentColor" : "none"} /></span>
          {!currentUser?.hideEngagementCounts && <span className="pulse-action__count">{formatCount(pulse?.likes ?? 0)}</span>}
        </button>
        <button onClick={() => onOpenComments?.(pulse.id)} aria-label="Comments" className="pulse-action press">
          <span className="media-control"><MessageCircle size={23} strokeWidth={2.2} /></span>
          {!currentUser?.hideEngagementCounts && <span className="pulse-action__count">{formatCount(pulse?.comments ?? 0)}</span>}
        </button>
        <button onClick={() => onToggleBookmark?.(pulse.id)} aria-label={bookmarked ? "Remove bookmark" : "Bookmark"} aria-pressed={!!bookmarked} className={`pulse-action press ${bookmarked ? "is-active" : ""}`}>
          <span className="media-control"><Bookmark size={22} strokeWidth={2.2} fill={bookmarked ? "currentColor" : "none"} /></span>
        </button>
        <button onClick={() => onOpenShare?.(pulse.id)} aria-label="Share" className="pulse-action press">
          <span className="media-control"><Send size={21} strokeWidth={2.2} /></span>
          {!currentUser?.hideEngagementCounts && <span className="pulse-action__count">{formatCount(pulse?.shares ?? 0)}</span>}
        </button>
        <button
          type="button"
          onClick={() => {
            hapticTap();
            if (pulse?.audio) onOpenAudio?.(pulse.audio);
            else onOpenAudioLibrary?.();
          }}
          className="sound-orbit mt-1"
          aria-label={pulse?.audio ? `Open posts using ${pulse.audio}` : "Open the sound library"}
        >
          <Music2 size={16} style={{ color: "var(--text-primary)" }} />
        </button>
      </div>

      {/* caption block */}
      <div className="absolute left-4 right-[86px] z-10" style={{ bottom: "calc(env(safe-area-inset-bottom) + 42px)" }}>
        <button onClick={() => onOpenProfile?.(pulse.userId)} className="font-display text-[16px] font-bold mb-1.5 block text-left" style={{ color: "#fff" }}>
          {pulse?.user}{pulse?.verified && <VerifiedBadge size={13} />}
          {pulse?.postedAgo && <span className="font-body text-[12px] font-normal ml-2" style={{ color: "rgba(255,255,255,0.72)" }}>· {pulse.postedAgo}</span>}
        </button>
        {pulse?.caption && (
          <p className="font-body text-[14px] leading-[1.5] mb-2.5 text-pretty" style={{ color: "#fff" }}>{pulse.caption}</p>
        )}
        {isPhoto || !pulse?.audio ? (
          <div className="audio-chip">
            {isPhoto
              ? <ImageIcon size={12} style={{ color: "var(--glint-1)", flex: "none" }} />
              : <Music2 size={12} style={{ color: "var(--glint-1)", flex: "none" }} />}
            <span className="audio-chip__marquee">
              {isPhoto ? (pulse.photoUrls.length > 1 ? `${pulse.photoUrls.length} photos` : "photo post") : "original sound"}
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => { hapticTap(); onOpenAudio?.(pulse.audio); }}
            className="audio-chip"
            aria-label={`Open posts using ${pulse.audio}`}
          >
            <Music2 size={12} style={{ color: "var(--glint-1)", flex: "none" }} />
            <span className="audio-chip__marquee">{pulse.audio}</span>
          </button>
        )}
      </div>

      {/* thin scrub line, like the phone — videos only */}
      {!isPhoto && (
      <div
        role="slider"
        aria-label="Video progress"
        aria-valuenow={Math.round(progress * 100)}
        onClick={seek}
        className="absolute bottom-0 inset-x-0 z-20 h-1 cursor-pointer"
        style={{ background: "rgba(255,255,255,0.28)" }}
      >
        <div className="h-full" style={{ width: `${progress * 100}%`, background: "#fff" }} />
      </div>
      )}
    </div>
  );
}

// Post details — the step after the editor's Done button. The video is already
// baked; this page owns caption, hashtags, topics, cover frame and publishing.
function SoundPage({ audio, onClose, onOpenPulse, onUseSound }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setItems(null);
    setError(null);
    api.getSoundPulses(audio)
      .then((list) => {
        if (cancelled) return;
        setItems(list.map((p) => ({
          id: p.id,
          userId: p.user.id,
          user: `@${p.user.username}`,
          avatarUrl: p.user.avatarUrl,
          verified: !!p.user.verifiedAt,
          caption: p.caption ?? "",
          audio: p.audioLabel ?? audio,
          gradient: gradientFor(p.id),
          mediaType: p.mediaType ?? "VIDEO",
          photoUrls: (p.photoKeys ?? []).map((k) => api.mediaUrl(k)),
          videoUrl: p.mediaType === "PHOTO" ? null : api.mediaUrl(p.videoKey),
          thumbnailUrl: api.mediaUrl(p.thumbnailKey),
          likes: p.likesCount,
          comments: p.commentsCount,
          shares: p.sharesCount,
          reposts: p.repostsCount ?? 0,
          likedByMe: !!p.likedByMe,
          bookmarkedByMe: !!p.bookmarkedByMe,
          postedAgo: p.createdAt ? formatPostedAgo(p.createdAt) : "",
          createdAt: p.createdAt,
          hashtags: p.hashtags ?? [],
        })));
      })
      .catch((err) => { if (!cancelled) setError(err.message || "Couldn’t load this sound"); });
    return () => { cancelled = true; };
  }, [audio, reload]);

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-2 px-3 pt-3 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Back" className="icon-button"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <div className="min-w-0 flex-1">
          <p className="font-body text-[11px] uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>Sound</p>
          <p className="font-display text-[15px] font-bold truncate" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>{audio}</p>
        </div>
        <button
          onClick={() => onUseSound?.(audio)}
          className="chip chip--solid flex-shrink-0"
          aria-label="Use this sound"
        >
          <Plus size={13} /> Use
        </button>
      </div>

      {error ? (
        <div className="flex-1 flex flex-col items-center justify-center px-8 text-center gap-3">
          <AlertTriangle size={26} style={{ color: "var(--text-muted)" }} />
          <p className="font-body text-xs" style={{ color: "var(--text-muted)" }}>{error}</p>
          <button
            onClick={() => { setError(null); setReload((v) => v + 1); }}
            className="chip chip--solid"
          >
            Try again
          </button>
        </div>
      ) : items === null ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 size={22} className="animate-spin" style={{ color: "var(--text-muted)" }} />
        </div>
      ) : (
        <div className="flex-1 overflow-y-scroll no-scrollbar">
          <div className="flex items-center gap-3 px-4 py-4 border-b" style={{ borderColor: "var(--hairline)" }}>
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
              <Music2 size={22} color="var(--void)" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-body text-[12px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>{audio}</p>
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
                {items.length} pulse{items.length === 1 ? "" : "s"} using this sound
              </p>
            </div>
          </div>

          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-8 py-16 text-center gap-3">
              <Music2 size={28} style={{ color: "var(--text-muted)" }} />
              <p className="font-body text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
                No other pulses use this sound yet. Be the first to post with it.
              </p>
              <button onClick={() => onUseSound?.(audio)} className="chip chip--solid">Use this sound</button>
            </div>
          ) : (
            <div className="sound-grid">
              {items.map((item) => {
                const thumb = item.thumbnailUrl || item.photoUrls?.[0];
                return (
                  <button
                    key={item.id}
                    onClick={() => onOpenPulse?.(item)}
                    className="sound-grid__item press"
                    aria-label={`Open ${item.user}'s post using ${audio}`}
                  >
                    <span className="sound-grid__media" style={{ background: `linear-gradient(160deg, ${item.gradient[0]}, ${item.gradient[1]})` }}>
                      {thumb && <img src={thumb} alt="" loading="lazy" />}
                      <span className="sound-grid__scrim" />
                      <span className="sound-grid__meta">
                        <Play size={12} fill="currentColor" /> {formatCount(item.likes)}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PostDetails({ draft, onClose, onPosted, onPostingStart, onPostingEnd }) {
  const [caption, setCaption] = useState(draft.caption || "");
  const [hashtags, setHashtags] = useState(draft.hashtags || []);
  const [tagInput, setTagInput] = useState("");
  const [topics, setTopics] = useState(draft.topics || []);
  const [coverKey, setCoverKey] = useState(null);
  const [coverPicker, setCoverPicker] = useState(false);
  const [frames, setFrames] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showMentionList, setShowMentionList] = useState(false);
  const MENTION_SUGGESTIONS = ["sam", "ada", "leo", "mia", "zoe", "kai", "una", "neo"];
  const [editedPhotos, setEditedPhotos] = useState(draft.photos || []);
  const [audienceId, setAudienceId] = useState("");
  const [audiences, setAudiences] = useState([]);
  const coverVideoRef = useRef(null);
  const photoEditRef = useRef(null);
  const isPhoto = draft.mediaType === "PHOTO";
  const coverSrc = isPhoto ? api.mediaUrl(editedPhotos[0]?.key) : api.mediaUrl(coverKey || draft.thumbnailKey);
  const videoSrc = isPhoto ? null : api.mediaUrl(draft.videoKey);

  useEffect(() => {
    if (draft.mode !== "circle") return;
    api.getAudiences()
      .then((data) => setAudiences(Array.isArray(data?.audiences) ? data.audiences : []))
      .catch(() => {});
  }, [draft.mode]);

  const addHashtag = () => {
    const tag = tagInput.trim().replace(/^#+/, "").toLowerCase();
    if (!/^[a-z0-9_]{1,30}$/.test(tag) || hashtags.includes(tag) || hashtags.length >= 5) return;
    setHashtags((h) => [...h, tag]);
    setTagInput("");
  };

  const handlePhotoEdit = async (e) => {
    const picked = [...(e.target.files || [])].filter((f) => f.type.startsWith("image/")).slice(0, 10 - editedPhotos.length);
    e.target.value = "";
    if (picked.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const uploaded = [];
      for (const file of picked) {
        const res = await api.uploadPhoto(file);
        uploaded.push({ key: res.photoKey, thumbnailKey: res.thumbnailKey });
      }
      setEditedPhotos((prev) => [...prev, ...uploaded].slice(0, 10));
    } catch (err) {
      setError(err.message || "Couldn’t upload those photos");
    } finally {
      setBusy(false);
    }
  };

  const toggleTopic = (id) => {
    setTopics((t) => (t.includes(id) ? t.filter((x) => x !== id) : t.length >= 3 ? t : [...t, id]));
  };

  // Capture a handful of real frames from the finished video. No data URL is
  // shown that didn't come out of the media itself.
  const openCoverPicker = () => {
    if (isPhoto) {
      photoEditRef.current?.click();
      return;
    }
    setCoverPicker(true);
    setFrames(null);
    coverVideoRef.current?.remove();
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = "anonymous";
    video.style.display = "none";
    document.body.appendChild(video);
    coverVideoRef.current = video;
    const finish = () => { video.remove(); if (coverVideoRef.current === video) coverVideoRef.current = null; };
    video.onerror = () => { setError("Couldn’t read the video for cover frames"); finish(); };
    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 5;
      const out = [];
      const canvas = document.createElement("canvas");
      canvas.width = 180; canvas.height = 320;
      const ctx = canvas.getContext("2d");
      let index = 0;
      video.onseeked = () => {
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          out.push({ at: (duration * index) / 6, url: canvas.toDataURL("image/png") });
        } catch { /* frame unavailable */ }
        index += 1;
        if (index >= 6) { setFrames(out); finish(); }
        else video.currentTime = (duration * index) / 6;
      };
      video.currentTime = 0.1;
    };
    video.src = videoSrc;
    video.load();
  };

  const chooseCover = async (frame) => {
    setBusy(true); setError(null);
    try {
      const blob = await (await fetch(frame.url)).blob();
      const file = new File([blob], "cover.png", { type: "image/png" });
      const { coverKey: key } = await api.uploadCover(file);
      setCoverKey(key);
      setCoverPicker(false);
    } catch (err) {
      setError(err.message || "Couldn’t set that cover");
    } finally { setBusy(false); }
  };

  const post = async () => {
    if (isPhoto && editedPhotos.length === 0) {
      setError("Add at least one photo.");
      return;
    }
    setBusy(true); setError(null);
    onPostingStart?.();
    try {
      const created = await api.createPulse({
        videoKey: isPhoto ? editedPhotos[0]?.key : draft.videoKey,
        thumbnailKey: isPhoto ? editedPhotos[0]?.thumbnailKey : (coverKey || draft.thumbnailKey),
        mediaType: isPhoto ? "PHOTO" : "VIDEO",
        photos: isPhoto ? editedPhotos : undefined,
        caption: caption.trim() || null,
        audioLabel: draft.audioLabel || null,
        topics: draft.mode === "circle" ? [] : topics,
        hashtags,
        circle: draft.mode === "circle",
        audienceId: draft.mode === "circle" ? (audienceId || null) : undefined,
        aiScan: draft.aiScan,
      });
      onPosted?.(draft.mode, created?.id);
    } catch (err) {
      setError(err.message || "Couldn’t post — try again");
    } finally { setBusy(false); onPostingEnd?.(); }
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} disabled={busy} aria-label="Back to editor" className="press p-1 -m-1" style={{ opacity: busy ? 0.4 : 1 }}><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>Post details</h2>
      </div>

      <div className="flex-1 overflow-y-scroll px-4 py-4" style={{ scrollbarWidth: "none" }}>
        <div className="flex gap-3 mb-3">
          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Write a caption…"
            maxLength={300}
            aria-label="Caption"
            className="flex-1 min-h-[160px] rounded-2xl px-3.5 py-3 font-body text-[14px] outline-none resize-none"
            style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
          />
          <button onClick={openCoverPicker} disabled={busy} aria-label={isPhoto ? "Photo preview" : "Edit cover"} className="relative flex-shrink-0 rounded-2xl overflow-hidden" style={{ width: 92, height: 160 }}>
            {coverSrc && <img src={coverSrc} alt="" className="w-full h-full object-cover" />}
            <span className="absolute inset-x-0 bottom-0 py-1.5 text-center font-body text-[12px] font-semibold" style={{ background: "rgba(8,11,10,0.68)", color: "#fff" }}>
              {isPhoto ? `${editedPhotos.length} photo${editedPhotos.length === 1 ? "" : "s"}` : "Edit cover"}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          <button onClick={() => document.getElementById("hashtag-input")?.focus()} className="chip !text-[12px]"># Hashtags</button>
          <button onClick={() => { setShowMentionList(!showMentionList); document.getElementById("hashtag-input")?.focus(); }} className="chip !text-[12px]">@ Mention</button>
        </div>
        <input
          id="hashtag-input"
          value={tagInput}
          onChange={(e) => setTagInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addHashtag(); } }}
          placeholder={showMentionList ? "Type to filter users…" : "Add a hashtag and press Enter"}
          aria-label="Add hashtag"
          className="w-full rounded-full px-3.5 py-2 font-body text-[13px] outline-none mb-2"
          style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
        />
        {showMentionList && (
          <div className="mb-4" style={{ maxHeight: 160, overflowY: "auto" }}>
            {MENTION_SUGGESTIONS.filter((u) => u.toLowerCase().includes(tagInput.toLowerCase())).map((u) => (
              <button key={u} onClick={() => { const tag = u.toLowerCase(); if (!hashtags.includes(tag) && hashtags.length < 5) { setHashtags((h) => [...h, tag]); } setTagInput(""); setShowMentionList(false); }} className="flex items-center gap-2 w-full px-3 py-2 rounded-xl font-body text-[14px]" style={{ color: "var(--text-primary)", background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
                <span className="font-display text-[16px]" style={{ color: "var(--glint-1)" }}>@</span>
                <span>{u}</span>
              </button>
            ))}
          </div>
        )}
        {hashtags.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-4">
            {hashtags.map((tag) => (
              <button key={tag} onClick={() => setHashtags((h) => h.filter((x) => x !== tag))} aria-label={`Remove #${tag}`} className="chip !py-1 !text-[12px]" style={{ color: "var(--glint-1)" }}>
                #{tag} <X size={11} />
              </button>
            ))}
          </div>
        )}

        {draft.mode !== "circle" && (
          <div className="py-3 border-t" style={{ borderColor: "var(--hairline)" }}>
            <p className="font-body text-[12px] mb-2" style={{ color: "var(--text-muted)" }}>Topics · up to 3</p>
            <div className="flex flex-wrap gap-2">
              {TOPICS.map((t) => (
                <button key={t.id} onClick={() => toggleTopic(t.id)} aria-pressed={topics.includes(t.id)} className="chip !py-1.5 !text-[12px]" style={topics.includes(t.id) ? { color: "var(--glint-1)", borderColor: "var(--glint-1)" } : undefined}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {draft.mode === "circle" && (
          <div className="py-3 border-t" style={{ borderColor: "var(--hairline)" }}>
            <p className="font-body text-[12px] font-semibold mb-2" style={{ color: "var(--text-primary)" }}>Who can see this circle post?</p>
            <select
              value={audienceId}
              onChange={(e) => setAudienceId(e.target.value)}
              aria-label="Circle audience"
              className="w-full rounded-full px-3.5 py-2.5 font-body text-[13px] outline-none"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            >
              <option value="">Everyone who follows you</option>
              {audiences.map((a) => (
                <option key={a.id} value={a.id}>{a.name} · {a.members?.length ?? 0} {a.members?.length === 1 ? "person" : "people"}</option>
              ))}
            </select>
            <p className="font-body text-[12px] mt-2" style={{ color: "var(--text-muted)" }}>
              Custom circles are managed in Settings → Custom circles.
            </p>
          </div>
        )}

        <div className="py-3 border-t" style={{ borderColor: "var(--hairline)" }}>
          <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
            {isPhoto
              ? `${editedPhotos.length} photo${editedPhotos.length === 1 ? "" : "s"} · Pulse`
              : `Cover: ${coverKey ? "custom frame" : "auto from video"} · ${draft.duration?.toFixed(1)}s · ${draft.mode === "circle" ? "Circle" : "Pulse"}`}
          </p>
        </div>
        {error && <p className="font-body text-[12px] mt-2" style={{ color: "var(--danger)" }}>{error}</p>}
      </div>

      <div className="flex gap-3 px-4 py-3 border-t" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} disabled={busy} className="chip flex-1 h-12">Back</button>
        <button onClick={post} disabled={busy} className="chip chip--solid flex-1 h-12" style={{ opacity: busy ? 0.5 : 1 }}>{busy ? "Posting…" : "Post"}</button>
      </div>

      <input ref={photoEditRef} type="file" accept="image/*" multiple onChange={handlePhotoEdit} className="hidden" />

      {coverPicker && (
        <div className="absolute inset-0 z-50 flex flex-col justify-end" style={{ background: "rgba(8,11,10,0.72)" }} onClick={() => setCoverPicker(false)}>
          <div className="rounded-t-3xl px-5 pt-3 pb-6 sheet-in max-h-[80%] overflow-y-scroll" style={{ background: "var(--surface)" }} onClick={(e) => e.stopPropagation()}>
            <div className="w-10 h-1 rounded-full mx-auto mb-4" style={{ background: "rgba(255,255,255,0.15)" }} />
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)" }}>Choose a cover</h3>
              <button onClick={() => setCoverPicker(false)} aria-label="Close cover picker" className="icon-button"><X size={18} style={{ color: "var(--text-primary)" }} /></button>
            </div>
            {!frames ? (
              <p className="font-body text-[12px] py-8 text-center" style={{ color: "var(--text-muted)" }}>Reading frames…</p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {frames.map((frame, i) => (
                  <button key={i} onClick={() => chooseCover(frame)} disabled={busy} aria-label={`Use cover frame ${i + 1}`} className="rounded-xl overflow-hidden" style={{ border: "1px solid var(--hairline)" }}>
                    <img src={frame.url} alt="" className="w-full aspect-[9/16] object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Photo posts — the stills counterpart to CreateComposer. There is no editor
// to run (no trim/lens/audio), so this screen does the honest work: upload each
// slide through /media/photo with real per-image progress, then hand the keys to
// the same PostDetails page videos use, so captions/topics/hashtags and the
// publish path are identical for both formats.
function PhotoComposer({ files, mode = "pulse", onClose, onPosted, onPostingStart, onPostingEnd }) {
  const [items, setItems] = useState(() =>
    files.slice(0, 10).map((file) => ({ file, previewUrl: URL.createObjectURL(file), progress: 0, key: null, thumbnailKey: null, error: null }))
  );
  const startedRef = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const cancelledRef = useRef(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => () => {
    cancelledRef.current = true;
    itemsRef.current.forEach((it) => { try { URL.revokeObjectURL(it.previewUrl); } catch { /* ignore */ } });
  }, []);

  const patchItem = (previewUrl, patch) => {
    setItems((list) => list.map((it) => (it.previewUrl === previewUrl ? { ...it, ...patch } : it)));
  };

  // Upload pending slides one at a time. Sequential keeps phone uplink sane and
  // makes the progress copy ("2 of 4") truthful; each success is stored on its
  // own item so a single failure can be retried without redoing the rest.
  useEffect(() => {
    if (attempt === 0 && startedRef.current) return;
    startedRef.current = true;
    let cancelled = false;
    (async () => {
      const queue = itemsRef.current.filter((it) => !it.key && !it.error);
      for (const target of queue) {
        if (cancelled || cancelledRef.current) return;
        try {
          const res = await api.uploadPhoto(target.file, (pct) => {
            if (!cancelled) patchItem(target.previewUrl, { progress: pct });
          });
          if (cancelled) return;
          patchItem(target.previewUrl, { progress: 100, key: res.photoKey, thumbnailKey: res.thumbnailKey });
        } catch (err) {
          if (cancelled) return;
          patchItem(target.previewUrl, { error: err.message || "Upload failed" });
        }
      }
    })();
    return () => { cancelled = true; };
    // Runs once per retry attempt; the queue reads itemsRef so progress updates
    // don't restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const done = items.length > 0 && items.every((it) => it.key);

  if (done) {
    const photos = items.map((it) => ({ key: it.key, thumbnailKey: it.thumbnailKey }));
    return (
      <PostDetails
        draft={{
          mediaType: "PHOTO",
          photos,
          videoKey: photos[0].key,
          thumbnailKey: photos[0].thumbnailKey,
          duration: 0,
          caption: "",
          mode,
        }}
        onClose={onClose}
        onPosted={(mode, id) => onPosted?.(mode, id)}
        onPostingStart={onPostingStart}
        onPostingEnd={onPostingEnd}
      />
    );
  }

  const uploadedCount = items.filter((it) => it.key).length;
  const failed = items.some((it) => it.error);

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Cancel photo post" className="press p-1 -m-1"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>New photo post</h2>
        <span className="ml-auto font-body text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>
          {uploadedCount}/{items.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-scroll px-4 py-4" style={{ scrollbarWidth: "none" }}>
        <div className="grid grid-cols-3 gap-2">
          {items.map((it, i) => (
            <div key={it.previewUrl} className="relative rounded-xl overflow-hidden aspect-[9/16]" style={{ border: "1px solid var(--hairline-strong)", background: "var(--surface)" }}>
              <img src={it.previewUrl} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" style={{ opacity: it.error ? 0.35 : 1 }} />
              {!it.key && !it.error && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2" style={{ background: "rgba(6,10,8,0.55)" }}>
                  <Loader2 size={18} className="animate-spin" style={{ color: "var(--glint-1)" }} />
                  <span className="font-body text-[11px] tabular-nums" style={{ color: "#fff" }}>{it.progress}%</span>
                </div>
              )}
              {it.error && (
                <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center gap-1" style={{ background: "rgba(6,10,8,0.7)" }}>
                  <AlertTriangle size={16} style={{ color: "var(--danger)" }} />
                  <span className="font-body text-[10px] leading-tight" style={{ color: "#fff" }}>{it.error}</span>
                </div>
              )}
              <button
                onClick={() => setItems((list) => list.filter((_, idx) => idx !== i))}
                aria-label={`Remove photo ${i + 1}`}
                className="press absolute top-1 right-1 w-7 h-7 rounded-full flex items-center justify-center"
                style={{ background: "rgba(0,0,0,0.6)" }}
              >
                <X size={13} color="#fff" />
              </button>
            </div>
          ))}
        </div>

        <p className="font-body text-[12px] mt-4" style={{ color: "var(--text-muted)" }}>
          {failed
            ? "Some photos didn't upload. Retry them, or remove them and post the rest."
            : `Uploading ${Math.min(uploadedCount + 1, items.length)} of ${items.length}… Photos are re-encoded and stripped of location data.`}
        </p>
      </div>

      <div className="flex gap-3 px-4 py-3 border-t" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} className="chip flex-1 h-12">Cancel</button>
        {failed ? (
          <button
            onClick={() => { setAttempt((n) => n + 1); setItems((list) => list.map((it) => (it.error ? { ...it, error: null, progress: 0 } : it))); }}
            className="chip chip--solid flex-1 h-12"
          >
            Retry failed
          </button>
        ) : (
          <button
            onClick={() => setItems((list) => list.filter((it) => it.key))}
            disabled={uploadedCount === 0}
            className="chip flex-1 h-12"
            style={{ opacity: uploadedCount === 0 ? 0.4 : 1 }}
          >
            Post {uploadedCount} now
          </button>
        )}
      </div>
    </div>
  );
}

function ProfileScreen({ pulses, bookmarked, onClose, onLogout, onOpenSettings, onOpenModerationQueue, onMeUpdated, onOpenDraft, onOpenUser, currentUser, applyTheme, applyFontPair, applyProfileStyle, uploadBanner, clearBanner, uploadAvatar, clearAvatar, passport, stampDesigns, onCollectStamp, uploadingPost, processingId, profileRefresh, onOpenVideo }) {
  const [sub, setSub] = useState("uploads");
  const [stats, setStats] = useState(null);
  const [listSheet, setListSheet] = useState(null); // { type: 'followers' | 'following' } | null
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ displayName: "", bio: "" });
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [draftsLoaded, setDraftsLoaded] = useState(false);
  const [draftsError, setDraftsError] = useState(null);
  const [draftQuery, setDraftQuery] = useState("");
  const [draftSort, setDraftSort] = useState("newest");
  const [draftClearOpen, setDraftClearOpen] = useState(false);
  // The profile grid is server-authoritative. The global feed can be filtered
  // by a feedprint lens or a page limit, so it is not a safe source for "my
  // uploads" — a post can exist and still be missing from `pulses`. Merge the
  // profile endpoint's uploads with any fresh feed items.
  const serverUploads = (stats?.uploads ?? []).map((p) => ({
    id: p.id,
    userId: p.user?.id ?? currentUser.id,
    user: p.user ? `@${p.user.username}` : `@${currentUser.username}`,
    avatarUrl: p.user?.avatarUrl ?? currentUser.avatarUrl,
    caption: p.caption ?? "",
    mediaType: p.mediaType ?? "VIDEO",
    photoUrls: (p.photoKeys ?? []).map((k) => api.mediaUrl(k)),
    videoUrl: p.mediaType === "PHOTO" ? null : api.mediaUrl(p.videoKey),
    thumbnailUrl: api.mediaUrl(p.thumbnailKey),
    likes: p.likesCount ?? 0,
    comments: p.commentsCount ?? 0,
    shares: p.sharesCount ?? 0,
    reposts: p.repostsCount ?? 0,
    gradient: gradientFor(p.id),
    postedAgo: p.createdAt ? formatPostedAgo(p.createdAt) : "",
    createdAt: p.createdAt,
    hashtags: p.hashtags ?? [],
  }));
  const uploadMap = new Map();
  serverUploads.forEach((p) => uploadMap.set(p.id, p));
  pulses.filter((p) => p.userId === currentUser.id).forEach((p) => uploadMap.set(p.id, p));
  const myUploads = [...uploadMap.values()].sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0));
  const savedItems = pulses.filter((f) => bookmarked[f.id]);
  // Reposts come from the server (they can point at anyone's pulse), so they
  // are mapped into the same tile shape the uploads grid uses.
  const repostItems = (stats?.reposts ?? []).map((p) => ({ ...p, thumbnailUrl: api.mediaUrl(p.thumbnailKey), gradient: gradientFor(p.id) }));
  const gridItems = sub === "uploads" ? myUploads : sub === "reposts" ? repostItems : savedItems;

  // Drafts live on the device (IndexedDB), not on the server — see src/drafts.js.
  // Reloaded whenever the tab is opened so a draft saved from the camera in this
  // same session shows up without a refresh.
  const refreshDrafts = useCallback(() => {
    let cancelled = false;
    setDraftsError(null);
    listDrafts()
      .then((list) => {
        if (cancelled) return;
        setDrafts(list);
        setDraftsLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setDraftsError("This browser won’t let Sprkl store drafts.");
        setDraftsLoaded(true);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (sub !== "drafts") return undefined;
    return refreshDrafts();
  }, [sub, refreshDrafts]);

  const removeDraft = async (id) => {
    setDrafts((d) => d.filter((x) => x.id !== id));
    try {
      await deleteDraft(id);
    } catch {
      toast("Couldn’t delete that draft", { tone: "error" });
      refreshDrafts();
    }
  };

  const draftBytes = (draft) => {
    const seen = new Set();
    let total = 0;
    const add = (file) => {
      if (!file || seen.has(file)) return;
      seen.add(file);
      if (Number.isFinite(file.size)) total += file.size;
    };
    add(draft.blob);
    (draft.segments ?? []).forEach((segment) => add(segment.file));
    (draft.project?.clips ?? []).forEach((clip) => add(clip.file));
    (draft.project?.audioTracks ?? []).forEach((track) => add(track.file));
    return total;
  };

  const formatBytes = (bytes) => {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${Math.round(bytes)} B`;
  };

  const filteredDrafts = drafts
    .filter((draft) => {
      const query = draftQuery.trim().toLowerCase();
      if (!query) return true;
      return `${draft.caption ?? ""} ${draft.audioLabel ?? ""} ${draft.mode ?? ""}`.toLowerCase().includes(query);
    })
    .sort((a, b) => {
      if (draftSort === "oldest") return a.createdAt - b.createdAt;
      if (draftSort === "largest") return draftBytes(b) - draftBytes(a);
      return b.createdAt - a.createdAt;
    });
  const totalDraftBytes = drafts.reduce((sum, draft) => sum + draftBytes(draft), 0);

  const clearAllDrafts = async () => {
    const ids = drafts.map((draft) => draft.id);
    setDrafts([]);
    setDraftClearOpen(false);
    try {
      await Promise.all(ids.map((id) => deleteDraft(id)));
      toast("Drafts cleared");
    } catch {
      toast("Couldn’t clear every draft", { tone: "error" });
      refreshDrafts();
    }
  };
  const isModerator = currentUser.role === "MODERATOR" || currentUser.role === "ADMIN";
  // Owner's active palette (defaults when they never picked one) — feeds the
  // appearance controls in the Edit Profile/Appearance sheet.
  const activeGlint1 = currentUser.themeGlint1 || "#C2F277";
  const activeGlint2 = currentUser.themeGlint2 || "#3FAE88";

  // Real follower/following/upload counts from the same profile endpoint the
  // other-user profile screen uses.
  useEffect(() => {
    let cancelled = false;
    api.getUserProfile(currentUser.id)
      .then((p) => { if (!cancelled) setStats(p); })
      .catch((err) => { console.error("Failed to load own profile stats:", err); });
    return () => { cancelled = true; };
  }, [currentUser.id, profileRefresh]);

  // Reposts can change in the feed while this screen is mounted, so refresh
  // them each time the Reposts tab opens.
  useEffect(() => {
    if (sub !== "reposts") return;
    api.getUserProfile(currentUser.id).then(setStats).catch(() => {});
  }, [sub, currentUser.id]);

  // While a post is uploading in the background, poll the profile endpoint so
  // the new tile appears even if the composer's request is still finishing.
  useEffect(() => {
    if (!uploadingPost) return undefined;
    const timer = setInterval(() => {
      api.getUserProfile(currentUser.id).then(setStats).catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [uploadingPost, currentUser.id]);

  const startEdit = () => {
    setForm({ displayName: currentUser.displayName ?? "", bio: currentUser.bio ?? "" });
    setEditError(null);
    setEditing(true);
  };

  // Profile anthem editing (in the Edit-profile sheet): paste a Spotify track
  // link, the server snapshots the metadata, the card on the profile updates
  // immediately via onMeUpdated.
  const [anthemUrl, setAnthemUrl] = useState("");
  const [anthemBusy, setAnthemBusy] = useState(false);
  const [anthemError, setAnthemError] = useState(null);
  const [bannerEditorOpen, setBannerEditorOpen] = useState(false);
  const [avatarEditorOpen, setAvatarEditorOpen] = useState(false);
  const [passportOpen, setPassportOpen] = useState(false);

  const saveAnthem = async () => {
    if (!anthemUrl.trim()) return;
    setAnthemBusy(true);
    setAnthemError(null);
    try {
      const { anthem } = await api.setAnthem(anthemUrl.trim());
      onMeUpdated?.({
        ...currentUser,
        anthemTrackId: anthem.trackId,
        anthemTitle: anthem.title,
        anthemArtist: anthem.artist,
        anthemArtwork: anthem.artwork,
        anthemPreview: anthem.preview,
        anthemAddedAt: new Date().toISOString(),
      });
      setAnthemUrl("");
    } catch (err) {
      setAnthemError(err.message || "Couldn’t set the anthem");
    } finally {
      setAnthemBusy(false);
    }
  };

  const removeAnthem = async () => {
    setAnthemBusy(true);
    setAnthemError(null);
    try {
      await api.clearAnthem();
      onMeUpdated?.({ ...currentUser, anthemTrackId: null, anthemTitle: null, anthemArtist: null, anthemArtwork: null, anthemPreview: null, anthemAddedAt: null });
    } catch (err) {
      setAnthemError(err.message || "Couldn’t remove the anthem");
    } finally {
      setAnthemBusy(false);
    }
  };

  const saveEdit = async () => {
    setSaving(true);
    setEditError(null);
    try {
      const updated = await api.updateMe({ displayName: form.displayName, bio: form.bio });
      onMeUpdated?.(updated);
      setEditing(false);
    } catch (err) {
      setEditError(err.message || "Couldn’t save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)" }}>
      <div className="panel-header panel-header--overlay">
        <div className="flex items-center gap-1">
          <button onClick={onClose} aria-label="Close" className="icon-button"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
          <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>Profile</h2>
        </div>
        <div className="flex items-center gap-1">
          {isModerator && (
            <button onClick={onOpenModerationQueue} aria-label="Moderation queue" className="icon-button"><ShieldAlert size={19} style={{ color: "var(--glint-1)" }} /></button>
          )}
          <button onClick={onOpenSettings} aria-label="Settings" className="icon-button"><Settings size={19} style={{ color: "var(--text-primary)" }} /></button>
          <button onClick={onLogout} className="chip" style={{ height: 36 }}>Log out</button>
        </div>
      </div>
      <div className="flex-1 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
      <div className="relative">
        <ProfileBanner banner={currentUser.banner} bannerUrl={currentUser.bannerUrl} focusX={currentUser.bannerFocusX} focusY={currentUser.bannerFocus} zoom={currentUser.bannerZoom} />
        {((currentUser.banner && currentUser.banner !== "none") || currentUser.bannerUrl) && (
          <button
            onClick={() => setBannerEditorOpen(true)}
            aria-label="Edit banner"
            className="absolute left-3 w-11 h-11 rounded-full flex items-center justify-center"
            style={{
              bottom: 12,
              zIndex: 5,
              background: "rgba(13, 20, 16, 0.55)",
              border: "1px solid var(--hairline-strong)",
              backdropFilter: "blur(12px)",
              WebkitBackdropFilter: "blur(12px)",
            }}
          >
            <Pencil size={17} style={{ color: "var(--text-primary)" }} />
          </button>
        )}
      </div>
      <div
        className="flex flex-col items-center pt-4 pb-4 px-4"
        style={{
          // With a banner the avatar pulls up over it; without one the top
          // spacer clears the floating glass header instead.
          marginTop: (currentUser.banner && currentUser.banner !== "none") || currentUser.bannerUrl ? "-72px" : undefined,
          paddingTop: (currentUser.banner && currentUser.banner !== "none") || currentUser.bannerUrl ? undefined : 72,
        }}
      >
        <div className="relative">
          <AvatarFrame frame={currentUser.frame} style={{ "--avatar-core": `linear-gradient(135deg, ${gradientFor(currentUser.id)[0]}, ${gradientFor(currentUser.id)[1]})` }}>
            <div className="w-24 h-24 rounded-full overflow-hidden flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${gradientFor(currentUser.id)[0]}, ${gradientFor(currentUser.id)[1]})` }}>
              {avatarSrc(currentUser.avatarUrl)
                ? <img src={avatarSrc(currentUser.avatarUrl)} alt="Your profile photo" className="w-full h-full object-cover" />
                : <User size={34} color="var(--void)" />}
            </div>
          </AvatarFrame>
          <StampWidget
            profile={currentUser}
            isOwn
            passport={passport}
            stampDesigns={stampDesigns}
            onOpenPassport={() => setPassportOpen(true)}
          />
          <button
            onClick={() => setAvatarEditorOpen(true)}
            aria-label="Edit profile photo"
            className="absolute -right-1 bottom-0 w-10 h-10 rounded-full flex items-center justify-center"
            style={{
              zIndex: 5,
              background: "rgba(13, 20, 16, 0.72)",
              border: "1px solid var(--hairline-strong)",
              backdropFilter: "blur(12px)",
              WebkitBackdropFilter: "blur(12px)",
            }}
          >
            <Pencil size={15} style={{ color: "var(--text-primary)" }} />
          </button>
        </div>
        <p className="font-display text-[18px] font-bold mt-2 flex items-center justify-center gap-1.5" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>
          @{currentUser.username}{currentUser.verifiedAt && <VerifiedBadge size={16} />}
        </p>
        {currentUser.displayName && currentUser.displayName !== currentUser.username && (
          <p className="font-body text-[12px] mt-0.5" style={{ color: "var(--text-primary)" }}>{currentUser.displayName}</p>
        )}
        <p className="font-body text-[12px] mt-1 text-center max-w-[260px] text-pretty" style={{ color: "var(--text-muted)" }}>{currentUser.bio || "tap edit to add a bio"}</p>

        <div className="flex items-center gap-6 mt-4">
          <button className="flex flex-col items-center" onClick={() => { setSub("uploads"); document.querySelector('[aria-label="Profile section"]')?.scrollIntoView({ behavior: "smooth", block: "center" }); }} aria-label="View uploads">
            <span className="font-display text-sm font-bold" style={{ color: "var(--text-primary)" }}>{stats?.uploadsCount ?? myUploads.length}</span>
            <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>uploads</span>
          </button>
          <button className="flex flex-col items-center" onClick={() => setListSheet({ type: "followers" })} aria-label="View followers">
            <span className="font-display text-sm font-bold" style={{ color: "var(--text-primary)" }}>{formatCount(stats?.followersCount ?? 0)}</span>
            <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>followers</span>
          </button>
          <button className="flex flex-col items-center" onClick={() => setListSheet({ type: "following" })} aria-label="View following">
            <span className="font-display text-sm font-bold" style={{ color: "var(--text-primary)" }}>{formatCount(stats?.followingCount ?? 0)}</span>
            <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>following</span>
          </button>
        </div>

        {currentUser.anthemTrackId && (
          <div className="w-full mt-4">
            <AnthemCard anthem={{ trackId: currentUser.anthemTrackId, title: currentUser.anthemTitle, artist: currentUser.anthemArtist, artwork: currentUser.anthemArtwork, preview: currentUser.anthemPreview }} />
          </div>
        )}

        <button
          onClick={startEdit}
          className="chip mt-4"
        >
          <Pencil size={13} />
          Edit Profile/Appearance
        </button>
      </div>

      <div className="flex items-center justify-center border-t py-3" style={{ borderColor: "var(--hairline)" }}>
        <div className="seg-tabs" role="group" aria-label="Profile section">
          <button onClick={() => setSub("uploads")} aria-pressed={sub === "uploads"} className={`seg-tab ${sub === "uploads" ? "is-active" : ""}`}>
            <span className="inline-flex items-center gap-1.5"><Sparkles size={13} /> Uploads</span>
          </button>
          <button onClick={() => setSub("reposts")} aria-pressed={sub === "reposts"} className={`seg-tab ${sub === "reposts" ? "is-active" : ""}`}>
            <span className="inline-flex items-center gap-1.5"><Repeat2 size={13} /> Reposts</span>
          </button>
          <button onClick={() => setSub("saved")} aria-pressed={sub === "saved"} className={`seg-tab ${sub === "saved" ? "is-active" : ""}`}>
            <span className="inline-flex items-center gap-1.5"><Bookmark size={13} /> Saved</span>
          </button>
          <button onClick={() => setSub("drafts")} aria-pressed={sub === "drafts"} className={`seg-tab ${sub === "drafts" ? "is-active" : ""}`}>
            <span className="inline-flex items-center gap-1.5"><Pencil size={13} /> Drafts{draftsLoaded && drafts.length > 0 ? ` ${drafts.length}` : ""}</span>
          </button>
        </div>
      </div>

      {sub === "drafts" ? (
        <div>
          {draftsLoaded && drafts.length > 0 && (
            <div className="px-3 pt-2 pb-2">
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-2 px-3 py-2 rounded-full flex-1" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
                  <Search size={14} style={{ color: "var(--text-muted)" }} />
                  <input
                    value={draftQuery}
                    onChange={(e) => setDraftQuery(e.target.value)}
                    placeholder="Search drafts"
                    aria-label="Search drafts"
                    className="flex-1 min-w-0 bg-transparent outline-none font-body text-[12px]"
                    style={{ color: "var(--text-primary)" }}
                  />
                </div>
                <span className="font-body text-[11px] flex-shrink-0" style={{ color: "var(--text-muted)" }}>{formatBytes(totalDraftBytes)}</span>
              </div>
              <div className="flex items-center gap-1.5 mt-2">
                {[["newest", "Newest"], ["oldest", "Oldest"], ["largest", "Largest"]].map(([id, label]) => (
                  <button key={id} onClick={() => setDraftSort(id)} aria-pressed={draftSort === id} className={`chip !py-1 !text-[11px] ${draftSort === id ? "chip--solid" : ""}`}>{label}</button>
                ))}
                <button onClick={() => setDraftClearOpen((open) => !open)} className="chip !py-1 !text-[11px] ml-auto" style={{ color: "var(--danger)" }}>Clear all</button>
              </div>
              {draftClearOpen && (
                <div className="flex items-center gap-2 mt-2 rounded-xl px-3 py-2" style={{ background: "rgba(255,90,95,0.1)", border: "1px solid rgba(255,90,95,0.3)" }}>
                  <p className="font-body text-[11px] flex-1" style={{ color: "var(--text-primary)" }}>Delete all {drafts.length} drafts?</p>
                  <button onClick={() => setDraftClearOpen(false)} className="chip !py-1 !text-[11px]">Cancel</button>
                  <button onClick={clearAllDrafts} className="chip !py-1 !text-[11px] chip--solid" style={{ background: "var(--danger)", color: "#fff", borderColor: "transparent" }}>Delete</button>
                </div>
              )}
            </div>
          )}
          <div className="grid grid-cols-3 gap-0.5 p-0.5">
          {filteredDrafts.map((draft) => (
            <div key={draft.id} className="relative aspect-square overflow-hidden" style={{ background: "linear-gradient(135deg, var(--surface-3), var(--void))" }}>
              <button
                onClick={() => onOpenDraft?.(draft)}
                aria-label={`Resume draft from ${new Date(draft.createdAt).toLocaleString()}`}
                className="absolute inset-0"
              >
                {draft.poster ? (
                  <>
                    <img src={draft.poster} alt="" className="absolute inset-0 w-full h-full object-cover" />
                    <span className="absolute inset-0" style={{ background: "linear-gradient(0deg, rgba(5,8,7,0.82), rgba(5,8,7,0.05) 62%)" }} />
                    <span className="absolute left-2 right-2 bottom-2 text-left">
                      <span className="font-body text-[12px] block leading-tight line-clamp-2" style={{ color: "#fff" }}>
                        {draft.caption ? draft.caption.slice(0, 48) : "no caption"}
                      </span>
                      <span className="font-body text-[10px] block mt-0.5" style={{ color: "rgba(255,255,255,0.7)" }}>
                        {draft.mode === "circle" ? "Circle" : "Pulse"}{draft.segments?.length > 1 ? ` · ${draft.segments.length} clips` : ""}{draft.duration ? ` · ${Math.round(draft.duration)}s` : ""}
                      </span>
                    </span>
                  </>
                ) : (
                  <span className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                    <Video size={18} style={{ color: "var(--text-muted)" }} />
                    <span className="font-body text-[12px] px-1 text-center leading-tight" style={{ color: "var(--text-primary)" }}>
                      {draft.caption ? draft.caption.slice(0, 24) : "no caption"}
                    </span>
                    <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
                      {draft.mode === "circle" ? "Circle" : "Pulse"}{draft.segments?.length > 1 ? ` · ${draft.segments.length} clips` : ""}{draft.duration ? ` · ${Math.round(draft.duration)}s` : ""}
                    </span>
                  </span>
                )}
              </button>
              <button
                onClick={() => removeDraft(draft.id)}
                aria-label="Delete draft"
                className="press absolute top-1 right-1 w-6 h-6 rounded-full flex items-center justify-center"
                style={{ background: "rgba(0,0,0,0.55)" }}
              >
                <X size={12} color="#fff" />
              </button>
            </div>
          ))}
          {!draftsLoaded && (
            <div className="col-span-3 flex items-center justify-center py-16">
              <Loader2 size={20} className="animate-spin" style={{ color: "var(--text-muted)" }} />
            </div>
          )}
          {draftsLoaded && draftsError && (
            <div className="col-span-3 flex flex-col items-center justify-center py-16">
              <Pencil size={28} color="var(--text-muted)" />
              <p className="font-body text-xs mt-2 text-center px-8" style={{ color: "var(--text-muted)" }}>{draftsError}</p>
            </div>
          )}
          {draftsLoaded && !draftsError && drafts.length === 0 && (
            <div className="col-span-3 flex flex-col items-center justify-center py-16">
              <Pencil size={28} color="var(--text-muted)" />
              <p className="font-body text-xs mt-2 text-center px-8" style={{ color: "var(--text-muted)" }}>
                no drafts — when you finish a recording, tap Drafts to keep it for later
              </p>
            </div>
          )}
          {draftsLoaded && !draftsError && drafts.length > 0 && filteredDrafts.length === 0 && (
            <div className="col-span-3 flex flex-col items-center justify-center py-16">
              <Search size={26} color="var(--text-muted)" />
              <p className="font-body text-xs mt-2 text-center px-8" style={{ color: "var(--text-muted)" }}>No drafts match “{draftQuery}”.</p>
            </div>
          )}
          </div>
        </div>
      ) : (
      <div className="grid grid-cols-3 gap-0.5 p-0.5">
        {gridItems.map((post) => (
          <div key={post.id} role="button" tabIndex={0} onClick={() => onOpenVideo?.(post)} onKeyDown={(e) => { if (e.key === "Enter") onOpenVideo?.(post); }} aria-label={`Watch ${post.caption || "pulse"}`} className="relative aspect-square cursor-pointer" style={mediaCellStyle(post.thumbnailUrl, post.gradient)}>
            {post.mediaType === "PHOTO" && (
              <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.55)" }} aria-label="Photo post">
                {post.photoUrls?.length > 1 ? <Images size={13} color="#fff" /> : <ImageIcon size={13} color="#fff" />}
              </span>
            )}
            <div className="absolute bottom-1 left-1 right-1">
              <p className="font-body text-[12px] truncate" style={{ color: "var(--text-primary)" }}>{post.caption}</p>
            </div>
          </div>
        ))}
        {sub === "saved" && savedItems.length === 0 && (
          <div className="col-span-3 flex flex-col items-center justify-center py-16">
            <Bookmark size={28} color="var(--text-muted)" />
            <p className="font-body text-xs mt-2 text-center px-8" style={{ color: "var(--text-muted)" }}>nothing saved yet — bookmark a pulse to keep it here</p>
          </div>
        )}
        {sub === "reposts" && repostItems.length === 0 && (
          <div className="col-span-3 flex flex-col items-center justify-center py-16">
            <Repeat2 size={28} color="var(--text-muted)" />
            <p className="font-body text-xs mt-2 text-center px-8" style={{ color: "var(--text-muted)" }}>nothing reposted yet — tap the repost button on a pulse to show it here</p>
          </div>
        )}
        {sub === "uploads" && uploadingPost && (
          <div className="relative aspect-square overflow-hidden flex flex-col items-center justify-center gap-3" style={{ background: "var(--surface-2)", border: "1px solid var(--hairline)" }} aria-label="Post processing">
            <Loader2 size={26} className="animate-spin" style={{ color: "var(--glint-1)" }} />
            <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Processing…</p>
          </div>
        )}
        {sub === "uploads" && myUploads.length === 0 && (
          <div className="col-span-3 flex flex-col items-center justify-center py-16">
            <Sparkles size={28} color="var(--text-muted)" />
            <p className="font-body text-xs mt-2 text-center px-8" style={{ color: "var(--text-muted)" }}>nothing posted yet — tap the create button to share your first pulse</p>
          </div>
        )}
      </div>
      )}
      </div>

      {editing && (
        <div className="absolute inset-0 z-40 flex flex-col justify-end">
          <div className="absolute inset-0" style={{ background: "rgba(5,5,7,0.6)" }} onClick={() => setEditing(false)} />
          <div className="relative rounded-t-3xl px-5 pt-3 pb-6 sheet-in max-h-[82%] overflow-y-scroll" style={{ background: "var(--surface)" }}>
            <div className="w-10 h-1 rounded-full mx-auto mb-4 flex-shrink-0" style={{ background: "rgba(255,255,255,0.15)" }} />
            <h2 className="font-display text-base font-bold mb-3" style={{ color: "var(--text-primary)" }}>Edit Profile/Appearance</h2>
            <input
              value={form.displayName}
              onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
              placeholder="Display name"
              maxLength={50}
              className="w-full rounded-full px-4 py-3 font-body text-sm outline-none mb-3"
              style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <textarea
              value={form.bio}
              onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value }))}
              placeholder="Bio"
              maxLength={200}
              rows={3}
              className="w-full rounded-2xl px-4 py-3 font-body text-sm outline-none resize-none"
              style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <div className="mt-3 rounded-2xl px-3.5 py-3" style={{ background: "var(--void)", border: "1px solid var(--hairline-strong)" }}>
              <p className="font-body text-[12px] font-bold" style={{ color: "var(--text-primary)" }}>Profile anthem</p>
              {currentUser.anthemTrackId ? (
                <div className="flex items-center gap-2 mt-2">
                  <Music2 size={14} style={{ color: "var(--glint-1)" }} className="flex-shrink-0" />
                  <p className="font-body text-[12px] flex-1 min-w-0 truncate" style={{ color: "var(--text-muted)" }}>
                    {currentUser.anthemTitle}{currentUser.anthemArtist ? ` — ${currentUser.anthemArtist}` : ""}
                  </p>
                  <button onClick={removeAnthem} disabled={anthemBusy} className="chip flex-shrink-0" style={{ height: 30 }}>Remove</button>
                </div>
              ) : (
                <p className="font-body text-[12px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                  Paste a Spotify track link — it plays on your profile.
                </p>
              )}
              <div className="flex items-center gap-2 mt-2">
                <input
                  value={anthemUrl}
                  onChange={(e) => setAnthemUrl(e.target.value)}
                  placeholder={currentUser.anthemTrackId ? "Replace with another link…" : "open.spotify.com/track/…"}
                  aria-label="Spotify track link"
                  inputMode="url"
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="flex-1 min-w-0 rounded-full px-3.5 py-2 font-body text-[12px] outline-none"
                  style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                />
                <button onClick={saveAnthem} disabled={anthemBusy || !anthemUrl.trim()} className="chip chip--solid flex-shrink-0" style={{ height: 30, opacity: anthemBusy || !anthemUrl.trim() ? 0.55 : 1 }}>
                  {anthemBusy ? "…" : "Set"}
                </button>
              </div>
              {anthemError && <p className="font-body text-[12px] mt-1.5" style={{ color: "var(--danger)" }}>{anthemError}</p>}
            </div>
            <div className="mt-4 pt-3 border-t" style={{ borderColor: "var(--hairline)" }}>
              <p className="font-body text-[12px] font-bold" style={{ color: "var(--text-primary)" }}>Appearance</p>
              <p className="font-body text-[12px] mb-2.5" style={{ color: "var(--text-muted)" }}>
                Your colours, fonts, avatar frame and banner show to everyone who visits your profile — this is your vibe.
              </p>
              {renderAppearanceSubPage({ currentUser, activeGlint1, activeGlint2, applyTheme, applyFontPair, applyProfileStyle, uploadBanner, clearBanner })}
            </div>
            {editError && <p className="font-body text-xs mt-2" style={{ color: "var(--glint-1)" }}>{editError}</p>}
            <div className="flex gap-2 mt-3">
              <button onClick={() => setEditing(false)} className="flex-1 py-2.5 rounded-full font-body text-sm font-semibold" style={{ color: "var(--text-muted)", background: "rgba(255,255,255,0.04)" }}>
                Cancel
              </button>
              <button
                onClick={saveEdit}
                disabled={saving}
                className="flex-1 py-2.5 rounded-full font-display text-sm font-bold"
                style={{ color: "var(--void)", background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", opacity: saving ? 0.6 : 1 }}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {listSheet && (
        <UserListSheet
          title={listSheet.type === "followers" ? "Followers" : "Following"}
          type={listSheet.type}
          userId={currentUser.id}
          currentUserId={currentUser.id}
          searchable
          onClose={() => setListSheet(null)}
          onFollowChange={() => api.getUserProfile(currentUser.id).then(setStats).catch(() => {})}
          onOpenProfile={onOpenUser}
        />
      )}

      {bannerEditorOpen && (
        <BannerEditor
          currentUser={currentUser}
          applyProfileStyle={applyProfileStyle}
          uploadBanner={uploadBanner}
          clearBanner={clearBanner}
          onClose={() => setBannerEditorOpen(false)}
        />
      )}

      {passportOpen && <PassportSheet passport={passport} stampDesigns={stampDesigns} onClose={() => setPassportOpen(false)} />}

      {avatarEditorOpen && (
        <AvatarEditor
          currentUser={currentUser}
          uploadAvatar={uploadAvatar}
          clearAvatar={clearAvatar}
          onClose={() => setAvatarEditorOpen(false)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ShareSheet — copy a link / native share. The share count only increments
// once an action actually completes, so the number on the post is real.
// ---------------------------------------------------------------------------

function ShareSheet({ pulseId, onClose, onShared }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const link = `${window.location.origin}/app#pulse-${pulseId}`;
  const canNativeShare = typeof navigator !== "undefined" && !!navigator.share;

  const recordShare = async () => {
    try {
      const result = await api.sharePulse(pulseId);
      onShared?.(result.sharesCount);
    } catch (err) {
      console.error("Failed to record share:", err);
    }
  };

  const handleCopy = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      await recordShare();
      setTimeout(onClose, 700);
    } catch (err) {
      console.error("Clipboard unavailable:", err);
      toast("Couldn’t copy the link", { tone: "error" });
      setBusy(false);
    }
  };

  const handleNative = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await navigator.share({ title: "A pulse on Sprkl", url: link });
      await recordShare();
      onClose();
    } catch {
      // user dismissed the share sheet — not an error, and no share counted
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <div className="absolute inset-0 overlay-in" style={{ background: "var(--scrim)" }} onClick={onClose} />
      <div className="relative rounded-t-3xl px-5 pt-3 pb-6 sheet-in" style={{ background: "var(--surface)" }}>
        <div className="w-10 h-1 rounded-full mx-auto mb-4" style={{ background: "rgba(255,255,255,0.15)" }} />
        <h2 className="font-display text-base font-bold mb-4" style={{ color: "var(--text-primary)" }}>Share</h2>
        <button onClick={handleCopy} className="flex items-center gap-3 w-full py-3">
          <div className="w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
            {copied ? <Check size={20} color="var(--void)" /> : <Link2 size={20} color="var(--void)" />}
          </div>
          <div className="text-left">
            <p className="font-body text-sm font-semibold" style={{ color: "var(--text-primary)" }}>{copied ? "Link copied" : "Copy link"}</p>
            <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{link}</p>
          </div>
        </button>
        {canNativeShare && (
          <button onClick={handleNative} className="flex items-center gap-3 w-full py-3">
            <div className="w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
              <Share2 size={19} color="var(--void)" />
            </div>
            <div className="text-left">
              <p className="font-body text-sm font-semibold" style={{ color: "var(--text-primary)" }}>Share via…</p>
              <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>your device's share menu</p>
            </div>
          </button>
        )}
        <button onClick={onClose} className="w-full mt-2 py-2.5 rounded-full font-body text-sm font-semibold" style={{ color: "var(--text-muted)", background: "rgba(255,255,255,0.04)" }}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// Opened from the feed's repost button. Reposting resurfaces the pulse on your
// profile; sharing a link stays one tap away.
function RepostSheet({ reposted, onToggle, onShare, onClose }) {
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <div className="absolute inset-0 overlay-in" style={{ background: "var(--scrim)" }} onClick={onClose} />
      <div className="relative rounded-t-3xl px-5 pt-3 pb-6 sheet-in" style={{ background: "var(--surface)" }}>
        <div className="w-10 h-1 rounded-full mx-auto mb-4" style={{ background: "rgba(255,255,255,0.15)" }} />
        <h2 className="font-display text-base font-bold mb-4" style={{ color: "var(--text-primary)" }}>Repost</h2>
        <button onClick={() => { onToggle(); onClose(); }} className="flex items-center gap-3 w-full py-3">
          <div className="w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: reposted ? "var(--accent-soft)" : "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }}>
            <Repeat2 size={20} color={reposted ? "var(--glint-1)" : "var(--void)"} />
          </div>
          <div className="text-left">
            <p className="font-body text-sm font-semibold" style={{ color: "var(--text-primary)" }}>{reposted ? "Undo repost" : "Repost to your profile"}</p>
            <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{reposted ? "Takes it off your profile" : "Shows it on your profile for people who can see you"}</p>
          </div>
        </button>
        <button onClick={onShare} className="flex items-center gap-3 w-full py-3">
          <div className="w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "rgba(255,255,255,0.06)" }}>
            <Share2 size={19} style={{ color: "var(--text-primary)" }} />
          </div>
          <div className="text-left">
            <p className="font-body text-sm font-semibold" style={{ color: "var(--text-primary)" }}>Share</p>
            <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>copy a link or send it elsewhere</p>
          </div>
        </button>
        <button onClick={onClose} className="w-full mt-2 py-2.5 rounded-full font-body text-sm font-semibold" style={{ color: "var(--text-muted)", background: "rgba(255,255,255,0.04)" }}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// FeedprintSheet — share your feed tuning ("algorithm") with a friend, or
// paste a friend's code to browse the feed through their lens.
// ---------------------------------------------------------------------------

function extractFeedprintCode(raw) {
  const s = String(raw || "").trim();
  const fromParam = s.match(/[?&]feedprint=([A-Za-z0-9]{4,12})/i);
  if (fromParam) return fromParam[1].toUpperCase();
  const clean = s.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return clean.slice(0, 12);
}

function FeedprintCard({ title, subtitle, snapshot }) {
  if (!snapshot) return null;
  const topics = snapshot.topics || [];
  const hashtags = snapshot.hashtags || [];
  const creators = snapshot.creators || [];
  const muted = snapshot.mutedTopics || [];
  const maxWeight = Math.max(1, ...topics.map((t) => t.weight || 1));

  return (
    <div className="rounded-2xl p-3.5" style={{ background: "var(--void)", border: "1px solid var(--hairline-strong)" }}>
      <div className="flex items-center justify-between mb-2">
        <div>
          <p className="font-display text-[14px] font-bold" style={{ color: "var(--text-primary)" }}>{title}</p>
          {subtitle && <p className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>{subtitle}</p>}
        </div>
        <span className="font-body text-[11px] px-2.5 py-1 rounded-full" style={{ background: "rgba(194,242,119,0.12)", color: "var(--glint-1)" }}>
          {snapshot.likedCount ?? 0} likes · {snapshot.savedCount ?? 0} saved
        </span>
      </div>

      {topics.length > 0 ? (
        <div className="mt-2.5">
          <p className="font-body text-[11px] mb-1.5" style={{ color: "var(--text-muted)" }}>Top topics</p>
          <div className="flex flex-col gap-1.5">
            {topics.map((t) => {
              const label = TOPICS.find((x) => x.id === t.id)?.label || t.id;
              const pct = Math.max(16, Math.round(((t.weight || 1) / maxWeight) * 100));
              return (
                <div key={t.id} className="flex items-center gap-2">
                  <span className="font-body text-[12px] w-20 truncate" style={{ color: "var(--text-primary)" }}>{label}</span>
                  <div className="flex-1 h-2 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.06)" }}>
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "linear-gradient(90deg, var(--glint-1), var(--glint-2))" }} />
                  </div>
                  <span className="font-body text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>{t.weight}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="font-body text-[12px] mt-1" style={{ color: "var(--text-muted)" }}>
          No topic signals yet — like or save a few pulses to shape your feedprint.
        </p>
      )}

      {hashtags.length > 0 && (
        <div className="mt-3">
          <p className="font-body text-[11px] mb-1.5" style={{ color: "var(--text-muted)" }}>Hashtags in rotation</p>
          <div className="flex flex-wrap gap-1.5">
            {hashtags.map((h) => (
              <span key={h.tag} className="font-body text-[11px] px-2.5 py-1 rounded-full" style={{ background: "var(--surface)", color: "var(--glint-1)", border: "1px solid var(--hairline)" }}>
                #{h.tag}
              </span>
            ))}
          </div>
        </div>
      )}

      {creators.length > 0 && (
        <div className="mt-3">
          <p className="font-body text-[11px] mb-1.5" style={{ color: "var(--text-muted)" }}>Creators in their orbit</p>
          <div className="flex flex-wrap gap-1.5">
            {creators.map((c) => (
              <span key={c.id} className="font-body text-[11px] px-2.5 py-1 rounded-full" style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline)" }}>
                @{c.username}
              </span>
            ))}
          </div>
        </div>
      )}

      {muted.length > 0 && (
        <p className="font-body text-[11px] mt-2.5" style={{ color: "var(--text-muted)" }}>
          Mutes: {muted.map((id) => TOPICS.find((x) => x.id === id)?.label || id).join(", ")}
        </p>
      )}
    </div>
  );
}

function FeedprintSheet({ currentUser, activeFeedprint, onApplyFeedprint, onClearFeedprint, onClose }) {
  const [preview, setPreview] = useState(null);
  const [myLinks, setMyLinks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [codeInput, setCodeInput] = useState(activeFeedprint?.code || "");
  const [lookedUp, setLookedUp] = useState(activeFeedprint || null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState(null);
  const [qrOpen, setQrOpen] = useState(null); // { code, label } | null
  const [scanOpen, setScanOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getFeedprintPreview(), api.getMyFeedprints()])
      .then(([snap, links]) => {
        if (cancelled) return;
        setPreview(snap);
        setMyLinks(links);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const copyCode = async (code) => {
    const shareText = `${window.location.origin}/app?feedprint=${code}`;
    try {
      await navigator.clipboard.writeText(shareText);
      toast(`Copied feedprint link (${code})`);
    } catch {
      toast(`Feedprint code: ${code}`);
    }
  };

  const handleCreate = async () => {
    setCreating(true);
    try {
      const created = await api.createFeedprint();
      setMyLinks((list) => [created, ...list]);
      await copyCode(created.code);
    } catch (err) {
      toast(err.message || "Couldn’t create feedprint", { tone: "error" });
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (code) => {
    try {
      await api.revokeFeedprint(code);
      setMyLinks((list) => list.filter((x) => x.code !== code));
      if (activeFeedprint?.code === code) onClearFeedprint?.();
      toast("Feedprint link revoked");
    } catch (err) {
      toast(err.message || "Couldn’t revoke link", { tone: "error" });
    }
  };

  const lookupCode = async (raw) => {
    const code = extractFeedprintCode(raw);
    if (!code || code.length < 4) {
      setLookupError("Enter an 8-character feedprint code or link");
      return;
    }
    setCodeInput(code);
    setLookupBusy(true);
    setLookupError(null);
    try {
      const found = await api.getFeedprint(code);
      setLookedUp(found);
    } catch (err) {
      setLookedUp(null);
      setLookupError(err.message || "No active feedprint with that code");
    } finally {
      setLookupBusy(false);
    }
  };

  const handleLookup = async (e) => {
    e?.preventDefault?.();
    await lookupCode(codeInput);
  };

  const handleApply = async (fp) => {
    if (!fp?.code) return;
    try {
      const applied = await api.applyFeedprint(fp.code);
      onApplyFeedprint?.({ ...fp, ...applied });
      toast(`Now browsing @${fp.owner?.username || "friend"}’s feedprint`);
      onClose?.();
    } catch (err) {
      toast(err.message || "Couldn’t apply that feedprint", { tone: "error" });
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <div className="absolute inset-0 overlay-in" style={{ background: "var(--scrim)" }} onClick={onClose} />
      <div className="relative rounded-t-3xl px-5 pt-3 pb-6 sheet-in max-h-[86%] overflow-y-scroll" style={{ background: "var(--surface)", scrollbarWidth: "none" }}>
        {qrOpen && (
          <div className="absolute inset-0 z-50 flex flex-col items-center justify-center px-6" style={{ background: "rgba(5,8,7,0.92)" }} onClick={() => setQrOpen(null)}>
            <div className="flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
              <FingerprintQr
                value={`${window.location.origin}/app?feedprint=${qrOpen.code}`}
                size={230}
                caption={`${qrOpen.label ? `${qrOpen.label} · ` : ""}${qrOpen.code}`}
              />
              <button onClick={() => setQrOpen(null)} className="mt-4 rounded-full px-5 py-2.5 font-display text-[13px] font-bold" style={{ background: "var(--surface-3)", color: "var(--text-primary)" }}>
                Close
              </button>
              <p className="font-body text-[11px] mt-2 text-center" style={{ color: "var(--text-muted)" }}>
                Point a phone camera at the code to open this feedprint.
              </p>
            </div>
          </div>
        )}
        {scanOpen && (
          <QrScanner
            title="Scan a feedprint"
            hint="Point the camera at a feedprint QR."
            onClose={() => setScanOpen(false)}
            onScan={(raw) => { setScanOpen(false); lookupCode(raw); }}
          />
        )}
        <div className="w-10 h-1 rounded-full mx-auto mb-3" style={{ background: "rgba(255,255,255,0.15)" }} />
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2">
            <Sparkles size={18} style={{ color: "var(--glint-1)" }} />
            <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>Feedprint</h2>
          </div>
          <button onClick={onClose} aria-label="Close feedprint" className="icon-button"><X size={18} style={{ color: "var(--text-primary)" }} /></button>
        </div>
        <p className="font-body text-[12px] mb-4" style={{ color: "var(--text-muted)" }}>
          Swap algorithms with a friend. Share a snapshot of what tunes your feed, or enter their code to see what’s being fed to them.
        </p>

        {activeFeedprint && (
          <div className="rounded-2xl p-3 mb-4 flex items-center justify-between gap-2" style={{ background: "rgba(194,242,119,0.1)", border: "1px solid var(--glint-1)" }}>
            <div className="min-w-0">
              <p className="font-display text-[13px] font-bold truncate" style={{ color: "var(--glint-1)" }}>
                Active: @{activeFeedprint.owner?.username}’s feedprint ({activeFeedprint.code})
              </p>
              <p className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>
                Your Discover feed is ranked through their interests.
              </p>
            </div>
            <button
              onClick={() => { onClearFeedprint?.(); onClose?.(); }}
              className="press font-display text-[12px] font-bold px-3 py-1.5 rounded-full flex-shrink-0"
              style={{ background: "var(--glint-1)", color: "var(--void)" }}
            >
              My feed
            </button>
          </div>
        )}

        {/* Try a friend's feedprint */}
        <form onSubmit={handleLookup} className="mb-4">
          <p className="font-display text-[13px] font-bold mb-1.5" style={{ color: "var(--text-primary)" }}>
            Try a friend’s feedprint
          </p>
          <div className="flex items-center gap-2">
            <input
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="Enter code or paste link (e.g. K7P4M9X2)"
              aria-label="Friend's feedprint code"
              autoCapitalize="characters"
              autoCorrect="off"
              className="flex-1 min-w-0 rounded-full px-3.5 py-2.5 font-body text-[13px] outline-none"
              style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <button
              type="submit"
              disabled={lookupBusy}
              className="chip chip--solid flex-shrink-0"
              style={{ height: 40, opacity: lookupBusy ? 0.5 : 1 }}
            >
              {lookupBusy ? "…" : "Inspect"}
            </button>
            <button
              type="button"
              onClick={() => setScanOpen(true)}
              aria-label="Scan a feedprint QR"
              className="icon-button flex-shrink-0"
              style={{ width: 40, height: 40 }}
            >
              <ScanLine size={17} style={{ color: "var(--glint-1)" }} />
            </button>
          </div>
          {lookupError && <p className="font-body text-[12px] mt-1.5" style={{ color: "var(--danger)" }}>{lookupError}</p>}
        </form>

        {lookedUp && (
          <div className="mb-5">
            <FeedprintCard
              title={`@${lookedUp.owner?.username || "friend"}’s feedprint`}
              subtitle={`Code ${lookedUp.code} · ${lookedUp.views ?? 1} views · ${lookedUp.applies ?? 0} tries`}
              snapshot={lookedUp.snapshot}
            />
            <div className="flex items-center gap-2 mt-2.5">
              <button
                onClick={() => handleApply(lookedUp)}
                className="press flex-1 py-3 rounded-full font-display text-[13px] font-bold"
                style={{ background: "linear-gradient(135deg, var(--glint-1), var(--glint-2))", color: "var(--void)" }}
              >
                Browse @{lookedUp.owner?.username || "friend"}’s feed
              </button>
              <button
                onClick={() => setQrOpen({ code: lookedUp.code, label: `@${lookedUp.owner?.username || "friend"}` })}
                aria-label="Show feedprint QR"
                className="icon-button flex-shrink-0"
                style={{ width: 46, height: 46 }}
              >
                <QrCode size={18} style={{ color: "var(--glint-1)" }} />
              </button>
            </div>
          </div>
        )}

        {/* Your own feedprint */}
        <div className="pt-3 border-t" style={{ borderColor: "var(--hairline)" }}>
          <div className="flex items-center justify-between mb-2">
            <p className="font-display text-[13px] font-bold" style={{ color: "var(--text-primary)" }}>
              Your feedprint
            </p>
            <button
              onClick={handleCreate}
              disabled={creating || loading}
              className="chip chip--solid"
              style={{ height: 34, opacity: creating || loading ? 0.5 : 1 }}
            >
              <Share2 size={13} />
              {creating ? "Creating…" : "Share my feedprint"}
            </button>
          </div>

          {loading ? (
            <div className="py-6 flex items-center justify-center">
              <Loader2 size={18} className="animate-spin" style={{ color: "var(--text-muted)" }} />
            </div>
          ) : (
            <FeedprintCard
              title={`@${currentUser?.username || "you"}`}
              subtitle="Frozen snapshot when you share; your private DMs and watch history are never included"
              snapshot={preview}
            />
          )}

          {myLinks.length > 0 && (
            <div className="mt-3">
              <p className="font-body text-[11px] mb-1.5" style={{ color: "var(--text-muted)" }}>Active shared links</p>
              <div className="flex flex-col gap-1.5">
                {myLinks.map((row) => (
                  <div key={row.code} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl" style={{ background: "var(--void)", border: "1px solid var(--hairline)" }}>
                    <div className="min-w-0">
                      <p className="font-display text-[13px] font-bold tracking-wider" style={{ color: "var(--glint-1)" }}>{row.code}</p>
                      <p className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {row.views ?? 0} views · {row.applies ?? 0} tries
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => setQrOpen({ code: row.code, label: "Your feedprint" })} className="chip !py-1 !text-[11px]">
                        <QrCode size={12} /> QR
                      </button>
                      <button onClick={() => copyCode(row.code)} className="chip !py-1 !text-[11px]">
                        <Copy size={12} /> Copy
                      </button>
                      <button onClick={() => handleRevoke(row.code)} aria-label={`Revoke ${row.code}`} className="chip !py-1 !text-[11px]" style={{ color: "var(--danger)" }}>
                        Revoke
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// UserProfileScreen — someone else's (or your own) profile, backed by
// GET /users/:id: real follower/following/upload counts and uploads grid,
// with follow/unfollow.
// ---------------------------------------------------------------------------

// A bottom-sheet list of a profile's followers or following, with follow
// buttons, opened from the profile's follower/following counts.
function UserListSheet({ title, type, userId, currentUserId, searchable = true, onClose, onFollowChange, onOpenProfile }) {
  const [users, setUsers] = useState(null);
  const [pending, setPending] = useState({});
  const [query, setQuery] = useState("");
  const canSearch = searchable || userId === currentUserId;
  const filteredUsers = (users ?? []).filter((u) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return u.username.toLowerCase().includes(q) || (u.displayName ?? "").toLowerCase().includes(q);
  });

  useEffect(() => {
    let cancelled = false;
    setUsers(null);
    const fetcher = type === "followers" ? api.getFollowers(userId) : api.getFollowing(userId);
    fetcher
      .then((list) => { if (!cancelled) setUsers(list); })
      .catch(() => { if (!cancelled) setUsers([]); });
    return () => { cancelled = true; };
  }, [type, userId]);

  const toggle = async (u) => {
    const wasFollowing = u.isFollowingByMe;
    setPending((p) => ({ ...p, [u.id]: true }));
    try {
      if (wasFollowing) {
        await api.unfollowUser(u.id);
        setUsers((list) => (list ?? []).map((x) => (x.id === u.id ? { ...x, isFollowingByMe: false } : x)));
      } else {
        const result = await api.followUser(u.id);
        setUsers((list) => (list ?? []).map((x) => (x.id === u.id ? { ...x, isFollowingByMe: !result.requested } : x)));
      }
      onFollowChange?.();
    } catch (err) {
      toast(err.message || "Couldn’t update follow", { tone: "error" });
    } finally {
      setPending((p) => { const n = { ...p }; delete n[u.id]; return n; });
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <div className="absolute inset-0 overlay-in" style={{ background: "var(--scrim)" }} onClick={onClose} />
      <div className="relative bottom-sheet sheet-in flex flex-col max-h-[82%]" style={{ background: "var(--void)" }}>
        <div className="px-4 pt-3"><div className="sheet-grabber" /></div>
        <div className="flex items-center justify-between px-4 pb-2">
          <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>{title}</h2>
          <button onClick={onClose} aria-label="Close" className="icon-button" style={{ width: 40, height: 40 }}><X size={20} style={{ color: "var(--text-primary)" }} /></button>
        </div>

        {canSearch && (
          <div className="px-4 pb-2">
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-full" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)" }}>
              <Search size={15} style={{ color: "var(--text-muted)" }} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${type}`}
                aria-label={`Search ${type}`}
                className="flex-1 min-w-0 bg-transparent outline-none font-body text-[13px]"
                style={{ color: "var(--text-primary)" }}
              />
              {query && <button onClick={() => setQuery("")} aria-label="Clear search" className="press"><X size={14} style={{ color: "var(--text-muted)" }} /></button>}
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto sheet-scroll px-2 pb-6">
          {users === null && <p className="font-body text-xs px-4 py-6" style={{ color: "var(--text-muted)" }}>Loading…</p>}
          {users !== null && users.length === 0 && (
            <p className="font-body text-xs px-4 py-6" style={{ color: "var(--text-muted)" }}>
              {type === "followers" ? "No followers yet." : "Not following anyone yet."}
            </p>
          )}
          {users !== null && users.length > 0 && filteredUsers.length === 0 && (
            <p className="font-body text-xs px-4 py-6" style={{ color: "var(--text-muted)" }}>
              No matches for “{query.trim()}”.
            </p>
          )}
          {filteredUsers.map((u) => (
            <div key={u.id} className="list-row">
              <button
                onClick={() => onOpenProfile?.(u.id)}
                className="flex items-center gap-3 flex-1 min-w-0 text-left"
                aria-label={`View @${u.username}'s profile`}
              >
                <span className="relative w-11 h-11 rounded-full flex-shrink-0 overflow-hidden flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${gradientFor(u.id)[0]}, ${gradientFor(u.id)[1]})` }}>
                  <User size={18} style={{ color: "var(--void)" }} />
                  {avatarSrc(u.avatarUrl) && (
                    <img
                      src={avatarSrc(u.avatarUrl)}
                      alt=""
                      className="absolute inset-0 w-full h-full object-cover"
                      onError={(e) => { e.currentTarget.style.display = "none"; }}
                    />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="font-body text-[13px] font-semibold truncate block" style={{ color: "var(--text-primary)" }}>@{u.username}{u.verifiedAt && <VerifiedBadge size={12} />}</span>
                  <span className="font-body text-[12px] truncate block" style={{ color: "var(--text-muted)" }}>{u.displayName || ""}</span>
                </span>
              </button>
              {u.id !== currentUserId && (
                <button
                  onClick={() => toggle(u)}
                  disabled={pending[u.id]}
                  className={`chip flex-shrink-0 ${u.isFollowingByMe ? "" : "chip--solid"}`}
                >
                  {u.isFollowingByMe ? "Following" : "Follow"}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function UserProfileScreen({ userId, onClose, onOpenPulse, onFollowChange, onOpenDm, onOpenProfile, currentUserId, viewerRole, passport, stampDesigns, onCollectStamp }) {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [doing, setDoing] = useState(false);
  const [notice, setNotice] = useState(null);
  const [listSheet, setListSheet] = useState(null); // { type } | null
  const [contentTab, setContentTab] = useState("uploads"); // 'uploads' | 'reposts'
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [suspendReason, setSuspendReason] = useState("");
  const [suspendDays, setSuspendDays] = useState(7);
  const [suspendBusy, setSuspendBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.getUserProfile(userId)
      .then((p) => { if (!cancelled) setProfile(p); })
      .catch((err) => { if (!cancelled) setError(err.message || "Couldn’t load profile"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [userId]);

  const toggleFollow = async () => {
    if (!profile) return;
    setNotice(null);
    // "Requested" is a pending follow request to a private account — tapping
    // it withdraws the request (the unfollow endpoint also cancels requests).
    if (profile.hasRequestedFollow) {
      const before = profile;
      setProfile((p) => ({ ...p, hasRequestedFollow: false }));
      try {
        await api.unfollowUser(profile.id);
        onFollowChange?.();
      } catch (err) {
        setProfile(before);
      }
      return;
    }

    const next = !profile.isFollowingByMe;
    setProfile((p) => ({ ...p, isFollowingByMe: next, followersCount: Math.max(0, p.followersCount + (next ? 1 : -1)) }));
    try {
      const result = next ? await api.followUser(profile.id) : await api.unfollowUser(profile.id);
      // Private account → request, not an instant follow.
      if (result.requested) {
        setProfile((p) => ({
          ...p,
          isFollowingByMe: false,
          hasRequestedFollow: true,
          followersCount: Math.max(0, p.followersCount - 1),
        }));
      }
      onFollowChange?.();
    } catch (err) {
      setProfile((p) => ({
        ...p,
        isFollowingByMe: !next,
        followersCount: Math.max(0, p.followersCount + (next ? -1 : 1)),
      }));
      console.error("Failed to toggle follow:", err);
      toast("Couldn’t update follow — try again", { tone: "error" });
    }
  };

  const doBlock = async () => {
    if (!profile) return;
    setDoing(true); setNotice(null);
    try {
      await api.blockUser(profile.id);
      // Blocking hides their content everywhere — close the profile and let
      // the app refetch so the feed/circles update immediately.
      onClose?.();
      onFollowChange?.();
    } catch (err) {
      setNotice(err.message || "Couldn’t block this user");
    } finally {
      setDoing(false); setActionsOpen(false);
    }
  };

  const doMute = async () => {
    if (!profile) return;
    setDoing(true); setNotice(null);
    try {
      if (profile.isMutedByMe) await api.unmuteUser(profile.id);
      else await api.muteUser(profile.id);
      setProfile((p) => ({ ...p, isMutedByMe: !p.isMutedByMe }));
      setNotice(profile.isMutedByMe ? "Unmuted." : "Muted — their content won’t reach you");
      onFollowChange?.();
    } catch (err) {
      setNotice(err.message || "Couldn’t change mute state");
    } finally {
      setDoing(false); setActionsOpen(false);
    }
  };

  const doSuspend = async () => {
    if (!suspendReason.trim()) return;
    setSuspendBusy(true);
    try {
      await api.suspendUser(profile.id, suspendReason.trim(), suspendDays);
      setSuspendOpen(false);
      setSuspendReason("");
      setNotice(`Suspended @${profile.username} for ${suspendDays} days.`);
      onFollowChange?.();
    } catch (err) {
      setNotice(err.message || "Couldn’t suspend this user");
    } finally {
      setSuspendBusy(false);
    }
  };

  const doUnsuspend = async () => {
    setDoing(true);
    try {
      await api.unsuspendUser(profile.id);
      setNotice(`Unsuspended @${profile.username}.`);
      onFollowChange?.();
    } catch (err) {
      setNotice(err.message || "Couldn’t unsuspend this user");
    } finally {
      setDoing(false);
      setActionsOpen(false);
    }
  };

  const followLabel = profile?.hasRequestedFollow ? "Requested"
    : profile?.isFollowingByMe ? "Following"
    : profile?.isPrivate ? "Request" : "Follow";
  const followActiveStyle = profile?.hasRequestedFollow || profile?.isFollowingByMe;

  return (
    <div className="absolute inset-0 z-30 flex flex-col" style={{ background: "var(--void)", ...(profile ? profileThemeVars(profile.themeGlint1, profile.themeGlint2, profile.fontDisplay, profile.fontBody) : {}) }}>
      <div className="panel-header panel-header--overlay">
        <button onClick={onClose} aria-label="Close" className="icon-button"><ArrowLeft size={20} style={{ color: "var(--text-primary)" }} /></button>
        <h2 className="font-display text-[18px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>Profile</h2>
        <div style={{ width: 44 }} aria-hidden="true" />
      </div>

      <div className="flex-1 overflow-y-scroll" style={{ scrollbarWidth: "none" }}>
        {loading && <p className="font-body text-xs text-center py-12" style={{ color: "var(--text-muted)" }}>loading…</p>}
        {!loading && error && <p className="font-body text-xs text-center py-12 px-8" style={{ color: "var(--text-muted)" }}>{error}</p>}
        {!loading && profile && (
          <>
            <ProfileBanner banner={profile.banner} bannerUrl={profile.bannerUrl} focusX={profile.bannerFocusX} focusY={profile.bannerFocus} zoom={profile.bannerZoom} />
            <div
              className="flex flex-col items-center pt-4 pb-4 px-4"
              style={{
                marginTop: (profile.banner && profile.banner !== "none") || profile.bannerUrl ? "-72px" : undefined,
                paddingTop: (profile.banner && profile.banner !== "none") || profile.bannerUrl ? undefined : 72,
              }}
            >
              <div className="relative">
                <AvatarFrame frame={profile.frame} style={{ "--avatar-core": `linear-gradient(135deg, ${gradientFor(profile.id)[0]}, ${gradientFor(profile.id)[1]})` }}>
                  <div className="w-24 h-24 rounded-full overflow-hidden flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${gradientFor(profile.id)[0]}, ${gradientFor(profile.id)[1]})` }}>
                    {avatarSrc(profile.avatarUrl)
                      ? <img src={avatarSrc(profile.avatarUrl)} alt="" className="w-full h-full object-cover" />
                      : <User size={34} color="var(--void)" />}
                  </div>
                </AvatarFrame>
                <StampWidget profile={profile} passport={passport} stampDesigns={stampDesigns} onCollect={onCollectStamp} />
              </div>
              <p className="font-display text-[18px] font-bold mt-2 flex items-center gap-1.5" style={{ color: "var(--text-primary)", letterSpacing: "-0.01em" }}>
                @{profile.username}
                {profile.verifiedAt && <VerifiedBadge size={15} />}
                {profile.isPrivate && <Lock size={13} style={{ color: "var(--text-muted)" }} />}
              </p>
              {profile.displayName && profile.displayName !== profile.username && (
                <p className="font-body text-[12px] mt-0.5" style={{ color: "var(--text-primary)" }}>{profile.displayName}</p>
              )}
              {profile.bio && <p className="font-body text-[12px] mt-1 text-center text-pretty" style={{ color: "var(--text-muted)" }}>{profile.bio}</p>}
              {!profile.isMe && (profile.online || profile.lastSeenAt) && (
                <p className="font-body text-[11px] mt-1 flex items-center justify-center gap-1.5" style={{ color: "var(--text-muted)" }}>
                  <PresenceDot online={profile.online} size={8} />
                  {profile.online ? "Online now" : `Active ${timeAgo(profile.lastSeenAt)}`}
                </p>
              )}

              <div className="flex items-center gap-6 mt-4">
                <div className="flex flex-col items-center">
                  <span className="font-display text-sm font-bold" style={{ color: "var(--text-primary)" }}>{profile.uploadsCount}</span>
                  <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>uploads</span>
                </div>
                <button className="flex flex-col items-center" onClick={() => setListSheet({ type: "followers" })} aria-label="View followers">
                  <span className="font-display text-sm font-bold" style={{ color: "var(--text-primary)" }}>{formatCount(profile.followersCount)}</span>
                  <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>followers</span>
                </button>
                <button className="flex flex-col items-center" onClick={() => setListSheet({ type: "following" })} aria-label="View following">
                  <span className="font-display text-sm font-bold" style={{ color: "var(--text-primary)" }}>{formatCount(profile.followingCount)}</span>
                  <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>following</span>
                </button>
              </div>

              {profile.anthemTrackId && (
                <div className="w-full mt-4">
                  <AnthemCard anthem={{ trackId: profile.anthemTrackId, title: profile.anthemTitle, artist: profile.anthemArtist, artwork: profile.anthemArtwork, preview: profile.anthemPreview }} />
                </div>
              )}

              {profile.isMe ? (
                <button onClick={onClose} className="mt-4 font-body text-[12px] font-semibold px-5 py-2 rounded-full" style={{ color: "var(--text-primary)", background: "rgba(255,255,255,0.06)" }}>
                  This is you
                </button>
              ) : (
                <div className="relative mt-4 flex items-center gap-2">
                  <button
                    onClick={toggleFollow}
                    className="font-display text-[12px] font-bold px-6 py-2 rounded-full"
                    style={
                      followActiveStyle
                        ? { color: "var(--text-primary)", background: "rgba(255,255,255,0.06)" }
                        : { color: "var(--void)", background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))" }
                    }
                  >
                    {followLabel}
                  </button>
                  <button
                    onClick={() => onOpenDm(profile.id)}
                    className="w-9 h-9 rounded-full flex items-center justify-center"
                    title="Message"
                    style={{ background: "rgba(255,255,255,0.06)" }}
                  >
                    <Send size={16} style={{ color: "var(--text-primary)" }} />
                  </button>
                  <button
                    onClick={() => { setActionsOpen((v) => !v); setNotice(null); }}
                    className="w-9 h-9 rounded-full flex items-center justify-center"
                    style={{ background: "rgba(255,255,255,0.06)" }}
                  >
                    <MoreHorizontal size={16} style={{ color: "var(--text-primary)" }} />
                  </button>

                  {actionsOpen && (
                    <div className="absolute right-0 top-10 z-40 w-48 rounded-xl p-1.5" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)", boxShadow: "0 12px 30px rgba(0,0,0,0.5)" }}>
                      <button
                        onClick={doMute}
                        disabled={doing}
                        className="w-full text-left px-3 py-2 rounded-lg font-body text-[12px]"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {profile.isMutedByMe ? "Unmute" : "Mute"} {profile.displayName || `@${profile.username}`}
                      </button>
                      <button
                        onClick={doBlock}
                        disabled={doing}
                        className="w-full text-left px-3 py-2 rounded-lg font-body text-[12px]"
                        style={{ color: "var(--glint-1)" }}
                      >
                        Block @{profile.username}
                      </button>
                      {(viewerRole === "MODERATOR" || viewerRole === "ADMIN") && (
                        <button
                          onClick={() => {
                            if (profile.suspendedUntil && new Date(profile.suspendedUntil).getTime() > Date.now()) doUnsuspend();
                            else { setSuspendOpen(true); setActionsOpen(false); }
                          }}
                          disabled={doing}
                          className="w-full text-left px-3 py-2 rounded-lg font-body text-[12px]"
                          style={{ color: "var(--danger)" }}
                        >
                          {profile.suspendedUntil && new Date(profile.suspendedUntil).getTime() > Date.now() ? "Unsuspend account" : "Suspend account"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {notice && <p className="font-body text-[12px] mt-2 text-center" style={{ color: "var(--text-muted)" }}>{notice}</p>}
              {profile.isPrivate && !profile.isMe && !profile.isFollowingByMe && (
                <p className="font-body text-[12px] mt-2 text-center" style={{ color: "var(--text-muted)" }}>
                  {profile.hasRequestedFollow ? "Follow request sent — they'll decide." : "This account is private. Follow them to see their posts."}
                </p>
              )}
            </div>

            <div className="flex items-center justify-center border-t py-3" style={{ borderColor: "var(--hairline)" }}>
              <div className="seg-tabs" role="group" aria-label="Profile content">
                <button onClick={() => setContentTab("uploads")} aria-pressed={contentTab === "uploads"} className={`seg-tab ${contentTab === "uploads" ? "is-active" : ""}`}>
                  <span className="inline-flex items-center gap-1.5"><Sparkles size={13} /> Uploads</span>
                </button>
                <button onClick={() => setContentTab("reposts")} aria-pressed={contentTab === "reposts"} className={`seg-tab ${contentTab === "reposts" ? "is-active" : ""}`}>
                  <span className="inline-flex items-center gap-1.5"><Repeat2 size={13} /> Reposts</span>
                </button>
              </div>
            </div>
            {!profile.canViewContent ? (
              <div className="col-span-full flex flex-col items-center justify-center py-16 px-8">
                <Lock size={28} color="var(--text-muted)" />
                <p className="font-body text-xs mt-2 text-center" style={{ color: "var(--text-muted)" }}>
                  This account is private — uploads are only visible to accepted followers.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-0.5 p-0.5">
                {(contentTab === "uploads" ? profile.uploads : profile.reposts).map((post) => (
                  <button
                    key={post.id}
                    onClick={() => onOpenPulse?.(post.id)}
                    className="relative aspect-square"
                    style={mediaCellStyle(api.mediaUrl(post.thumbnailKey), gradientFor(post.id))}
                  >
                    <div className="absolute bottom-1 left-1 right-1">
                      <p className="font-body text-[12px] truncate" style={{ color: "#fff" }}>{post.caption}</p>
                    </div>
                  </button>
                ))}
                {(contentTab === "uploads" ? profile.uploads : profile.reposts).length === 0 && (
                  <div className="col-span-3 flex flex-col items-center justify-center py-16">
                    {contentTab === "uploads" ? <Sparkles size={28} color="var(--text-muted)" /> : <Repeat2 size={28} color="var(--text-muted)" />}
                    <p className="font-body text-xs mt-2 text-center px-8" style={{ color: "var(--text-muted)" }}>
                      {contentTab === "uploads" ? "no uploads yet" : "nothing reposted yet"}
                    </p>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {listSheet && profile && (
        <UserListSheet
          title={listSheet.type === "followers" ? "Followers" : "Following"}
          type={listSheet.type}
          userId={profile.id}
          currentUserId={currentUserId}
          searchable={profile.searchableFollowLists !== false}
          onClose={() => setListSheet(null)}
          onFollowChange={onFollowChange}
          onOpenProfile={(id) => { setListSheet(null); onOpenProfile?.(id); }}
        />
      )}

      {suspendOpen && profile && (
        <div className="absolute inset-0 z-40 flex flex-col justify-end">
          <div className="absolute inset-0 overlay-in" style={{ background: "var(--scrim)" }} onClick={() => setSuspendOpen(false)} />
          <div className="relative bottom-sheet sheet-in px-5 pt-4 pb-6" style={{ background: "var(--void)" }}>
            <h2 className="font-display text-[18px] font-bold mb-1" style={{ color: "var(--text-primary)" }}>Suspend @{profile.username}</h2>
            <p className="font-body text-[12px] mb-3" style={{ color: "var(--text-muted)" }}>The reason is shown to them, so write clearly.</p>
            <textarea
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Reason for suspension…"
              rows={3}
              className="w-full rounded-2xl px-4 py-3 font-body text-[14px] outline-none resize-none mb-3"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <div className="flex gap-2 mb-4">
              {[7, 30, 365].map((d) => (
                <button key={d} onClick={() => setSuspendDays(d)} aria-pressed={suspendDays === d} className={`chip ${suspendDays === d ? "chip--solid" : ""}`}>{d} days</button>
              ))}
            </div>
            <div className="flex gap-2">
              <button onClick={() => setSuspendOpen(false)} className="flex-1 chip" style={{ height: 46 }}>Cancel</button>
              <button
                onClick={doSuspend}
                disabled={!suspendReason.trim() || suspendBusy}
                className="flex-1 chip"
                style={{ height: 46, background: "var(--danger)", color: "#fff", borderColor: "transparent", opacity: suspendReason.trim() ? 1 : 0.5 }}
              >
                {suspendBusy ? "Suspending…" : "Suspend"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Auth — login/signup screen shown when there's no valid session
// ---------------------------------------------------------------------------

// Shown when the account is under an active suspension — the moderator's
// written reason and when it lifts, so the user always knows why.
function SuspendedScreen({ suspendedUntil, reason, onLogout }) {
  const until = suspendedUntil ? new Date(suspendedUntil) : null;
  return (
    <div className="h-full w-full flex flex-col items-center justify-center px-8 text-center" style={{ background: "var(--void)" }}>
      <div className="flex flex-col items-center gap-3 mb-6">
        <GlintMark size={56} />
        <span className="font-display text-[24px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.02em" }}>sprkl</span>
      </div>
      <ShieldAlert size={32} style={{ color: "var(--danger)" }} />
      <h1 className="font-display text-[18px] font-bold mt-3" style={{ color: "var(--text-primary)" }}>Your account is suspended</h1>
      {reason && (
        <p className="font-body text-[13px] mt-3 max-w-[260px] leading-relaxed" style={{ color: "var(--text-primary)" }}>{reason}</p>
      )}
      <p className="font-body text-[12px] mt-3" style={{ color: "var(--text-muted)" }}>
        {until ? `Suspended until ${until.toLocaleDateString()} at ${until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "This suspension is indefinite."}
      </p>
      <p className="font-body text-[12px] mt-3 max-w-[280px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
        If you believe this is a mistake, you can appeal from the moderation section once the suspension lifts, or contact support.
      </p>
      <button onClick={onLogout} className="chip mt-6">Log out</button>
    </div>
  );
}

// ConnectScreen — the first screen a fresh install sees, before login or
// registration. One big "Connect to Sprkl" for the normal path, and an always-
// visible custom-server section so self-hosters and our own device builds can
// point the app somewhere else without a rebuild (the choice is saved in
// localStorage; changing it reloads the page so every module re-reads it).
function ConnectScreen({ onConnected }) {
  const [customUrl, setCustomUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const active = activeServer();

  const connectDefault = () => {
    markConnected();
    onConnected();
  };

  const connectCustom = async (e) => {
    e.preventDefault();
    setError(null);
    const base = customUrl.trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(base)) {
      setError("Enter the full address, starting with http:// or https://");
      return;
    }
    setBusy(true);
    try {
      // A Sprkl API answers /auth/me without a token with a 401 — anything
      // else means the address isn’t a Sprkl server.
      const res = await fetch(`${base}/auth/me`);
      if (res.status !== 401) {
        setError("That address answered, but it isn’t a Sprkl server");
        setBusy(false);
        return;
      }
      saveCustomServer(base);
      window.location.reload();
    } catch {
      setError("Couldn’t reach a Sprkl server at that address");
      setBusy(false);
    }
  };

  return (
    <div className="h-full w-full overflow-y-auto px-7" style={{ background: "var(--void)", scrollbarWidth: "none" }}>
      <div className="min-h-full flex flex-col items-center justify-center py-8">
      <div className="flex items-center gap-2 mb-2">
        <GlintMark />
        <span className="font-display text-[24px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.02em" }}>sprkl</span>
      </div>
      <p className="font-body text-[12px] text-center mb-9" style={{ color: "var(--text-muted)" }}>
        your pulses. your circles. your rules.
      </p>

      <button
        onClick={connectDefault}
        className="press w-full rounded-full py-3.5 font-display text-sm font-bold"
        style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}
      >
        Connect to Sprkl
      </button>
      <p className="font-body text-[12px] mt-1.5" style={{ color: "var(--text-muted)" }}>{active.api}</p>

      <div className="w-full flex items-center gap-3 my-6" aria-hidden="true">
        <div className="flex-1 h-px" style={{ background: "var(--hairline)" }} />
        <span className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>or</span>
        <div className="flex-1 h-px" style={{ background: "var(--hairline)" }} />
      </div>

      <form onSubmit={connectCustom} className="w-full">
        <p className="font-body text-[12px] font-bold mb-2" style={{ color: "var(--text-primary)" }}>Custom server</p>
        <p className="font-body text-[12px] mb-2.5" style={{ color: "var(--text-muted)" }}>
          Point the app at your own Sprkl server — self-hosted, a friend's, or this machine over your network.
        </p>
        <input
          value={customUrl}
          onChange={(e) => setCustomUrl(e.target.value)}
          placeholder="https://your-server.example.com"
          aria-label="Custom server address"
          inputMode="url"
          enterKeyHint="go"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="w-full rounded-full px-4 py-3 font-body text-sm outline-none mb-2.5"
          style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
        />
        <button
          type="submit"
          disabled={busy || !customUrl.trim()}
          className="press w-full rounded-full py-3 font-display text-[13px] font-bold"
          style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)", opacity: busy || !customUrl.trim() ? 0.55 : 1 }}
        >
          {busy ? "Checking…" : "Use this server"}
        </button>
        {error && <p className="font-body text-[12px] mt-2 text-center" style={{ color: "var(--danger)" }}>{error}</p>}
      </form>
      </div>
    </div>
  );
}

function BusinessApplyScreen({ onBack }) {
  const [form, setForm] = useState({
    businessName: "",
    contactName: "",
    email: "",
    category: "Brand or company",
    website: "",
    social: "",
    desiredUsername: "",
    note: "",
  });
  const [state, setState] = useState("idle"); // idle | sending | done
  const [error, setError] = useState(null);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (state === "sending") return;
    setState("sending");
    setError(null);
    try {
      await api.applyForBusiness({
        ...form,
        desiredUsername: form.desiredUsername.toLowerCase().replace(/[^a-z0-9_.]/g, ""),
      });
      setState("done");
    } catch (err) {
      setError(err.message || "Couldn’t send that application");
      setState("idle");
    }
  };

  if (state === "done") {
    return (
      <div className="relative h-full w-full flex flex-col justify-center px-6" style={{ background: "var(--void)" }}>
        <div className="flex flex-col items-center text-center gap-3">
          <div className="w-14 h-14 rounded-full grid place-items-center" style={{ background: "var(--accent-soft)", color: "var(--glint-1)" }}>
            <ShieldCheck size={26} />
          </div>
          <h1 className="font-display text-[24px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.02em" }}>Application received</h1>
          <p className="font-body text-[13px] leading-relaxed max-w-[34ch]" style={{ color: "var(--text-muted)" }}>
            We review business applications by hand. If it is a fit, we will follow up at <strong style={{ color: "var(--text-primary)" }}>{form.email}</strong>.
          </p>
          <button onClick={onBack} className="press rounded-full px-5 py-2.5 font-display text-sm font-bold mt-2" style={{ background: "var(--gradient)", color: "var(--void)" }}>
            Back to sign in
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full flex flex-col justify-center px-6 py-6" style={{ background: "var(--void)" }}>
      <button onClick={onBack} aria-label="Back to sign in" className="icon-button absolute top-3 left-3" style={{ color: "var(--text-primary)" }}>
        <ArrowLeft size={20} />
      </button>
      <div className="flex flex-col items-center gap-1 mb-4">
        <GlintMark size={52} />
        <h1 className="font-display text-[24px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.02em" }}>Business account</h1>
        <p className="font-body text-[12px] text-center leading-relaxed max-w-[36ch]" style={{ color: "var(--text-muted)" }}>
          For teams, brands, venues, and public-facing creators. Personal accounts are free and instant; this form is reviewed by a person.
        </p>
      </div>

      <form onSubmit={submit} className="flex flex-col gap-2.5">
        <input value={form.businessName} onChange={set("businessName")} placeholder="Business or brand name" aria-label="Business or brand name" required maxLength={80} className="rounded-full px-4 py-2.5 font-body text-sm outline-none" style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
        <input value={form.contactName} onChange={set("contactName")} placeholder="Contact name" aria-label="Contact name" required maxLength={80} className="rounded-full px-4 py-2.5 font-body text-sm outline-none" style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
        <input value={form.email} onChange={set("email")} type="email" placeholder="Work email" aria-label="Work email" required className="rounded-full px-4 py-2.5 font-body text-sm outline-none" style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
        <select value={form.category} onChange={set("category")} aria-label="Account category" className="rounded-full px-4 py-2.5 font-body text-sm outline-none" style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}>
          {["Brand or company", "Creator or public figure", "Media or publication", "Sports or team", "Music or artist", "Venue or event", "Nonprofit", "Other"].map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <div className="flex gap-2">
          <input value={form.website} onChange={set("website")} placeholder="Website (optional)" aria-label="Website" className="flex-1 min-w-0 rounded-full px-4 py-2.5 font-body text-sm outline-none" style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
          <input value={form.social} onChange={set("social")} placeholder="@social" aria-label="Social handle" className="w-[38%] rounded-full px-4 py-2.5 font-body text-sm outline-none" style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
        </div>
        <input value={form.desiredUsername} onChange={set("desiredUsername")} placeholder="Desired username (optional)" aria-label="Desired username" maxLength={20} className="rounded-full px-4 py-2.5 font-body text-sm outline-none" style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
        <textarea value={form.note} onChange={set("note")} placeholder="What will this account post, and who is it for?" aria-label="What will this account post" rows={3} maxLength={1200} className="rounded-2xl px-4 py-2.5 font-body text-sm outline-none resize-none" style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }} />
        {error && <p className="font-body text-xs px-1" style={{ color: "var(--danger)" }}>{error}</p>}
        <button type="submit" disabled={state === "sending"} className="rounded-full py-3 font-display text-sm font-bold" style={{ background: "var(--gradient)", color: "var(--void)", opacity: state === "sending" ? 0.7 : 1 }}>
          {state === "sending" ? "Sending…" : "Send application"}
        </button>
      </form>
      <p className="font-body text-[11px] text-center mt-3" style={{ color: "var(--text-muted)" }}>
        This does not create an account yet. We will reply if the application is approved.
      </p>
    </div>
  );
}

// Fingerprint-styled QR. A standard high-error-correction QR is drawn on a
// light "paper" tile, then a fingerprint mark is stamped in the centre. The
// H correction level leaves plenty of room for the emblem, and the result
// stays scannable by ordinary phone cameras.
function FingerprintQr({ value, size = 210, caption }) {
  const canvasRef = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    try {
      // Fingerprint QR, modelled on the ridge treatment used by AriaQR's
      // fingerprint design (the geometry was measured from a generated SVG,
      // not copied): a 4-module quiet zone, rounded dashes 1.2 modules wide
      // that overlap into ridges, a slight twist so the ridges flow rather
      // than sit on a grid, and circular finder patterns. Error correction is
      // H, so the stylised finders keep plenty of recovery budget.
      const qr = QRCode.create(value, { errorCorrectionLevel: "H" });
      const count = qr.modules.size;
      const modules = qr.modules.data;
      const marginModules = 4;
      const scale = size / (count + marginModules * 2);
      const margin = marginModules * scale;
      const centre = size / 2;
      const dpr = 2;

      canvas.width = size * dpr;
      canvas.height = size * dpr;
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;

      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#F8FAFC";
      ctx.fillRect(0, 0, size, size);

      const finders = [
        { row: 0, col: 0 },
        { row: 0, col: count - 7 },
        { row: count - 7, col: 0 },
      ];
      const inFinder = (row, col) => finders.some(
        (f) => row >= f.row && row < f.row + 7 && col >= f.col && col < f.col + 7
      );

      const ink = "#1E293B";
      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (!modules[row * count + col] || inFinder(row, col)) continue;
          const x = margin + (col + 0.5) * scale;
          const y = margin + (row + 0.5) * scale;
          const dx = x - centre;
          const dy = y - centre;
          const theta = Math.atan2(dy, dx);
          const radius = Math.hypot(dx, dy) / scale;
          const angle = theta + Math.PI / 2 + 0.05 * Math.sin(radius * 0.5 + theta * 0.4);
          const thickness = scale * (0.62 + 0.045 * Math.sin(radius * 0.9 + theta * 0.7));
          const width = scale * 1.2;
          const halfW = width / 2;
          const halfH = thickness / 2;
          const corner = halfH;

          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(angle);
          ctx.beginPath();
          ctx.moveTo(-halfW + corner, -halfH);
          ctx.arcTo(halfW, -halfH, halfW, halfH, corner);
          ctx.arcTo(halfW, halfH, -halfW, halfH, corner);
          ctx.arcTo(-halfW, halfH, -halfW, -halfH, corner);
          ctx.arcTo(-halfW, -halfH, halfW, -halfH, corner);
          ctx.closePath();
          ctx.fillStyle = ink;
          ctx.fill();
          ctx.restore();
        }
      }

      // Circular finder patterns: outer ring radius 3 modules with a 1-module
      // stroke, and a 3-module centre circle. The horizontal cross-section is
      // the exact 1:1:3:1:1 ratio a decoder scans for.
      for (const finder of finders) {
        const cx = margin + (finder.col + 3.5) * scale;
        const cy = margin + (finder.row + 3.5) * scale;
        ctx.beginPath();
        ctx.arc(cx, cy, 3 * scale, 0, Math.PI * 2);
        ctx.strokeStyle = ink;
        ctx.lineWidth = scale;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, 1.5 * scale, 0, Math.PI * 2);
        ctx.fillStyle = ink;
        ctx.fill();
      }

      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [value, size]);

  if (!value) return null;
  return (
    <div className="flex flex-col items-center">
      <div className="rounded-2xl p-2 overflow-hidden" style={{ background: "#F8FAFC", border: "1px solid var(--hairline-strong)" }}>
        <canvas ref={canvasRef} width={size * 2} height={size * 2} aria-label="QR code" style={{ width: size, height: size, display: failed ? "none" : "block" }} />
      </div>
      {failed && <p className="font-body text-[11px] mt-2" style={{ color: "var(--danger)" }}>Couldn’t draw the QR code.</p>}
      {caption && <p className="font-body text-[11px] mt-2 text-center" style={{ color: "var(--text-muted)" }}>{caption}</p>}
    </div>
  );
}

function extractQrLoginCode(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  try {
    const normalised = text.replace(/^sprkl:\/\//i, "https://sprkl.local/");
    const url = new URL(normalised);
    const code = url.searchParams.get("code") || url.searchParams.get("qr");
    if (code) return code.trim().toUpperCase();
  } catch {
    // not a URL; fall through
  }
  const match = text.match(/[?&](?:code|qr)=([A-Za-z0-9]+)/);
  if (match) return match[1].toUpperCase();
  if (/^[A-Za-z0-9]{6,12}$/.test(text)) return text.toUpperCase();
  return null;
}

// Shared camera scanner used by feedprint sharing and QR sign-in.
function QrScanner({ onClose, onScan, title = "Scan a code", hint }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const [error, setError] = useState(null);
  const [manual, setManual] = useState("");

  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    let canvas = null;
    let ctx = null;
    let gray = null;
    const reader = new MultiFormatReader();
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]);
    hints.set(DecodeHintType.TRY_HARDER, true);
    const stop = () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
    const tick = () => {
      if (cancelled) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        if (!canvas) {
          canvas = document.createElement("canvas");
          ctx = canvas.getContext("2d", { willReadFrequently: true });
        }
        // Downscale before decoding; a 640-800px frame is plenty for a QR and
        // keeps the per-frame grayscale conversion cheap on phones.
        const ratio = Math.min(1, 800 / video.videoWidth);
        const width = Math.max(1, Math.round(video.videoWidth * ratio));
        const height = Math.max(1, Math.round(video.videoHeight * ratio));
        canvas.width = width;
        canvas.height = height;
        ctx.drawImage(video, 0, 0, width, height);
        const frame = ctx.getImageData(0, 0, width, height);
        if (!gray || gray.length !== width * height) gray = new Uint8ClampedArray(width * height);
        for (let i = 0, j = 0; i < frame.data.length; i += 4, j += 1) {
          gray[j] = (frame.data[i] * 299 + frame.data[i + 1] * 587 + frame.data[i + 2] * 114) / 1000;
        }
        try {
          // ZXing, not jsQR: the fingerprint design's overlapping ridges and
          // circular finders are valid but jsQR is too strict to read them.
          const source = new RGBLuminanceSource(gray, width, height);
          const bitmap = new BinaryBitmap(new HybridBinarizer(source));
          const result = reader.decode(bitmap, hints);
          const text = result?.getText?.();
          if (text) {
            cancelled = true;
            stop();
            onScanRef.current(text);
            return;
          }
        } catch {
          // NotFoundException on most frames; keep looking.
        }
      }
      raf = requestAnimationFrame(tick);
    };
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("This device can’t open a camera");
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play?.().catch(() => {});
        }
        raf = requestAnimationFrame(tick);
      } catch (err) {
        if (!cancelled) setError(err.message || "Couldn’t open the camera");
      }
    })();
    return () => { cancelled = true; cancelAnimationFrame(raf); stop(); };
  }, []);

  const submitManual = () => {
    const text = manual.trim();
    if (text) onScanRef.current(text);
  };

  return (
    <div className="absolute inset-0 z-[90] flex flex-col" style={{ background: "#050807" }}>
      <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--hairline)" }}>
        <button onClick={onClose} aria-label="Close scanner" className="press p-1 -m-1"><X size={20} style={{ color: "var(--text-primary)" }} /></button>
        <h2 className="font-display text-base font-bold flex-1" style={{ color: "var(--text-primary)" }}>{title}</h2>
      </div>
      <div className="relative flex-1 min-h-0 overflow-hidden">
        <video ref={videoRef} autoPlay playsInline muted className="absolute inset-0 w-full h-full object-cover" />
        <div className="absolute inset-0" style={{ background: "radial-gradient(circle at 50% 45%, transparent 0, transparent 34%, rgba(5,8,7,0.62) 62%)" }} />
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-56 h-56">
          {[["top-0 left-0", "border-t-2 border-l-2"], ["top-0 right-0", "border-t-2 border-r-2"], ["bottom-0 left-0", "border-b-2 border-l-2"], ["bottom-0 right-0", "border-b-2 border-r-2"]].map(([pos, border]) => (
            <span key={pos} className={`absolute ${pos} ${border} w-9 h-9 rounded-[10px]`} style={{ borderColor: "var(--glint-1)" }} />
          ))}
          <ScanLine size={26} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ color: "var(--glint-1)", opacity: 0.85 }} />
        </div>
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-8 text-center" style={{ background: "rgba(5,8,7,0.82)" }}>
            <AlertTriangle size={22} style={{ color: "var(--glint-1)" }} />
            <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{error}</p>
            <p className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>You can paste the code below instead.</p>
          </div>
        )}
      </div>
      <div className="px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+18px)]">
        {hint && <p className="font-body text-[12px] text-center mb-2" style={{ color: "var(--text-muted)" }}>{hint}</p>}
        <div className="flex items-center gap-2">
          <input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") submitManual(); }}
            placeholder="Or paste a code"
            aria-label="Paste a code"
            className="flex-1 min-w-0 rounded-full px-3.5 py-2.5 font-body text-[13px] outline-none"
            style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
          />
          <button onClick={submitManual} disabled={!manual.trim()} className="rounded-full px-4 py-2.5 font-display text-[12px] font-bold flex-shrink-0" style={{ background: manual.trim() ? "linear-gradient(135deg,var(--glint-1),var(--glint-2))" : "var(--surface-2)", color: manual.trim() ? "var(--void)" : "var(--text-muted)" }}>
            Use
          </button>
        </div>
      </div>
    </div>
  );
}

function AuthScreen({ onAuthenticated, onBack }) {
  const [mode, setMode] = useState("login"); // 'login' | 'signup'
  const [businessOpen, setBusinessOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // Second login step: entered when the account has 2FA enabled.
  const [awaiting2fa, setAwaiting2fa] = useState(false);
  const [code, setCode] = useState("");
  // Device-to-device QR sign-in: this device shows a code, a signed-in phone
  // approves it, and the session arrives on the poll below.
  const [qrMode, setQrMode] = useState(false);
  const [qr, setQr] = useState(null);
  const [qrStatus, setQrStatus] = useState("idle");
  const [qrError, setQrError] = useState(null);
  const [qrSeconds, setQrSeconds] = useState(0);

  // Signup usernames are strict: lowercase letters, numbers, underscore and
  // period only. Login also accepts a recovery email, so the login field must
  // not strip the @ and other characters an address needs.
  const handleUsernameChange = (e) => {
    const raw = e.target.value;
    if (mode === "signup") {
      setUsername(raw.replace(/[^a-z0-9_.]/gi, "").toLowerCase());
    } else {
      setUsername(raw.replace(/^\s+/, "").toLowerCase());
    }
  };

  const loginIdentifier = () => username.trim().replace(/^@+/, "");

  const startQr = async () => {
    setError(null);
    setQrError(null);
    setQrMode(true);
    setQrStatus("waiting");
    try {
      const data = await api.startQrLogin();
      setQr(data);
    } catch (err) {
      setQrError(err.message || "Couldn’t start QR sign-in");
      setQrStatus("error");
    }
  };

  useEffect(() => {
    if (!qrMode || !qr || qrStatus !== "waiting") return undefined;
    let cancelled = false;
    const poll = async () => {
      try {
        const result = await api.getQrLoginStatus(qr.code, qr.verifier);
        if (cancelled) return;
        if (result.status === "CONSUMED") {
          api.setToken(result.token);
          onAuthenticated(result.user);
          return;
        }
        if (result.status === "EXPIRED") setQrStatus("expired");
      } catch (err) {
        if (!cancelled) setQrError(err.message || "Couldn’t check the code");
      }
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [qrMode, qr, qrStatus, onAuthenticated]);

  useEffect(() => {
    if (!qrMode || !qr?.expiresAt) return undefined;
    const tick = () => setQrSeconds(Math.max(0, Math.round((new Date(qr.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [qrMode, qr]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (mode === "signup" && !dateOfBirth) {
      setError("Date of birth is required");
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "login") {
        const result = await api.login({ username: loginIdentifier(), password });
        if (result.twoFactorRequired) {
          setAwaiting2fa(true);
          return;
        }
        onAuthenticated(result.user);
      } else {
        const user = await api.signup({ username, password, displayName: displayName || username, dateOfBirth, email });
        onAuthenticated(user);
      }
    } catch (err) {
      setError(err.message || "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async () => {
    setError(null);
    setNotice(null);
    if (!username.trim()) {
      setError("Type your username or email above first");
      return;
    }
    setSubmitting(true);
    try {
      await api.forgotPassword(loginIdentifier());
      setNotice("If that account has a recovery email, a reset link is on its way. If it does not, ask the server owner to issue a reset link.");
    } catch (err) {
      setError(err.message || "Couldn't start a reset");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await api.verifyTwoFactor(code.trim());
      onAuthenticated(user);
    } catch (err) {
      setError(err.message || "Invalid code");
    } finally {
      setSubmitting(false);
    }
  };

  if (businessOpen) {
    return <BusinessApplyScreen onBack={() => setBusinessOpen(false)} />;
  }

  if (awaiting2fa) {
    return (
      <div className="relative h-full w-full flex flex-col justify-center px-6" style={{ background: "var(--void)" }}>
        {onBack && (
          <button onClick={onBack} aria-label="Back to server selection" className="icon-button absolute top-3 left-3" style={{ color: "var(--text-primary)" }}>
            <ArrowLeft size={20} />
          </button>
        )}
        <div className="flex items-center gap-2 mb-8 justify-center">
          <GlintMark />
          <span className="font-display text-[24px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.02em" }}>sprkl</span>
        </div>
        <form onSubmit={handleVerify} className="flex flex-col gap-3">
          <p className="font-body text-sm text-center mb-1" style={{ color: "var(--text-primary)" }}>Enter your 6-digit code</p>
          <p className="font-body text-[12px] text-center mb-1" style={{ color: "var(--text-muted)" }}>
            From your authenticator app — or one of your saved recovery codes.
          </p>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="000000 or recovery code"
            aria-label="Two-factor code or recovery code"
            autoComplete="one-time-code"
            autoFocus
            className="rounded-full px-4 py-3 font-body text-sm text-center tracking-widest outline-none"
            style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
          />
          {error && <p className="font-body text-xs px-1 text-center" style={{ color: "var(--danger)" }}>{error}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="press rounded-full py-3 font-display text-sm font-bold mt-2"
            style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)", opacity: submitting ? 0.7 : 1 }}
          >
            {submitting ? "…" : "Verify"}
          </button>
        </form>
        <button
          onClick={() => { setAwaiting2fa(false); setCode(""); setError(null); setPassword(""); }}
          className="press mt-4 font-body text-xs text-center"
          style={{ color: "var(--text-muted)" }}
        >
          Back to login
        </button>
      </div>
    );
  }

  if (qrMode) {
    return (
      <div className="relative h-full w-full flex flex-col justify-center px-6" style={{ background: "var(--void)" }}>
        <button
          onClick={() => { setQrMode(false); setQr(null); setQrStatus("idle"); setQrError(null); }}
          aria-label="Back to login"
          className="icon-button absolute top-3 left-3"
          style={{ color: "var(--text-primary)" }}
        >
          <ArrowLeft size={20} />
        </button>
        <div className="flex flex-col items-center gap-2 mb-5">
          <GlintMark size={54} />
          <p className="font-display text-[24px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.02em" }}>Scan to sign in</p>
          <p className="font-body text-[12px] text-center self-center max-w-[300px]" style={{ color: "var(--text-muted)" }}>
            On a phone that’s already signed in, open Settings → Security → Scan a sign-in code.
          </p>
        </div>
        {qr ? (
          <>
            <FingerprintQr value={`sprkl://qr?code=${qr.code}`} size={212} caption={`Code ${qr.code}`} />
            <p className="font-body text-[12px] text-center mt-3" style={{ color: qrStatus === "expired" ? "var(--danger)" : "var(--text-muted)" }}>
              {qrStatus === "expired" ? "This code expired." : `Expires in ${Math.floor(qrSeconds / 60)}:${String(qrSeconds % 60).padStart(2, "0")}`}
            </p>
            {qrStatus === "expired" && (
              <button onClick={startQr} className="press mt-3 rounded-full px-5 py-2.5 font-display text-[13px] font-bold" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}>
                New code
              </button>
            )}
            {qrError && <p className="font-body text-[12px] text-center mt-2" style={{ color: "var(--danger)" }}>{qrError}</p>}
            <p className="font-body text-[11px] text-center self-center mt-3 max-w-[300px]" style={{ color: "var(--text-muted)" }}>
              The code is single-use and expires in two minutes. Nothing signs in until the phone approves it.
            </p>
          </>
        ) : (
          <div className="flex flex-col items-center gap-3 py-8">
            <Loader2 size={22} className="animate-spin" style={{ color: "var(--glint-1)" }} />
            <p className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>{qrError || "Preparing your code…"}</p>
          </div>
        )}
        <button
          onClick={() => { setQrMode(false); setQr(null); setQrStatus("idle"); setQrError(null); }}
          className="press mt-5 font-body text-xs text-center"
          style={{ color: "var(--text-muted)" }}
        >
          Use a password instead
        </button>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full flex flex-col justify-center px-6" style={{ background: "var(--void)" }}>
      {onBack && (
        <button
          onClick={onBack}
          aria-label="Back to server selection"
          className="icon-button absolute top-3 left-3"
          style={{ color: "var(--text-primary)" }}
        >
          <ArrowLeft size={20} />
        </button>
      )}
      <div className="flex flex-col items-center gap-3 mb-8">
        <GlintMark size={76} />
        <span className="font-display text-[36px] font-bold" style={{ color: "var(--text-primary)", letterSpacing: "-0.02em" }}>sprkl</span>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <input
          value={username}
          onChange={handleUsernameChange}
          placeholder={mode === "signup" ? "username (no @ needed)" : "username or email"}
          aria-label={mode === "signup" ? "Username" : "Username or email"}
          autoComplete="username"
          className="rounded-full px-4 py-3 font-body text-sm outline-none"
          style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
        />
        {mode === "signup" && (
          <>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="display name"
              aria-label="Display name"
              className="rounded-full px-4 py-3 font-body text-sm outline-none"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
            <div className="px-2">
              <label className="font-body text-[12px]" style={{ color: "var(--text-muted)" }}>Date of birth</label>
              <input
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                type="date"
                required
                className="w-full mt-1 rounded-full px-4 py-3 font-body text-sm outline-none"
                style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
              />
              <p className="font-body text-[12px] mt-1" style={{ color: "var(--text-muted)" }}>You must be 13 or older to create an account.</p>
            </div>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email (recommended for password recovery)"
              aria-label="Email address (optional)"
              type="email"
              autoComplete="email"
              className="rounded-full px-4 py-3 font-body text-sm outline-none"
              style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
            />
          </>
        )}
        <input
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="password"
          type="password"
          aria-label="Password"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          className="rounded-full px-4 py-3 font-body text-sm outline-none"
          style={{ background: "var(--surface)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
        />

        {error && (
          <p className="font-body text-xs px-1" style={{ color: "var(--glint-1)" }}>{error}</p>
        )}
        {notice && (
          <p className="font-body text-xs px-1" style={{ color: "var(--glint-1)" }}>{notice}</p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="rounded-full py-3 font-display text-sm font-bold mt-2"
          style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)", opacity: submitting ? 0.7 : 1 }}
        >
          {submitting ? "…" : mode === "login" ? "Log in" : "Sign up"}
        </button>
      </form>

      {mode === "login" && (
        <>
          <button
            onClick={handleForgot}
            disabled={submitting}
            className="press mt-3 font-body text-xs text-center"
            style={{ color: "var(--text-muted)" }}
          >
            Forgot password?
          </button>
          <button
            onClick={startQr}
            disabled={submitting}
            className="press mt-3 flex items-center justify-center gap-1.5 font-body text-xs text-center"
            style={{ color: "var(--glint-1)" }}
          >
            <QrCode size={14} /> Sign in with QR
          </button>
        </>
      )}

      <button
        onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(null); setNotice(null); }}
        className="press mt-4 font-body text-xs text-center"
        style={{ color: "var(--text-muted)" }}
      >
        {mode === "login" ? "New here? Create an account" : "Already have an account? Log in"}
      </button>
      <button
        onClick={() => setBusinessOpen(true)}
        className="press mt-3 font-body text-[12px] text-center"
        style={{ color: "var(--text-muted)" }}
      >
        Business or public figure? Apply for a business account
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// App shell
// ---------------------------------------------------------------------------

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia(query).matches;
  });
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, [query]);
  return matches;
}

// Desktop workspace chrome. The product itself is the same component tree;
// on a wide screen it gets a persistent left rail (Instagram/TikTok-shaped)
// and a small context column, and the phone frame becomes a centered canvas.
function DesktopRail({ tab, panelOpen, onNavigate, onMessages, onCreate, onProfile, onNotifications, unreadMessages, unreadNotifications }) {
  const navItem = (id, label, icon, active, onClick, badge) => (
    <button
      key={id}
      onClick={onClick}
      className={`desktop-nav-item ${active ? "is-active" : ""}`}
      aria-current={active ? "page" : undefined}
    >
      <span className="desktop-nav-item__icon">
        {icon}
        {badge > 0 && <span className="desktop-nav-item__badge">{badge > 99 ? "99+" : badge}</span>}
      </span>
      <span className="desktop-nav-item__label">{label}</span>
    </button>
  );
  return (
    <aside className="desktop-rail" aria-label="App navigation">
      <a href="/" className="desktop-rail__brand" title="Back to sprkl.site">
        <GlintMark size={30} />
        <span>sprkl</span>
      </a>
      <nav className="desktop-rail__nav">
        {navItem("pulse", "Pulse", <Sparkles size={22} strokeWidth={2.1} />, tab === "pulse" && panelOpen !== "profile", () => onNavigate("pulse"))}
        {navItem("circles", "Circles", <CircleDashed size={22} strokeWidth={2.1} />, tab === "circles" && panelOpen !== "profile", () => onNavigate("circles"))}
        {navItem("messages", "Messages", <Send size={21} strokeWidth={2.1} />, panelOpen === "messages", onMessages, unreadMessages)}
        <button onClick={onCreate} className="desktop-rail__create" aria-label="Create">
          <Plus size={24} strokeWidth={2.5} />
        </button>
        {navItem("events", "Events", <Calendar size={22} strokeWidth={2.1} />, tab === "events" && panelOpen !== "profile", () => onNavigate("events"))}
        {navItem("notifications", "Activity", <Bell size={21} strokeWidth={2.1} />, panelOpen === "notifications", onNotifications, unreadNotifications)}
        {navItem("profile", "You", <User size={22} strokeWidth={2.1} />, panelOpen === "profile", onProfile)}
      </nav>
      <div className="desktop-rail__bottom">
        <a href="/" className="desktop-rail__link"><MonitorSmartphone size={17} /> Website</a>
        <a href="/downloads/sprkl-android-latest.apk" className="desktop-rail__link" download><Download size={17} /> Get app</a>
      </div>
    </aside>
  );
}

function DesktopAside({ user, onOpenProfile }) {
  const avatar = avatarSrc(user?.avatarUrl);
  const [g1, g2] = gradientFor(user?.id || "sprkl");
  return (
    <aside className="desktop-aside" aria-label="Account and app">
      <button onClick={onOpenProfile} className="desktop-aside__me">
        <span className="desktop-aside__avatar" style={{ background: `linear-gradient(135deg, ${g1}, ${g2})` }}>
          {avatar && <img src={avatar} alt="" />}
        </span>
        <span className="desktop-aside__meta">
          <strong>{user?.displayName || user?.username || "You"}</strong>
          <span>@{user?.username || "sprkl"}</span>
        </span>
        <ArrowLeft size={16} style={{ transform: "rotate(180deg)", color: "var(--text-muted)" }} />
      </button>

      <div className="desktop-aside__card">
        <div className="desktop-aside__card-head">
          <Download size={16} style={{ color: "var(--glint-1)" }} />
          <strong>Get sprkl</strong>
        </div>
        <p>The same circle, on your phone.</p>
        <div className="desktop-aside__apps">
          <a href="/downloads/sprkl-android-latest.apk" download>Android APK</a>
          <a href="/downloads/sprkl-ios-latest.ipa" download>iOS IPA</a>
        </div>
        <a className="desktop-aside__more" href="/#download">All builds <ArrowLeft size={12} style={{ transform: "rotate(180deg)" }} /></a>
      </div>

      <div className="desktop-aside__card">
        <div className="desktop-aside__card-head">
          <Sparkles size={16} style={{ color: "var(--glint-2)" }} />
          <strong>Host your own</strong>
        </div>
        <p>Run a node on your own hardware. The self-host build is coming soon.</p>
        <a className="desktop-aside__more" href="/#host">Join the list <ArrowLeft size={12} style={{ transform: "rotate(180deg)" }} /></a>
      </div>

      <div className="desktop-aside__fine">
        <a href="/">sprkl.site</a>
        <span>·</span>
        <a href="/#network">Network</a>
        <span>·</span>
        <a href="/api/health" target="_blank" rel="noreferrer">Status</a>
      </div>
    </aside>
  );
}

function UpdateNotice({ currentVersion, latestVersion, updateUrl, onIgnore }) {
  const native = isNativeApp();
  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-4"
      style={{ background: "rgba(0,0,0,0.78)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-title"
    >
      <div className="w-full max-w-md rounded-2xl p-5" style={{ background: "var(--surface)", border: "1px solid var(--hairline-strong)", boxShadow: "0 30px 80px rgba(0,0,0,0.6)" }}>
        <div className="flex items-center gap-3 mb-2">
          <span className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "var(--accent-faint)" }}>
            <Download size={19} style={{ color: "var(--glint-1)" }} />
          </span>
          <div>
            <p className="font-body text-[10px] font-bold uppercase" style={{ color: "var(--glint-1)", letterSpacing: "0.14em" }}>Active beta</p>
            <h2 id="update-title" className="font-display text-[19px] font-bold" style={{ color: "var(--text-primary)" }}>New update is available!</h2>
          </div>
        </div>
        <p className="font-body text-[13px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
          This application is in active beta. Version <strong style={{ color: "var(--text-primary)" }}>v{latestVersion}</strong> is ready. Please update your application for the latest features and bug fixes. You are on v{currentVersion}.
        </p>
        <div className="flex flex-col gap-2 mt-4">
          {native ? (
            <a className="chip chip--solid justify-center" href={updateUrl} target="_blank" rel="noreferrer">Update now</a>
          ) : (
            <button className="chip chip--solid justify-center" onClick={() => window.location.reload()}>Reload to update</button>
          )}
          <button className="chip justify-center" onClick={onIgnore}>Ignore for 24 hours</button>
        </div>
        <p className="font-body text-[11px] mt-3" style={{ color: "var(--text-muted)" }}>
          Tap Update now, or press Ignore to silence this notice for 24 hours. A newer version will show it again.
        </p>
      </div>
    </div>
  );
}

function useScreenTimeLimit(limit) {
  const [breakOpen, setBreakOpen] = useState(false);
  const dayRef = useRef(new Date().toISOString().slice(0, 10));
  const baseRef = useRef(0);
  const startRef = useRef(Date.now());

  useEffect(() => {
    if (!limit) return undefined;
    const day = new Date().toISOString().slice(0, 10);
    dayRef.current = day;
    const key = `sprkl.screen.${day}`;
    baseRef.current = Number(localStorage.getItem(key) || 0);
    startRef.current = Date.now();

    const elapsed = () => {
      if (document.visibilityState !== "visible") return baseRef.current;
      return baseRef.current + Math.floor((Date.now() - startRef.current) / 60000);
    };
    const tick = () => {
      const minutes = elapsed();
      const extra = Number(localStorage.getItem(`${key}.extra`) || 0);
      if (minutes >= limit + extra && !localStorage.getItem(`${key}.dismissed`)) setBreakOpen(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        baseRef.current = elapsed();
        startRef.current = Date.now();
        localStorage.setItem(key, String(baseRef.current));
      } else {
        startRef.current = Date.now();
        tick();
      }
    };
    const timer = setInterval(tick, 30000);
    tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      localStorage.setItem(key, String(elapsed()));
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [limit]);

  return {
    breakOpen,
    addFifteen: () => {
      const key = `sprkl.screen.${dayRef.current}`;
      const extra = Number(localStorage.getItem(`${key}.extra`) || 0);
      localStorage.setItem(`${key}.extra`, String(extra + 15));
      setBreakOpen(false);
    },
    dismissToday: () => {
      localStorage.setItem(`sprkl.screen.${dayRef.current}.dismissed`, "1");
      setBreakOpen(false);
    },
  };
}

export default function GlintPrototype() {
  const [tab, setTab] = useState("pulse");
  // Wide screens get the desktop workspace; phones (and tablets, even when
  // they report a wide viewport) keep the edge-to-edge native shape.
  const desktopViewport = useMediaQuery("(min-width: 900px)");
  const [mobileOrNative] = useState(() => isMobileDevice() || isNativeApp());
  const [liked, setLiked] = useState({});
  const [bookmarked, setBookmarked] = useState({});
  const [reposted, setReposted] = useState({});
  const [repostTarget, setRepostTarget] = useState(null); // pulseId whose repost sheet is open | null
  const [storyOpen, setStoryOpen] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchInitialTab, setSearchInitialTab] = useState(null);
  const [commentsOpen, setCommentsOpen] = useState(null); // pulseId | null
  const [commentsInitialId, setCommentsInitialId] = useState(null); // comment to focus
  const [reportSheet, setReportSheet] = useState(null); // { resource, resourceId } | null
  const [moderationInitialTab, setModerationInitialTab] = useState("overview");
  const [panelOpen, setPanelOpen] = useState(null); // 'messages' | 'notifications' | 'profile' | 'settings' | 'owner-console' | 'my-moderation' | 'moderation-queue' | 'two-factor' | 'active-sessions' | 'follow-requests' | 'block-mute' | null
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveRooms, setLiveRooms] = useState([]);
  const [liveInitialRoom, setLiveInitialRoom] = useState(null);
  const [liveAutoTitle, setLiveAutoTitle] = useState("");
  const [liveAutoVoice, setLiveAutoVoice] = useState(false);
  const [cohostInvite, setCohostInvite] = useState(null);
  const [liveCohostRequest, setLiveCohostRequest] = useState(null);
  const [createLivePreset, setCreateLivePreset] = useState(false);
  const [activePulse, setActivePulse] = useState(null);
  const [stampSubmitOpen, setStampSubmitOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [captureMode, setCaptureMode] = useState("pulse"); // 'pulse' | 'circle'
  const [capturedClips, setCapturedClips] = useState([]); // [{ file, duration }] recorded/picked segments for the editor
  const [photoFiles, setPhotoFiles] = useState(null); // File[] for a photo post | null
  const [photoPostMode, setPhotoPostMode] = useState("pulse"); // which create mode the photo post belongs to
  const [postDraft, setPostDraft] = useState(null); // baked video + copy waiting on the post-details page
  const [feedprintOpen, setFeedprintOpen] = useState(false);
  const [activeFeedprint, setActiveFeedprint] = useState(null); // { code, owner, snapshot } | null
  const activeFeedprintCodeRef = useRef(null);
  activeFeedprintCodeRef.current = activeFeedprint?.code ?? null;
  const [uploadingPost, setUploadingPost] = useState(false);
  const [backgroundUpload, setBackgroundUpload] = useState(false);
  const [processingId, setProcessingId] = useState(null);
  const [profileRefresh, setProfileRefresh] = useState(0);
  const [viewingVideo, setViewingVideo] = useState(null);
  const [soundOpen, setSoundOpen] = useState(null); // audio label for the sound page | null
  const [draftId, setDraftId] = useState(null); // draft being resumed, deleted only once it actually posts
  const [draftCaption, setDraftCaption] = useState("");
  const [draftAudio, setDraftAudio] = useState("");
  const [draftProject, setDraftProject] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [composerMode, setComposerMode] = useState(null); // 'pulse' | 'circle' | 'event' | null
  const [profileUserId, setProfileUserId] = useState(null); // another user's profile | null
  const [shareTarget, setShareTarget] = useState(null); // pulseId being shared | null

  const [currentUser, setCurrentUser] = useState(null);
  const screenTime = useScreenTimeLimit(currentUser?.dailyScreenTimeMinutes);
  const [appConfig, setAppConfig] = useState({ pollIntervalSeconds: 20 });

  // Lightweight live discovery: the Live pill gets a dot when followed people
  // are live. The list is refreshed again when the Live hub opens. Guarded on
  // currentUser because the shell mounts before a session exists.
  useEffect(() => {
    if (!currentUser) return undefined;
    let cancelled = false;
    const load = () => api.getLiveRooms()
      .then((rows) => { if (!cancelled) setLiveRooms(rows); })
      .catch(() => {});
    load();
    const timer = setInterval(load, 20_000);
    const refresh = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [currentUser?.id]);

  const liveRoomByHost = {};
  for (const room of liveRooms) {
    if (room?.host?.id) liveRoomByHost[room.host.id] = room;
  }
  const [ignoredUpdate, setIgnoredUpdate] = useState(() => readIgnoredUpdate());
  const [pulses, setPulses] = useState([]);
  // Read the open video from feed state so likes/shares made in the viewer
  // update the counts on screen instead of showing a stale snapshot.
  const viewingPulse = viewingVideo ? (pulses.find((p) => p.id === viewingVideo.id) || viewingVideo) : null;
  const [circles, setCircles] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  // True when a stored session couldn't be validated because the server was
  // unreachable — distinct from "not logged in", so we retry instead of asking
  // for the password again.
  const [sessionError, setSessionError] = useState(false);
  // Whether the connect screen has been completed (default or custom server).
  // A saved token skips it entirely — the session check below wins.
  const [serverChosen, setServerChosen] = useState(() => isConnected());
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [passport, setPassport] = useState([]); // collected passport stamps
  const [stampDesigns, setStampDesigns] = useState([]); // approved stamp artworks

  const loadPassport = useCallback(() => {
    if (!currentUser?.id) return;
    api.getPassport()
      .then((data) => setPassport(Array.isArray(data?.stamps) ? data.stamps : []))
      .catch(() => {});
    api.getStampDesigns()
      .then((data) => {
        const list = Array.isArray(data?.designs) ? data.designs : [];
        setStampDesigns(list.map((d) => ({ ...d, imageUrl: api.mediaUrl(d.imageKey) || d.imageUrl })));
      })
      .catch(() => {});
  }, [currentUser?.id]);
  useEffect(() => { loadPassport(); }, [loadPassport]);

  useEffect(() => {
    api.getConfig()
      .then((config) => setAppConfig({ ...config, pollIntervalSeconds: config?.pollIntervalSeconds ?? 20 }))
      .catch(() => {});
  }, []);

  // A broken avatar or media URL should reveal the gradient/icon fallback
  // behind it, never a browser broken-image glyph. This catches every image in
  // the app, including lists added later.
  useEffect(() => {
    const hideBrokenImage = (event) => {
      const target = event.target;
      if (target?.tagName === "IMG") target.style.visibility = "hidden";
    };
    window.addEventListener("error", hideBrokenImage, true);
    return () => window.removeEventListener("error", hideBrokenImage, true);
  }, []);

  // If someone leaves the app open across the 24-hour ignore window, re-render
  // when it expires so the update notice comes back without a relaunch.
  useEffect(() => {
    if (!ignoredUpdate?.until) return undefined;
    const remaining = ignoredUpdate.until - Date.now();
    if (remaining <= 0) return undefined;
    const timer = setTimeout(() => {
      setIgnoredUpdate((current) => (current ? { ...current } : current));
    }, remaining + 1000);
    return () => clearTimeout(timer);
  }, [ignoredUpdate]);

  // Register this device for native push once a session exists. Re-runs when
  // the account changes so the token is always assigned to the current user.
  useEffect(() => {
    if (!currentUser?.id) return undefined;
    let cancelled = false;
    let cleanup = () => {};
    initPush({
      onAction: (notification) => {
        const data = notification?.data || {};
        if (data.kind === "dm") setPanelOpen("messages");
        else setPanelOpen("notifications");
      },
    })
      .then((fn) => {
        if (cancelled) fn();
        else cleanup = fn;
      })
      .catch((err) => console.warn("push init failed", err?.message ?? err));
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [currentUser?.id]);

  const collectStampAt = async (targetId) => {
    try {
      const result = await api.collectStamp(targetId);
      loadPassport();
      toast(result?.alreadyCollected ? "Already in your passport" : "Passport stamp collected");
    } catch (err) {
      toast(err.message || "Couldn’t collect that stamp", { tone: "error" });
    }
  };
  const [notificationsUnread, setNotificationsUnread] = useState(0);
  const [dmInitialPartner, setDmInitialPartner] = useState(null); // userId to open DM thread pointed at | null
  const [callSession, setCallSession] = useState(null); // active/incoming WebRTC call | null
  const [groupCallSession, setGroupCallSession] = useState(null); // active/incoming mesh group call | null

  // Real liquid-glass refraction on the bottom dock (Chromium) with frosted
  // fallback elsewhere. The CSS owns the tint/highlight/border; the lib owns
  // the optics.
  const navRef = useRef(null);
  useLiquidGlass(navRef, { blur: 24, saturate: 1.4, scale: -80, chroma: 3, border: 0.14 });

  const loadAppData = useCallback(async ({ background = false, feedprintCode } = {}) => {
    if (!background) {
      setLoading(true);
      setError(null);
    }
    const lensCode = feedprintCode !== undefined ? feedprintCode : activeFeedprintCodeRef.current;
    try {
      const [fetchedPulses, fetchedCircles, fetchedEvents] = await Promise.all([
        api.getPulses(lensCode),
        api.getCircles(),
        api.getEvents(),
      ]);

      const nextLiked = {};
      const nextBookmarked = {};
      const nextReposted = {};
      const uiPulses = fetchedPulses.map((p) => {
        nextLiked[p.id] = !!p.likedByMe;
        nextBookmarked[p.id] = !!p.bookmarkedByMe;
        nextReposted[p.id] = !!p.repostedByMe;
        return {
          id: p.id,
          userId: p.user.id,
          user: `@${p.user.username}`,
          avatarUrl: p.user.avatarUrl,
          verified: !!p.user.verifiedAt,
          caption: p.caption ?? "",
          audio: p.audioLabel ?? "",
          gradient: gradientFor(p.id),
          mediaType: p.mediaType ?? "VIDEO",
          photoUrls: (p.photoKeys ?? []).map((k) => api.mediaUrl(k)),
          videoUrl: p.mediaType === "PHOTO" ? null : api.mediaUrl(p.videoKey),
          thumbnailUrl: api.mediaUrl(p.thumbnailKey),
          likes: p.likesCount,
          comments: p.commentsCount,
          shares: p.sharesCount,
          reposts: p.repostsCount ?? 0,
          pendingReview: p.pendingReview,
          postedAgo: p.createdAt ? formatPostedAgo(p.createdAt) : "",
          hashtags: p.hashtags ?? [],
        };
      });

      const uiCircles = fetchedCircles.map((c) => ({
        id: c.user.id,
        user: c.user.username,
        avatarUrl: c.user.avatarUrl,
        gradient: gradientFor(c.user.id),
        hoursLeft: c.hoursLeft,
        watched: c.watched,
        posts: c.posts.map((p) => ({
          pulseId: p.pulseId,
          caption: p.caption ?? "",
          postedAgo: formatPostedAgo(p.createdAt),
          seen: p.seen,
          mediaType: p.mediaType ?? "VIDEO",
          photoUrls: (p.photoKeys ?? []).map((k) => api.mediaUrl(k)),
          videoUrl: p.mediaType === "PHOTO" ? null : api.mediaUrl(p.videoKey),
          thumbnailUrl: api.mediaUrl(p.thumbnailKey),
        })),
      }));

      const uiEvents = (fetchedEvents.events || []).map((e) => ({
        id: e.id,
        creator: e.creator,
        title: e.title,
        description: e.description,
        venueName: e.venueName,
        address: e.address,
        latitude: e.latitude,
        longitude: e.longitude,
        onlineLink: e.onlineLink,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        capacity: e.capacity,
        topics: e.topics,
        kind: e.kind,
        organizationName: e.organizationName,
        contactEmail: e.contactEmail,
        visibility: e.visibility,
        status: e.status,
        attendeeCount: e.attendeeCount,
        viewerRsvp: e.viewerRsvp,
        createdAt: e.createdAt,
      }));

      setLiked(nextLiked);
      setReposted(nextReposted);
      setBookmarked(nextBookmarked);
      setPulses(uiPulses);
      setCircles(uiCircles);
      setEvents(uiEvents);
    } catch (err) {
      // Session expired mid-use — drop to the auth screen instead of
      // leaving a dead error screen the user can’t get past.
      if (err.status === 401) {
        api.clearToken();
        setCurrentUser(null);
        return;
      }
      if (background) {
        console.error("Background refresh failed:", err);
      } else {
        setError(
          err.message?.includes("fetch")
            ? "Can't reach the API — is `npm run server` running on :3001?"
            : err.message || "Failed to load"
        );
      }
    } finally {
      if (!background) setLoading(false);
    }
  }, []);

  // On mount: if a session token is already stored, validate it and load
  // straight into the app. Otherwise show the login screen.
  //
  // Only a 401/403 means the token is actually dead. Any other failure (the
  // server was slow to answer on a cold start, the phone hadn't joined Wi-Fi
  // yet) used to wipe the token and dump the user on the login screen — so
  // keep the token and offer a retry instead.
  const checkSession = useCallback(async () => {
    if (!api.getToken()) {
      setCheckingSession(false);
      return;
    }
    setCheckingSession(true);
    setSessionError(false);
    try {
      const me = await api.getMe();
      setCurrentUser(me);
      await loadAppData();
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        api.clearToken();
        setCurrentUser(null);
      } else {
        setSessionError(true);
      }
    } finally {
      setCheckingSession(false);
    }
  }, [loadAppData]);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  const handleAuthenticated = async (user) => {
    setCurrentUser(user);
    await loadAppData();
  };

  // Server-authoritative total unread count for the inbox badge. Re-fetched
  // whenever the socket delivers a message or a thread is opened/read, so it
  // never relies on optimistic local math.
  const refreshUnread = useCallback(async () => {
    try {
      const r = await api.getUnreadDms();
      setUnreadMessages(r.total ?? 0);
    } catch {
      /* badge is best-effort; never let it break the inbox */
    }
  }, []);

  // Bell badge. Re-fetched whenever the socket delivers a "notify" push so
  // it lights up in real time without a poll; the push itself only carries
  // the unread-change, the badge always asks the server for the truth.
  const refreshNotifications = useCallback(async () => {
    try {
      const data = await api.getNotifications();
      setNotificationsUnread(data.unreadCount ?? 0);
    } catch {
      /* badge is best-effort; never let it break the app */
    }
  }, []);

  // ONE WebSocket for the whole app while logged in. Connects on login /
  // session restore, disconnects on logout, and reconnects itself on drop
  // (dm.js owns the backoff). The unread badge subscribes here directly so
  // even with the inbox closed a new DM lights up the circles header.
  useEffect(() => {
    if (!currentUser) {
      dmDisconnect();
      return;
    }
    refreshUnread();
    refreshNotifications();
    dmConnect();
    dm.on("message", refreshUnread);
    dm.on("notify", refreshNotifications);
    dm.on("open", refreshUnread);
    dm.on("open", refreshNotifications);
    const onCallOffer = (msg) => {
      if (!msg?.fromUser || !msg.callId) return;
      setCallSession((current) => {
        if (current) {
          dm.signal({ kind: "call-reject", to: msg.from, callId: msg.callId, reason: "busy" });
          return current;
        }
        return {
          callId: msg.callId,
          partner: msg.fromUser,
          type: msg.callType === "video" ? "video" : "audio",
          incoming: true,
          offer: msg.sdp,
        };
      });
    };
    dm.on("call-offer", onCallOffer);
    return () => {
      dm.off("message", refreshUnread);
      dm.off("notify", refreshNotifications);
      dm.off("open", refreshUnread);
      dm.off("open", refreshNotifications);
      dm.off("call-offer", onCallOffer);
      dmDisconnect();
    };
  }, [currentUser, refreshUnread, refreshNotifications]);

  // Lightweight fallback poll for the inbox + bell. The WebSocket is the
  // primary path; this catches anything missed during a reconnect. The owner
  // sets the global default, each user can override it in Settings.
  const pollSeconds = Math.max(5, Math.min(120, currentUser?.pollIntervalSeconds ?? appConfig.pollIntervalSeconds ?? 20));
  const latestVersion = appConfig?.latestVersion ?? null;
  const updateAvailable = Boolean(
    latestVersion
    && compareVersions(latestVersion, APP_VERSION) > 0
    && !isUpdateSuppressed(ignoredUpdate, latestVersion)
  );
  useEffect(() => {
    if (!currentUser) return undefined;
    const id = setInterval(() => {
      refreshUnread();
      refreshNotifications();
    }, pollSeconds * 1000);
    return () => clearInterval(id);
  }, [currentUser, pollSeconds, refreshUnread, refreshNotifications]);

  const handleOpenMessages = () => {
    hapticTap();
    setDmInitialPartner(null);
    setPanelOpen("messages");
  };

  const handleOpenNotifications = () => {
    hapticTap();
    setDmInitialPartner(null);
    setPanelOpen("notifications");
  };

  const handleOpenPulseFromNotification = (pulseId) => {
    setDmInitialPartner(null);
    setPanelOpen(null);
    handleOpenPulseFromSearch(pulseId);
  };

  const handleOpenCommentFromNotification = (pulseId, commentId) => {
    setDmInitialPartner(null);
    setPanelOpen(null);
    setCommentsInitialId(commentId);
    setCommentsOpen(pulseId);
  };

  const handleOpenDmFromProfile = (userId) => {
    setProfileUserId(null);
    setDmInitialPartner(userId);
    setPanelOpen("messages");
  };

  useEffect(() => {
    const onGroupCall = (msg) => {
      if (!msg?.callId) return;
      setGroupCallSession((prev) => prev ?? {
        callId: msg.callId,
        group: msg.group,
        type: msg.callType === "video" ? "video" : "audio",
        incoming: true,
        fromUser: msg.fromUser,
        host: false,
      });
    };
    dm.on("group-call-incoming", onGroupCall);
    return () => dm.off("group-call-incoming", onGroupCall);
  }, []);

  const handleStartCall = (partner, type) => {
    hapticSelect();
    const callId = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `call-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setCallSession({ callId, partner, type: type === "video" ? "video" : "audio", incoming: false });
  };

  const handleStartGroupCall = (group, type) => {
    hapticSelect();
    const callId = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `group-call-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setGroupCallSession({ callId, group, type: type === "video" ? "video" : "audio", incoming: false, host: true });
  };

  const handleLogout = () => {
    // Clear the local session first. The API revoke is best-effort and runs in
    // the background: on a phone with a flaky/absent connection, awaiting it
    // before clearing used to leave the app frozen on the profile screen.
    api.logout().catch(() => {});
    api.clearToken();
    setCurrentUser(null);
    setPulses([]);
    setCircles([]);
    setLiked({});
    setBookmarked({});
    setUnreadMessages(0);
    setNotificationsUnread(0);
    setDmInitialPartner(null);
    closeAllOverlays();
    setTab("pulse");
  };

  // Account deletion already wiped the session server-side — just drop the
  // local state and land on the auth screen.
  const handleAccountDeleted = () => {
    api.clearToken();
    setCurrentUser(null);
    setPulses([]);
    setCircles([]);
    setLiked({});
    setBookmarked({});
    setUnreadMessages(0);
    setNotificationsUnread(0);
    setDmInitialPartner(null);
    closeAllOverlays();
    setTab("pulse");
  };

  // The bottom nav needs to always land on that destination, no matter what
  // overlay is currently open — previously tapping Pulse/Circles while, say,
  // Profile was open just silently changed `tab` underneath it with nothing
  // visible happening, since every overlay panel renders regardless of `tab`.
  const applyFeedprintLens = useCallback((fp) => {
    setActiveFeedprint(fp);
    activeFeedprintCodeRef.current = fp?.code ?? null;
    loadAppData({ background: true, feedprintCode: fp?.code ?? null });
  }, [loadAppData]);

  const clearFeedprintLens = useCallback(() => {
    setActiveFeedprint(null);
    activeFeedprintCodeRef.current = null;
    loadAppData({ background: true, feedprintCode: null });
    toast("Back on your own feed");
  }, [loadAppData]);

  // Opening a shared /?feedprint=CODE link automatically loads that lens once
  // the session is up, then strips the param so a refresh doesn't re-apply it.
  useEffect(() => {
    if (!currentUser?.id) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("feedprint")?.trim().toUpperCase();
    if (!code) return;
    params.delete("feedprint");
    const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
    window.history.replaceState({}, "", nextUrl);
    api.getFeedprint(code)
      .then((found) => {
        setActiveFeedprint(found);
        setFeedprintOpen(true);
      })
      .catch(() => toast("That feedprint link is invalid or was revoked", { tone: "error" }));
  }, [currentUser?.id]);

  // Co-host invites arrive on the shared socket, so they surface even when the
  // Live centre is closed. Accepting opens the hub straight into co-host mode.
  useEffect(() => {
    if (!currentUser?.id) return undefined;
    const onInvite = (m) => {
      if (!m?.liveId || !m?.host) return;
      setCohostInvite(m);
    };
    dm.on("live-cohost-invite", onInvite);
    return () => dm.off("live-cohost-invite", onInvite);
  }, [currentUser?.id]);

  const acceptCohostInvite = () => {
    const invite = cohostInvite;
    setCohostInvite(null);
    if (!invite) return;
    setLiveCohostRequest(invite);
    setLiveOpen(true);
  };

  const declineCohostInvite = () => {
    if (cohostInvite) dm.signal({ kind: "live-cohost-decline", liveId: cohostInvite.liveId });
    setCohostInvite(null);
  };

  // A scheduled-live event links to /app?live=username. If that host is live
  // right now, open the room; otherwise the event time is the answer.
  useEffect(() => {
    if (!currentUser?.id) return;
    const params = new URLSearchParams(window.location.search);
    const handle = params.get("live")?.trim().replace(/^@/, "").toLowerCase();
    if (!handle) return;
    params.delete("live");
    const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
    window.history.replaceState({}, "", nextUrl);
    api.getLiveRooms()
      .then((rows) => {
        const room = rows.find((row) => row.host?.username?.toLowerCase() === handle);
        if (room) {
          setLiveInitialRoom(room);
          setLiveOpen(true);
        } else {
          toast("That live isn’t active yet. Check the event time.", { tone: "error" });
        }
      })
      .catch(() => {});
  }, [currentUser?.id]);

  const closeAllOverlays = () => {
    setPanelOpen(null);
    setCommentsOpen(null);
    setCommentsInitialId(null);
    setSearchOpen(false);
    setStoryOpen(null);
    setReportSheet(null);
    setCameraOpen(false);
    setCapturedClips([]);
    setPhotoFiles(null);
    setFeedprintOpen(false);
    setComposerMode(null);
    setProfileUserId(null);
    setShareTarget(null);
  };

  const navigateToTab = (nextTab) => {
    hapticSelect();
    closeAllOverlays();
    setTab(nextTab);
  };

  // Straight to the camera, the way the raised button works in every
  // short-video app — no chooser sheet in the way. Pulse vs Circles is a toggle
  // inside the camera, and it opens on whichever of the two you’re already
  // looking at. The Events tab keeps its own "+" → event sheet.
  const openCreateSheet = () => {
    hapticTap();
    closeAllOverlays();
    if (tab === "events") {
      setCreateOpen(true);
    } else {
      setCaptureMode(tab === "circles" ? "circle" : "pulse");
      setCameraOpen(true);
    }
  };

  const closeComposer = () => {
    setComposerMode(null);
    setCapturedClips([]);
    setDraftId(null);
    setDraftCaption("");
    setDraftAudio("");
    setDraftProject(null);
    setBackgroundUpload(false);
    setUploadingPost(false);
  };

  // Editor "Done" starts the upload/stitch and immediately hands the user back
  // to the Pulse feed. The composer stays mounted but hidden so its async job
  // can finish; the profile grid shows a Processing tile meanwhile.
  const handleBackgroundUpload = () => {
    setBackgroundUpload(true);
    setUploadingPost(true);
    setPanelOpen(null);
    setProfileUserId(null);
    setTab("pulse");
    toast("Uploading in the background — you can keep browsing");
  };

  const handleUploadError = (err) => {
    setBackgroundUpload(false);
    setUploadingPost(false);
    toast(err?.message || "Upload failed — try again", { tone: "error" });
  };

  // Resuming a draft: its Blob becomes the clip to post, and any caption/sound
  // saved with it come back pre-filled. The draft row itself is only removed
  // once the post actually succeeds (see handleCreated), so abandoning the
  // composer leaves the draft intact.
  const handleOpenDraft = (draft) => {
    const clips = Array.isArray(draft?.segments) && draft.segments.length
      ? draft.segments.map((segment) => ({ file: segment.file, duration: segment.duration ?? null, poster: segment.poster ?? null }))
      : draft?.blob
        ? [{ file: draft.blob, duration: draft?.duration || null, poster: draft?.poster ?? null }]
        : [];
    if (clips.length) setCapturedClips(clips);
    setDraftId(draft?.id ?? null);
    setDraftCaption(draft?.caption ?? "");
    setDraftAudio(draft?.audioLabel ?? "");
    setDraftProject(draft?.project ?? null);
    setCaptureMode(draft?.mode === "circle" ? "circle" : "pulse");
    setPanelOpen(null);
    setComposerMode(draft?.mode === "circle" ? "circle" : "pulse");
  };

  // Finishing in the camera with "Drafts" stores the take on the device instead
  // of uploading it. If storage fails the camera stays open on purpose, so the
  // take isn’t lost — the user can still hit Next.
  const handleDraftSaved = async (deck) => {
    try {
      const clips = deck.map((clip) => ({ file: clip.file, duration: clip.duration ?? 0, poster: clip.poster ?? null }));
      const total = clips.reduce((sum, clip) => sum + (clip.duration || 0), 0);
      await saveDraft({
        blob: clips[0]?.file ?? null,
        segments: clips,
        mode: captureMode,
        duration: total,
        poster: clips[0]?.poster ?? null,
      });
      setCameraOpen(false);
      toast(deck.length > 1 ? `${deck.length} clips saved as one draft` : "Saved to drafts");
    } catch {
      toast("Couldn’t save to drafts — post it instead?", { tone: "error" });
    }
  };

  // Saving from inside the editor keeps the whole project: timeline clips,
  // trim/speed, text and sticker layers, music and voiceover tracks, caption,
  // topics and hashtags. Reopening it restores the same editor state.
  const handleComposerDraft = async (project) => {
    try {
      const clips = (project.clips ?? []).map((clip) => ({ file: clip.file, duration: clip.duration ?? 0, poster: clip.poster ?? null }));
      const total = (project.clips ?? []).reduce((sum, clip) => {
        const end = Number.isFinite(clip.end) ? clip.end : (clip.duration || 0);
        const start = Number.isFinite(clip.start) ? clip.start : 0;
        return sum + Math.max(0, (end - start) / (clip.speed || 1));
      }, 0);
      await saveDraft({
        blob: clips[0]?.file ?? null,
        segments: clips,
        mode: composerMode === "circle" ? "circle" : "pulse",
        duration: total,
        caption: project.caption ?? "",
        audioLabel: project.audioLabel ?? "",
        poster: clips[0]?.poster ?? null,
        project,
      });
      toast("Saved to drafts");
      closeComposer();
    } catch {
      toast("Couldn’t save this draft", { tone: "error" });
    }
  };

  // Escape closes the topmost layer, the way every native/modal surface does.
  // Order matches the render order below (last-rendered = topmost). Settings
  // sub-pages step back to Settings rather than dumping you out entirely.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (composerMode !== null) return closeComposer();
      if (cameraOpen) return setCameraOpen(false);
      if (photoFiles) { setPhotoFiles(null); return; }
      if (feedprintOpen) return setFeedprintOpen(false);
      if (createOpen) return setCreateOpen(false);
      if (shareTarget !== null) return setShareTarget(null);
      if (repostTarget !== null) return setRepostTarget(null);
      if (profileUserId !== null) return setProfileUserId(null);
      if (reportSheet) return setReportSheet(null);
      if (commentsOpen !== null) { setCommentsOpen(null); setCommentsInitialId(null); return; }
      if (storyOpen !== null) return setStoryOpen(null);
      if (searchOpen) return setSearchOpen(false);
      if (soundOpen) return setSoundOpen(null);
      if (panelOpen !== null) {
        const subPages = ["two-factor", "active-sessions", "follow-requests", "block-mute", "my-moderation", "moderation-queue"];
        return setPanelOpen(subPages.includes(panelOpen) ? "settings" : null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composerMode, cameraOpen, photoFiles, feedprintOpen, createOpen, shareTarget, repostTarget, profileUserId, reportSheet, commentsOpen, storyOpen, searchOpen, soundOpen, panelOpen]);

  const toggleLike = async (pulseId) => {
    hapticTap();
    const wasLiked = !!liked[pulseId];

    // optimistic update
    setLiked((l) => ({ ...l, [pulseId]: !wasLiked }));
    setPulses((ps) => ps.map((p) => (p.id === pulseId ? { ...p, likes: p.likes + (wasLiked ? -1 : 1) } : p)));

    try {
      const result = await api.toggleLike(pulseId);
      // reconcile with the server's authoritative count
      setLiked((l) => ({ ...l, [pulseId]: result.liked }));
      setPulses((ps) => ps.map((p) => (p.id === pulseId ? { ...p, likes: result.likesCount } : p)));
    } catch (err) {
      // roll back on failure
      setLiked((l) => ({ ...l, [pulseId]: wasLiked }));
      setPulses((ps) => ps.map((p) => (p.id === pulseId ? { ...p, likes: p.likes + (wasLiked ? 1 : -1) } : p)));
      console.error("Failed to toggle like:", err);
      toast("Couldn’t save your like — check your connection", { tone: "error" });
    }
  };

  const toggleRepost = async (pulseId) => {
    hapticTap();
    const wasReposted = !!reposted[pulseId];

    setReposted((r) => ({ ...r, [pulseId]: !wasReposted }));
    setPulses((ps) => ps.map((p) => (p.id === pulseId ? { ...p, reposts: p.reposts + (wasReposted ? -1 : 1) } : p)));

    try {
      const result = await api.toggleRepost(pulseId);
      setReposted((r) => ({ ...r, [pulseId]: result.reposted }));
      setPulses((ps) => ps.map((p) => (p.id === pulseId ? { ...p, reposts: result.repostsCount } : p)));
    } catch (err) {
      setReposted((r) => ({ ...r, [pulseId]: wasReposted }));
      setPulses((ps) => ps.map((p) => (p.id === pulseId ? { ...p, reposts: p.reposts + (wasReposted ? 1 : -1) } : p)));
      console.error("Failed to toggle repost:", err);
      toast("Couldn’t save your repost — check your connection", { tone: "error" });
    }
  };

  const toggleBookmark = async (pulseId) => {
    hapticTap();
    const wasBookmarked = !!bookmarked[pulseId];

    setBookmarked((b) => ({ ...b, [pulseId]: !wasBookmarked }));

    try {
      const result = await api.toggleBookmark(pulseId);
      setBookmarked((b) => ({ ...b, [pulseId]: result.bookmarked }));
    } catch (err) {
      setBookmarked((b) => ({ ...b, [pulseId]: wasBookmarked }));
      console.error("Failed to toggle bookmark:", err);
      toast("Couldn’t save that bookmark", { tone: "error" });
    }
  };

  // CommentsPanel already made the real request; this just keeps the
  // pulse's displayed count in sync without a full reload.
  const handleCommentCountChange = (pulseId, delta) => {
    setPulses((ps) => ps.map((p) => (p.id === pulseId ? { ...p, comments: p.comments + delta } : p)));
  };

  const handleSettingsChange = (partial) => {
    setCurrentUser((u) => ({ ...u, ...partial }));
    // Muted topics and feed mode both change which pulses should even be
    // fetched — refresh without kicking the user out of whatever panel
    // they're in, same background pattern used after follow/unfollow.
    loadAppData({ background: true });
  };

  // The Pulse header's Following / Discover switch writes the real account
  // feed-mode setting and reloads the feed. Optimistic for a responsive tap,
  // rolled back (with a reload) if the server rejects it.
  const handleFeedModeChange = async (feedMode) => {
    if (!currentUser || feedMode === currentUser.feedMode) return;
    const previous = currentUser.feedMode;
    setCurrentUser((u) => ({ ...u, feedMode }));
    try {
      await api.updateSettings({ feedMode });
      await loadAppData({ background: true });
    } catch (err) {
      console.error("Failed to change feed mode:", err);
      setCurrentUser((u) => ({ ...u, feedMode: previous }));
      loadAppData({ background: true });
      toast("Couldn’t switch feed — check your connection", { tone: "error" });
    }
  };

  const handleThemeChange = (partial) => {
    // Purely visual — no data refetch needed, just update the CSS vars via
    // currentUser immediately for a live, instant preview across the app.
    setCurrentUser((u) => ({ ...u, ...partial }));
  };

  // Appearance persistence handlers, shared by Settings and the Edit
  // Profile/Appearance sheet on the profile screen (the appearance controls
  // live in the sheet now). Each applies optimistically, then persists.
  const applyThemeSetting = async (glint1, glint2) => {
    handleThemeChange({ themeGlint1: glint1, themeGlint2: glint2 });
    try {
      await api.updateSettings({ themeGlint1: glint1, themeGlint2: glint2 });
    } catch (err) {
      console.error("Failed to save theme:", err);
    }
  };

  // Profile style (frame + banner) is purely visual, so it reuses the
  // no-reload handleThemeChange path and just persists the field. Network
  // saves are debounced: dragging a slider fires dozens of change events, and
  // one PATCH with the final value beats a queue of dozens (any of which
  // could fail and silently drop the change — that's how a user's crop/zoom
  // once appeared to "not persist").
  const styleSavePayload = useRef({});
  const styleSaveTimer = useRef(null);
  const applyProfileStyle = (partial) => {
    handleThemeChange(partial);
    Object.assign(styleSavePayload.current, partial);
    clearTimeout(styleSaveTimer.current);
    styleSaveTimer.current = setTimeout(async () => {
      const payload = styleSavePayload.current;
      styleSavePayload.current = {};
      try {
        await api.updateSettings(payload);
      } catch (err) {
        console.error("Failed to save profile style:", err);
        toast("Couldn’t save that profile style", { tone: "error" });
      }
    }, 400);
  };

  // Uploads a real GIF/JPEG/PNG/WebP banner and stores its media key.
  const uploadBanner = async (file) => {
    if (!file) return;
    try {
      const { bannerKey } = await api.uploadBanner(file);
      await applyProfileStyle({ bannerUrl: bannerKey });
      toast("Banner updated");
    } catch (err) {
      console.error("Banner upload failed:", err);
      toast(err.message || "Couldn’t upload that banner", { tone: "error" });
    }
  };

  const clearBanner = () => {
    applyProfileStyle({ bannerUrl: null, banner: null });
    toast("Banner removed");
  };

  // Profile photo upload — same pipeline as banners, but stored on /me and
  // reflected in every avatar render site via the session user object.
  const uploadAvatar = async (file) => {
    if (!file) return;
    try {
      const { avatarKey } = await api.uploadAvatar(file);
      setCurrentUser((u) => ({ ...u, avatarUrl: avatarKey }));
      await api.updateMe({ avatarUrl: avatarKey });
      toast("Profile photo updated");
    } catch (err) {
      console.error("Avatar upload failed:", err);
      toast(err.message || "Couldn’t upload that photo", { tone: "error" });
    }
  };

  const clearAvatar = () => {
    setCurrentUser((u) => ({ ...u, avatarUrl: null }));
    api.updateMe({ avatarUrl: null }).catch((err) => console.error("Failed to clear avatar:", err));
    toast("Profile photo removed");
  };

  // Fetch only the chosen font pair (initial saved pair + every later switch).
  useEffect(() => {
    ensureFontPair(currentUser?.fontDisplay, currentUser?.fontBody);
  }, [currentUser?.fontDisplay, currentUser?.fontBody]);

  const applyFontPair = (display, body) => {
    // Update CSS variables for instant preview
    document.documentElement.style.setProperty("--font-display", display);
    document.documentElement.style.setProperty("--font-body", body);
    // Update currentUser for optimistic UI
    setCurrentUser((u) => ({ ...u, fontDisplay: display, fontBody: body }));
    // Persist to server
    api.updateSettings({ fontDisplay: display, fontBody: body }).catch((err) => console.error("Failed to save font pair:", err));
  };

  const handleOpenPulseFromSearch = (pulseId) => {
    setSearchOpen(false);
    setProfileUserId(null);
    setTab("pulse");
    // scroll-snap container needs a tick to mount before we can scroll into it
    setTimeout(() => {
      document.getElementById(`pulse-${pulseId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  };

  // Tapping a hashtag on a pulse opens Search pre-filled with that tag.
  const handleOpenHashtag = (tag) => {
    setSearchQuery(`#${tag}`);
    setSearchOpen(true);
  };

  // Tapping the audio label opens the sound page: every public pulse that uses
  // the same label, plus a shortcut to post with it.
  const handleOpenSound = (audio) => {
    if (!audio) return;
    hapticTap();
    setViewingVideo(null);
    setSearchOpen(false);
    setCommentsOpen(null);
    setCommentsInitialId(null);
    setSoundOpen(audio);
  };

  const handleUseSound = (audio) => {
    if (!audio) return;
    hapticSelect();
    setSoundOpen(null);
    setViewingVideo(null);
    setSearchOpen(false);
    setDraftAudio(audio);
    setCaptureMode("pulse");
    setCameraOpen(true);
  };

  // No audio label (a photo post or a legacy clip) still gets a useful result
  // from the vinyl control: open Search on the Sounds library.
  const handleOpenAudioLibrary = () => {
    hapticTap();
    setViewingVideo(null);
    setSearchQuery("");
    setSearchInitialTab("sounds");
    setSearchOpen(true);
  };

  // Circle posts are marked watched as they're displayed. Flip the ring
  // optimistically right away, then persist — no refetch needed to see the
  // ring go muted.
  const handlePostSeen = useCallback((pulseId) => {
    setCircles((prev) =>
      prev.map((c) => {
        if (!c.posts.some((p) => p.pulseId === pulseId)) return c;
        const posts = c.posts.map((p) => (p.pulseId === pulseId ? { ...p, seen: true } : p));
        return { ...c, posts, watched: posts.every((p) => p.seen) };
      })
    );
    api.markSeen(pulseId).catch((err) => console.error("Failed to mark circle post seen:", err));
  }, []);

  const handleShareCount = (pulseId, shares) => {
    setPulses((ps) => ps.map((p) => (p.id === pulseId ? { ...p, shares } : p)));
  };

  const handleCreated = (mode) => {
    hapticSuccess();
    const postedDraftId = draftId;
    setComposerMode(null);
    setCapturedClips([]);
    setDraftId(null);
    setDraftCaption("");
    setDraftAudio("");
    setTab(mode === "circle" ? "circles" : "pulse");
    loadAppData({ background: true });
    setProfileRefresh((n) => n + 1);
    toast(mode === "circle" ? "Shared to your Circles — live for 24h" : "Posted to Pulse");
    // The draft has now become a real post — drop the local copy.
    if (postedDraftId) deleteDraft(postedDraftId).catch(() => {});
  };

  // CreateEventSheet delegates the POST to its onCreated prop (throwing here
  // surfaces the error back in the sheet). Reached from the Events tab's "+"
  // (createOpen) or the Create FAB → event mode (composerMode). Closes the
  // sheet and refetches so the new event shows up.
  const handleCreateEvent = async (data) => {
    await api.createEvent(data);
    setCreateOpen(false);
    setComposerMode(null);
    loadAppData({ background: true });
    toast("Event created");
  };

  const handleMeUpdated = (updated) => {
    setCurrentUser((u) => ({ ...u, ...updated }));
  };

  // Android's system back gesture (and the hardware back button) used to
  // finish the Activity, dumping you on the launcher from any screen. There is
  // no router here: every non-tab screen is an overlay flag, so the back
  // gesture has to peel them off in the same order they are stacked on screen,
  // then fall back from a non-home tab to Pulse. Only at the true root does it
  // minimise the app, which keeps the feed's state instead of killing it.
  //
  // The handler lives in a ref so the (registered-once) native listener always
  // sees current state without re-subscribing on every render.
  const handleBackRef = useRef(() => false);
  // Some Android builds deliver one edge-back gesture as two callbacks. Without
  // this, the first closes the overlay and the second immediately hits the root
  // and minimises the app — the exact "back throws me to the home screen" bug.
  const lastBackAtRef = useRef(0);
  handleBackRef.current = () => {
    const now = Date.now();
    if (now - lastBackAtRef.current < 250) return true;
    lastBackAtRef.current = now;
    if (!currentUser) {
      // On the auth screen, back returns to the server picker when a custom
      // server was saved — mirroring the arrow AuthScreen renders.
      if (serverChosen && readSavedServer()) {
        clearConnected();
        setServerChosen(false);
        return true;
      }
      return false;
    }
    // Stacked overlays, top-most first (matches the JSX render order).
    if (backgroundUpload) return true;
    if (liveOpen) { setLiveOpen(false); return true; }
    if (composerMode !== null) { closeComposer(); return true; }
    if (cameraOpen) { setCameraOpen(false); return true; }
    if (photoFiles) { setPhotoFiles(null); return true; }
    if (feedprintOpen) { setFeedprintOpen(false); return true; }
    if (postDraft) { setPostDraft(null); return true; }
    if (viewingVideo) { setViewingVideo(null); return true; }
    if (shareTarget !== null) { setShareTarget(null); return true; }
    if (repostTarget !== null) { setRepostTarget(null); return true; }
    if (stampSubmitOpen) { setStampSubmitOpen(false); return true; }
    if (createOpen) { setCreateOpen(false); return true; }
    if (profileUserId !== null) { setProfileUserId(null); return true; }
    if (panelOpen) {
      if (panelOpen === "messages") setDmInitialPartner(null);
      // Same parent each panel's own close arrow navigates to.
      const parent = {
        settings: "profile",
        "owner-console": "settings",
        "two-factor": "settings",
        "active-sessions": "settings",
        "follow-requests": "settings",
        "block-mute": "settings",
        "my-moderation": "settings",
        "moderation-queue": "profile",
      }[panelOpen];
      setPanelOpen(parent ?? null);
      return true;
    }
    if (reportSheet) { setReportSheet(null); return true; }
    if (commentsOpen !== null) { setCommentsOpen(null); setCommentsInitialId(null); return true; }
    if (searchOpen) { setSearchOpen(false); return true; }
    if (storyOpen !== null) { setStoryOpen(null); return true; }
    if (tab !== "pulse") { navigateToTab("pulse"); return true; }
    return false;
  };

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let subscription = null;
    let cancelled = false;
    NativeApp.addListener("backButton", () => {
      if (handleBackRef.current()) return;
      // Root screen: send the task to the background rather than finishing it.
      NativeApp.minimizeApp().catch(() => {});
    })
      .then((sub) => {
        if (cancelled) sub.remove();
        else subscription = sub;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  // Sound follows the surface the user is actually looking at: the Pulse feed
  // plays audio only while nothing is stacked on top of it, so opening the
  // viewer, comments or a panel doesn't leave two clips talking at once.
  const feedOnTop =
    tab === "pulse" &&
    panelOpen === null &&
    profileUserId === null &&
    !searchOpen &&
    !createOpen &&
    !cameraOpen &&
    !liveOpen &&
    !feedprintOpen &&
    !viewingVideo &&
    !stampSubmitOpen &&
    !postDraft &&
    !photoFiles &&
    (composerMode === null || backgroundUpload) &&
    commentsOpen === null &&
    storyOpen === null &&
    !reportSheet &&
    shareTarget === null &&
    repostTarget === null;

  const desktopChrome = desktopViewport && !mobileOrNative && !!currentUser;

  return (
    <div
      className={`glint-shell min-h-screen w-full flex items-center justify-center ${desktopChrome ? "has-desktop" : ""}`}
      style={{ background: "#030504", padding: desktopChrome ? "20px" : "24px 0" }}
    >
      {desktopChrome && (
        <DesktopRail
          tab={tab}
          panelOpen={panelOpen}
          onNavigate={navigateToTab}
          onMessages={handleOpenMessages}
          onCreate={openCreateSheet}
          onProfile={() => setPanelOpen("profile")}
          onNotifications={handleOpenNotifications}
          unreadMessages={unreadMessages}
          unreadNotifications={notificationsUnread}
        />
      )}
      <div
        className="glint-frame relative rounded-[40px] overflow-hidden flex flex-col"
        style={{
          background: "var(--void)",
          boxShadow: "0 0 0 9px #0C130F, 0 0 0 10px rgba(194,242,119,0.16), 0 28px 80px rgba(0,0,0,0.7)",
          // Colour derivation shared with visited profiles — see profileThemeVars.
          ...profileThemeVars(currentUser?.themeGlint1, currentUser?.themeGlint2),
        }}
      >
        {checkingSession ? (
          <div className="h-full w-full flex items-center justify-center" style={{ background: "var(--void)" }}>
            <p className="font-body text-sm" style={{ color: "var(--text-muted)" }}>…</p>
          </div>
        ) : !currentUser && !serverChosen ? (
          // First run on a fresh install: pick a server before logging in.
          // Returning sessions (a saved token) and people who already chose
          // once skip straight to the auth screen — no nagging.
          <ConnectScreen onConnected={() => setServerChosen(true)} />
        ) : !currentUser && sessionError ? (
          // Stored session, but the server didn't answer. Keep the token and
          // let the user retry rather than silently logging them out.
          <div className="h-full w-full flex flex-col items-center justify-center gap-4 px-8 text-center" style={{ background: "var(--void)" }}>
            <Wifi size={26} style={{ color: "var(--text-muted)" }} />
            <p className="font-body text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
              Couldn’t reach your server. Check your connection and try again.
            </p>
            <button
              onClick={checkSession}
              className="press font-display text-sm font-bold px-5 py-2.5 rounded-full"
              style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}
            >
              Try again
            </button>
          </div>
        ) : !currentUser ? (
          <AuthScreen
            onAuthenticated={handleAuthenticated}
            // Only meaningful once a custom server has been saved — going back
            // to the picker when you're already on the built-in server just
            // shows you the same choice again.
            onBack={readSavedServer() ? () => { clearConnected(); setServerChosen(false); } : undefined}
          />
        ) : currentUser.suspendedUntil && new Date(currentUser.suspendedUntil).getTime() > Date.now() ? (
          <SuspendedScreen
            suspendedUntil={currentUser.suspendedUntil}
            reason={currentUser.suspensionReason}
            onLogout={handleLogout}
          />
        ) : (
          <>
            <StatusBar />

            <div className="flex-1 min-h-0 relative">
              {loading && <FeedSkeleton />}

              {!loading && error && (
                <div className="absolute inset-0 flex flex-col items-center justify-center px-8 text-center gap-4">
                  <AlertTriangle size={26} style={{ color: "var(--text-muted)" }} />
                  <p className="font-body text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>{error}</p>
                  <button
                    onClick={() => loadAppData()}
                    className="press font-display text-sm font-bold px-5 py-2.5 rounded-full"
                    style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}
                  >
                    Try again
                  </button>
                </div>
              )}

              {!loading && !error && (
                <>
                  {/* The brand/feed-switch bar belongs to the Pulse feed. Circles
                      and Events have their own title rows, so drawing this one
                      there just overlapped them. */}
                  {tab === "pulse" && (
                    <>
                      <AppHeader
                        tab={tab}
                        feedMode={currentUser?.feedMode}
                        onFeedModeChange={handleFeedModeChange}
                        onOpenSearch={() => { setSearchQuery(""); setSearchInitialTab(null); setSearchOpen(true); }}
                        onOpenFeedprint={() => setFeedprintOpen(true)}
                        activeFeedprint={activeFeedprint}
                        onClearFeedprint={clearFeedprintLens}
                      />
                      {activePulse && currentUser && (
                        <button
                          onClick={() => {
                            if (activePulse.userId === currentUser.id) {
                              toast("You can’t report your own post");
                              return;
                            }
                            setReportSheet({ resource: "Pulse", resourceId: activePulse.id });
                          }}
                          aria-label="Report"
                          className="press absolute right-3 z-20"
                          style={{ top: activeFeedprint ? "calc(env(safe-area-inset-top) + 118px)" : "72px" }}
                        >
                          <span className="media-control"><Flag size={18} strokeWidth={2} /></span>
                        </button>
                      )}
                    </>
                  )}

                  {tab === "pulse" && (
                    <PulseScreen
                      pulses={pulses}
                      active={feedOnTop}
                      liked={liked}
                      onToggleLike={toggleLike}
                      bookmarked={bookmarked}
                      onToggleBookmark={toggleBookmark}
                      onOpenComments={(pulseId) => { setCommentsInitialId(null); setCommentsOpen(pulseId); }}
                      onOpenReport={(pulseId) => setReportSheet({ resource: "Pulse", resourceId: pulseId })}
                      onOpenProfile={setProfileUserId}
                      onOpenShare={setShareTarget}
                      reposted={reposted}
                      onOpenRepost={setRepostTarget}
                      onOpenHashtag={handleOpenHashtag}
                      onOpenAudio={handleOpenSound}
                      onOpenAudioLibrary={handleOpenAudioLibrary}
                      currentUser={currentUser}
                      onRefresh={() => loadAppData({ background: true })}
                      liveRoomByHost={liveRoomByHost}
                      onOpenLiveRoom={(room) => { setLiveInitialRoom(room); setLiveOpen(true); }}
                      onActiveChange={setActivePulse}
                    />
                  )}
                  {tab === "circles" && (
                    <CirclesScreen
                      circles={circles}
                      unreadMessages={unreadMessages}
                      unreadNotifications={notificationsUnread}
                      onOpenStory={(i) => setStoryOpen(i)}
                      onOpenMessages={handleOpenMessages}
                      onOpenNotifications={handleOpenNotifications}
                      onOpenProfile={() => setPanelOpen("profile")}
                    />
                  )}
                  {tab === "events" && (
                    <EventsScreen
                      events={events}
                      currentUser={currentUser}
                      onRsvpChange={() => loadAppData({ background: true })}
                      setPanelOpen={setPanelOpen}
                      setCreateOpen={setCreateOpen}
                    />
                  )}

                  {storyOpen !== null && circles[storyOpen] && (
                    <StoryViewer users={circles} startIndex={storyOpen} onClose={() => setStoryOpen(null)} onPostSeen={handlePostSeen} currentUserId={currentUser?.id} />
                  )}
                  {searchOpen && (
                    <SearchScreen
                      pulses={pulses}
                      currentUser={currentUser}
                      initialQuery={searchQuery}
                      onClose={() => setSearchOpen(false)}
                      onOpenPulse={handleOpenPulseFromSearch}
                      onOpenProfile={(userId) => { setSearchOpen(false); setProfileUserId(userId); }}
                      onOpenSound={handleOpenSound}
                      initialTab={searchInitialTab}
                      onFollowChange={() => loadAppData({ background: true })}
                    />
                  )}
                  {commentsOpen !== null && (
                    <CommentsPanel
                      pulseId={commentsOpen}
                      currentUser={currentUser}
                      initialCommentId={commentsInitialId}
                      onClose={() => { setCommentsOpen(null); setCommentsInitialId(null); }}
                      onCommentCountChange={(delta) => handleCommentCountChange(commentsOpen, delta)}
                    />
                  )}
                  {reportSheet && (
                    <ReportSheet
                      resource={reportSheet.resource}
                      resourceId={reportSheet.resourceId}
                      onClose={() => setReportSheet(null)}
                    />
                  )}
                  {panelOpen === "messages" && (
                    <MessagesPanel
                      currentUser={currentUser}
                      initialPartnerId={dmInitialPartner}
                      onStartCall={handleStartCall}
                      onStartGroupCall={handleStartGroupCall}
                      onClose={() => { setDmInitialPartner(null); setPanelOpen(null); }}
                      onUnreadRefresh={refreshUnread}
                    />
                  )}
                  {panelOpen === "notifications" && (
                    <NotificationsPanel onClose={() => setPanelOpen(null)} onOpenPulse={handleOpenPulseFromNotification} onOpenComment={handleOpenCommentFromNotification} />
                  )}
                  {panelOpen === "profile" && (
                    <ProfileScreen
                      pulses={pulses}
                      bookmarked={bookmarked}
                      onClose={() => setPanelOpen(null)}
                      onLogout={handleLogout}
                      onOpenSettings={() => setPanelOpen("settings")}
                      onOpenModerationQueue={() => { setModerationInitialTab("overview"); setPanelOpen("moderation-queue"); }}
                      onMeUpdated={handleMeUpdated}
                      onOpenDraft={handleOpenDraft}
                      onOpenUser={setProfileUserId}
                      currentUser={currentUser}
                      applyTheme={applyThemeSetting}
                      applyFontPair={applyFontPair}
                      applyProfileStyle={applyProfileStyle}
                      uploadBanner={uploadBanner}
                      clearBanner={clearBanner}
                      uploadAvatar={uploadAvatar}
                      clearAvatar={clearAvatar}
                      passport={passport}
                      stampDesigns={stampDesigns}
                      onCollectStamp={collectStampAt}
                      uploadingPost={uploadingPost}
                      processingId={processingId}
                      profileRefresh={profileRefresh}
                      onOpenVideo={(post) => setViewingVideo(post)}
                    />
                  )}
                  {panelOpen === "settings" && (
                    <SettingsPanel
                      currentUser={currentUser}
                      appConfig={appConfig}
                      onClose={() => setPanelOpen("profile")}
                      onSettingsChange={handleSettingsChange}
                      onOpenMyModeration={() => setPanelOpen("my-moderation")}
                      onOpenLiveCentre={() => { setPanelOpen(null); setLiveOpen(true); }}
                      onOpenTwoFactor={() => setPanelOpen("two-factor")}
                      onOpenSessions={() => setPanelOpen("active-sessions")}
                      onOpenFollowRequests={() => setPanelOpen("follow-requests")}
                      onOpenBlocksMutes={() => setPanelOpen("block-mute")}
                      onOpenOwnerConsole={() => setPanelOpen("owner-console")}
                      onOpenStampSubmit={() => setStampSubmitOpen(true)}
                      onAccountDeleted={handleAccountDeleted}
                      applyFontPair={applyFontPair}
                      applyTheme={applyThemeSetting}
                      applyProfileStyle={applyProfileStyle}
                      uploadBanner={uploadBanner}
                      clearBanner={clearBanner}
                    />
                  )}
                  {panelOpen === "owner-console" && (
                    <OwnerConsole
                      currentUser={currentUser}
                      onOpenAnalytics={() => { setModerationInitialTab("analytics"); setPanelOpen("moderation-queue"); }}
                      onClose={() => setPanelOpen("settings")}
                      onToast={toast}
                      onMeUpdated={(u) => setCurrentUser(u)}
                      onOpenUser={(id) => { setPanelOpen(null); setProfileUserId(id); }}
                    />
                  )}
                  {panelOpen === "two-factor" && <TwoFactorPanel onClose={() => setPanelOpen("settings")} />}
                  {panelOpen === "active-sessions" && (
                    <ActiveSessionsPanel onClose={() => setPanelOpen("settings")} onSessionRevoked={handleLogout} />
                  )}
                  {panelOpen === "follow-requests" && (
                    <FollowRequestsPanel onClose={() => setPanelOpen("settings")} onRequestHandled={() => loadAppData({ background: true })} />
                  )}
                  {panelOpen === "block-mute" && (
                    <PrivacyPanel onClose={() => setPanelOpen("settings")} onPrivacyChanged={() => loadAppData({ background: true })} />
                  )}
{panelOpen === "my-moderation" && <MyModerationPanel onClose={() => setPanelOpen("settings")} />}
                  {liveOpen && (
                    <LiveHub
                      currentUser={currentUser}
                      initialRoom={liveInitialRoom}
                      initialTitle={liveAutoTitle}
                      initialVoiceOnly={liveAutoVoice}
                      cohostRequest={liveCohostRequest}
                      onScheduleLive={() => { setLiveOpen(false); setCreateLivePreset(true); setCreateOpen(true); }}
                      onClose={() => {
                        setLiveOpen(false);
                        setLiveInitialRoom(null);
                        setLiveAutoTitle("");
                        setLiveAutoVoice(false);
                        setLiveCohostRequest(null);
                        api.getLiveRooms().then((rows) => setLiveRooms(rows)).catch(() => {});
                      }}
                    />
                  )}
                  {cohostInvite && (
                    <div className="fixed inset-0 z-[90] flex items-center justify-center px-6" style={{ background: "rgba(0,0,0,0.62)" }}>
                      <div className="w-full max-w-sm rounded-3xl p-5" style={{ background: "var(--surface)", border: "1px solid var(--hairline)" }}>
                        <div className="flex items-center gap-3 mb-3">
                          <div className="w-11 h-11 rounded-full overflow-hidden flex-shrink-0" style={{ background: `linear-gradient(135deg, ${gradientFor(cohostInvite.host?.id || "cohost")[0]}, ${gradientFor(cohostInvite.host?.id || "cohost")[1]})` }}>
                            {avatarSrc(cohostInvite.host?.avatarUrl) && <img src={avatarSrc(cohostInvite.host.avatarUrl)} alt="" className="w-full h-full object-cover" />}
                          </div>
                          <div className="min-w-0">
                            <p className="font-display text-[15px] font-bold truncate" style={{ color: "var(--text-primary)" }}>@{cohostInvite.host?.username || "someone"} invited you</p>
                            <p className="font-body text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{cohostInvite.title || "a live"}</p>
                          </div>
                        </div>
                        <p className="font-body text-[12px] mb-4" style={{ color: "var(--text-muted)" }}>Join as co-host? Your camera and mic go live next to theirs.</p>
                        <div className="flex gap-2">
                          <button onClick={declineCohostInvite} className="flex-1 rounded-full py-2.5 font-display text-[13px] font-bold press" style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}>Not now</button>
                          <button onClick={acceptCohostInvite} className="flex-1 rounded-full py-2.5 font-display text-[13px] font-bold press" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}>Co-host</button>
                        </div>
                      </div>
                    </div>
                  )}
                   {createOpen && (
                     <CreateEventSheet
                       onClose={() => { setCreateOpen(false); setCreateLivePreset(false); }}
                       onCreated={(event) => { setCreateLivePreset(false); handleCreateEvent(event); }}
                       currentUser={currentUser}
                       presetLive={createLivePreset}
                     />
                   )}
                   {panelOpen === "moderation-queue" && (
                     <ModerationQueuePanel
                       currentUser={currentUser}
                       initialTab={moderationInitialTab}
                       onClose={() => setPanelOpen("profile")}
                       onOpenPulse={handleOpenPulseFromNotification}
                       onOpenProfile={(id) => { setPanelOpen(null); setProfileUserId(id); }}
                     />
                   )}
                  {profileUserId !== null && (
                    <UserProfileScreen
                      userId={profileUserId}
                      onClose={() => setProfileUserId(null)}
                      onOpenPulse={handleOpenPulseFromSearch}
                      onFollowChange={() => loadAppData({ background: true })}
                      onOpenDm={handleOpenDmFromProfile}
                      onOpenProfile={setProfileUserId}
                      currentUserId={currentUser?.id}
                      viewerRole={currentUser?.role}
                      passport={passport}
                      stampDesigns={stampDesigns}
                      onCollectStamp={collectStampAt}
                    />
                  )}
                  {callSession && (
                    <CallSheet session={callSession} onClose={() => setCallSession(null)} />
                  )}
                  {groupCallSession && (
                    <GroupCallSheet session={groupCallSession} currentUser={currentUser} onClose={() => setGroupCallSession(null)} />
                  )}
                  {repostTarget !== null && pulses.find((p) => p.id === repostTarget) && (
                    <RepostSheet
                      reposted={!!reposted[repostTarget]}
                      onToggle={() => toggleRepost(repostTarget)}
                      onShare={() => { setRepostTarget(null); setShareTarget(repostTarget); }}
                      onClose={() => setRepostTarget(null)}
                    />
                  )}
                  {shareTarget !== null && (
                    <ShareSheet
                      pulseId={shareTarget}
                      onClose={() => setShareTarget(null)}
                      onShared={(count) => handleShareCount(shareTarget, count)}
                    />
                  )}
                  {stampSubmitOpen && <StampSubmitSheet onClose={() => setStampSubmitOpen(false)} onSubmitted={() => toast("Design sent for review")} />}
                  {soundOpen && (
                    <SoundPage
                      audio={soundOpen}
                      onClose={() => setSoundOpen(null)}
                      onOpenPulse={(item) => { setSoundOpen(null); setViewingVideo(item); }}
                      onUseSound={handleUseSound}
                    />
                  )}
                  {viewingPulse && (
                    <VideoViewer
                      pulse={viewingPulse}
                      onClose={() => setViewingVideo(null)}
                      liked={!!liked[viewingPulse.id]}
                      bookmarked={!!bookmarked[viewingPulse.id]}
                      onToggleLike={toggleLike}
                      onToggleBookmark={toggleBookmark}
                      onOpenComments={(id) => { setViewingVideo(null); setCommentsInitialId(null); setCommentsOpen(id); }}
                      onOpenShare={(id) => { setViewingVideo(null); setShareTarget(id); }}
                      onOpenProfile={(id) => { setViewingVideo(null); setPanelOpen(null); setProfileUserId(id); }}
                      onOpenAudio={handleOpenSound}
                      onOpenAudioLibrary={handleOpenAudioLibrary}
                      currentUser={currentUser}
                    />
                  )}
                  {postDraft && (
                    <PostDetails
                      draft={postDraft}
                      onClose={() => setPostDraft(null)}
                      onPostingStart={() => setUploadingPost(true)}
                      onPostingEnd={() => setUploadingPost(false)}
                      onPosted={(mode, id) => {
                        setPostDraft(null);
                        if (id) { setProcessingId(id); setTimeout(() => setProcessingId(null), 8000); }
                        handleCreated(mode);
                      }}
                    />
                  )}
                  {cameraOpen && (
                    <CameraCapture
                      mode={captureMode}
                      onChangeMode={setCaptureMode}
                      onClose={() => setCameraOpen(false)}
                      onCaptured={(deck) => {
                        setCapturedClips(deck);
                        setCameraOpen(false);
                        setComposerMode(captureMode);
                      }}
                      onDraftSaved={handleDraftSaved}
                      onGoLive={({ title, voiceOnly: nextVoice }) => {
                        setCameraOpen(false);
                        setCaptureMode("pulse");
                        setLiveInitialRoom(null);
                        setLiveAutoTitle(title);
                        setLiveAutoVoice(Boolean(nextVoice));
                        setLiveOpen(true);
                      }}
                      onPhotoPicked={(files, mode) => {
                        setPhotoFiles(files);
                        setPhotoPostMode(mode || captureMode);
                        setCameraOpen(false);
                      }}
                    />
                  )}
                  {photoFiles && (
                    <PhotoComposer
                      files={photoFiles}
                      mode={photoPostMode}
                      onClose={() => setPhotoFiles(null)}
                      onPosted={(mode, id) => {
                        setPhotoFiles(null);
                        if (id) { setProcessingId(id); setTimeout(() => setProcessingId(null), 8000); }
                        handleCreated(mode);
                      }}
                      onPostingStart={() => setUploadingPost(true)}
                      onPostingEnd={() => setUploadingPost(false)}
                    />
                  )}
                  {feedprintOpen && (
                    <FeedprintSheet
                      currentUser={currentUser}
                      activeFeedprint={activeFeedprint}
                      onApplyFeedprint={applyFeedprintLens}
                      onClearFeedprint={clearFeedprintLens}
                      onClose={() => setFeedprintOpen(false)}
                    />
                  )}
                  {composerMode !== null && (
                    composerMode === "event" ? (
                      <CreateEventSheet onClose={() => setComposerMode(null)} onCreated={handleCreateEvent} currentUser={currentUser} />
                    ) : (
                      <CreateComposer
                        mode={composerMode}
                        initialClips={capturedClips}
                        initialProject={draftProject}
                        initialCaption={draftCaption}
                        initialAudioLabel={draftAudio}
                        currentUser={currentUser}
                        background={backgroundUpload}
                        onBackground={handleBackgroundUpload}
                        onUploadError={handleUploadError}
                        onClose={closeComposer}
                        onSaveDraft={handleComposerDraft}
                        onReady={(media, meta) => {
                          setPostDraft({ ...media, ...meta });
                          setComposerMode(null);
                          setBackgroundUpload(false);
                          setUploadingPost(false);
                        }}
                      />
                    )
                  )}
                </>
              )}
            </div>

            <div className="app-nav" ref={navRef}>
              <button
                onClick={() => navigateToTab("pulse")}
                aria-label="Pulse feed"
                aria-current={tab === "pulse" && panelOpen !== "profile" ? "page" : undefined}
                className={`nav-item ${tab === "pulse" && panelOpen !== "profile" ? "is-active" : ""}`}
              >
                <Sparkles size={23} strokeWidth={2.1} fill={tab === "pulse" && panelOpen !== "profile" ? "currentColor" : "none"} />
                <span className="nav-item__label">Pulse</span>
                <span className="nav-item__indicator" />
              </button>
              <button
                onClick={() => navigateToTab("circles")}
                aria-label="Circles"
                aria-current={tab === "circles" && panelOpen !== "profile" ? "page" : undefined}
                className={`nav-item ${tab === "circles" && panelOpen !== "profile" ? "is-active" : ""}`}
              >
                <CircleDashed size={23} strokeWidth={2.1} />
                <span className="nav-item__label">Circles</span>
                <span className="nav-item__indicator" />
              </button>
              <div className="create-control create-control--split">
                <button onClick={handleOpenMessages} aria-label="Messages" className="create-split__btn">
                  <Send size={19} strokeWidth={2.2} />
                </button>
                <span className="create-split__divider" aria-hidden="true" />
                <button onClick={openCreateSheet} aria-label="Create" className="create-split__btn">
                  <Plus size={24} strokeWidth={2.5} />
                </button>
              </div>
              <button
                onClick={() => navigateToTab("events")}
                aria-label="Events"
                aria-current={tab === "events" && panelOpen !== "profile" ? "page" : undefined}
                className={`nav-item ${tab === "events" && panelOpen !== "profile" ? "is-active" : ""}`}
              >
                <Calendar size={23} strokeWidth={2.1} fill={tab === "events" && panelOpen !== "profile" ? "currentColor" : "none"} />
                <span className="nav-item__label">Events</span>
                <span className="nav-item__indicator" />
              </button>
              <button
                onClick={() => setPanelOpen("profile")}
                aria-label="Your profile"
                aria-current={panelOpen === "profile" ? "page" : undefined}
                className={`nav-item ${panelOpen === "profile" ? "is-active" : ""}`}
              >
                <User size={23} strokeWidth={2.1} fill={panelOpen === "profile" ? "currentColor" : "none"} />
                <span className="nav-item__label">You</span>
                <span className="nav-item__indicator" />
              </button>
            </div>

            <Toaster />
          </>
        )}
      </div>
      {screenTime.breakOpen && (
        <div className="fixed inset-0 z-[95] flex flex-col items-center justify-center px-8 text-center" style={{ background: "rgba(5,8,7,0.97)" }}>
          <div className="w-14 h-14 rounded-full flex items-center justify-center mb-4" style={{ background: "var(--accent-soft)" }}>
            <Moon size={26} style={{ color: "var(--glint-1)" }} />
          </div>
          <p className="font-display text-[24px] font-bold mb-2" style={{ color: "var(--text-primary)" }}>Time for a break</p>
          <p className="font-body text-[13px] leading-relaxed mb-6" style={{ color: "var(--text-muted)", maxWidth: 300 }}>
            You’ve reached your daily screen-time limit. The feed will be here when you come back.
          </p>
          <button onClick={screenTime.dismissToday} className="w-full max-w-[300px] rounded-full py-3 font-display text-[13px] font-bold" style={{ background: "linear-gradient(135deg,var(--glint-1),var(--glint-2))", color: "var(--void)" }}>
            Done for today
          </button>
          <button onClick={screenTime.addFifteen} className="mt-3 font-body text-[12px]" style={{ color: "var(--text-muted)" }}>
            Give me 15 more minutes
          </button>
        </div>
      )}
      {updateAvailable && (
        <UpdateNotice
          currentVersion={APP_VERSION}
          latestVersion={latestVersion}
          updateUrl={appConfig?.updateUrl || (typeof window !== "undefined" ? `${window.location.origin}/#download` : "/#download")}
          onIgnore={() => setIgnoredUpdate(ignoreUpdate(latestVersion))}
        />
      )}
      {desktopChrome && <DesktopAside user={currentUser} onOpenProfile={() => setPanelOpen("profile")} />}
    </div>
  );
}
