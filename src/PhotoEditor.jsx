import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft, Image as ImageIcon, Loader2, Minus, Plus,
  RotateCcw, RotateCw, Search, Trash2, Type, Wand2, X,
} from "lucide-react";
import { searchGifs, trendingGifs, isGifSearchConfigured } from "./gifSearch";

// The editor works on a 9:16 stage because that is what the feed and circles
// show on a phone. Anything placed here survives the crop, so a caption near
// the edge does not disappear after posting.
const STAGE_W = 1080;
const STAGE_H = 1920;

const EMOJI = [
  "✨", "⚡", "🔥", "💥", "💫", "🌙", "🌊", "🌈", "🍒", "🍕",
  "☕", "🍜", "🎧", "🎸", "🥁", "📼", "📷", "🎞️", "💌", "🫧",
  "🪩", "🛼", "🛹", "🚲", "🚀", "🪐", "👾", "🎮", "🧩", "🪄",
  "😂", "🥹", "😎", "🫠", "🫡", "👀", "🫶", "👏", "💅", "🧿",
];

const TEXT_COLORS = ["#FFFFFF", "#C2F277", "#FF3D68", "#FFC24B", "#4FD1FF", "#A88CFF"];
const BRUSH_COLORS = ["#FFFFFF", "#C2F277", "#FF3D68", "#FFC24B", "#4FD1FF"];

const FONT_STACKS = {
  display: '"Space Grotesk", "Inter", system-ui, sans-serif',
  body: '"Inter", system-ui, sans-serif',
};

let layerSeq = 0;
const nextId = () => `layer-${Date.now().toString(36)}-${(layerSeq += 1)}`;

function loadImage(src, { cors = false } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That image could not be opened"));
    img.src = src;
  });
}

function pickRecorderMime() {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
    "video/mp4",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported?.(type)) ?? null;
}

function layerBox(layer) {
  // Width in stage units, used for hit targets and rendering.
  if (layer.kind === "text" || layer.kind === "emoji") return layer.size * STAGE_W;
  return layer.size * STAGE_W;
}

export default function PhotoEditor({ file, onCancel, onSave }) {
  const [src, setSrc] = useState(null);
  const [layers, setLayers] = useState([]);
  const [strokes, setStrokes] = useState([]);
  const [tool, setTool] = useState("text");
  const [selectedId, setSelectedId] = useState(null);
  const [textDraft, setTextDraft] = useState("");
  const [fontKey, setFontKey] = useState("display");
  const [textColor, setTextColor] = useState(TEXT_COLORS[0]);
  const [brush, setBrush] = useState({ color: BRUSH_COLORS[1], size: 0.012 });
  const [gifQuery, setGifQuery] = useState("");
  const [gifResults, setGifResults] = useState([]);
  const [gifLoading, setGifLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progressLabel, setProgressLabel] = useState(null);
  const [error, setError] = useState(null);
  const stageRef = useRef(null);
  const wrapRef = useRef(null);
  const photoInputRef = useRef(null);
  const dragRef = useRef(null);
  const strokeRef = useRef(null);
  const imgCache = useRef(new Map());

  const selected = layers.find((l) => l.id === selectedId) ?? null;
  const motion = layers.some((l) => l.kind === "gif");

  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!selected || (selected.kind !== "text" && selected.kind !== "emoji")) return;
    if (selected.kind === "text") {
      setTextDraft(selected.text);
      setFontKey(selected.font ?? "display");
      setTextColor(selected.color ?? TEXT_COLORS[0]);
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tool !== "gif" || !isGifSearchConfigured() || gifResults.length) return undefined;
    let ignore = false;
    setGifLoading(true);
    trendingGifs(24)
      .then((items) => { if (!ignore) setGifResults(items); })
      .catch(() => {})
      .finally(() => { if (!ignore) setGifLoading(false); });
    return () => { ignore = true; };
  }, [tool, gifResults.length]);

  const toStage = (event) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0.5, y: 0.5 };
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  };

  const addLayer = (layer) => {
    // Cascade each new layer a touch so two stickers don't land exactly on top
    // of each other and look like one.
    const step = layers.length % 4;
    const created = { id: nextId(), x: 0.5 + step * 0.035, y: 0.45 + step * 0.045, rotation: 0, ...layer };
    setLayers((prev) => [...prev, created].slice(0, 12));
    setSelectedId(created.id);
    return created;
  };

  const updateLayer = (id, patch) => {
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const removeLayer = (id) => {
    setLayers((prev) => prev.filter((l) => l.id !== id));
    setSelectedId(null);
  };

  const addText = () => {
    const value = textDraft.trim() || "your words";
    addLayer({ kind: "text", text: value, size: 0.075, font: fontKey, color: textColor, weight: 700 });
    setTextDraft("");
  };

  const addEmoji = (emoji) => {
    addLayer({ kind: "emoji", text: emoji, size: 0.18 });
  };

  const addGif = async (gif) => {
    const url = gif.mediaUrl ?? gif.url ?? gif.previewUrl;
    if (!url) return;
    try {
      const img = await loadImage(url, { cors: true });
      addLayer({ kind: "gif", src: url, aspect: img.width / img.height || 1, size: 0.42 });
    } catch {
      setError("That GIF couldn’t be added — try another one");
    }
  };

  const addPhotoSticker = async (picked) => {
    if (!picked) return;
    const url = URL.createObjectURL(picked);
    try {
      const img = await loadImage(url);
      addLayer({ kind: "image", src: url, aspect: img.width / img.height || 1, size: 0.42 });
    } catch {
      URL.revokeObjectURL(url);
      setError("That image could not be added");
    }
  };

  const onStagePointerDown = (event) => {
    if (tool !== "draw") return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const point = toStage(event);
    strokeRef.current = { color: brush.color, size: brush.size, points: [point] };
    setStrokes((prev) => [...prev, strokeRef.current]);
  };

  const onStagePointerMove = (event) => {
    if (tool !== "draw" || !strokeRef.current) return;
    const point = toStage(event);
    strokeRef.current.points.push(point);
    setStrokes((prev) => [...prev.slice(0, -1), { ...strokeRef.current, points: [...strokeRef.current.points] }]);
  };

  const onStagePointerUp = () => {
    strokeRef.current = null;
  };

  const onLayerDown = (event, layer) => {
    if (tool === "draw") return;
    event.stopPropagation();
    setSelectedId(layer.id);
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { id: layer.id, startX: event.clientX, startY: event.clientY, x: layer.x, y: layer.y, rect };
  };

  const onLayerMove = (event) => {
    const drag = dragRef.current;
    if (!drag) return;
    updateLayer(drag.id, {
      x: Math.min(1, Math.max(0, drag.x + (event.clientX - drag.startX) / drag.rect.width)),
      y: Math.min(1, Math.max(0, drag.y + (event.clientY - drag.startY) / drag.rect.height)),
    });
  };

  const onLayerUp = () => { dragRef.current = null; };

  // Keep the stage exactly 9:16 so what you place is what the post shows.
  const [stageBox, setStageBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const rect = wrap.getBoundingClientRect();
      const maxW = Math.max(120, rect.width - 8);
      const maxH = Math.max(160, rect.height - 8);
      const width = Math.min(maxW, (maxH * 9) / 16);
      setStageBox({ width, height: (width * 16) / 9 });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  const nudge = (delta) => {
    if (!selected) return;
    updateLayer(selected.id, { size: Math.min(0.9, Math.max(0.03, selected.size + delta)) });
  };

  const rotate = (deg) => {
    if (!selected) return;
    updateLayer(selected.id, { rotation: (selected.rotation ?? 0) + deg });
  };

  const drawStatic = (ctx, W, H, baseImg, layerImgs) => {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#050807";
    ctx.fillRect(0, 0, W, H);
    if (baseImg) {
      const scale = Math.max(W / baseImg.width, H / baseImg.height);
      const dw = baseImg.width * scale;
      const dh = baseImg.height * scale;
      ctx.drawImage(baseImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }
    // Freehand strokes.
    for (const stroke of strokes) {
      if (!stroke.points.length) continue;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = Math.max(1, stroke.size * W);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      stroke.points.forEach((p, i) => {
        const x = p.x * W;
        const y = p.y * H;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
    for (const layer of layers) {
      const cx = layer.x * W;
      const cy = layer.y * H;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(((layer.rotation ?? 0) * Math.PI) / 180);
      if (layer.kind === "text") {
        const size = layer.size * W;
        ctx.font = `${layer.weight ?? 700} ${size}px ${FONT_STACKS[layer.font ?? "display"]}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = layer.color || "#fff";
        ctx.shadowColor = "rgba(0,0,0,0.45)";
        ctx.shadowBlur = size * 0.12;
        ctx.shadowOffsetY = size * 0.02;
        ctx.fillText(layer.text, 0, 0);
      } else if (layer.kind === "emoji") {
        const size = layer.size * W;
        ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(layer.text, 0, 0);
      } else {
        const img = layerImgs.get(layer.id);
        if (img) {
          const w = layer.size * W;
          const h = w / (layer.aspect || 1);
          ctx.drawImage(img, -w / 2, -h / 2, w, h);
        }
      }
      ctx.restore();
    }
  };

  const save = async () => {
    if (!src || saving) return;
    setSaving(true);
    setError(null);
    try {
      if (document.fonts?.ready) await document.fonts.ready.catch(() => {});
      const baseImg = await loadImage(src);
      const layerImgs = new Map();
      for (const layer of layers) {
        if (layer.kind !== "gif" && layer.kind !== "image") continue;
        const cached = imgCache.current.get(layer.src);
        const img = cached ?? (await loadImage(layer.src, { cors: layer.kind === "gif" }));
        imgCache.current.set(layer.src, img);
        layerImgs.set(layer.id, img);
      }

      const wantsMotion = layers.some((l) => l.kind === "gif");
      const mime = wantsMotion ? pickRecorderMime() : null;
      if (!wantsMotion || !mime) {
        const W = 1080;
        const H = 1920;
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        drawStatic(canvas.getContext("2d"), W, H, baseImg, layerImgs);
        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not export the photo"))), "image/jpeg", 0.92);
        });
        onSave?.({ blob, kind: "image", width: W, height: H });
        return;
      }

      setProgressLabel("Recording a 5s loop…");
      const W = 720;
      const H = 1280;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      const stream = canvas.captureStream(24);
      const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
      const chunks = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const done = new Promise((resolve) => { recorder.onstop = () => resolve(); });
      recorder.start();
      const startedAt = performance.now();
      let raf = 0;
      const tick = () => {
        drawStatic(ctx, W, H, baseImg, layerImgs);
        if (performance.now() - startedAt < 5600) {
          raf = requestAnimationFrame(tick);
        } else {
          cancelAnimationFrame(raf);
          recorder.stop();
        }
      };
      tick();
      await done;
      stream.getTracks().forEach((track) => track.stop());
      const blob = new Blob(chunks, { type: mime.split(";")[0] });
      onSave?.({ blob, kind: "video", width: W, height: H, duration: 5 });
    } catch (err) {
      setError(err?.message || "Could not save that edit");
    } finally {
      setSaving(false);
      setProgressLabel(null);
    }
  };

  const stageLayers = useMemo(() => layers.map((layer) => {
    const cx = layer.x * STAGE_W;
    const cy = layer.y * STAGE_H;
    const common = {
      key: layer.id,
      transform: `rotate(${layer.rotation ?? 0} ${cx} ${cy})`,
      onPointerDown: (e) => onLayerDown(e, layer),
      onPointerMove: onLayerMove,
      onPointerUp: onLayerUp,
      onPointerCancel: onLayerUp,
      style: { cursor: "grab", pointerEvents: tool === "draw" ? "none" : "auto" },
    };
    if (layer.kind === "text") {
      return (
        <g {...common}>
          <rect x={cx - (layer.size * STAGE_W * layer.text.length) / 2.6} y={cy - layer.size * STAGE_W * 0.62} width={(layer.size * STAGE_W * layer.text.length) / 1.3} height={layer.size * STAGE_W * 1.24} fill="transparent" />
          <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle" fill={layer.color} fontFamily={FONT_STACKS[layer.font ?? "display"]} fontWeight={layer.weight ?? 700} fontSize={layer.size * STAGE_W} style={{ filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.45))" }}>
            {layer.text}
          </text>
          {selectedId === layer.id && <rect x={cx - (layer.size * STAGE_W * layer.text.length) / 2.6} y={cy - layer.size * STAGE_W * 0.62} width={(layer.size * STAGE_W * layer.text.length) / 1.3} height={layer.size * STAGE_W * 1.24} fill="none" stroke="var(--glint-1)" strokeDasharray="10 8" strokeWidth="3" rx="10" />}
        </g>
      );
    }
    if (layer.kind === "emoji") {
      const s = layer.size * STAGE_W;
      return (
        <g {...common}>
          <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle" fontSize={s} fontFamily={'"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'}>
            {layer.text}
          </text>
          {selectedId === layer.id && <rect x={cx - s / 2} y={cy - s / 2} width={s} height={s} fill="none" stroke="var(--glint-1)" strokeDasharray="10 8" strokeWidth="3" rx="12" />}
        </g>
      );
    }
    const w = layer.size * STAGE_W;
    const h = w / (layer.aspect || 1);
    return (
      <g {...common}>
        <image href={layer.src} x={cx - w / 2} y={cy - h / 2} width={w} height={h} preserveAspectRatio="xMidYMid slice" />
        {selectedId === layer.id && <rect x={cx - w / 2} y={cy - h / 2} width={w} height={h} fill="none" stroke="var(--glint-1)" strokeDasharray="10 8" strokeWidth="3" rx="14" />}
      </g>
    );
  }), [layers, selectedId, tool]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="absolute inset-0 z-[96] flex flex-col" style={{ background: "var(--void)" }}>
      <div className="flex items-center justify-between px-3 pt-3 pb-2">
        <button onClick={onCancel} aria-label="Cancel editing" className="icon-button">
          <X size={20} style={{ color: "var(--text-primary)" }} />
        </button>
        <div className="text-center">
          <p className="font-display text-[15px] font-bold" style={{ color: "var(--text-primary)" }}>Edit photo</p>
          <p className="font-body text-[10px] font-semibold uppercase tracking-[0.08em]" style={{ color: motion ? "var(--glint-1)" : "var(--text-muted)" }}>
            {motion ? "GIF — posts as a 5s loop" : "9:16 crop"}
          </p>
        </div>
        <button
          onClick={save}
          disabled={saving || !src}
          className="px-4 py-2 rounded-full font-display text-[12px] font-bold press"
          style={{ background: "var(--glint-1)", color: "var(--void)", opacity: saving || !src ? 0.6 : 1 }}
        >
          {saving ? <span className="flex items-center gap-1.5"><Loader2 size={13} className="spin" /> Saving…</span> : "Next"}
        </button>
      </div>

      <div ref={wrapRef} className="flex-1 min-h-0 flex items-center justify-center px-3">
        <div
          ref={stageRef}
          className="relative rounded-2xl overflow-hidden"
          style={{ width: stageBox.width || undefined, height: stageBox.height || undefined, background: "#000", border: "1px solid var(--hairline-strong)", visibility: stageBox.width ? "visible" : "hidden" }}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={onStagePointerUp}
          onPointerCancel={onStagePointerUp}
        >
          {src ? (
            <svg viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} className="w-full h-full" style={{ touchAction: tool === "draw" ? "none" : "manipulation" }} role="img" aria-label="Photo preview">
              <image href={src} x="0" y="0" width={STAGE_W} height={STAGE_H} preserveAspectRatio="xMidYMid slice" />
              {strokes.map((stroke, i) => (
                <path
                  key={i}
                  d={stroke.points.map((p, j) => `${j === 0 ? "M" : "L"}${p.x * STAGE_W} ${p.y * STAGE_H}`).join(" ")}
                  fill="none"
                  stroke={stroke.color}
                  strokeWidth={Math.max(1, stroke.size * STAGE_W)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
              ))}
              {stageLayers}
            </svg>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 size={22} className="spin" style={{ color: "var(--text-muted)" }} />
            </div>
          )}
        </div>
      </div>

      <input ref={photoInputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { addPhotoSticker(e.target.files?.[0]); e.target.value = ""; }} />

      {error && (
        <p className="px-4 py-2 font-body text-[11px] text-center" style={{ color: "var(--danger)" }} role="alert">{error}</p>
      )}

      {selected && (
        <div className="flex items-center justify-center gap-1.5 px-3 py-2">
          <button onClick={() => nudge(-0.02)} aria-label="Make smaller" className="editor-tool"><Minus size={14} /></button>
          <button onClick={() => nudge(0.02)} aria-label="Make larger" className="editor-tool"><Plus size={14} /></button>
          <button onClick={() => rotate(-8)} aria-label="Rotate left" className="editor-tool"><RotateCcw size={14} /></button>
          <button onClick={() => rotate(8)} aria-label="Rotate right" className="editor-tool"><RotateCw size={14} /></button>
          <button onClick={() => removeLayer(selected.id)} aria-label="Delete layer" className="editor-tool editor-tool--danger"><Trash2 size={14} /></button>
        </div>
      )}

      <div className="rounded-t-3xl px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+10px)]" style={{ background: "var(--surface)", borderTop: "1px solid var(--hairline)" }}>
        <div className="flex items-center justify-center gap-1.5 pb-2">
          {[
            { id: "text", label: "Text", Icon: Type },
            { id: "stickers", label: "Stickers", Icon: Wand2 },
            { id: "gif", label: "GIF", Icon: Search },
            { id: "draw", label: "Draw", Icon: RotateCw },
            { id: "photo", label: "Photo", Icon: ImageIcon },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => setTool(id)}
              aria-pressed={tool === id}
              className="flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-xl press flex-1"
              style={tool === id ? { background: "var(--accent-soft)", color: "var(--glint-1)" } : { color: "var(--text-muted)" }}
            >
              <Icon size={16} />
              <span className="font-body text-[10px] font-semibold">{label}</span>
            </button>
          ))}
        </div>

        <div className="min-h-[112px] max-h-[170px] overflow-y-auto no-scrollbar">
          {tool === "text" && (
            <div className="px-1 py-1.5">
              <div className="flex gap-2">
                <input
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addText(); } }}
                  placeholder="Type something…"
                  maxLength={60}
                  aria-label="Text to add"
                  className="flex-1 rounded-xl px-3 py-2.5 font-body text-[13px] outline-none"
                  style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                />
                <button onClick={addText} className="px-3.5 rounded-xl font-body text-[12px] font-bold" style={{ background: "var(--glint-1)", color: "var(--void)" }}>Add</button>
              </div>
              <div className="flex items-center gap-2 mt-2">
                <div className="flex gap-1.5">
                  {TEXT_COLORS.map((color) => (
                    <button key={color} onClick={() => { setTextColor(color); if (selected?.kind === "text") updateLayer(selected.id, { color }); }} aria-label={`Text color ${color}`} className="editor-swatch" style={{ background: color, boxShadow: textColor === color ? "0 0 0 2px var(--glint-1)" : "0 0 0 1px var(--hairline-strong)" }} />
                  ))}
                </div>
                <button onClick={() => { const next = fontKey === "display" ? "body" : "display"; setFontKey(next); if (selected?.kind === "text") updateLayer(selected.id, { font: next }); }} className="chip !py-1 !text-[10px] ml-auto">{fontKey === "display" ? "Grotesk" : "Inter"}</button>
              </div>
            </div>
          )}

          {tool === "stickers" && (
            <div className="grid grid-cols-8 gap-1 py-1">
              {EMOJI.map((emoji) => (
                <button key={emoji} onClick={() => addEmoji(emoji)} aria-label={`Add ${emoji}`} className="aspect-square rounded-lg text-[20px] leading-none press" style={{ background: "var(--void)" }}>
                  {emoji}
                </button>
              ))}
            </div>
          )}

          {tool === "gif" && (
            <div className="py-1">
              {isGifSearchConfigured() ? (
                <>
                  <div className="flex gap-2">
                    <input
                      value={gifQuery}
                      onChange={(e) => setGifQuery(e.target.value)}
                      onKeyDown={async (e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        setGifLoading(true);
                        try { setGifResults(await searchGifs(gifQuery.trim() || "sparkle", 24)); } catch { setError("GIF search failed"); }
                        finally { setGifLoading(false); }
                      }}
                      placeholder="Search GIFs, then hit return"
                      aria-label="Search GIFs"
                      className="flex-1 rounded-xl px-3 py-2 font-body text-[12px] outline-none"
                      style={{ background: "var(--void)", color: "var(--text-primary)", border: "1px solid var(--hairline-strong)" }}
                    />
                    <button
                      onClick={async () => {
                        setGifLoading(true);
                        try { setGifResults(await searchGifs(gifQuery.trim() || "sparkle", 24)); } catch { setError("GIF search failed"); }
                        finally { setGifLoading(false); }
                      }}
                      aria-label="Search"
                      className="px-3 rounded-xl"
                      style={{ background: "var(--glint-1)", color: "var(--void)" }}
                    >
                      <Search size={14} />
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1 mt-2">
                    {gifLoading && <div className="col-span-4 py-6 flex justify-center"><Loader2 size={18} className="spin" style={{ color: "var(--text-muted)" }} /></div>}
                    {!gifLoading && gifResults.map((gif) => (
                      <button key={gif.id} onClick={() => addGif(gif)} className="aspect-square rounded-lg overflow-hidden" aria-label={gif.title || "Add GIF"} style={{ background: "var(--void)" }}>
                        <img src={gif.previewUrl ?? gif.mediaUrl} alt="" className="w-full h-full object-cover" loading="lazy" />
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="font-body text-[11px] px-2 py-4 text-center" style={{ color: "var(--text-muted)" }}>GIF search needs a GIPHY key on this server.</p>
              )}
            </div>
          )}

          {tool === "draw" && (
            <div className="px-1 py-2">
              <div className="flex items-center gap-2">
                {BRUSH_COLORS.map((color) => (
                  <button key={color} onClick={() => setBrush((b) => ({ ...b, color }))} aria-label={`Brush ${color}`} className="editor-swatch" style={{ background: color, boxShadow: brush.color === color ? "0 0 0 2px var(--glint-1)" : "0 0 0 1px var(--hairline-strong)" }} />
                ))}
                <span className="flex-1" />
                {[0.006, 0.012, 0.024].map((size) => (
                  <button key={size} onClick={() => setBrush((b) => ({ ...b, size }))} aria-label={`Brush size ${size}`} className="editor-tool" style={{ boxShadow: brush.size === size ? "0 0 0 2px var(--glint-1)" : undefined }}>
                    <span className="rounded-full block" style={{ width: 6 + size * 500, height: 6 + size * 500, background: "var(--text-primary)" }} />
                  </button>
                ))}
                <button onClick={() => setStrokes((prev) => prev.slice(0, -1))} aria-label="Undo stroke" className="editor-tool"><ChevronLeft size={14} /></button>
                <button onClick={() => setStrokes([])} aria-label="Clear drawing" className="editor-tool editor-tool--danger"><Trash2 size={14} /></button>
              </div>
              <p className="font-body text-[10px] mt-2 px-1" style={{ color: "var(--text-muted)" }}>Draw with a finger. Layers keep their position when you switch tools.</p>
            </div>
          )}

          {tool === "photo" && (
            <div className="px-1 py-3 text-center">
              <p className="font-body text-[11px]" style={{ color: "var(--text-muted)" }}>Add another photo as a sticker over this one.</p>
              <button onClick={() => photoInputRef.current?.click()} className="chip mt-2 !text-[11px]"><Plus size={12} /> Choose image</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
