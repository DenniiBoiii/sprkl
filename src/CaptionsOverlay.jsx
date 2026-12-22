import { useEffect, useRef, useState } from "react";
import { loadCaptions, cueAt } from "./captions";

// The visible caption line for one playing video. It reads the video's own
// currentTime, so it stays in step with pause, seek, 2x hold and loop without
// the feed having to re-render per frame: state only changes when the cue
// text actually changes.
export default function CaptionsOverlay({ pulseId, videoRef, enabled, top = "54%" }) {
  const [cues, setCues] = useState(null);
  const [text, setText] = useState("");
  const shownRef = useRef("");

  useEffect(() => {
    let cancelled = false;
    if (!enabled || !pulseId) {
      setText("");
      shownRef.current = "";
      return undefined;
    }
    loadCaptions(pulseId).then((loaded) => {
      if (!cancelled) setCues(loaded);
    });
    return () => { cancelled = true; };
  }, [enabled, pulseId]);

  useEffect(() => {
    if (!enabled || !cues || cues.length === 0) {
      if (shownRef.current) { shownRef.current = ""; setText(""); }
      return undefined;
    }
    const tick = () => {
      const v = videoRef.current;
      if (!v) return;
      const cue = cueAt(cues, v.currentTime || 0);
      const next = cue ? cue.text : "";
      if (next !== shownRef.current) {
        shownRef.current = next;
        setText(next);
      }
    };
    tick();
    const v = videoRef.current;
    const timer = setInterval(tick, 120);
    v?.addEventListener("timeupdate", tick);
    v?.addEventListener("seeked", tick);
    return () => {
      clearInterval(timer);
      v?.removeEventListener("timeupdate", tick);
      v?.removeEventListener("seeked", tick);
    };
  }, [enabled, cues, videoRef]);

  if (!enabled || !text) return null;

  return (
    <div
      className="absolute left-1/2 z-10 pointer-events-none px-3 py-1.5 rounded-xl"
      style={{
        top,
        transform: "translate(-50%, -50%)",
        maxWidth: "min(86%, 560px)",
        background: "rgba(8, 11, 10, 0.78)",
        border: "1px solid rgba(255,255,255,0.12)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
      }}
    >
      <span
        className="font-body block text-center"
        style={{
          color: "#fff",
          fontSize: 16,
          fontWeight: 600,
          lineHeight: 1.38,
          letterSpacing: "0.005em",
          textShadow: "0 1px 2px rgba(0,0,0,0.65)",
          textWrap: "balance",
        }}
      >
        {text}
      </span>
    </div>
  );
}
