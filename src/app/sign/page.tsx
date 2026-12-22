"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

declare global {
  interface Window {
    PDFLib: any;
    pdfjsLib: any;
  }
}

type QueuedFile = {
  name: string;
  bytes: Uint8Array;
};

type AnchorOffsets = {
  sigX: number;
  sigTopY: number;
  nameX: number;
  nameBaseY: number;
  desigX: number;
  desigBaseY: number;
  dateX: number;
  dateBaseY: number;
  pageWidth: number;
  pageHeight: number;
  detected: boolean;
};

const DEFAULT_ANCHOR: AnchorOffsets = {
  sigX: 108,
  sigTopY: 317,
  nameX: 86,
  nameBaseY: 359.2,
  desigX: 110,
  desigBaseY: 380.9,
  dateX: 80,
  dateBaseY: 403.4,
  pageWidth: 595.92,
  pageHeight: 842.88,
  detected: false,
};

function formatToday() {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

export default function SignPage() {
  const [libsReady, setLibsReady] = useState({ pdfLib: false, pdfJs: false });
  const [signerName, setSignerName] = useState("Aravindhan");
  const [signerDesig, setSignerDesig] = useState("Partner");
  const [signDate, setSignDate] = useState(formatToday);
  const [fontChoice, setFontChoice] = useState<"Helvetica" | "HelveticaBold" | "TimesRoman" | "TimesRomanBold" | "Courier">("Helvetica");
  const [fontSize, setFontSize] = useState<number>(13);
  const [sigScale, setSigScale] = useState<number>(1.25);
  const [sigDataUrl, setSigDataUrl] = useState<string>("/thunai-sig.png");
  const [files, setFiles] = useState<QueuedFile[]>([]);
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const [targetPage, setTargetPage] = useState<number>(3);
  const [totalPages, setTotalPages] = useState<number>(3);
  const [anchor, setAnchor] = useState<AnchorOffsets>(DEFAULT_ANCHOR);
  const [offset, setOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const sigPadRef = useRef<HTMLCanvasElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfJsDocRef = useRef<any>(null);
  const drawingRef = useRef(false);
  const dragBoxRef = useRef<{ startX: number; startY: number; origDx: number; origDy: number } | null>(null);

  useEffect(() => {
    if (window.PDFLib) setLibsReady((s) => ({ ...s, pdfLib: true }));
    if (window.pdfjsLib) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      setLibsReady((s) => ({ ...s, pdfJs: true }));
    }
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("thunai_signer_v2");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.name) setSignerName(parsed.name);
        if (parsed.desig) setSignerDesig(parsed.desig);
        if (parsed.fontChoice) setFontChoice(parsed.fontChoice);
        if (typeof parsed.fontSize === "number") setFontSize(parsed.fontSize);
        if (typeof parsed.sigScale === "number") setSigScale(parsed.sigScale);
        if (parsed.sigDataUrl) setSigDataUrl(parsed.sigDataUrl);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        "thunai_signer_v2",
        JSON.stringify({ name: signerName, desig: signerDesig, fontChoice, fontSize, sigScale, sigDataUrl })
      );
    } catch {
      // ignore storage errors
    }
  }, [signerName, signerDesig, fontChoice, fontSize, sigScale, sigDataUrl]);

  useEffect(() => {
    const canvas = sigPadRef.current;
    if (!canvas || !sigDataUrl) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const scale = Math.min((canvas.width - 16) / img.width, (canvas.height - 12) / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    };
    img.src = sigDataUrl;
  }, [sigDataUrl]);

  async function detectAnchorsOnPage(page: any, width: number, height: number): Promise<AnchorOffsets> {
    try {
      const tc = await page.getTextContent();
      const items = tc.items || [];
      let thunaiY: number | null = null;

      for (const it of items) {
        const str = (it.str || "").trim();
        if (str.includes("FOR THUNAI ASSOCIATES")) {
          thunaiY = height - it.transform[5];
          break;
        }
      }

      const findLabel = (prefix: string, minTopY: number, maxTopY: number) => {
        for (const it of items) {
          const str = (it.str || "").trim();
          const x = it.transform[4];
          const topY = height - it.transform[5];
          if (x < width * 0.48 && topY >= minTopY && topY <= maxTopY && str.startsWith(prefix)) {
            return { x, w: it.width || 35, baseY: topY };
          }
        }
        return null;
      };

      const minY = thunaiY !== null ? thunaiY : 0;
      const maxY = thunaiY !== null ? thunaiY + 150 : height;

      const sigL = findLabel("Signature:", minY, maxY);
      const nameL = findLabel("Name:", minY, maxY);
      const desigL = findLabel("Designation:", minY, maxY);
      const dateL = findLabel("Date:", minY, maxY);

      if (sigL && nameL && desigL && dateL) {
        return {
          sigX: sigL.x + Math.max(sigL.w, 42) + 8,
          sigTopY: sigL.baseY - 22,
          nameX: nameL.x + Math.max(nameL.w, 28) + 6,
          nameBaseY: nameL.baseY,
          desigX: desigL.x + Math.max(desigL.w, 52) + 6,
          desigBaseY: desigL.baseY,
          dateX: dateL.x + Math.max(dateL.w, 22) + 6,
          dateBaseY: dateL.baseY,
          pageWidth: width,
          pageHeight: height,
          detected: true,
        };
      }
    } catch {
      // fallback to calibrated default
    }

    const sx = width / 595.92;
    const sy = height / 842.88;
    return {
      sigX: DEFAULT_ANCHOR.sigX * sx,
      sigTopY: DEFAULT_ANCHOR.sigTopY * sy,
      nameX: DEFAULT_ANCHOR.nameX * sx,
      nameBaseY: DEFAULT_ANCHOR.nameBaseY * sy,
      desigX: DEFAULT_ANCHOR.desigX * sx,
      desigBaseY: DEFAULT_ANCHOR.desigBaseY * sy,
      dateX: DEFAULT_ANCHOR.dateX * sx,
      dateBaseY: DEFAULT_ANCHOR.dateBaseY * sy,
      pageWidth: width,
      pageHeight: height,
      detected: false,
    };
  }

  async function renderPreviewPage(doc: any, pageNum: number) {
    const page = await doc.getPage(pageNum);
    const baseVp = page.getViewport({ scale: 1 });
    const detectedAnchor = await detectAnchorsOnPage(page, baseVp.width, baseVp.height);
    setAnchor(detectedAnchor);
    setOffset({ dx: 0, dy: 0 });

    const canvas = pdfCanvasRef.current;
    if (!canvas) return;
    const scale = Math.min(1.45, 720 / baseVp.width);
    const vp = page.getViewport({ scale });
    canvas.width = vp.width;
    canvas.height = vp.height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    }
    setCanvasDims({ w: canvas.clientWidth || vp.width, h: canvas.clientHeight || vp.height });
  }

  async function loadPdfFile(idx: number, list = files) {
    if (!window.pdfjsLib || !list[idx]) return;
    const doc = await window.pdfjsLib.getDocument({ data: list[idx].bytes.slice() }).promise;
    pdfJsDocRef.current = doc;
    setTotalPages(doc.numPages);

    let bestPage = doc.numPages;
    for (let p = doc.numPages; p >= 1; p--) {
      const pg = await doc.getPage(p);
      const tc = await pg.getTextContent();
      const text = (tc.items || []).map((i: any) => i.str).join(" ");
      if (text.includes("FOR THUNAI ASSOCIATES")) {
        bestPage = p;
        break;
      }
    }
    setTargetPage(bestPage);
    await renderPreviewPage(doc, bestPage);
  }

  async function handleIncomingFiles(fileList: FileList | null) {
    if (!fileList) return;
    const incoming = Array.from(fileList).filter(
      (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );
    if (!incoming.length) return;
    const added: QueuedFile[] = [];
    for (const f of incoming) {
      added.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    }
    const next = [...files, ...added];
    const nextIdx = activeIdx === -1 ? 0 : activeIdx;
    setFiles(next);
    setActiveIdx(nextIdx);
    setStatusMsg("");
    await loadPdfFile(nextIdx, next);
  }

  async function signAndDownload(fileObj: QueuedFile) {
    if (!libsReady.pdfLib) return;
    const PDFLib = window.PDFLib;
    const pdfDoc = await PDFLib.PDFDocument.load(fileObj.bytes);
    const pages = pdfDoc.getPages();

    let pageIdx = Math.min(pages.length - 1, Math.max(0, targetPage - 1));
    let useAnchor = anchor;

    if (files[activeIdx]?.name !== fileObj.name && libsReady.pdfJs) {
      const jsDoc = await window.pdfjsLib.getDocument({ data: fileObj.bytes.slice() }).promise;
      let bestP = jsDoc.numPages;
      for (let p = jsDoc.numPages; p >= 1; p--) {
        const pg = await jsDoc.getPage(p);
        const tc = await pg.getTextContent();
        if ((tc.items || []).map((i: any) => i.str).join(" ").includes("FOR THUNAI ASSOCIATES")) {
          bestP = p;
          break;
        }
      }
      pageIdx = bestP - 1;
      const pg = await jsDoc.getPage(bestP);
      const vp = pg.getViewport({ scale: 1 });
      useAnchor = await detectAnchorsOnPage(pg, vp.width, vp.height);
    }

    const page = pages[pageIdx];
    const { height } = page.getSize();
    const font = await pdfDoc.embedFont(PDFLib.StandardFonts[fontChoice] || PDFLib.StandardFonts.Helvetica);

    if (sigDataUrl) {
      const imgBytes = await fetch(sigDataUrl).then((r) => r.arrayBuffer());
      const pngImg = await pdfDoc.embedPng(imgBytes);
      const dims = pngImg.scaleToFit(46 * sigScale, 25 * sigScale);
      page.drawImage(pngImg, {
        x: useAnchor.sigX + offset.dx,
        y: height - (useAnchor.sigTopY + 25 + offset.dy),
        width: dims.width,
        height: dims.height,
      });
    }

    const color = PDFLib.rgb(0, 0, 0);
    if (signerName.trim()) {
      page.drawText(signerName.trim(), {
        x: useAnchor.nameX + offset.dx,
        y: height - (useAnchor.nameBaseY + offset.dy),
        size: fontSize,
        font,
        color,
      });
    }
    if (signerDesig.trim()) {
      page.drawText(signerDesig.trim(), {
        x: useAnchor.desigX + offset.dx,
        y: height - (useAnchor.desigBaseY + offset.dy),
        size: fontSize,
        font,
        color,
      });
    }
    if (signDate.trim()) {
      page.drawText(signDate.trim(), {
        x: useAnchor.dateX + offset.dx,
        y: height - (useAnchor.dateBaseY + offset.dy),
        size: fontSize,
        font,
        color,
      });
    }

    const outBytes = await pdfDoc.save();
    const outName = fileObj.name.replace(/\.pdf$/i, "") + "_Countersigned.pdf";
    const blob = new Blob([outBytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = outName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return outName;
  }

  function getPadPoint(e: any) {
    const canvas = sigPadRef.current!;
    const r = canvas.getBoundingClientRect();
    const cx = e.touches ? e.touches[0].clientX : e.clientX;
    const cy = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: (cx - r.left) * (canvas.width / r.width),
      y: (cy - r.top) * (canvas.height / r.height),
    };
  }

  function startPadDraw(e: any) {
    e.preventDefault();
    const canvas = sigPadRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawingRef.current = true;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#000000";
    const pt = getPadPoint(e);
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  }

  function movePadDraw(e: any) {
    if (!drawingRef.current) return;
    e.preventDefault();
    const ctx = sigPadRef.current?.getContext("2d");
    if (!ctx) return;
    const pt = getPadPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  }

  function endPadDraw() {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (sigPadRef.current) {
      setSigDataUrl(sigPadRef.current.toDataURL("image/png"));
    }
  }

  const canvasW = canvasDims.w || pdfCanvasRef.current?.clientWidth || 0;
  const canvasH = canvasDims.h || pdfCanvasRef.current?.clientHeight || 0;
  const sx = canvasW ? canvasW / anchor.pageWidth : 1;
  const sy = canvasH ? canvasH / anchor.pageHeight : 1;

  useEffect(() => {
    const onResize = () => {
      if (pdfCanvasRef.current && pdfCanvasRef.current.clientWidth > 0) {
        setCanvasDims({ w: pdfCanvasRef.current.clientWidth, h: pdfCanvasRef.current.clientHeight });
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (libsReady.pdfJs && activeIdx >= 0 && files[activeIdx] && !pdfJsDocRef.current) {
      loadPdfFile(activeIdx);
    }
  }, [libsReady.pdfJs]);

  return (
    <div style={{ minHeight: "100vh", background: "#f7f5f0", color: "#111827", fontFamily: "system-ui, -apple-system, sans-serif" }}>
      <Script
        src="https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js"
        onLoad={() => setLibsReady((s) => ({ ...s, pdfLib: true }))}
      />
      <Script
        src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"
        onLoad={() => {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc =
            "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
          setLibsReady((s) => ({ ...s, pdfJs: true }));
        }}
      />

      <header style={{ background: "#fff", borderTop: "3px solid #972e31", borderBottom: "1px solid #e5e2dc", padding: "14px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ fontFamily: "'Times New Roman', serif", fontWeight: 700, fontSize: 16, letterSpacing: "0.8px", textTransform: "uppercase" }}>
          Thunai Associates LLP &mdash; PDF Countersigner
        </div>
        <span style={{ fontSize: 12, color: "#4b5563", background: "#f3f1ed", padding: "4px 10px", borderRadius: 999 }}>
          100% Client-Side &bull; Zero Upload
        </span>
      </header>

      <main style={{ maxWidth: 1120, margin: "20px auto", padding: "0 16px 40px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 20, alignItems: "start" }}>
        <section style={{ background: "#fff", border: "1px solid #e5e2dc", borderRadius: 10, padding: 16 }}>
          <h2 style={{ margin: "0 0 12px", fontSize: 13, textTransform: "uppercase", letterSpacing: "0.6px", color: "#972e31" }}>
            1. Signer Profile
          </h2>

          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Signature</div>
          <div style={{ border: "1px dashed #bdb8af", borderRadius: 8, background: "#fff", touchAction: "none" }}>
            <canvas
              ref={sigPadRef}
              width={320}
              height={100}
              style={{ width: "100%", height: 100, display: "block", cursor: "crosshair" }}
              onMouseDown={startPadDraw}
              onMouseMove={movePadDraw}
              onMouseUp={endPadDraw}
              onMouseLeave={endPadDraw}
              onTouchStart={startPadDraw}
              onTouchMove={movePadDraw}
              onTouchEnd={endPadDraw}
            />
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => {
                const ctx = sigPadRef.current?.getContext("2d");
                if (ctx && sigPadRef.current) ctx.clearRect(0, 0, sigPadRef.current.width, sigPadRef.current.height);
                setSigDataUrl("");
              }}
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #d1d5db", background: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setSigDataUrl("/thunai-sig.png")}
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #d1d5db", background: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
            >
              Default Signature
            </button>
            <button
              type="button"
              onClick={() => setOffset({ dx: 0, dy: 0 })}
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #d1d5db", background: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
            >
              Snap Position
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Name</label>
              <input
                type="text"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid #d1d5db", fontSize: 14, color: "#111827", background: "#fff" }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Designation</label>
              <input
                type="text"
                value={signerDesig}
                onChange={(e) => setSignerDesig(e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid #d1d5db", fontSize: 14, color: "#111827", background: "#fff" }}
              />
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Date</label>
              <input
                type="text"
                value={signDate}
                onChange={(e) => setSignDate(e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid #d1d5db", fontSize: 14, color: "#111827", background: "#fff" }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Page</label>
              <select
                value={targetPage}
                onChange={async (e) => {
                  const p = parseInt(e.target.value, 10);
                  setTargetPage(p);
                  if (pdfJsDocRef.current) await renderPreviewPage(pdfJsDocRef.current, p);
                }}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid #d1d5db", fontSize: 14, color: "#111827", background: "#fff" }}
              >
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                  <option key={p} value={p}>
                    Page {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ marginTop: 10 }}>
            <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Font Style</label>
            <select
              value={fontChoice}
              onChange={(e) => setFontChoice(e.target.value as any)}
              style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid #d1d5db", fontSize: 14, color: "#111827", background: "#fff" }}
            >
              <option value="Helvetica">Helvetica (Clean Sans)</option>
              <option value="HelveticaBold">Helvetica Bold</option>
              <option value="TimesRoman">Times New Roman</option>
              <option value="TimesRomanBold">Times New Roman Bold</option>
              <option value="Courier">Courier (Typewriter)</option>
            </select>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                Text Size ({fontSize} pt)
              </label>
              <input
                type="range"
                min={9}
                max={20}
                step={0.5}
                value={fontSize}
                onChange={(e) => setFontSize(parseFloat(e.target.value))}
                style={{ width: "100%" }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                Signature Size ({Math.round(sigScale * 100)}%)
              </label>
              <input
                type="range"
                min={0.7}
                max={2.0}
                step={0.05}
                value={sigScale}
                onChange={(e) => setSigScale(parseFloat(e.target.value))}
                style={{ width: "100%" }}
              />
            </div>
          </div>

          <h2 style={{ margin: "18px 0 10px", fontSize: 13, textTransform: "uppercase", letterSpacing: "0.6px", color: "#972e31" }}>
            2. Student PDF(s)
          </h2>

          <label
            onDragOver={(e) => { e.preventDefault(); setIsDraggingOver(true); }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={(e) => { e.preventDefault(); setIsDraggingOver(false); handleIncomingFiles(e.dataTransfer.files); }}
            style={{
              display: "block",
              border: `2px dashed ${isDraggingOver ? "#972e31" : "#c7c2b8"}`,
              borderRadius: 10,
              padding: "20px 14px",
              textAlign: "center",
              background: isDraggingOver ? "#fdf4f4" : "#fcfbf9",
              cursor: "pointer",
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 14 }}>Drop student PDF(s) here</div>
            <div style={{ fontSize: 12, color: "#6b7280", marginTop: 4 }}>or tap to select from phone / laptop</div>
            <input type="file" accept="application/pdf" multiple hidden onChange={(e) => handleIncomingFiles(e.target.files)} />
          </label>

          {files.length > 0 && (
            <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
              {files.map((f, idx) => (
                <button
                  key={`${f.name}-${idx}`}
                  type="button"
                  onClick={async () => {
                    setActiveIdx(idx);
                    await loadPdfFile(idx);
                  }}
                  style={{
                    textAlign: "left",
                    padding: "8px 10px",
                    borderRadius: 6,
                    border: `1px solid ${idx === activeIdx ? "#972e31" : "#e5e2dc"}`,
                    background: idx === activeIdx ? "#fdf4f4" : "#fff",
                    fontSize: 13,
                    cursor: "pointer",
                    color: "#111827",
                  }}
                >
                  #{idx + 1} {f.name}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={activeIdx === -1 || !libsReady.pdfLib}
            onClick={async () => {
              if (activeIdx === -1) return;
              const name = await signAndDownload(files[activeIdx]);
              if (name) setStatusMsg(`Downloaded ${name}`);
            }}
            style={{
              width: "100%",
              marginTop: 12,
              padding: "12px 16px",
              borderRadius: 8,
              border: "none",
              background: activeIdx === -1 ? "#c79a9b" : "#972e31",
              color: "#fff",
              fontSize: 14,
              fontWeight: 700,
              cursor: activeIdx === -1 ? "not-allowed" : "pointer",
            }}
          >
            1-Click Sign &amp; Download PDF
          </button>

          {files.length > 1 && (
            <button
              type="button"
              onClick={async () => {
                for (const f of files) await signAndDownload(f);
                setStatusMsg(`Downloaded ${files.length} countersigned PDFs`);
              }}
              style={{
                width: "100%",
                marginTop: 8,
                padding: "10px 16px",
                borderRadius: 8,
                border: "1px solid #d1d5db",
                background: "#fff",
                color: "#111827",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Sign &amp; Download All ({files.length})
            </button>
          )}

          {statusMsg && <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: "#065f46" }}>{statusMsg}</div>}
        </section>

        <section style={{ background: "#fff", border: "1px solid #e5e2dc", borderRadius: 10, padding: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <h2 style={{ margin: 0, fontSize: 13, textTransform: "uppercase", letterSpacing: "0.6px", color: "#972e31" }}>
              3. Live Preview
            </h2>
            <span style={{ fontSize: 12, color: anchor.detected ? "#065f46" : "#6b7280", fontWeight: 600 }}>
              {files.length === 0
                ? "Upload a PDF to preview"
                : anchor.detected
                ? "Auto-aligned to Agreement labels"
                : "Using standard Page 3 coordinates (drag to adjust)"}
            </span>
          </div>

          <div style={{ background: "#e5e3de", borderRadius: 8, padding: 12, overflow: "auto", minHeight: 460, display: "flex", justifyContent: "center", alignItems: "flex-start" }}>
            <div style={{ position: "relative", background: "#fff", boxShadow: "0 4px 16px rgba(0,0,0,0.12)", lineHeight: 0 }}>
              <canvas ref={pdfCanvasRef} style={{ maxWidth: "100%", height: "auto", display: "block" }} />
              {files.length > 0 && canvasW > 0 && (
                <div
                  onMouseDown={(e) => {
                    e.preventDefault();
                    dragBoxRef.current = { startX: e.clientX, startY: e.clientY, origDx: offset.dx, origDy: offset.dy };
                    const onMove = (mv: MouseEvent) => {
                      if (!dragBoxRef.current) return;
                      setOffset({
                        dx: dragBoxRef.current.origDx + (mv.clientX - dragBoxRef.current.startX) / sx,
                        dy: dragBoxRef.current.origDy + (mv.clientY - dragBoxRef.current.startY) / sy,
                      });
                    };
                    const onUp = () => {
                      dragBoxRef.current = null;
                      window.removeEventListener("mousemove", onMove);
                      window.removeEventListener("mouseup", onUp);
                    };
                    window.addEventListener("mousemove", onMove);
                    window.addEventListener("mouseup", onUp);
                  }}
                  onTouchStart={(e) => {
                    const t = e.touches[0];
                    dragBoxRef.current = { startX: t.clientX, startY: t.clientY, origDx: offset.dx, origDy: offset.dy };
                    const onMove = (mv: TouchEvent) => {
                      if (!dragBoxRef.current) return;
                      const mt = mv.touches[0];
                      setOffset({
                        dx: dragBoxRef.current.origDx + (mt.clientX - dragBoxRef.current.startX) / sx,
                        dy: dragBoxRef.current.origDy + (mt.clientY - dragBoxRef.current.startY) / sy,
                      });
                    };
                    const onUp = () => {
                      dragBoxRef.current = null;
                      window.removeEventListener("touchmove", onMove);
                      window.removeEventListener("touchend", onUp);
                    };
                    window.addEventListener("touchmove", onMove, { passive: false });
                    window.addEventListener("touchend", onUp);
                  }}
                  style={{
                    position: "absolute",
                    left: (54 + offset.dx) * sx,
                    top: (anchor.sigTopY - 4 + offset.dy) * sy,
                    width: 210 * sx,
                    height: 98 * sy,
                    border: "1px dashed rgba(151,46,49,0.65)",
                    background: "rgba(151,46,49,0.03)",
                    cursor: "move",
                    touchAction: "none",
                  }}
                >
                  {sigDataUrl && (
                    <img
                      src={sigDataUrl}
                      alt="Signature"
                      style={{
                        position: "absolute",
                        left: (anchor.sigX - 54) * sx,
                        top: (29 - 25 * sigScale) * sy,
                        height: 25 * sigScale * sy,
                        objectFit: "contain",
                        pointerEvents: "none",
                      }}
                    />
                  )}
                  <div
                    style={{
                      position: "absolute",
                      left: (anchor.nameX - 54) * sx,
                      top: (anchor.nameBaseY - anchor.sigTopY + 4 - fontSize * 0.85) * sy,
                      fontFamily: fontChoice.startsWith("Helvetica")
                        ? "Helvetica, Arial, sans-serif"
                        : fontChoice === "Courier"
                        ? "'Courier New', monospace"
                        : "'Times New Roman', serif",
                      fontWeight: fontChoice.endsWith("Bold") ? 700 : 400,
                      fontSize: fontSize * sy,
                      color: "#000",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {signerName}
                  </div>
                  <div
                    style={{
                      position: "absolute",
                      left: (anchor.desigX - 54) * sx,
                      top: (anchor.desigBaseY - anchor.sigTopY + 4 - fontSize * 0.85) * sy,
                      fontFamily: fontChoice.startsWith("Helvetica")
                        ? "Helvetica, Arial, sans-serif"
                        : fontChoice === "Courier"
                        ? "'Courier New', monospace"
                        : "'Times New Roman', serif",
                      fontWeight: fontChoice.endsWith("Bold") ? 700 : 400,
                      fontSize: fontSize * sy,
                      color: "#000",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {signerDesig}
                  </div>
                  <div
                    style={{
                      position: "absolute",
                      left: (anchor.dateX - 54) * sx,
                      top: (anchor.dateBaseY - anchor.sigTopY + 4 - fontSize * 0.85) * sy,
                      fontFamily: fontChoice.startsWith("Helvetica")
                        ? "Helvetica, Arial, sans-serif"
                        : fontChoice === "Courier"
                        ? "'Courier New', monospace"
                        : "'Times New Roman', serif",
                      fontWeight: fontChoice.endsWith("Bold") ? 700 : 400,
                      fontSize: fontSize * sy,
                      color: "#000",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {signDate}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
