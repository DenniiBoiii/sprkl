// Real media pipeline: upload → probe → transcode to the locked spec →
// thumbnail → AI scan → serve. This is roadmap item 3, until now every pulse
// was a CSS gradient placeholder; there was no actual video or image anywhere.
//
// Design:
//  - Storage is the local filesystem behind a tiny key→path abstraction
//    (`keyPath`). Keys are generated here, never supplied by the client, and
//    match a strict pattern, so the path-traversal problem simply cannot
//    occur. Swapping in S3/R2 later means reimplementing this one module
//    (put/get/delete/stat by key), nothing else in the server treats media
//    as files.
//  - ffmpeg/ffprobe do the real work. ffprobe is the single source of truth
//    for "is this a video" (no hand-rolled magic-byte sniffing) and for the
//    metadata stored on the Pulse.
//  - Transcoding is synchronous within the upload request. A ≤120s 720p encode
//    is a few seconds on this hardware, so the client just shows
//    "Processing…" rather than polling a job. If uploads ever get long, this is
//    the seam to make async (store a job row, return 202, push completion over
//    the WebSocket).
//  - AI content scanning runs after transcode, on the locked-spec output.
//    It extracts a few frames and runs a detector (pluggable backend). If
//    flagged, the upload still succeeds but returns `aiFlagged: true` so the
//    pulse is created with status PENDING_REVIEW.

import { execFile } from "node:child_process"
import { promisify } from "node:util"
import fs from "node:fs"
import fsp from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import * as nsfwjs from "nsfwjs"
import * as tf from "@tensorflow/tfjs-node"

const run = promisify(execFile)

// ---------------------------------------------------------------------------
// Locked video spec (see "Product Decisions" in PROGRESS.md #2):
// 120s max, 720p, 9:16 vertical, H.264 High profile.
// ---------------------------------------------------------------------------

export const SPEC = {
  width: 720,
  height: 1280,
  aspectRatio: "9:16",
  maxDurationSeconds: 120,
  minDurationSeconds: 5,
} as const

// A source clip encoded at exactly the limit can report a hair over it after
// container rounding; don't reject those for a rounding error.
const DURATION_TOLERANCE_S = 0.25

// Normalise anything to a 9:16 720x1280 frame. `force_original_aspect_ratio=
// increase` scales so the frame fully covers the target, then crop takes the
// centre, i.e. a landscape or square source gets centre-cropped to fill the
// vertical frame (the behavior every short-video app uses) rather than being
// pillarboxed with black bars. Rotation metadata on phone footage is applied
// by ffmpeg's autorotate before these filters run, so a "landscape" file
// that's really portrait is still handled correctly.
const NORMALIZE_FILTER =
  `scale=w=${SPEC.width}:h=${SPEC.height}:force_original_aspect_ratio=increase,` +
  `crop=${SPEC.width}:${SPEC.height},setsar=1`

// Codec/output arguments shared by the upload transcoder and the seed's demo
// clips, so both produce byte-for-byte compatible output.
//  - `-profile:v high -level 4.0`, the locked profile decision.
//  - `-pix_fmt yuv420p`, the compatibility baseline every browser/device
//    decodes; without it High-profile output can be 4:2:2 and refuse to play.
//  - `+faststart`, moves the moov atom to the front so playback/seek starts
//    without downloading the whole file.
//  - `-map_metadata -1`, strip source GPS/device metadata (privacy: uploaded
//    phone video otherwise carries location tags).
const ENCODE_ARGS = [
  "-c:v", "libx264", "-profile:v", "high", "-level", "4.0",
  "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "21", "-r", "30",
  "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
  "-movflags", "+faststart", "-map_metadata", "-1",
]

const THUMB_FILTER = "scale=w=360:h=640:force_original_aspect_ratio=increase,crop=360:640"

// ---------------------------------------------------------------------------
// Editor effects (lenses / speed / flip / trim)
//
// The client sends only ids and numbers; the ffmpeg chains live here. That
// matters for safety, a request can never inject an arbitrary filter string
// into the pipeline, and it means the "looks" are defined once server-side,
// with a CSS twin in the client (LENSES in src/GlintPrototype.jsx) built from
// the same primitives so the live preview genuinely predicts the baked result.
//
//   vivid  eq saturation/contrast   ↔  sepia/saturate/contrast in CSS
//   cool   hue rotate               ↔  hue-rotate()
//   mono   hue=s=0 (desaturate)     ↔  grayscale()
//   fade   eq contrast/brightness   ↔  contrast()/brightness()
// ---------------------------------------------------------------------------
export const LENS_FILTERS: Record<string, string> = {
  none: "",
  vivid: "eq=saturation=1.35:contrast=1.12",
  warm: "eq=saturation=1.15:contrast=1.04,colorbalance=rm=0.10:bm=-0.08",
  cool: "hue=h=-12,eq=saturation=1.08",
  fade: "eq=contrast=0.88:brightness=0.08:saturation=0.82",
  mono: "hue=s=0,eq=contrast=1.12",
  noir: "hue=s=0,eq=contrast=1.35:brightness=-0.06",
  sunset: "eq=saturation=1.25:contrast=1.05,colorbalance=rm=0.18:gm=0.02:bm=-0.12",
  forest: "hue=h=18,eq=saturation=1.2:contrast=1.05",
  cyber: "hue=h=-25,eq=saturation=1.35:contrast=1.15",
  film: "eq=contrast=1.08:saturation=0.9,colorbalance=rm=0.05:bm=0.04",
}

export const SPEED_CHOICES = [0.5, 1, 1.5, 2]

export type UploadEffects = {
  lens: string
  speed: number
  flip: boolean
  start: number | null
  end: number | null
  brightness: number
  contrast: number
  saturation: number
  warmth: number
}

export const DEFAULT_EFFECTS: UploadEffects = { lens: "none", speed: 1, flip: false, start: null, end: null, brightness: 0, contrast: 0, saturation: 0, warmth: 0 }

function readGrade(value: unknown): number {
  if (value === undefined || value === null || value === "") return 0
  const n = Number(value)
  if (!Number.isFinite(n)) throw new MediaError("colour adjustments must be numbers")
  return Math.max(-50, Math.min(50, Math.round(n)))
}

function gradeChain(grade: { brightness: number; contrast: number; saturation: number; warmth: number }): string {
  const parts: string[] = []
  if (grade.brightness || grade.contrast || grade.saturation) {
    parts.push(`eq=brightness=${grade.brightness / 100}:contrast=${1 + grade.contrast / 100}:saturation=${1 + grade.saturation / 100}`)
  }
  if (grade.warmth) {
    parts.push(`colorbalance=rm=${grade.warmth / 500}:bm=${-grade.warmth / 500}`)
  }
  return parts.join(",")
}

// Turn the upload's query string into validated effects. Anything malformed is
// a 400 with a message the composer can show verbatim.
export function parseEffects(query: Record<string, unknown>): UploadEffects {
  const rawLens = query.lens
  const lens = rawLens === undefined || rawLens === "" ? "none" : String(rawLens)
  if (!(lens in LENS_FILTERS)) throw new MediaError(`unknown lens "${lens}"`)

  let speed = 1
  if (query.speed !== undefined && query.speed !== "") {
    speed = Number(query.speed)
    if (!SPEED_CHOICES.includes(speed)) {
      throw new MediaError(`speed must be one of ${SPEED_CHOICES.join(", ")}`)
    }
  }

  const flip = query.flip === "1" || query.flip === "true"

  const readSeconds = (value: unknown, name: string): number | null => {
    if (value === undefined || value === null || value === "") return null
    const n = Number(value)
    if (!Number.isFinite(n) || n < 0) throw new MediaError(`${name} must be a non-negative number`)
    return n
  }
  const start = readSeconds(query.start, "start")
  const end = readSeconds(query.end, "end")
  if (start !== null && end !== null && end <= start) {
    throw new MediaError("the trim end has to come after the trim start")
  }

  return {
    lens, speed, flip, start, end,
    brightness: readGrade(query.brightness),
    contrast: readGrade(query.contrast),
    saturation: readGrade(query.saturation),
    warmth: readGrade(query.warmth),
  }
}

// ---------------------------------------------------------------------------
// Storage layout
// ---------------------------------------------------------------------------

// Overridable so tests / a deploy can point elsewhere. Defaults to ./media in
// the project root (the cwd both `npm run server` and `prisma db seed` use).
export const MEDIA_DIR = path.resolve(
  process.env.GLINT_MEDIA_DIR ?? path.join(process.cwd(), "media")
)

const VIDEO_DIR = path.join(MEDIA_DIR, "videos")
const THUMB_DIR = path.join(MEDIA_DIR, "thumbs")
const BANNER_DIR = path.join(MEDIA_DIR, "banners")
const AVATAR_DIR = path.join(MEDIA_DIR, "avatars")
const CLIPS_DIR = path.join(MEDIA_DIR, "clips")
const OVERLAY_DIR = path.join(MEDIA_DIR, "overlays")
const AUDIO_DIR = path.join(MEDIA_DIR, "audio")
const STAMP_DIR = path.join(MEDIA_DIR, "stamps")
const COVER_DIR = path.join(MEDIA_DIR, "covers")
const PHOTO_DIR = path.join(MEDIA_DIR, "photos")
const POSTER_DIR = path.join(MEDIA_DIR, "posters")
const FILE_DIR = path.join(MEDIA_DIR, "files")
export const TMP_DIR = path.join(MEDIA_DIR, "tmp")

// Default raised from 200MB alongside the 15s→120s duration limit: a 120s
// 1080p phone video is routinely 150-250MB, and the old cap would have made
// "post up to two minutes" impossible from the gallery even though the length
// was allowed. Override with GLINT_MAX_UPLOAD_MB.
export const MAX_UPLOAD_BYTES = Number(process.env.GLINT_MAX_UPLOAD_MB ?? 500) * 1024 * 1024

// Keys are one of a fixed set of shapes, each ending in a 32-hex-char id.
// Because the pattern allows no "/" beyond the namespace and no "..", a
// validated key can never escape MEDIA_DIR.
export const MEDIA_KEY_PATTERN = /^(videos\/[a-f0-9]{32}\.mp4|thumbs\/[a-f0-9]{32}\.jpg|photos\/[a-f0-9]{32}\.jpg|banners\/[a-f0-9]{32}\.(gif|png|jpg|jpeg|webp)|avatars\/[a-f0-9]{32}\.(gif|png|jpg|jpeg|webp)|clips\/[a-f0-9]{32}\.(mp4|webm)|overlays\/[a-f0-9]{32}\.png|audio\/[a-f0-9]{32}\.(mp3|wav|m4a|aac|ogg|webm)|stamps\/[a-f0-9]{32}\.png|covers\/[a-f0-9]{32}\.png|posters\/[a-f0-9]{32}\.jpg|files\/[a-f0-9]{32}\.[A-Za-z0-9]{1,10})$/

// Banner images (profile header). GIF/JPEG/PNG/WebP, kept modestly sized.
export const MAX_BANNER_BYTES = 8 * 1024 * 1024
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024
// Photo posts: each image is re-encoded server-side, so uploads can be large
// phone photos while the stored file stays bounded (1440px longest edge, JPEG).
export const MAX_PHOTO_BYTES = 25 * 1024 * 1024
export const MAX_POSTER_BYTES = 15 * 1024 * 1024
export const MAX_PHOTOS_PER_POST = 10
const IMAGE_EXT_BY_MIME: Record<string, string> = {
  "image/gif": "gif",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
}

export function isValidKey(key: unknown): key is string {
  return typeof key === "string" && MEDIA_KEY_PATTERN.test(key)
}

export function keyPath(key: string): string {
  if (!isValidKey(key)) throw new Error(`invalid media key: ${String(key)}`)
  return path.join(MEDIA_DIR, key)
}

export function existsKey(key: unknown): boolean {
  if (!isValidKey(key)) return false
  return fs.existsSync(keyPath(key))
}

export function ensureMediaDirs(): void {
  for (const dir of [MEDIA_DIR, VIDEO_DIR, THUMB_DIR, PHOTO_DIR, POSTER_DIR, BANNER_DIR, AVATAR_DIR, CLIPS_DIR, OVERLAY_DIR, AUDIO_DIR, STAMP_DIR, COVER_DIR, FILE_DIR, TMP_DIR]) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

export function newTempPath(): string {
  ensureMediaDirs()
  return path.join(TMP_DIR, `${randomUUID()}.part`)
}

function newId(): string {
  return randomUUID().replace(/-/g, "")
}

// Persist an uploaded banner image under banners/ and return its storage key.
// The buffer has already been size-checked by the route; this writes it and
// returns the validated key so the route can store it on the user.
export function saveBanner(buffer: Buffer, ext: string): string {
  ensureMediaDirs()
  const key = `banners/${newId()}.${ext}`
  fs.writeFileSync(keyPath(key), buffer)
  return key
}

export function bannerExtForMime(mime: string): string | null {
  return IMAGE_EXT_BY_MIME[mime.toLowerCase()] ?? null
}
export function avatarExtForMime(mime: string): string | null {
  return IMAGE_EXT_BY_MIME[mime.toLowerCase()] ?? null
}
// Photo posts: stills only. GIF is excluded on purpose, the pipeline stores a
// single JPEG, so accepting an animation would silently flatten it.
const PHOTO_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/jpg"])
export function photoMimeAccepted(mime: string): boolean {
  return PHOTO_MIMES.has(mime.toLowerCase())
}

const CLIP_EXT_BY_MIME: Record<string, string> = {
  "video/mp4": "mp4", "video/webm": "webm",
}
export function clipExtForMime(mime: string): string | null {
  return CLIP_EXT_BY_MIME[mime.toLowerCase()] ?? null
}

const AUDIO_EXT_BY_MIME: Record<string, string> = {
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
  "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/ogg": "ogg",
  "audio/webm": "webm", "audio/wave": "wav",
}
export function audioExtForMime(mime: string): string | null {
  return AUDIO_EXT_BY_MIME[mime.toLowerCase()] ?? null
}
export const MAX_AUDIO_BYTES = 20 * 1024 * 1024
export const MAX_FILE_BYTES = 50 * 1024 * 1024

export function saveAudio(buffer: Buffer, ext: string): string {
  ensureMediaDirs()
  const key = `audio/${newId()}.${ext}`
  fs.writeFileSync(keyPath(key), buffer)
  return key
}

// A community-submitted stamp design image.
export function saveStampDesign(buffer: Buffer): string {
  ensureMediaDirs()
  const key = `stamps/${newId()}.png`
  fs.writeFileSync(keyPath(key), buffer)
  return key
}

// A cover frame captured from the finished video by the post-details page.
export function saveCover(buffer: Buffer): string {
  ensureMediaDirs()
  const key = `covers/${newId()}.png`
  fs.writeFileSync(keyPath(key), buffer)
  return key
}

// Persist a full-frame transparent overlay PNG. The client renders text and
// stickers onto a 720x1280 canvas, so position/size stay in the preview code
// and ffmpeg only needs to composite it for a time window.
export function saveOverlay(buffer: Buffer): string {
  ensureMediaDirs()
  const key = `overlays/${newId()}.png`
  fs.writeFileSync(keyPath(key), buffer)
  return key
}

// Persist a raw recorded segment. These are temporary editing inputs: the
// stitch route removes them once the final video is baked.
export function saveClip(buffer: Buffer, ext: string): string {
  ensureMediaDirs()
  const key = `clips/${newId()}.${ext}`
  fs.writeFileSync(keyPath(key), buffer)
  return key
}

// Persist an uploaded profile photo under avatars/ and return its storage key.
export function saveAvatar(buffer: Buffer, ext: string): string {
  ensureMediaDirs()
  const key = `avatars/${newId()}.${ext}`
  fs.writeFileSync(keyPath(key), buffer)
  return key
}

// ---------------------------------------------------------------------------
// Errors, carry an HTTP status so routes can pass them straight through.
// ---------------------------------------------------------------------------

export class MediaError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = "MediaError"
    this.status = status
  }
}

// ---------------------------------------------------------------------------
// ffprobe / ffmpeg
// ---------------------------------------------------------------------------

export type Probe = { duration: number; width: number; height: number; hasAudio: boolean }

function rotationOf(stream: any): number {
  const side = Array.isArray(stream?.side_data_list)
    ? stream.side_data_list.find((s: any) => typeof s?.rotation === "number")
    : undefined
  const raw = side?.rotation ?? Number(stream?.tags?.rotate)
  if (!Number.isFinite(raw)) return 0
  return ((Math.round(raw) % 360) + 360) % 360
}

// Streamed/recorded clips, notably anything the in-app camera produces via
// MediaRecorder, are written as a "live" WebM with no Duration element in the
// container, so `format.duration` comes back N/A even though the file is
// perfectly valid. Measure it instead by scanning the video stream's packets:
// the last presentation timestamp plus one frame interval is the length,
// accurate to far better than DURATION_TOLERANCE_S. Only called when the
// container reports nothing, so ordinary files still pay nothing for this.
async function measureDurationByPackets(file: string): Promise<number> {
  try {
    const { stdout } = await run(
      "ffprobe",
      [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "packet=pts_time,duration_time",
        "-of", "csv=p=0",
        file,
      ],
      { maxBuffer: 50 * 1024 * 1024, timeout: 120_000 }
    )
    let lastPts = -1
    let lastPtsDuration = 0
    for (const line of stdout.split("\n")) {
      const [ptsRaw, durRaw] = line.split(",")
      const pts = Number(ptsRaw)
      if (!Number.isFinite(pts) || pts < lastPts) continue
      lastPts = pts
      const dur = Number(durRaw)
      lastPtsDuration = Number.isFinite(dur) ? dur : 0
    }
    if (lastPts < 0) return NaN
    // Some live-muxed streams omit per-packet durations too; assume 30fps then.
    return lastPts + (lastPtsDuration > 0 ? lastPtsDuration : 1 / 30)
  } catch {
    return NaN
  }
}

export async function probe(file: string): Promise<Probe> {
  let stdout: string
  try {
    const result = await run(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file],
      { maxBuffer: 10 * 1024 * 1024 }
    )
    stdout = result.stdout
  } catch {
    throw new MediaError("that file couldn't be read as a video, try an MP4 or MOV")
  }

  let data: any
  try {
    data = JSON.parse(stdout)
  } catch {
    throw new MediaError("that file couldn't be read as a video, try an MP4 or MOV")
  }

  const stream = (data.streams ?? []).find((s: any) => s.codec_type === "video")
  if (!stream) throw new MediaError("that file has no video track")
  const hasAudio = (data.streams ?? []).some((s: any) => s.codec_type === "audio")

  let duration = Number(data.format?.duration ?? stream.duration ?? 0)
  if (!Number.isFinite(duration) || duration <= 0) {
    duration = await measureDurationByPackets(file)
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new MediaError("couldn't determine that video's length")
  }

  let width = Number(stream.width)
  let height = Number(stream.height)
  const rotation = rotationOf(stream)
  if (rotation === 90 || rotation === 270) [width, height] = [height, width]
  if (!(width > 0) || !(height > 0)) throw new MediaError("that file has no readable video track")

  return { duration, width, height, hasAudio }
}

// Re-encode an arbitrary source into the locked spec, applying the editor's
// effects in the same pass so nothing ever needs a second encode.
//
// `-ss`/`-t` sit BEFORE `-i` so they bound how much of the source is READ (the
// trim window), not the output length, which differs once a speed change is in
// play. Video goes through one chain: normalise → flip → lens → setpts. Audio
// is only retimed when an audio stream actually exists, because `-af` on a
// missing stream is a hard ffmpeg error rather than a no-op.
export async function transcodeToSpec(
  src: string,
  dest: string,
  effects: UploadEffects = DEFAULT_EFFECTS,
  sourceHasAudio = false,
  windowSeconds: number = SPEC.maxDurationSeconds
): Promise<void> {
  const chain = [NORMALIZE_FILTER]
  if (effects.flip) chain.push("hflip")
  const lens = LENS_FILTERS[effects.lens] ?? ""
  if (lens) chain.push(lens)
  const grade = gradeChain(effects)
  if (grade) chain.push(grade)
  if (effects.speed !== 1) chain.push(`setpts=PTS/${effects.speed}`)

  const args = ["-hide_banner", "-loglevel", "error", "-y"]
  if (effects.start) args.push("-ss", String(effects.start))
  args.push("-t", String(windowSeconds), "-i", src)
  args.push("-vf", chain.join(","), "-map", "0:v:0", "-map", "0:a:0?")
  if (effects.speed !== 1 && sourceHasAudio) args.push("-af", `atempo=${effects.speed}`)
  args.push("-dn", "-sn", ...ENCODE_ARGS, dest)

  try {
    await run("ffmpeg", args, { maxBuffer: 20 * 1024 * 1024, timeout: 300_000 })
  } catch {
    throw new MediaError("couldn't process that video, try a different file")
  }
}

// ---------------------------------------------------------------------------
// Multi-clip stitching. IG/TikTok-style projects. The client records separate
// segments, then sends a deck of edits: each entry points at a raw clip with an
// in/out window and its own speed. We build one ffmpeg filter graph that trims,
// retimes, grades and concatenates every entry into a single spec-compliant
// video, then hand that to processUpload for thumbnail + AI scan.
//
// Only ids/numbers/enums cross the wire: every key is validated against the
// media key pattern, so no client string can reach ffmpeg as a filter.
// ---------------------------------------------------------------------------

export type ClipEdit = {
  key: string
  start: number
  end: number
  speed: number
  lens: string
  flip: boolean
  brightness: number
  contrast: number
  saturation: number
  warmth: number
}

export function parseClipEdits(raw: unknown): ClipEdit[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 35) {
    throw new MediaError("send between 1 and 35 clips")
  }
  return raw.map((item: any) => {
    const key = item?.key
    if (typeof key !== "string" || !isValidKey(key) || !key.startsWith("clips/")) {
      throw new MediaError("invalid clip in the timeline")
    }
    const start = Number(item?.start)
    const end = Number(item?.end)
    const speed = Number(item?.speed)
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start) {
      throw new MediaError("a clip has an invalid trim range")
    }
    if (!SPEED_CHOICES.includes(speed)) throw new MediaError("invalid clip speed")
    const lens = typeof item?.lens === "string" && item.lens in LENS_FILTERS ? item.lens : "none"
    return {
      key, start, end, speed, lens, flip: item?.flip === true,
      brightness: readGrade(item?.brightness),
      contrast: readGrade(item?.contrast),
      saturation: readGrade(item?.saturation),
      warmth: readGrade(item?.warmth),
    }
  })
}

export type OverlayEdit = { key: string; start: number; end: number }

export function parseOverlayEdits(raw: unknown): OverlayEdit[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > 10) throw new MediaError("send at most 10 text or sticker layers")
  return raw.map((item: any) => {
    const key = item?.key
    const start = Number(item?.start)
    const end = Number(item?.end)
    if (typeof key !== "string" || !isValidKey(key) || !key.startsWith("overlays/")) {
      throw new MediaError("invalid text or sticker layer")
    }
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start) {
      throw new MediaError("a text or sticker layer has an invalid duration")
    }
    return { key, start, end }
  })
}

export type AudioEdit = {
  key: string
  sourceStart: number
  duration: number
  timelineStart: number
  gain: number
  duck: boolean
}

export function parseAudioEdits(raw: unknown): AudioEdit[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > 3) throw new MediaError("send at most 3 audio layers")
  return raw.map((item: any) => {
    const key = item?.key
    const sourceStart = Number(item?.sourceStart)
    const duration = Number(item?.duration)
    const timelineStart = Number(item?.timelineStart)
    const gain = Number(item?.gain)
    if (typeof key !== "string" || !isValidKey(key) || !key.startsWith("audio/")) {
      throw new MediaError("invalid audio layer")
    }
    if (!Number.isFinite(sourceStart) || sourceStart < 0 || !Number.isFinite(duration) || duration <= 0) {
      throw new MediaError("an audio layer has an invalid range")
    }
    if (!Number.isFinite(timelineStart) || timelineStart < 0) throw new MediaError("invalid audio start time")
    return {
      key, sourceStart, duration, timelineStart,
      gain: Number.isFinite(gain) ? Math.max(0, Math.min(gain, 2)) : 1,
      duck: item?.duck === true,
    }
  })
}

export type ClipTransition = "none" | "dissolve"

export function parseTransition(raw: unknown): ClipTransition {
  return raw === "dissolve" ? "dissolve" : "none"
}

export async function stitchClips(edits: ClipEdit[], dest: string, overlays: OverlayEdit[] = [], audioTracks: AudioEdit[] = [], transition: ClipTransition = "none"): Promise<number> {
  // Validate the finished length before spending time on ffmpeg. Sum of each
  // window divided by its speed is the actual length when every cut is hard.
  const lengths = edits.map((e) => (e.end - e.start) / e.speed)
  const baseSeconds = lengths.reduce((n, len) => n + len, 0)
  const overlap = transition === "dissolve" && edits.length > 1
    ? Math.min(0.4, Math.min(...lengths) / 2)
    : 0
  const dissolve = overlap >= 0.1
  const outputSeconds = baseSeconds - (dissolve ? overlap * (edits.length - 1) : 0)

  // When clips overlap, every layer and music cue after a cut also moves
  // earlier by one overlap. Map those client-side times onto the baked
  // timeline so text and sound stay attached to the shot they were placed on.
  const cutTimes: number[] = []
  let cutAt = 0
  for (let i = 0; i < lengths.length - 1; i += 1) {
    cutAt += lengths[i]
    cutTimes.push(cutAt)
  }
  const mapTime = (t: number) => {
    let shift = 0
    for (const cut of cutTimes) {
      if (t >= cut) shift += overlap
      else break
    }
    return Math.max(0, Math.min(outputSeconds, t - shift))
  }
  const placedOverlays = dissolve
    ? overlays.map((o) => {
        const start = mapTime(o.start)
        return { ...o, start, end: Math.max(start + 0.1, mapTime(o.end)) }
      })
    : overlays
  const placedAudioTracks = dissolve
    ? audioTracks.map((a) => ({ ...a, timelineStart: mapTime(a.timelineStart) }))
    : audioTracks

  if (outputSeconds > SPEC.maxDurationSeconds + DURATION_TOLERANCE_S) {
    throw new MediaError(`that project is ${outputSeconds.toFixed(1)}s. Sprkl accepts up to ${SPEC.maxDurationSeconds}s`, 413)
  }
  if (outputSeconds < SPEC.minDurationSeconds) {
    throw new MediaError(`that project is only ${outputSeconds.toFixed(1)}s. Sprkl needs at least ${SPEC.minDurationSeconds}s (like TikTok/Instagram). Record another clip or extend the trim.`)
  }

  const infos = await Promise.all(edits.map((e) => probe(keyPath(e.key))))
  const args = ["-hide_banner", "-loglevel", "error", "-y"]
  edits.forEach((e) => args.push("-i", keyPath(e.key)))

  // Every concat participant needs an audio stream. For clips recorded without
  // a mic, add a silent input of exactly the segment's output length.
  const silentInput: Record<number, number> = {}
  let nextInput = edits.length
  edits.forEach((e, i) => {
    if (!infos[i].hasAudio) {
      const len = (e.end - e.start) / e.speed + 0.2
      args.push("-f", "lavfi", "-t", String(len), "-i", "anullsrc=r=44100:cl=stereo")
      silentInput[i] = nextInput++
    }
  })

  // Overlay PNGs are full-frame transparent images. The client already placed
  // the text/sticker at its final pixel position on that canvas.
  const overlayInputStart = nextInput
  placedOverlays.forEach((o) => args.push("-i", keyPath(o.key)))
  nextInput += placedOverlays.length

  // Extra audio (music / voiceover) comes after the video + overlay inputs.
  const audioInputStart = nextInput
  placedAudioTracks.forEach((a) => {
    args.push("-ss", String(a.sourceStart), "-t", String(a.duration), "-i", keyPath(a.key))
    nextInput += 1
  })

  const chains: string[] = []
  const labels: string[] = []
  edits.forEach((e, i) => {
    const video: string[] = [
      `[${i}:v:0]trim=start=${e.start}:end=${e.end}`,
      `setpts=(PTS-STARTPTS)/${e.speed}`,
    ]
    if (e.flip) video.push("hflip")
    const lens = LENS_FILTERS[e.lens] ?? ""
    if (lens) video.push(lens)
    const grade = gradeChain(e)
    if (grade) video.push(grade)
    video.push(NORMALIZE_FILTER)
    if (dissolve) video.push("fps=30", "settb=AVTB")
    chains.push(video.join(",") + `[v${i}]`)

    const silent = silentInput[i] !== undefined
    const aIdx = silent ? silentInput[i] : i
    const aStart = silent ? 0 : e.start
    const aEnd = silent ? (e.end - e.start) : e.end
    const outLen = (e.end - e.start) / e.speed
    chains.push(
      `[${aIdx}:a:0]atrim=start=${aStart}:end=${aEnd},asetpts=PTS-STARTPTS,` +
      `atempo=${e.speed},aresample=async=1` +
      (dissolve ? `,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo` : "") +
      `,apad,atrim=duration=${outLen}[a${i}]`
    )
    labels.push(`[v${i}][a${i}]`)
  })
  let videoLabel: string
  let audioLabel: string
  if (dissolve) {
    videoLabel = "v0"
    audioLabel = "a0"
    let elapsed = lengths[0]
    for (let i = 1; i < edits.length; i += 1) {
      const nextVideo = `xv${i}`
      const nextAudio = `xa${i}`
      const offset = Math.max(0, elapsed - overlap)
      chains.push(`[${videoLabel}][v${i}]xfade=transition=fade:duration=${overlap}:offset=${offset.toFixed(3)}[${nextVideo}]`)
      chains.push(`[${audioLabel}][a${i}]acrossfade=d=${overlap}:c1=tri:c2=tri[${nextAudio}]`)
      videoLabel = nextVideo
      audioLabel = nextAudio
      elapsed += lengths[i] - overlap
    }
  } else {
    chains.push(`${labels.join("")}concat=n=${edits.length}:v=1:a=1[v][a]`)
    videoLabel = "v"
    audioLabel = "a"
  }
  placedOverlays.forEach((o, i) => {
    const next = `layer${i}`
    chains.push(`[${videoLabel}][${overlayInputStart + i}:v:0]overlay=0:0:enable='between(t,${o.start},${o.end})'[${next}]`)
    videoLabel = next
  })

  if (placedAudioTracks.length) {
    // The original camera audio can be lowered under a music/voiceover track.
    if (placedAudioTracks.some((a) => a.duck)) {
      chains.push(`[${audioLabel}]volume=0.25[ducked]`)
      audioLabel = "ducked"
    }
    const mixLabels = [audioLabel]
    placedAudioTracks.forEach((a, i) => {
      const delay = Math.round(a.timelineStart * 1000)
      const next = `mix${i}`
      chains.push(
        `[${audioInputStart + i}:a:0]aresample=44100,asetpts=PTS-STARTPTS,volume=${a.gain},` +
        `apad,atrim=duration=${a.duration},adelay=${delay}|${delay}[${next}]`
      )
      mixLabels.push(next)
    })
    chains.push(`${mixLabels.map((l) => `[${l}]`).join("")}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=0,alimiter=limit=0.95[aout]`)
    audioLabel = "aout"
  }

  args.push("-filter_complex", chains.join(";"), "-map", `[${videoLabel}]`, "-map", `[${audioLabel}]`, "-dn", "-sn", ...ENCODE_ARGS, dest)
  try {
    await run("ffmpeg", args, { maxBuffer: 30 * 1024 * 1024, timeout: 600_000 })
  } catch (err: any) {
    console.error("[stitch] ffmpeg failed:", err?.stderr?.slice?.(-2000) ?? err)
    throw new MediaError("couldn't stitch those clips together, try shorter segments")
  }
  return outputSeconds
}

// `maxSeconds` is the length of the clip being thumbnailed. The old version
// clamped the seek to 1s flat, which was invisible while every clip was ≤15s but
// would have made every thumbnail of a 2-minute clip come from its first
// second.
export async function extractThumbnail(src: string, dest: string, atSeconds: number, maxSeconds?: number): Promise<void> {
  const ceiling = Number.isFinite(maxSeconds) && (maxSeconds as number) > 0.2 ? (maxSeconds as number) - 0.1 : 1
  const at = Math.max(0.1, Math.min(atSeconds, ceiling))
  try {
    await run(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-ss", String(at), "-i", src,
        "-frames:v", "1",
        "-vf", THUMB_FILTER,
        "-q:v", "4",
        dest,
      ],
      { maxBuffer: 10 * 1024 * 1024, timeout: 60_000 }
    )
  } catch {
    throw new MediaError("couldn't generate a thumbnail for that video")
  }
}

// ---------------------------------------------------------------------------
// AI content scanning (post-transcode)
// ---------------------------------------------------------------------------

export type AiScanResult = {
  flagged: boolean
  categories: Record<string, number>
  maxScore: number
  model: string
}

// Extract N frames from a video for scanning. Returns paths to extracted frames.
async function extractFramesForScan(videoPath: string, count: number): Promise<string[]> {
  ensureMediaDirs()
  const frames: string[] = []
  const duration = await getVideoDuration(videoPath)
  
  for (let i = 0; i < count; i++) {
    // Distribute frames across the video (avoid very start/end)
    const at = duration * (0.15 + (0.7 * i) / Math.max(1, count - 1))
    const framePath = path.join(TMP_DIR, `scan-${randomUUID()}.jpg`)
    try {
      await run(
        "ffmpeg",
        [
          "-hide_banner", "-loglevel", "error", "-y",
          "-ss", String(at), "-i", videoPath,
          "-frames:v", "1",
          "-vf", "scale=224:224:force_original_aspect_ratio=increase,crop=224:224",
          "-q:v", "2",
          framePath,
        ],
        { maxBuffer: 10 * 1024 * 1024, timeout: 30_000 }
      )
      frames.push(framePath)
    } catch {
      // If frame extraction fails, skip it
    }
  }
  return frames
}

async function getVideoDuration(file: string): Promise<number> {
  const info = await probe(file)
  return info.duration
}

// Real NSFW detection using nsfwjs + tfjs-node.
 let nsfwModel: nsfwjs.NSFWJS | null = null

 async function loadNsfwModel(): Promise<nsfwjs.NSFWJS> {
   if (!nsfwModel) {
     nsfwModel = await nsfwjs.load()
   }
   return nsfwModel
 }

 async function scanFrames(framePaths: string[]): Promise<AiScanResult> {
   const model = await loadNsfwModel()
   
   const categoriesToFlag = ["porn", "sexy", "hentai"]
   const threshold = 0.8
   
   let maxScore = 0
   const allCategories: Record<string, number[]> = {}
   
for (const framePath of framePaths) {
      const imageBuffer = await fsp.readFile(framePath)
      const imageTensor = tf.node.decodeImage(imageBuffer, 3).squeeze() as tf.Tensor3D
      const predictions = await model.classify(imageTensor)
      imageTensor.dispose()
     
     for (const pred of predictions) {
       const score = pred.probability
       const className = pred.className
       
       if (!allCategories[className]) allCategories[className] = []
       allCategories[className].push(score)
       
       if (score > maxScore) maxScore = score
     }
   }
   
   const aggregated: Record<string, number> = {}
   for (const [className, scores] of Object.entries(allCategories)) {
     aggregated[className] = Math.max(...scores)
   }
   
   let flagged = false
   for (const cat of categoriesToFlag) {
     if ((aggregated[cat] ?? 0) >= threshold) {
       flagged = true
       break
     }
   }
   
   return {
     flagged,
     categories: aggregated,
     maxScore,
     model: "nsfwjs (MobileNet v2)",
   }
 }

// Clean up temporary frame files.
async function cleanupFrames(framePaths: string[]): Promise<void> {
  await Promise.all(framePaths.map(p => fsp.rm(p, { force: true }).catch(() => {})))
}

// Run the full AI scan on a transcoded video. Returns null if scanning is
// unavailable (e.g., ffmpeg missing), otherwise the scan result.
export async function scanVideo(videoPath: string): Promise<AiScanResult | null> {
  try {
    // Extract 3 frames across the video duration
    const frames = await extractFramesForScan(videoPath, 3)
    if (frames.length === 0) return null
    
    try {
      const result = await scanFrames(frames)
      return result
    } finally {
      await cleanupFrames(frames)
    }
  } catch {
    // Scanning failed (e.g., ffmpeg not available), don't block the upload.
    return null
  }
}

// Photo posts get the same moderation pass as video: the stored JPEG itself is
// the "frame", so no extraction step is needed.
export async function scanPhoto(photoPath: string): Promise<AiScanResult | null> {
  try {
    return await scanFrames([photoPath])
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// The upload pipeline
// ---------------------------------------------------------------------------

export type ProcessedMedia = {
  videoKey: string
  thumbnailKey: string
  duration: number
  width: number
  height: number
  aspectRatio: string
  sourceWidth: number
  sourceHeight: number
  // AI scan result, present when scanning runs (always after transcode).
  // null = scanner unavailable/skipped; { flagged, categories, maxScore } when run.
  aiScan?: {
    flagged: boolean
    categories: Record<string, number>
    maxScore: number
    model: string
  } | null
}

// tmpFile → validated, spec-conformant stored assets. Throws MediaError with a
// user-facing message on anything wrong; cleans up its own partial output on
// failure (the caller owns the temp file and removes it).
export async function processUpload(
  tmpFile: string,
  effects: UploadEffects = DEFAULT_EFFECTS
): Promise<ProcessedMedia> {
  const info = await probe(tmpFile)

  // The length cap applies to what actually gets posted, the trimmed window,
  // sped up or slowed down, not to the raw source. So trimming a long source
  // down is legitimate; posting one un-trimmed still isn't.
  const start = effects.start ?? 0
  if (start >= info.duration) {
    throw new MediaError("the trim starts after the video ends")
  }
  const end = Math.min(effects.end ?? info.duration, info.duration)
  const windowSeconds = Math.max(0.1, end - start)
  const outputSeconds = windowSeconds / effects.speed

  if (outputSeconds < SPEC.minDurationSeconds) {
    throw new MediaError(`that clip is only ${outputSeconds.toFixed(1)}s. Sprkl needs at least ${SPEC.minDurationSeconds}s`)
  }
  if (outputSeconds > SPEC.maxDurationSeconds + DURATION_TOLERANCE_S) {
    throw new MediaError(
      effects.speed === 1
        ? `that clip is ${outputSeconds.toFixed(1)}s. Glint accepts up to ${SPEC.maxDurationSeconds}s`
        : `at ${effects.speed}x that clip comes out ${outputSeconds.toFixed(1)}s. Glint accepts up to ${SPEC.maxDurationSeconds}s`,
      413
    )
  }

  ensureMediaDirs()
  const id = newId()
  const videoKey = `videos/${id}.mp4`
  const thumbnailKey = `thumbs/${id}.jpg`
  const videoPath = keyPath(videoKey)
  const thumbPath = keyPath(thumbnailKey)

  try {
    await transcodeToSpec(tmpFile, videoPath, effects, info.hasAudio, windowSeconds)
    // Thumbnail from the transcoded output, not the source, so it shows the
    // baked lens/flip rather than what the camera saw.
    await extractThumbnail(videoPath, thumbPath, outputSeconds / 2, outputSeconds)
  } catch (err) {
    await fsp.rm(videoPath, { force: true }).catch(() => {})
    await fsp.rm(thumbPath, { force: true }).catch(() => {})
    throw err
  }

  // AI content scan on the locked-spec output. If flagged, the upload still
  // succeeds but returns the scan result so the pulse can be held for review.
  console.log('[media] Starting AI scan on:', videoPath)
  const aiScan = await scanVideo(videoPath)
  console.log('[media] AI scan result:', aiScan)

  return {
    videoKey,
    thumbnailKey,
    duration: Math.round(outputSeconds * 100) / 100,
    width: SPEC.width,
    height: SPEC.height,
    aspectRatio: SPEC.aspectRatio,
    sourceWidth: info.width,
    sourceHeight: info.height,
    aiScan,
  }
}

// ---------------------------------------------------------------------------
// Photo posts, the stills pipeline.
//
// Phone photos are routinely 4 to 12MB / 4000px wide, which is wasted bytes in a
// 411px-wide feed and would make a 10-photo carousel enormous. Each upload is
// re-encoded once to a 1440px-longest-edge JPEG (EXIF/GPS stripped, like video)
// plus a 9:16 thumbnail for grids, profiles and notifications. No client-supplied
// key ever reaches the filesystem, the id is generated here.
// ---------------------------------------------------------------------------

export type ProcessedPhoto = {
  photoKey: string
  thumbnailKey: string
  width: number
  height: number
  aiScan?: AiScanResult | null
}

const PHOTO_MAX_EDGE = 1440

async function readImageSize(file: string): Promise<{ width: number; height: number }> {
  try {
    const { stdout } = await run(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_streams", file],
      { maxBuffer: 10 * 1024 * 1024 }
    )
    const data = JSON.parse(stdout)
    const stream = (data.streams ?? []).find((s: any) => s.codec_type === "video")
    const width = Number(stream?.width)
    const height = Number(stream?.height)
    if (width > 0 && height > 0) return { width, height }
  } catch {
    // fall through to the MediaError below
  }
  throw new MediaError("that file isn't a photo we can read, try a JPEG, PNG or WebP")
}

// Keep RAW/HEIC confusion out of the error path: ffmpeg may decode some of
// them, but browsers can't play the result reliably if we ever changed that.
export async function processPhoto(tmpFile: string): Promise<ProcessedPhoto> {
  ensureMediaDirs()
  const id = newId()
  const photoKey = `photos/${id}.jpg`
  const thumbnailKey = `thumbs/${id}.jpg`
  const photoPath = keyPath(photoKey)
  const thumbPath = keyPath(thumbnailKey)

  try {
    await run(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-i", tmpFile,
        "-frames:v", "1",
        "-vf", `scale=w='min(${PHOTO_MAX_EDGE},iw)':h='min(${PHOTO_MAX_EDGE},ih)':force_original_aspect_ratio=decrease`,
        "-q:v", "3",
        // Strip EXIF/GPS, a photo taken on a phone otherwise leaks where it
        // was taken the moment it's posted.
        "-map_metadata", "-1",
        photoPath,
      ],
      { maxBuffer: 20 * 1024 * 1024, timeout: 120_000 }
    )
    const { width, height } = await readImageSize(photoPath)
    await run(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-i", photoPath,
        "-frames:v", "1",
        "-vf", THUMB_FILTER,
        "-q:v", "4",
        thumbPath,
      ],
      { maxBuffer: 20 * 1024 * 1024, timeout: 60_000 }
    )
    const aiScan = await scanPhoto(photoPath)
    return { photoKey, thumbnailKey, width, height, aiScan }
  } catch (err) {
    await fsp.rm(photoPath, { force: true }).catch(() => {})
    await fsp.rm(thumbPath, { force: true }).catch(() => {})
    if (err instanceof MediaError) throw err
    throw new MediaError("that file isn't a photo we can read, try a JPEG, PNG or WebP")
  }
}

/**
 * Event posters are 4:5 so they read like a flyer on a phone and still fit a
 * list thumbnail. The image is cover-cropped and re-encoded, and metadata is
 * stripped just like photo posts.
 */
export async function processPoster(tmpFile: string): Promise<{ posterKey: string; width: number; height: number }> {
  ensureMediaDirs()
  const id = newId()
  const posterKey = `posters/${id}.jpg`
  const posterPath = keyPath(posterKey)
  try {
    await run(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-i", tmpFile,
        "-frames:v", "1",
        "-vf", "scale=1080:1350:force_original_aspect_ratio=increase,crop=1080:1350",
        "-q:v", "3",
        "-map_metadata", "-1",
        posterPath,
      ],
      { maxBuffer: 20 * 1024 * 1024, timeout: 120_000 }
    )
    return { posterKey, width: 1080, height: 1350 }
  } catch {
    await fsp.rm(posterPath, { force: true }).catch(() => {})
    throw new MediaError("that file isn't a poster we can read, try a JPEG, PNG or WebP")
  }
}

// ---------------------------------------------------------------------------
// Demo clips for the seed
// ---------------------------------------------------------------------------

export async function ffmpegAvailable(): Promise<boolean> {
  try {
    await run("ffmpeg", ["-version"], { timeout: 10_000 })
    await run("ffprobe", ["-version"], { timeout: 10_000 })
    return true
  } catch {
    return false
  }
}

// Generate a brand-colored moving gradient clip straight from lavfi and encode
// it to the same spec real uploads use, so seeded demo content is a genuine,
// playable 720x1280/9:16 H.264 High video, not a placeholder. Used only by the
// seed, which falls back to placeholder keys when ffmpeg isn't installed.
export async function generateDemoClip(
  videoKey: string,
  thumbnailKey: string,
  opts: { durationSeconds: number; colors: string[]; seed: number }
): Promise<void> {
  ensureMediaDirs()
  const { durationSeconds, colors, seed } = opts
  const colorArgs = colors.map((c, i) => `c${i}=${c}`).join(":")
  const source =
    `gradients=size=${SPEC.width}x${SPEC.height}:rate=30:duration=${durationSeconds}` +
    `:speed=0.02:nb_colors=${colors.length}:${colorArgs}:seed=${seed}`

  await run(
    "ffmpeg",
    [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", source,
      "-t", String(durationSeconds),
      "-vf", "setsar=1",
      ...ENCODE_ARGS,
      keyPath(videoKey),
    ],
    { maxBuffer: 20 * 1024 * 1024, timeout: 120_000 }
  )

  await extractThumbnail(keyPath(videoKey), keyPath(thumbnailKey), 1)
}
