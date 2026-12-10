"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { jsPDF } from "jspdf";

// ---------------------------------------------------------------- opencv loader
// opencv.js is self-hosted at /public/vendor/opencv.js (no third-party call — fits the
// security-first posture). ~10MB, loaded lazily the first time the scanner opens.
// ponytail: full opencv build (10MB). A slim imgproc-only build (~2MB) is the upgrade
// path if first-scan download time on mobile data ever bites.
type CV = any; // opencv.js ships no types
let cvPromise: Promise<CV> | null = null;
function loadCv(): Promise<CV> {
  if (cvPromise) return cvPromise;
  cvPromise = new Promise<CV>((resolve, reject) => {
    const w = window as unknown as { cv?: CV };
    const attach = (cv: CV | undefined): boolean => {
      if (!cv) return false;
      if (cv.Mat) resolve(cv);
      else if (typeof cv.then === "function") cv.then(resolve);
      else cv.onRuntimeInitialized = () => resolve(cv);
      return true;
    };
    if (attach(w.cv)) return;
    const s = document.createElement("script");
    s.src = "/vendor/opencv.js";
    s.async = true;
    s.onload = () => {
      if (!attach(w.cv)) reject(new Error("opencv unavailable"));
    };
    s.onerror = () => reject(new Error("opencv failed to load"));
    document.body.appendChild(s);
  });
  return cvPromise;
}

// ---------------------------------------------------------------- geometry
type Pt = { x: number; y: number };
type Quad = [Pt, Pt, Pt, Pt];

// Order 4 arbitrary points as top-left, top-right, bottom-right, bottom-left.
function orderCorners(pts: Pt[]): Quad {
  const sum = (p: Pt) => p.x + p.y;
  const diff = (p: Pt) => p.y - p.x;
  const pick = (f: (p: Pt) => number, max: boolean) =>
    pts.reduce((a, b) => (max ? (f(b) > f(a) ? b : a) : f(b) < f(a) ? b : a));
  return [pick(sum, false), pick(diff, false), pick(sum, true), pick(diff, true)];
}

const SHOT_CAP = 2200; // cap captured long edge (detect speed + fallback file size)
const OUT_CAP = 1600; // cap warped page long edge (keeps multi-page PDF under the 4MB upload cap)

// Detect the document quad. Returns corners in source-canvas pixels, or null.
function detectQuad(cv: CV, canvas: HTMLCanvasElement): Quad | null {
  const src = cv.imread(canvas);
  const scale = Math.min(1, 500 / Math.max(src.cols, src.rows));
  const small = new cv.Mat();
  cv.resize(src, small, new cv.Size(Math.round(src.cols * scale), Math.round(src.rows * scale)), 0, 0, cv.INTER_AREA);
  const gray = new cv.Mat();
  cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
  cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
  const edges = new cv.Mat();
  cv.Canny(gray, edges, 75, 200);
  const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
  cv.dilate(edges, edges, k);
  const contours = new cv.MatVector();
  const hier = new cv.Mat();
  cv.findContours(edges, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

  const imgArea = small.rows * small.cols;
  let best: CV | null = null;
  let bestArea = 0;
  for (let i = 0; i < contours.size(); i++) {
    const c = contours.get(i);
    const area = cv.contourArea(c);
    if (area > bestArea && area > imgArea * 0.2) {
      const peri = cv.arcLength(c, true);
      const approx = new cv.Mat();
      cv.approxPolyDP(c, approx, 0.02 * peri, true);
      if (approx.rows === 4) {
        best?.delete();
        best = approx;
        bestArea = area;
      } else approx.delete();
    }
    c.delete();
  }

  let quad: Quad | null = null;
  if (best) {
    const pts: Pt[] = [];
    for (let i = 0; i < 4; i++) pts.push({ x: best.intAt(i, 0) / scale, y: best.intAt(i, 1) / scale });
    quad = orderCorners(pts);
    best.delete();
  }
  src.delete();
  small.delete();
  gray.delete();
  edges.delete();
  k.delete();
  contours.delete();
  hier.delete();
  return quad;
}

// Perspective-correct the quad to a flat rectangle. Optional B/W "scan" enhance.
function warpPage(cv: CV, canvas: HTMLCanvasElement, q: Quad, enhance: boolean): HTMLCanvasElement {
  const [tl, tr, br, bl] = q;
  const w = Math.max(Math.hypot(br.x - bl.x, br.y - bl.y), Math.hypot(tr.x - tl.x, tr.y - tl.y));
  const h = Math.max(Math.hypot(tr.x - br.x, tr.y - br.y), Math.hypot(tl.x - bl.x, tl.y - bl.y));
  const s = Math.min(1, OUT_CAP / Math.max(w, h));
  const W = Math.max(1, Math.round(w * s));
  const H = Math.max(1, Math.round(h * s));

  const src = cv.imread(canvas);
  const srcTri = cv.matFromArray(4, 1, cv.CV_32FC2, [tl.x, tl.y, tr.x, tr.y, br.x, br.y, bl.x, bl.y]);
  const dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, W, 0, W, H, 0, H]);
  const M = cv.getPerspectiveTransform(srcTri, dstTri);
  const dst = new cv.Mat();
  cv.warpPerspective(src, dst, M, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(255, 255, 255, 255));
  if (enhance) {
    cv.cvtColor(dst, dst, cv.COLOR_RGBA2GRAY);
    cv.adaptiveThreshold(dst, dst, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, 15, 12);
    cv.cvtColor(dst, dst, cv.COLOR_GRAY2RGBA);
  }
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  cv.imshow(out, dst);
  src.delete();
  srcTri.delete();
  dstTri.delete();
  M.delete();
  dst.delete();
  return out;
}

// Draw a source (video frame or picked image) into a capped canvas.
function toShot(source: CanvasImageSource, sw: number, sh: number): HTMLCanvasElement {
  const s = Math.min(1, SHOT_CAP / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.round(sw * s);
  c.height = Math.round(sh * s);
  c.getContext("2d")!.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

const insetQuad = (w: number, h: number): Quad => {
  const mx = w * 0.07;
  const my = h * 0.07;
  return [
    { x: mx, y: my },
    { x: w - mx, y: my },
    { x: w - mx, y: h - my },
    { x: mx, y: h - my },
  ];
};

type Page = { url: string; w: number; h: number };

// ---------------------------------------------------------------- component
export default function Scanner({ onClose, onDone }: { onClose: () => void; onDone: (file: File) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [camOk, setCamOk] = useState<boolean | null>(null); // null = asking
  const [camTry, setCamTry] = useState(0);
  const [cvErr, setCvErr] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const [pages, setPages] = useState<Page[]>([]);
  const [shot, setShot] = useState<HTMLCanvasElement | null>(null);
  const [quad, setQuad] = useState<Quad | null>(null);
  const [warped, setWarped] = useState<HTMLCanvasElement | null>(null);
  const [bw, setBw] = useState(false);
  const dragRef = useRef<number | null>(null);

  // Prefetch opencv as soon as the scanner opens.
  useEffect(() => {
    loadCv().catch(() => setCvErr(true));
  }, []);

  // Live camera (falls back to file-capture if denied/unsupported).
  useEffect(() => {
    if (shot) return; // camera view not mounted while editing
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCamOk(true);
      } catch {
        setCamOk(false);
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [shot, camTry]);

  const beginEdit = useCallback(
    async (canvas: HTMLCanvasElement) => {
      setShot(canvas);
      setWarped(null);
      setBw(false);
      // Auto edge-detect; fall back to an inset quad the user drags.
      if (cvErr) {
        setQuad(null);
        return;
      }
      setBusy("Detecting edges…");
      try {
        const cv = await loadCv();
        setQuad(detectQuad(cv, canvas) ?? insetQuad(canvas.width, canvas.height));
      } catch {
        setCvErr(true);
        setQuad(null);
      } finally {
        setBusy(null);
      }
    },
    [cvErr],
  );

  const capture = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    void beginEdit(toShot(v, v.videoWidth, v.videoHeight));
  };

  const pickFallback = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const img = new Image();
    img.onload = () => void beginEdit(toShot(img, img.naturalWidth, img.naturalHeight));
    img.src = URL.createObjectURL(f);
  };

  const doCrop = async () => {
    if (!shot) return;
    if (cvErr || !quad) {
      // No opencv → use the raw photo as the page.
      setWarped(shot);
      return;
    }
    setBusy("Cropping…");
    try {
      const cv = await loadCv();
      setWarped(warpPage(cv, shot, quad, bw));
    } catch {
      setCvErr(true);
      setWarped(shot);
    } finally {
      setBusy(null);
    }
  };

  // Re-warp when the B/W toggle flips on the preview.
  const toggleBw = async (next: boolean) => {
    setBw(next);
    if (!warped || !shot || cvErr || !quad) return;
    setBusy("Applying…");
    try {
      const cv = await loadCv();
      setWarped(warpPage(cv, shot, quad, next));
    } finally {
      setBusy(null);
    }
  };

  const addPage = () => {
    const c = warped ?? shot;
    if (!c) return;
    setPages((p) => [...p, { url: c.toDataURL("image/jpeg", 0.72), w: c.width, h: c.height }]);
    setShot(null);
    setQuad(null);
    setWarped(null);
    setCamOk(null);
  };

  const retake = () => {
    setShot(null);
    setQuad(null);
    setWarped(null);
    setCamOk(null);
  };

  const removePage = (i: number) => setPages((p) => p.filter((_, idx) => idx !== i));

  const finish = () => {
    if (pages.length === 0) return;
    const first = pages[0]!;
    const pdf = new jsPDF({ unit: "px", format: [first.w, first.h], compress: true });
    pages.forEach((p, i) => {
      if (i) pdf.addPage([p.w, p.h]);
      pdf.addImage(p.url, "JPEG", 0, 0, p.w, p.h);
    });
    const blob = pdf.output("blob");
    if (blob.size > 3.8 * 1024 * 1024) {
      setBusy(null);
      alert("Scan is too large to upload (over 4MB). Remove a page or turn on B/W to shrink it.");
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    onDone(new File([blob], `scan-${stamp}.pdf`, { type: "application/pdf" }));
  };

  // Corner dragging — SVG viewBox is in shot-pixel space, so handles map 1:1.
  const onDrag = (e: React.PointerEvent) => {
    const i = dragRef.current;
    const svg = svgRef.current;
    if (i == null || !svg || !quad) return;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const loc = pt.matrixTransform(ctm.inverse());
    const x = Math.max(0, Math.min(shot!.width, loc.x));
    const y = Math.max(0, Math.min(shot!.height, loc.y));
    setQuad(quad.map((c, idx) => (idx === i ? { x, y } : c)) as Quad);
  };

  const editing = !!shot;
  const polyPts = quad?.map((p) => `${p.x},${p.y}`).join(" ") ?? "";
  // Encode the preview ONLY when the image changes — not on every corner-drag re-render.
  const previewUrl = useMemo(() => {
    const c = warped ?? shot;
    return c ? c.toDataURL("image/jpeg", 0.85) : "";
  }, [warped, shot]);

  return (
    <div className="scanner" role="dialog" aria-modal="true" aria-label="Document scanner">
      <header className="scan-head">
        <button className="icon-btn" onClick={onClose} aria-label="Close scanner">✕</button>
        <span className="scan-title">{editing ? (warped ? "Review page" : "Adjust corners") : "Scan document"}</span>
        <span className="scan-count">{pages.length > 0 ? `${pages.length} page${pages.length > 1 ? "s" : ""}` : ""}</span>
      </header>

      <div className="scan-stage">
        {!editing ? (
          <>
            {camOk !== false ? (
              <video ref={videoRef} className="scan-video" playsInline muted autoPlay />
            ) : (
              <div className="scan-fallback">
                <p>Camera unavailable.</p>
                <button className="primary" onClick={() => fileRef.current?.click()}>Take / choose a photo</button>
                <button className="ghost" onClick={() => setCamTry((n) => n + 1)}>Retry camera</button>
              </div>
            )}
            {camOk === null && <div className="scan-hint">Starting camera…</div>}
          </>
        ) : (
          <div className="scan-canvas-wrap">
            {/* preview image: warped result, or the raw shot while adjusting corners */}
            <img className="scan-img" alt="" src={previewUrl} />
            {!warped && quad && (
              <svg
                ref={svgRef}
                className="scan-overlay"
                viewBox={`0 0 ${shot!.width} ${shot!.height}`}
                preserveAspectRatio="xMidYMid meet"
                onPointerMove={onDrag}
                onPointerUp={() => (dragRef.current = null)}
                onPointerLeave={() => (dragRef.current = null)}
              >
                <polygon points={polyPts} />
                {quad.map((p, i) => (
                  <circle
                    key={i}
                    cx={p.x}
                    cy={p.y}
                    r={Math.max(shot!.width, shot!.height) * 0.02}
                    onPointerDown={(ev) => {
                      (ev.target as Element).setPointerCapture(ev.pointerId);
                      dragRef.current = i;
                    }}
                  />
                ))}
              </svg>
            )}
          </div>
        )}
        {busy && <div className="scan-busy">{busy}</div>}
      </div>

      {/* thumbnail strip */}
      {pages.length > 0 && !editing && (
        <div className="scan-thumbs">
          {pages.map((p, i) => (
            <div className="scan-thumb" key={i}>
              <img src={p.url} alt={`Page ${i + 1}`} />
              <button aria-label={`Remove page ${i + 1}`} onClick={() => removePage(i)}>✕</button>
            </div>
          ))}
        </div>
      )}

      <footer className="scan-foot">
        {!editing ? (
          <>
            <span className="scan-foot-side" />
            {camOk !== false && <button className="scan-shutter" onClick={capture} aria-label="Capture" />}
            <button className="scan-done" onClick={finish} disabled={pages.length === 0}>
              Done{pages.length ? ` (${pages.length})` : ""}
            </button>
          </>
        ) : !warped ? (
          <>
            <button className="ghost" onClick={retake}>Retake</button>
            <button className="primary" onClick={doCrop} disabled={!!busy}>Crop</button>
          </>
        ) : (
          <>
            <button className="ghost" onClick={() => setWarped(null)} disabled={cvErr}>Corners</button>
            <label className="scan-bw">
              <input type="checkbox" checked={bw} disabled={cvErr} onChange={(e) => void toggleBw(e.target.checked)} /> B/W
            </label>
            <button className="primary" onClick={addPage} disabled={!!busy}>Add page</button>
          </>
        )}
      </footer>

      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={pickFallback} />
    </div>
  );
}
