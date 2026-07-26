"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  saveLocalSession,
  loadLocalSession,
  clearLocalSession,
  saveVersion,
  listVersions,
  deleteVersion,
  type LocalVersion,
} from "@/lib/localSession";

type AspectKey = "9:16" | "1:1" | "16:9" | "4:5";
const ASPECTS: Record<AspectKey, number> = {
  "9:16": 9 / 16,
  "1:1": 1,
  "16:9": 16 / 9,
  "4:5": 4 / 5,
};

export type Layout = {
  aspect: AspectKey;
  scale: number;
  rotation: number;
  offsetX: number;
  offsetY: number;
  bgColor: string;
  frameColor: string;
  frameWidth: number;
};

const DEFAULT_LAYOUT: Layout = {
  aspect: "9:16",
  scale: 1,
  rotation: 0,
  offsetX: 0,
  offsetY: 0,
  bgColor: "#000000",
  frameColor: "#ffffff",
  frameWidth: 0,
};

const CANVAS_BASE = 720;
const AUTOSAVE_DEBOUNCE_MS = 700;
const HISTORY_DEBOUNCE_MS = 500;
const SNAP_THRESHOLD = 10;
const MAX_HISTORY = 50;

// Minimum "scale" needed so a video rotated by `rotationDeg` still fully
// covers a canvas of size W x H, given the video's natural size vw x vh.
// Derived from: a centered rectangle w x h rotated by theta contains an
// axis-aligned W x H rectangle (centered at the same point) iff
// w >= W|cos| + H|sin| and h >= H|cos| + W|sin|.
function minScaleForRotation(rotationDeg: number, vw: number, vh: number, W: number, H: number) {
  if (!vw || !vh) return 1;
  const theta = (rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(theta));
  const s = Math.abs(Math.sin(theta));
  const base = Math.max(W / vw, H / vh);
  const factorX = (W * c + H * s) / (vw * base);
  const factorY = (H * c + W * s) / (vh * base);
  return Math.max(1, factorX, factorY);
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export default function VideoEditor() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number>();
  const fileRef = useRef<File | null>(null);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout>>();
  const dragState = useRef({ dragging: false, startX: 0, startY: 0, startOffX: 0, startOffY: 0 });

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>(DEFAULT_LAYOUT);
  const [ready, setReady] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [restoring, setRestoring] = useState(true);
  const [savedNote, setSavedNote] = useState("");
  const [exportError, setExportError] = useState("");

  const [videoDims, setVideoDims] = useState<{ w: number; h: number } | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [autoNote, setAutoNote] = useState("");
  const [snapGuide, setSnapGuide] = useState({ x: false, y: false });
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [suggestedColor, setSuggestedColor] = useState<string | null>(null);
  const [versions, setVersions] = useState<LocalVersion[]>([]);
  const [showVersions, setShowVersions] = useState(false);
  const [historyPos, setHistoryPos] = useState(0);
  const [historyLen, setHistoryLen] = useState(1);

  const userChangedAspectRef = useRef(false);
  const historyStack = useRef<Layout[]>([DEFAULT_LAYOUT]);
  const skipHistoryPush = useRef(true);
  const isNavigatingHistory = useRef(false);
  const historyTimer = useRef<ReturnType<typeof setTimeout>>();

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef({ active: false, startDist: 0, startScale: 1 });
  const tapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const dragMovedRef = useRef(false);

  const aspectRatio = ASPECTS[layout.aspect];
  const isPortrait = layout.aspect === "9:16" || layout.aspect === "4:5";
  const canvasW = isPortrait ? CANVAS_BASE * aspectRatio : CANVAS_BASE;
  const canvasH = isPortrait ? CANVAS_BASE : CANVAS_BASE / aspectRatio;

  const minAllowedScale = videoDims
    ? Math.max(0.5, minScaleForRotation(layout.rotation, videoDims.w, videoDims.h, canvasW, canvasH))
    : 0.5;

  // ---- Bawaan: restore sesi terakhir dari device ----
  useEffect(() => {
    (async () => {
      const session = await loadLocalSession().catch(() => null);
      if (session?.videoBlob) {
        const restoredFile =
          session.videoBlob instanceof File
            ? session.videoBlob
            : new File([session.videoBlob], session.videoName ?? "restored-video", {
                type: session.videoBlob.type || "video/mp4",
              });
        fileRef.current = restoredFile;
        const url = URL.createObjectURL(session.videoBlob);
        setVideoUrl(url);
        const restoredLayout = { ...DEFAULT_LAYOUT, ...(session.layout as Partial<Layout>) };
        setLayout(restoredLayout);
        historyStack.current = [restoredLayout];
        setHistoryPos(0);
        setHistoryLen(1);
        skipHistoryPush.current = true;
        userChangedAspectRef.current = true; // don't override a layout the user already picked
      }
      setRestoring(false);
    })();
    listVersions().then(setVersions).catch(() => {});
  }, []);

  // ---- Bawaan: auto-save (debounced) setiap ada perubahan ----
  useEffect(() => {
    if (restoring) return;
    if (!fileRef.current && !videoUrl) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(async () => {
      if (fileRef.current) {
        await saveLocalSession({ videoBlob: fileRef.current, videoName: fileRef.current.name, layout, updatedAt: Date.now() });
        setSavedNote("Tersimpan otomatis");
        setTimeout(() => setSavedNote(""), 1500);
      }
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); };
  }, [layout, videoUrl, restoring]);

  // ---- Fitur otomatis 1: undo/redo history (debounced snapshot) ----
  useEffect(() => {
    if (restoring) return;
    if (isNavigatingHistory.current) { isNavigatingHistory.current = false; return; }
    if (skipHistoryPush.current) { skipHistoryPush.current = false; return; }
    if (historyTimer.current) clearTimeout(historyTimer.current);
    historyTimer.current = setTimeout(() => {
      setHistoryPos((pos) => {
        const stack = historyStack.current.slice(0, pos + 1);
        stack.push(layout);
        if (stack.length > MAX_HISTORY) stack.shift();
        historyStack.current = stack;
        setHistoryLen(stack.length);
        return stack.length - 1;
      });
    }, HISTORY_DEBOUNCE_MS);
    return () => { if (historyTimer.current) clearTimeout(historyTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, restoring]);

  function undo() {
    if (historyPos <= 0) return;
    const newPos = historyPos - 1;
    isNavigatingHistory.current = true;
    setLayout(historyStack.current[newPos]);
    setHistoryPos(newPos);
  }
  function redo() {
    if (historyPos >= historyStack.current.length - 1) return;
    const newPos = historyPos + 1;
    isNavigatingHistory.current = true;
    setLayout(historyStack.current[newPos]);
    setHistoryPos(newPos);
  }

  // ---- Fitur otomatis 2: auto-fit zoom setiap rotasi berubah (anti celah hitam) ----
  useEffect(() => {
    if (!videoDims) return;
    const required = minScaleForRotation(layout.rotation, videoDims.w, videoDims.h, canvasW, canvasH);
    setLayout((l) => (l.scale < required - 0.001 ? { ...l, scale: required } : l));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout.rotation, videoDims, canvasW, canvasH]);

  function resetInputState(file: File | null) {
    fileRef.current = file;
    setLayout(DEFAULT_LAYOUT);
    setReady(false);
    setVideoDims(null);
    setSuggestedColor(null);
    setAutoNote("");
    userChangedAspectRef.current = false;
    historyStack.current = [DEFAULT_LAYOUT];
    skipHistoryPush.current = true;
    setHistoryPos(0);
    setHistoryLen(1);
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    resetInputState(file);
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
  }

  useEffect(() => {
    return () => { if (videoUrl) URL.revokeObjectURL(videoUrl); };
  }, [videoUrl]);

  const layoutRef = useRef(layout);
  useEffect(() => { layoutRef.current = layout; }, [layout]);

  function draw() {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const l = layoutRef.current;

    ctx.fillStyle = l.bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const vw = video.videoWidth || 16;
    const vh = video.videoHeight || 9;
    const coverScale = Math.max(canvas.width / vw, canvas.height / vh) * l.scale;
    const drawW = vw * coverScale;
    const drawH = vh * coverScale;

    ctx.save();
    ctx.translate(canvas.width / 2 + l.offsetX, canvas.height / 2 + l.offsetY);
    ctx.rotate((l.rotation * Math.PI) / 180);
    ctx.drawImage(video, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (l.frameWidth > 0) {
      ctx.strokeStyle = l.frameColor;
      ctx.lineWidth = l.frameWidth;
      ctx.strokeRect(l.frameWidth / 2, l.frameWidth / 2, canvas.width - l.frameWidth, canvas.height - l.frameWidth);
    }
    rafRef.current = requestAnimationFrame(draw);
  }

  useEffect(() => {
    if (ready) rafRef.current = requestAnimationFrame(draw);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, canvasW, canvasH]);

  // ---- Fitur otomatis 3: sampling warna dominan dari frame video ----
  function sampleDominantColor() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    try {
      const w = canvas.width, h = canvas.height;
      const data = ctx.getImageData(0, 0, w, h).data;
      let r = 0, g = 0, b = 0, count = 0;
      const step = 160; // sample sparsely across the frame, cheap & fast enough
      for (let i = 0; i < data.length; i += step) {
        r += data[i]; g += data[i + 1]; b += data[i + 2]; count++;
      }
      if (!count) return;
      r = Math.round(r / count); g = Math.round(g / count); b = Math.round(b / count);
      const hex = "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
      setSuggestedColor(hex);
    } catch {
      // Some browsers taint the canvas for cross-origin frames - safe to skip.
    }
  }

  // ---- Fitur otomatis 4: deteksi rasio dari dimensi video, durasi, & warna ----
  function onLoadedMetadata() {
    const video = videoRef.current;
    if (!video) return;
    setReady(true);
    const w = video.videoWidth || 16;
    const h = video.videoHeight || 9;
    setVideoDims({ w, h });
    setDurationSec(video.duration || 0);

    if (!userChangedAspectRef.current) {
      const ratio = w / h;
      let best: AspectKey = "9:16";
      let bestDiff = Infinity;
      (Object.keys(ASPECTS) as AspectKey[]).forEach((key) => {
        const diff = Math.abs(Math.log(ratio) - Math.log(ASPECTS[key]));
        if (diff < bestDiff) { bestDiff = diff; best = key; }
      });
      setLayout((l) => ({ ...l, aspect: best }));
      setAutoNote(`Rasio otomatis diatur ke ${best} sesuai orientasi video`);
      setTimeout(() => setAutoNote(""), 2600);
    }
    setTimeout(sampleDominantColor, 300);
  }

  function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play(); else video.pause();
  }

  // ---- Fitur otomatis 5 & 6: pinch-to-zoom + double-tap reset + snap ke tengah ----
  function onPointerDown(e: React.PointerEvent) {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMovedRef.current = false;

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchRef.current = { active: true, startDist: dist(pts[0], pts[1]), startScale: layout.scale };
      dragState.current.dragging = false;
    } else {
      dragState.current = { dragging: true, startX: e.clientX, startY: e.clientY, startOffX: layout.offsetX, startOffY: layout.offsetY };
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pinchRef.current.active && pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const d = dist(pts[0], pts[1]);
      if (pinchRef.current.startDist > 0) {
        const ratio = d / pinchRef.current.startDist;
        const next = Math.min(3, Math.max(minAllowedScale, pinchRef.current.startScale * ratio));
        setLayout((l) => ({ ...l, scale: next }));
      }
      return;
    }

    if (!dragState.current.dragging) return;
    const dx = e.clientX - dragState.current.startX;
    const dy = e.clientY - dragState.current.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMovedRef.current = true;

    let nextX = dragState.current.startOffX + dx;
    let nextY = dragState.current.startOffY + dy;
    const snapX = Math.abs(nextX) < SNAP_THRESHOLD;
    const snapY = Math.abs(nextY) < SNAP_THRESHOLD;
    if (snapX) nextX = 0;
    if (snapY) nextY = 0;
    setSnapGuide({ x: snapX, y: snapY });

    setLayout((l) => ({ ...l, offsetX: nextX, offsetY: nextY }));
  }

  function onPointerUp(e: React.PointerEvent) {
    pointersRef.current.delete(e.pointerId);
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    setSnapGuide({ x: false, y: false });
    if (pointersRef.current.size < 2) pinchRef.current.active = false;

    if (!dragMovedRef.current && pointersRef.current.size === 0) {
      const now = Date.now();
      const last = tapRef.current;
      if (last && now - last.time < 320 && dist({ x: e.clientX, y: e.clientY }, last) < 30) {
        resetPosition();
        tapRef.current = null;
      } else {
        tapRef.current = { time: now, x: e.clientX, y: e.clientY };
      }
    }
    dragState.current.dragging = false;
  }

  function resetPosition() {
    setLayout((l) => ({ ...l, scale: 1, rotation: 0, offsetX: 0, offsetY: 0 }));
  }

  // ---- Fitur otomatis 7: kontrol via keyboard (panah/zoom/rotasi/reset/spasi) ----
  useEffect(() => {
    if (!videoUrl) return;
    function onKeyDown(e: KeyboardEvent) {
      const step = e.shiftKey ? 20 : 6;
      switch (e.key) {
        case "ArrowLeft": setLayout((l) => ({ ...l, offsetX: l.offsetX - step })); e.preventDefault(); break;
        case "ArrowRight": setLayout((l) => ({ ...l, offsetX: l.offsetX + step })); e.preventDefault(); break;
        case "ArrowUp": setLayout((l) => ({ ...l, offsetY: l.offsetY - step })); e.preventDefault(); break;
        case "ArrowDown": setLayout((l) => ({ ...l, offsetY: l.offsetY + step })); e.preventDefault(); break;
        case "+": case "=": setLayout((l) => ({ ...l, scale: Math.min(3, l.scale + 0.05) })); break;
        case "-": case "_": setLayout((l) => ({ ...l, scale: Math.max(minAllowedScale, l.scale - 0.05) })); break;
        case "[": setLayout((l) => ({ ...l, rotation: Math.max(-180, l.rotation - 5) })); break;
        case "]": setLayout((l) => ({ ...l, rotation: Math.min(180, l.rotation + 5) })); break;
        case "r": case "R": resetPosition(); break;
        case " ": togglePlay(); e.preventDefault(); break;
        case "z": if (e.ctrlKey || e.metaKey) { e.shiftKey ? redo() : undo(); e.preventDefault(); } break;
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoUrl, minAllowedScale, historyPos]);

  // ---- Fitur otomatis 8: estimasi ukuran & durasi hasil export (live) ----
  const exportEstimate = useMemo(() => {
    if (!durationSec) return null;
    const megapixels = (canvasW * canvasH) / (1280 * 720);
    const bitrateMbps = Math.min(6, Math.max(0.8, 2.6 * megapixels));
    const sizeMB = (bitrateMbps * durationSec) / 8;
    return { sizeMB: sizeMB.toFixed(1), seconds: Math.round(durationSec) };
  }, [durationSec, canvasW, canvasH]);

  async function exportVideo() {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    setExporting(true);
    setExportProgress(0);
    setExportError("");

    let progressTimer: ReturnType<typeof setInterval> | undefined;

    try {
      const canvasStream = (canvas as HTMLCanvasElement & { captureStream: (fps?: number) => MediaStream }).captureStream(30);
      let combinedStream = canvasStream;
      try {
        const videoElAny = video as HTMLVideoElement & { captureStream?: () => MediaStream };
        const audioTracks = videoElAny.captureStream?.()?.getAudioTracks() ?? [];
        if (audioTracks.length) combinedStream = new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks]);
      } catch { /* audio capture unsupported in this browser - video-only export */ }

      const candidates = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "video/mp4",
      ];
      const supported = candidates.find((m) => MediaRecorder.isTypeSupported?.(m));
      if (!supported) {
        throw new Error("Browser ini tidak mendukung perekaman video (MediaRecorder).");
      }

      const recorder = new MediaRecorder(combinedStream, { mimeType: supported });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

      const done = new Promise<void>((resolve, reject) => {
        recorder.onstop = () => resolve();
        recorder.onerror = (ev) => reject((ev as unknown as { error?: Error }).error ?? new Error("Perekaman gagal."));
      });

      video.currentTime = 0;
      await video.play();
      recorder.start();

      const duration = video.duration || 0;
      progressTimer = setInterval(() => {
        if (duration > 0) setExportProgress(Math.min(100, Math.round((video.currentTime / duration) * 100)));
      }, 200);

      video.onended = () => { recorder.stop(); video.pause(); };
      video.onerror = () => { recorder.stop(); video.pause(); };

      await done;
      setExportProgress(100);

      const blob = new Blob(chunks, { type: supported });
      const ext = supported.includes("mp4") ? "mp4" : "webm";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      // Nama file otomatis: rasio + waktu, jadi gampang dibedain kalau export berkali-kali.
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 16);
      const ratioTag = layout.aspect.replace(":", "x");
      a.download = `layout-${ratioTag}-${stamp}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Export gagal. Coba browser lain.");
    } finally {
      if (progressTimer) clearInterval(progressTimer);
      setExporting(false);
    }
  }

  async function changeVideo() {
    await clearLocalSession().catch(() => {});
    resetInputState(null);
    setVideoUrl(null);
  }

  // ---- Fitur otomatis 9: riwayat versi lokal + thumbnail otomatis (tanpa server/login) ----
  async function saveVersionNow() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let thumbnail = "";
    try { thumbnail = canvas.toDataURL("image/jpeg", 0.55); } catch { /* canvas tainted - skip thumbnail */ }
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `v_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const version: LocalVersion = {
      id,
      name: `Layout ${new Date().toLocaleString("id-ID")}`,
      layout,
      thumbnail,
      createdAt: Date.now(),
    };
    await saveVersion(version).catch(() => {});
    listVersions().then(setVersions).catch(() => {});
    setSavedNote("Versi tersimpan");
    setTimeout(() => setSavedNote(""), 1500);
  }

  function applyVersion(v: LocalVersion) {
    userChangedAspectRef.current = true;
    setLayout({ ...DEFAULT_LAYOUT, ...(v.layout as Partial<Layout>) });
  }

  async function removeVersion(id: string) {
    await deleteVersion(id).catch(() => {});
    listVersions().then(setVersions).catch(() => {});
  }

  if (restoring) {
    return <p className="muted" style={{ textAlign: "center", padding: "40px 0" }}>Memuat sesi terakhir...</p>;
  }

  return (
    <div>
      {!videoUrl && (
        <div className="panel">
          <p className="muted">Pilih video dari device kamu. File tidak pernah diupload — tersimpan lokal di browser kamu saja.</p>
          <input type="file" accept="video/*" onChange={onFileChange} />
        </div>
      )}

      {videoUrl && (
        <>
          <video ref={videoRef} src={videoUrl} playsInline style={{ display: "none" }} onLoadedMetadata={onLoadedMetadata} />

          {autoNote && <p className="auto-note">✨ {autoNote}</p>}

          <div className="canvas-wrap">
            <div
              className="canvas-stage"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            >
              <canvas ref={canvasRef} width={canvasW} height={canvasH} />
            </div>

            {snapGuide.x && <div className="snap-line snap-line-v" />}
            {snapGuide.y && <div className="snap-line snap-line-h" />}

            {showSafeZone && (
              <div className="safe-zone-overlay">
                <div className="safe-zone-box safe-zone-top" />
                <div className="safe-zone-box safe-zone-bottom" />
                {isPortrait && <div className="safe-zone-box safe-zone-side" />}
              </div>
            )}
          </div>

          <div className="save-row">
            <button className="btn-ghost" onClick={togglePlay}>▶ Play/Pause</button>
            {savedNote && <span className="muted small">✓ {savedNote}</span>}
          </div>

          <div className="panel">
            <div className="field">
              <label>Rasio</label>
              <select
                value={layout.aspect}
                onChange={(e) => { userChangedAspectRef.current = true; setLayout((l) => ({ ...l, aspect: e.target.value as AspectKey })); }}
              >
                <option value="9:16">9:16 · Reels/TikTok</option>
                <option value="1:1">1:1 · Square</option>
                <option value="4:5">4:5 · Portrait</option>
                <option value="16:9">16:9 · Landscape</option>
              </select>
            </div>

            <div className="field">
              <label>Zoom — {layout.scale.toFixed(2)}x</label>
              <input type="range" min={minAllowedScale} max={3} step={0.01} value={layout.scale}
                onChange={(e) => setLayout((l) => ({ ...l, scale: parseFloat(e.target.value) }))} />
            </div>

            <div className="field">
              <label>Rotasi — {layout.rotation}°</label>
              <input type="range" min={-180} max={180} step={1} value={layout.rotation}
                onChange={(e) => setLayout((l) => ({ ...l, rotation: parseInt(e.target.value) }))} />
            </div>

            <div className="field">
              <label>Lebar Frame — {layout.frameWidth}px</label>
              <input type="range" min={0} max={40} step={1} value={layout.frameWidth}
                onChange={(e) => setLayout((l) => ({ ...l, frameWidth: parseInt(e.target.value) }))} />
            </div>

            <div className="field-row">
              <div className="field">
                <label>Warna Frame</label>
                <input type="color" value={layout.frameColor} onChange={(e) => setLayout((l) => ({ ...l, frameColor: e.target.value }))} />
              </div>
              <div className="field">
                <label>Background</label>
                <input type="color" value={layout.bgColor} onChange={(e) => setLayout((l) => ({ ...l, bgColor: e.target.value }))} />
              </div>
            </div>

            {suggestedColor && (
              <div className="suggest-color-row">
                <span className="swatch" style={{ background: suggestedColor }} />
                <span className="muted small" style={{ flex: 1 }}>Saran warna otomatis dari video: {suggestedColor}</span>
                <button className="btn-ghost small-btn" onClick={() => setLayout((l) => ({ ...l, bgColor: suggestedColor }))}>Pakai BG</button>
                <button className="btn-ghost small-btn" onClick={() => setLayout((l) => ({ ...l, frameColor: suggestedColor }))}>Pakai Frame</button>
              </div>
            )}

            <label className="checkbox-row">
              <input type="checkbox" checked={showSafeZone} onChange={(e) => setShowSafeZone(e.target.checked)} />
              <span>Tampilkan Safe-Zone (area caption/tombol TikTok, Reels, Shorts)</span>
            </label>

            <p className="muted small">Geser video di preview untuk atur posisi. Cubit (pinch) untuk zoom, ketuk 2x untuk reset.</p>
          </div>

          <div className="action-grid action-grid-3">
            <button className="btn-ghost" onClick={resetPosition}>Reset Posisi</button>
            <button className="btn-ghost" onClick={undo} disabled={historyPos <= 0}>↶ Undo</button>
            <button className="btn-ghost" onClick={redo} disabled={historyPos >= historyLen - 1}>↷ Redo</button>
          </div>

          <div className="action-grid">
            <button className="btn-ghost" onClick={saveVersionNow}>💾 Simpan Versi</button>
            <button className="btn-ghost" onClick={() => setShowVersions((s) => !s)}>
              {showVersions ? "Sembunyikan Riwayat" : `Riwayat Versi (${versions.length})`}
            </button>
          </div>

          {showVersions && (
            <div className="panel">
              {versions.length === 0 && <p className="muted small">Belum ada versi tersimpan. Layout (crop, rasio, warna, frame) yang kamu simpan bisa dipakai lagi bahkan untuk video lain.</p>}
              {versions.length > 0 && (
                <div className="version-grid">
                  {versions.map((v) => (
                    <div key={v.id} className="version-card">
                      {v.thumbnail
                        ? <img src={v.thumbnail} alt={v.name} className="version-thumb" />
                        : <div className="version-thumb version-thumb-empty" />}
                      <p className="small" style={{ margin: "8px 0 2px" }}>{v.name}</p>
                      <div className="version-actions">
                        <button className="btn-ghost small-btn" onClick={() => applyVersion(v)}>Pakai</button>
                        <button className="btn-ghost small-btn" onClick={() => removeVersion(v.id)}>Hapus</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {exportEstimate && (
            <p className="muted small" style={{ textAlign: "center", marginBottom: 6 }}>
              Estimasi hasil export: ~{exportEstimate.sizeMB} MB · {exportEstimate.seconds} detik
            </p>
          )}
          <button className="btn-primary" onClick={exportVideo} disabled={exporting}>
            {exporting ? `Mengekspor... ${exportProgress}%` : "Export Video"}
          </button>
          {exportError && <p className="error-text">{exportError}</p>}

          <p className="muted small kbd-hint">
            Shortcut: panah = geser, +/- = zoom, [ ] = rotasi, R = reset, Spasi = play/pause, Ctrl+Z = undo
          </p>

          <button className="btn-text" onClick={changeVideo}>Ganti Video</button>
        </>
      )}
    </div>
  );
}
