// Self-hosted captions.
//
// Every video that has speech gets a WebVTT track generated on this server by
// whisper.cpp. Nothing leaves the box: the audio is extracted with ffmpeg to a
// 16 kHz mono WAV in the OS temp dir, transcribed, and the temp files are
// deleted. The WebVTT text is stored on the pulse row.
//
// Configuration:
//   WHISPER_BIN      whisper-cli binary (default "whisper-cli")
//   WHISPER_MODEL    path to a ggml model (default /opt/whisper/ggml-base.en-q5_1.bin)
//   WHISPER_LANG     language code (default "en")
//   WHISPER_THREADS  CPU threads (default 2)
//   CAPTIONS_ENABLED "off" turns the queue off even when whisper is installed
//
// Jobs run one at a time. A small VPS has ~4 GB and a whisper process takes a
// few hundred MB, so serialising is the cheap way to stay predictable.

import { spawn } from "node:child_process"
import fs from "node:fs"
import fsp from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { PrismaClient } from "@prisma/client"
import { keyPath } from "./media"

const prisma = new PrismaClient()

const DEFAULT_MODEL = "/opt/whisper/ggml-base.en-q5_1.bin"
const MAX_VTT_BYTES = 512 * 1024

export type CaptionStatus = "NONE" | "PENDING" | "READY" | "FAILED" | "EMPTY"

export function captionsSwitchedOff(): boolean {
  return (process.env.CAPTIONS_ENABLED || "").trim().toLowerCase() === "off"
}

export function whisperBin(): string {
  return (process.env.WHISPER_BIN || "whisper-cli").trim()
}

export function whisperModel(): string {
  return (process.env.WHISPER_MODEL || DEFAULT_MODEL).trim()
}

export function whisperThreads(): number {
  const n = Number(process.env.WHISPER_THREADS || 2)
  return Number.isFinite(n) && n >= 1 && n <= 8 ? Math.floor(n) : 2
}

let availability: { at: number; ok: boolean } | null = null

function resolveOnPath(bin: string): string | null {
  if (bin.includes("/")) return fs.existsSync(bin) ? bin : null
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    const candidate = path.join(dir, bin)
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch { /* keep looking */ }
  }
  return null
}

// Available means: switched on, a runnable whisper-cli, and a model file.
// Cached briefly so a feed of pulses doesn't stat the filesystem per request.
export function captionsAvailable(): boolean {
  if (captionsSwitchedOff()) return false
  const now = Date.now()
  if (availability && now - availability.at < 10_000) return availability.ok
  let ok = false
  try {
    const model = whisperModel()
    ok = Boolean(resolveOnPath(whisperBin())) && fs.statSync(model).size > 1024 * 1024
  } catch {
    ok = false
  }
  availability = { at: now, ok }
  return ok
}

function run(bin: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    const timer = setTimeout(() => {
      child.kill("SIGKILL")
      reject(new Error(`${path.basename(bin)} timed out after ${Math.round(timeoutMs / 1000)}s`))
    }, timeoutMs)
    child.stdout.on("data", (chunk) => { stdout += chunk.toString() })
    child.stderr.on("data", (chunk) => { stderr += chunk.toString() })
    child.on("error", (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      if (code === 0) return resolve({ stdout, stderr })
      const tail = (stderr || stdout).trim().split("\n").slice(-3).join(" | ")
      reject(new Error(`${path.basename(bin)} exited ${code}: ${tail}`))
    })
  })
}

// Whisper sometimes emits bracket-only sound cues for silence. Keep the cue
// if it has real words; drop it if the only content is a marker like
// [BLANK_AUDIO], (silence) or a lone musical note.
function cueHasSpeech(text: string): boolean {
  const stripped = text.replace(/\[[^\]]*\]|\([^)]*\)|♪+|♫+|🎵|🎶/g, "").replace(/[\s.,!?…-]/g, "")
  return stripped.length > 0
}

// Normalise whisper-cli's VTT output: one WEBVTT header, LF line endings, no
// BOM, no empty cues, capped size. Returns "" when nothing spoken was found.
export function normalizeVtt(raw: string): string {
  const clean = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim()
  if (!clean) return ""
  const lines = clean.split("\n")
  const out: string[] = ["WEBVTT", ""]
  let i = 0
  let kept = 0
  // Skip everything up to the first timing line; whisper-cli writes a header
  // plus a blank line and occasionally a NOTE block.
  while (i < lines.length && !lines[i].includes("-->")) i++
  while (i < lines.length) {
    const timing = lines[i].trim()
    if (!timing.includes("-->")) { i++; continue }
    i++
    const textLines: string[] = []
    while (i < lines.length && lines[i].trim() !== "") {
      if (lines[i].includes("-->")) break
      textLines.push(lines[i].trim())
      i++
    }
    // A numeric cue id sits immediately before a timing line; it is never
    // captured above because we only collect after a timing line.
    const text = textLines.join(" ").trim()
    if (text && cueHasSpeech(text) && kept < 4000) {
      out.push(timing)
      out.push(text)
      out.push("")
      kept++
    }
  }
  if (kept === 0) return ""
  const vtt = out.join("\n")
  return Buffer.byteLength(vtt, "utf8") > MAX_VTT_BYTES ? "" : vtt
}

type Queue = { ids: string[]; seen: Set<string>; running: boolean; attempts: Map<string, number> }

const g = globalThis as unknown as { __sprklCaptionQueue?: Queue }
const queue: Queue = (g.__sprklCaptionQueue ??= { ids: [], seen: new Set(), running: false, attempts: new Map() })

export function enqueueCaption(pulseId: string): void {
  if (!pulseId || queue.seen.has(pulseId)) return
  queue.seen.add(pulseId)
  queue.ids.push(pulseId)
  void pumpQueue()
}

async function pumpQueue(): Promise<void> {
  if (queue.running) return
  queue.running = true
  try {
    while (queue.ids.length > 0) {
      const pulseId = queue.ids.shift()!
      try {
        await generateCaptions(pulseId)
      } catch (err: any) {
        console.error(`[captions] ${pulseId} failed:`, err?.message || err)
        await prisma.pulse.update({
          where: { id: pulseId },
          data: { captionsStatus: "FAILED", captionsAt: new Date() },
        }).catch(() => {})
      } finally {
        queue.seen.delete(pulseId)
      }
    }
  } finally {
    queue.running = false
  }
}

// Transcribe one pulse's stored video. Safe to call directly in a test; the
// queue is what normally calls it.
export async function generateCaptions(pulseId: string): Promise<CaptionStatus> {
  if (!captionsAvailable()) {
    // Never leave a row stuck on PENDING when whisper went away between
    // enqueue and run (model removed, CAPTIONS_ENABLED flipped): reset it so
    // it can be requested again later.
    await prisma.pulse.update({ where: { id: pulseId }, data: { captionsStatus: "NONE" } }).catch(() => {})
    return "NONE"
  }
  const pulse = await prisma.pulse.findUnique({
    where: { id: pulseId },
    select: { id: true, mediaType: true, videoKey: true, duration: true },
  })
  if (!pulse || pulse.mediaType !== "VIDEO") return "NONE"
  const source = keyPath(pulse.videoKey)
  if (!fs.existsSync(source)) throw new Error("video file missing")

  await prisma.pulse.update({
    where: { id: pulseId },
    data: { captionsStatus: "PENDING" },
  })

  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "sprkl-captions-"))
  const wav = path.join(dir, "audio.wav")
  const prefix = path.join(dir, "out")
  try {
    // 16 kHz mono PCM is what whisper.cpp expects. -vn drops the video; the
    // -t cap keeps a long replay from eating the whole CPU.
    const seconds = Math.max(1, Math.ceil(Number(pulse.duration) || 60))
    await run(
      "ffmpeg",
      ["-y", "-v", "error", "-i", source, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav],
      Math.min(300_000, 60_000 + seconds * 1000)
    )
    const lang = (process.env.WHISPER_LANG || "en").trim() || "en"
    // --no-timestamps is NOT set: cues need times. -bs 1 -bo 1 keeps memory
    // low on a small VPS. -ml 64 splits long segments into readable cues.
    await run(
      whisperBin(),
      [
        "-m", whisperModel(),
        "-f", wav,
        "-l", lang,
        "-t", String(whisperThreads()),
        "-bs", "1",
        "-bo", "1",
        "-ml", "64",
        "-ovtt",
        "-of", prefix,
        "-np",
      ],
      Math.min(900_000, 120_000 + seconds * 4000)
    )
    const raw = await fsp.readFile(`${prefix}.vtt`, "utf8")
    const vtt = normalizeVtt(raw)
    if (!vtt) {
      await prisma.pulse.update({
        where: { id: pulseId },
        data: { captionsStatus: "EMPTY", captionsVtt: null, captionsAt: new Date() },
      })
      return "EMPTY"
    }
    await prisma.pulse.update({
      where: { id: pulseId },
      data: {
        captionsStatus: "READY",
        captionsVtt: vtt,
        captionsLang: lang,
        captionsAt: new Date(),
      },
    })
    return "READY"
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

// Called by the owner (or an admin) to caption an existing pulse, e.g. a
// replay posted before captions were on. Returns what the client should show.
export async function requestCaptions(pulseId: string): Promise<CaptionStatus> {
  if (!captionsAvailable()) return "NONE"
  const pulse = await prisma.pulse.findUnique({
    where: { id: pulseId },
    select: { id: true, mediaType: true, captionsStatus: true, captionsVtt: true },
  })
  if (!pulse || pulse.mediaType !== "VIDEO") return "NONE"
  if (pulse.captionsStatus === "READY" && pulse.captionsVtt) return "READY"
  await prisma.pulse.update({ where: { id: pulseId }, data: { captionsStatus: "PENDING" } })
  enqueueCaption(pulseId)
  return "PENDING"
}

// On boot, pick up anything left PENDING when the process last stopped.
export async function resumePendingCaptions(): Promise<number> {
  if (!captionsAvailable()) return 0
  const rows = await prisma.pulse.findMany({
    where: { captionsStatus: "PENDING", mediaType: "VIDEO" },
    select: { id: true },
    take: 200,
  })
  for (const row of rows) enqueueCaption(row.id)
  return rows.length
}
