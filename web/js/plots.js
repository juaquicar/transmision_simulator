// ShannonLab — Canvas renderers (oscilloscope, spectrum, constellations, eye, BER...).
// SPDX-License-Identifier: MIT OR Apache-2.0
import { si } from "./format.js";

export const C = {
  bg: "#04070b", grid: "#122033", grid2: "#0c1724", axis: "#2b4058", txt: "#8ea4bb", txt2: "#5d7590",
  tx: "#22d3ee", rx: "#f472b6", ch: "#a78bfa", ok: "#34d399", warn: "#fbbf24", err: "#f87171", acc: "#60a5fa", white: "#e8f1fa",
};
const FONT = "10px Inter, system-ui, sans-serif";
const MONO = "10px 'JetBrains Mono', ui-monospace, monospace";

export class Cv {
  static all = new Set();
  constructor(el) {
    this.el = el;
    this.ctx = el.getContext("2d");
    this.w = 1; this.h = 1;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    Cv.all.add(this);
    this.resize();
  }
  resize() {
    // Layout size (CSS px, unaffected by the page zoom set in fit.js) drives the drawing
    // coordinates; the on-screen size (which does include zoom) drives the backing store, so
    // plots stay sharp and their text scales with the rest of the interface.
    const r = this.el.getBoundingClientRect();
    const d = window.devicePixelRatio || 1;
    const w = Math.max(10, this.el.clientWidth || r.width), h = Math.max(10, this.el.clientHeight || r.height);
    const pw = Math.max(1, Math.round(Math.max(10, r.width) * d)), ph = Math.max(1, Math.round(Math.max(10, r.height) * d));
    if (pw === this.el.width && ph === this.el.height && w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.el.width = pw; this.el.height = ph;
    this.ctx.setTransform(pw / w, 0, 0, ph / h, 0, 0);
    this.dpr = pw / w;
  }
  clear() { const c = this.ctx; c.fillStyle = C.bg; c.fillRect(0, 0, this.w, this.h); }
}

// ------------------------------------------------------------------ helpers
function frame(cv, m, xr, yr, opt = {}) {
  // m: margins {l,r,t,b}; returns mapping functions
  const c = cv.ctx;
  const x0 = m.l, x1 = cv.w - m.r, y0 = m.t, y1 = cv.h - m.b;
  const X = (v) => x0 + ((v - xr[0]) / (xr[1] - xr[0])) * (x1 - x0);
  const Y = opt.logy
    ? (v) => y1 - ((Math.log10(Math.max(v, 1e-300)) - Math.log10(yr[0])) / (Math.log10(yr[1]) - Math.log10(yr[0]))) * (y1 - y0)
    : (v) => y1 - ((v - yr[0]) / (yr[1] - yr[0])) * (y1 - y0);
  c.save();
  c.strokeStyle = C.grid; c.lineWidth = 1;
  c.font = FONT; c.fillStyle = C.txt2;
  if (opt.xticks) for (const t of opt.xticks) {
    const x = Math.round(X(t.v)) + 0.5;
    c.strokeStyle = t.major ? C.grid : C.grid2;
    c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke();
    if (t.label != null) { c.textAlign = "center"; c.fillText(t.label, x, y1 + 11); }
  }
  if (opt.yticks) for (const t of opt.yticks) {
    const y = Math.round(Y(t.v)) + 0.5;
    c.strokeStyle = t.major ? C.grid : C.grid2;
    c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke();
    if (t.label != null) { c.textAlign = "right"; c.fillText(t.label, x0 - 3, y + 3); }
  }
  c.strokeStyle = C.axis;
  c.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
  c.restore();
  return { X, Y, x0, x1, y0, y1 };
}

function line(c, xs, ys, color, width = 1.4, glow = 0, alpha = 1) {
  c.save();
  c.globalAlpha = alpha;
  c.strokeStyle = color; c.lineWidth = width; c.lineJoin = "round";
  if (glow) { c.shadowColor = color; c.shadowBlur = glow; }
  c.beginPath();
  for (let i = 0; i < xs.length; i++) { if (i) c.lineTo(xs[i], ys[i]); else c.moveTo(xs[i], ys[i]); }
  c.stroke();
  c.restore();
}

function linTicks(a, b, n = 5, fmt = (v) => v) {
  const span = b - a;
  const raw = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => span / s <= n) || mag * 10;
  const out = [];
  for (let v = Math.ceil(a / step) * step; v <= b + 1e-9 * step; v += step) out.push({ v, label: fmt(+v.toFixed(10)), major: true });
  return out;
}

function label(c, txt, x, y, color = C.txt, align = "left", font = FONT) {
  c.save(); c.font = font; c.fillStyle = color; c.textAlign = align; c.fillText(txt, x, y); c.restore();
}
function pill(c, txt, x, y, color, align = "left") {
  c.save();
  c.font = "600 10px Inter, system-ui";
  const w = c.measureText(txt).width + 10;
  const xx = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
  c.fillStyle = "rgba(4,7,11,.82)"; c.strokeStyle = color; c.lineWidth = 1;
  c.beginPath(); c.roundRect(xx, y - 11, w, 15, 4); c.fill(); c.stroke();
  c.fillStyle = color; c.textAlign = "left"; c.fillText(txt, xx + 5, y);
  c.restore();
}

// ------------------------------------------------------------------ oscilloscope
export function drawScope(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const { tx, rx, bits, k, analog, sps } = s;
  const n = tx.length;
  if (!n) return;
  const half = (cv.h - 18) / 2;
  const m = { l: 34, r: 8, t: 6, b: 14 };
  const amp = Math.max(1.6, ...Array.from(tx, Math.abs).slice(0, 4000)) * 1.08;
  const ampR = Math.max(amp, Math.max(...Array.from(rx.slice(0, 4000), Math.abs)) * 1.02);
  const draw = (sig, y0, color, name, ampl) => {
    const h = half - 4;
    const Y = (v) => y0 + h / 2 - (v / ampl) * (h / 2);
    c.strokeStyle = C.grid; c.lineWidth = 1;
    for (let i = 0; i <= 4; i++) { const y = Math.round(y0 + (h * i) / 4) + 0.5; c.beginPath(); c.moveTo(m.l, y); c.lineTo(cv.w - m.r, y); c.stroke(); }
    c.strokeStyle = C.axis; c.strokeRect(m.l + 0.5, y0 + 0.5, cv.w - m.l - m.r, h);
    const xs = new Float32Array(n), ys = new Float32Array(n);
    for (let i = 0; i < n; i++) { xs[i] = m.l + (i / (n - 1)) * (cv.w - m.l - m.r); ys[i] = Y(sig[i]); }
    const nv = Math.max(2, Math.ceil(n * (s.reveal ?? 1)));
    c.save(); c.beginPath(); c.rect(m.l, y0, cv.w - m.l - m.r, h); c.clip();
    line(c, nv < n ? xs.subarray(0, nv) : xs, nv < n ? ys.subarray(0, nv) : ys, color, 1.25, 8, 0.95);
    if (nv < n) {
      // oscilloscope beam: bright dot at the tip of the trace
      const xb = xs[nv - 1], yb = ys[nv - 1];
      c.fillStyle = "#fff"; c.shadowColor = color; c.shadowBlur = 14;
      c.beginPath(); c.arc(xb, yb, 3, 0, 7); c.fill();
      c.shadowBlur = 0; c.strokeStyle = "rgba(255,255,255,.12)";
      c.beginPath(); c.moveTo(xb + 0.5, y0); c.lineTo(xb + 0.5, y0 + h); c.stroke();
    }
    c.restore();
    label(c, name, 4, y0 + 12, color, "left", "700 10px Inter");
  };
  draw(tx, m.t, C.tx, "TX", amp);
  draw(rx, m.t + half + 4, C.rx, "RX", ampR);
  // symbol slots + bits
  if (!analog && sps) {
    const nsym = Math.round(n / (sps * 8));
    const W = cv.w - m.l - m.r;
    c.save();
    c.font = "9px 'JetBrains Mono', monospace";
    c.textAlign = "center";
    for (let j = 0; j <= nsym; j++) {
      const x = Math.round(m.l + (j / nsym) * W) + 0.5;
      c.strokeStyle = "rgba(251,191,36,.18)"; c.setLineDash([2, 3]);
      c.beginPath(); c.moveTo(x, m.t); c.lineTo(x, cv.h - m.b); c.stroke();
      c.setLineDash([]);
      if (j < nsym && bits && k <= 8 && (j + 0.5) / nsym <= (s.reveal ?? 1)) {
        let b = "";
        for (let q = 0; q < k; q++) b += bits[j * k + q] ?? "";
        c.fillStyle = "rgba(251,191,36,.85)";
        if (W / nsym > k * 6) c.fillText(b, x + W / nsym / 2, cv.h - 3);
      }
    }
    c.restore();
  }
}

// ------------------------------------------------------------------ spectrum analyzer
export function drawSpectrum(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const { psdTx, psdRx, n0, hf, fs, fc, bw, ptx, prx, snrB } = s;
  const n = psdTx.length;
  if (!n) return;
  let all = [];
  for (let i = 0; i < n; i++) { all.push(psdTx[i], psdRx[i]); }
  all = all.filter(isFinite);
  const top = Math.ceil((Math.max(...all) + 8) / 10) * 10;
  const bot = Math.floor((Math.min(n0 - 12, ...psdRx.filter(isFinite)) - 4) / 10) * 10;
  const yr = [Math.max(bot, top - 220), top];
  const xr = [-fs / 2, fs / 2];
  const m = { l: 44, r: 40, t: 8, b: 16 };
  const xt = linTicks(xr[0], xr[1], 8).map((t) => ({ ...t, label: (t.v >= 0 ? "+" : "") + si(t.v, "Hz", 3) }));
  const f = frame(cv, m, xr, yr, { xticks: xt, yticks: linTicks(yr[0], yr[1], 6, (v) => v) });
  label(c, "dBm/Hz", 3, m.t + 8, C.txt2);
  const xs = Array.from({ length: n }, (_, i) => f.X(xr[0] + ((i + 0.5) / n) * (xr[1] - xr[0])));
  c.save(); c.beginPath(); c.rect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0); c.clip();
  // occupied bandwidth band
  if (bw) {
    c.fillStyle = "rgba(167,139,250,.06)";
    c.fillRect(f.X(-bw / 2), f.y0, f.X(bw / 2) - f.X(-bw / 2), f.y1 - f.y0);
    c.strokeStyle = "rgba(167,139,250,.35)"; c.setLineDash([4, 4]);
    for (const x of [f.X(-bw / 2), f.X(bw / 2)]) { c.beginPath(); c.moveTo(x, f.y0); c.lineTo(x, f.y1); c.stroke(); }
    c.setLineDash([]);
  }
  // filled TX
  const fill = (psd, color) => {
    const g = c.createLinearGradient(0, f.y0, 0, f.y1);
    g.addColorStop(0, color + "55"); g.addColorStop(1, color + "00");
    c.fillStyle = g;
    c.beginPath(); c.moveTo(xs[0], f.y1);
    for (let i = 0; i < n; i++) c.lineTo(xs[i], f.Y(Math.max(yr[0], psd[i])));
    c.lineTo(xs[n - 1], f.y1); c.closePath(); c.fill();
    line(c, xs, Array.from(psd, (v) => f.Y(Math.max(yr[0] - 5, v))), color, 1.3, 6);
  };
  fill(psdTx, "#22d3ee");
  fill(psdRx, "#f472b6");
  // noise floor
  c.strokeStyle = C.err; c.setLineDash([6, 4]); c.lineWidth = 1.2;
  c.beginPath(); c.moveTo(f.x0, f.Y(n0)); c.lineTo(f.x1, f.Y(n0)); c.stroke(); c.setLineDash([]);
  // channel response (right axis, relative)
  if (hf && hf.length) {
    const hx = Array.from({ length: hf.length }, (_, i) => f.X(xr[0] + (i / hf.length) * (xr[1] - xr[0])));
    const peakRx = Math.max(...psdRx.filter(isFinite));
    line(c, hx, Array.from(hf, (v) => f.Y(peakRx + 6 + v)), C.ch, 1.2, 0, 0.8);
  }
  c.restore();
  // annotations
  const pk = Math.max(...psdRx.filter(isFinite));
  pill(c, `N₀ = ${n0.toFixed(1)} dBm/Hz`, f.x1 - 4, f.Y(n0) - 4, C.err, "right");
  pill(c, `TX ${ptx.toFixed(1)} dBm`, f.x0 + 4, f.Y(Math.max(...psdTx.filter(isFinite))) + 4, C.tx);
  pill(c, `RX ${prx.toFixed(1)} dBm`, f.x0 + 4, Math.min(f.y1 - 6, f.Y(pk) + 16), C.rx);
  // SNR arrow
  const xa = f.X(0) + 4;
  if (f.Y(pk) < f.Y(n0) - 10) {
    c.save(); c.strokeStyle = C.warn; c.fillStyle = C.warn; c.lineWidth = 1.3;
    c.beginPath(); c.moveTo(xa, f.Y(pk)); c.lineTo(xa, f.Y(n0)); c.stroke();
    for (const [y, d] of [[f.Y(pk), 1], [f.Y(n0), -1]]) { c.beginPath(); c.moveTo(xa, y); c.lineTo(xa - 4, y + 6 * d); c.lineTo(xa + 4, y + 6 * d); c.fill(); }
    c.restore();
    pill(c, `SNR(B) ${snrB.toFixed(1)} dB`, xa + 6, (f.Y(pk) + f.Y(n0)) / 2 + 4, C.warn);
  }
  label(c, `fc = ${si(fc, "Hz", 4)}`, f.X(0), f.y0 + 10, C.white, "center", "600 10px Inter");
  label(c, "|H(f)|", cv.w - 4, f.y0 + 10, C.ch, "right");
}

// ------------------------------------------------------------------ constellations
export function drawTxConst(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const { pts, k, bb, kind, analog, labels } = s;
  const size = Math.min(cv.w, cv.h) - 8;
  const cx = cv.w / 2, cy = cv.h / 2 + 2;
  let r = 0;
  for (let i = 0; i < pts.length; i += 2) r = Math.max(r, Math.hypot(pts[i], pts[i + 1]));
  if (bb) for (let i = 0; i < bb.length; i += 2) r = Math.max(r, Math.hypot(bb[i], bb[i + 1]) * 0.9);
  r = (r || 1) * 1.15;
  const sc = size / 2 / r;
  axes(c, cx, cy, size, cv);
  if (kind === "fsk") {
    // tone frequencies on frequency axis
    const m = pts.length / 2;
    c.save(); c.font = "600 10px Inter"; c.textAlign = "center";
    for (let i = 0; i < m; i++) {
      const x = cx + pts[2 * i] * sc;
      c.strokeStyle = C.tx; c.shadowColor = C.tx; c.shadowBlur = 10; c.lineWidth = 2;
      c.beginPath(); c.moveTo(x, cy + 20); c.lineTo(x, cy - 40); c.stroke();
      c.fillStyle = C.tx; c.shadowBlur = 0;
      c.fillText(`f${i}`, x, cy - 46);
      if (labels) c.fillText(labels[i], x, cy + 34);
    }
    c.restore();
    label(c, "tonos FSK (eje de frecuencia)", cx, cv.h - 4, C.txt2, "center");
    return;
  }
  if (bb && bb.length && analog) {
    c.save(); c.fillStyle = C.tx; c.shadowColor = C.tx; c.shadowBlur = 4;
    for (let i = 0; i < bb.length; i += 2) c.fillRect(cx + bb[i] * sc - 1, cy - bb[i + 1] * sc - 1, 2, 2);
    c.restore();
  } else if (bb && bb.length) {
    c.save(); c.globalAlpha = analog ? 0.9 : 0.35; c.strokeStyle = analog ? C.tx : "#3a83a8"; c.lineWidth = analog ? 1.2 : 0.8;
    if (analog) { c.shadowColor = C.tx; c.shadowBlur = 6; }
    c.beginPath();
    for (let i = 0; i < bb.length; i += 2) { const x = cx + bb[i] * sc, y = cy - bb[i + 1] * sc; if (i) c.lineTo(x, y); else c.moveTo(x, y); }
    c.stroke(); c.restore();
  }
  if (analog) { label(c, "trayectoria fasorial s̃(t)", cx, cv.h - 4, C.txt2, "center"); return; }
  const m = pts.length / 2;
  const dot = Math.max(1.6, Math.min(5, 120 / Math.sqrt(m)));
  c.save();
  for (let i = 0; i < m; i++) {
    const x = cx + pts[2 * i] * sc, y = cy - pts[2 * i + 1] * sc;
    c.fillStyle = C.tx; c.shadowColor = C.tx; c.shadowBlur = m > 256 ? 0 : 10;
    c.beginPath(); c.arc(x, y, dot, 0, 7); c.fill();
  }
  c.restore();
  // bit labels only when there is room for them
  let dmin = Infinity;
  for (let i = 0; i < m; i++) for (let j = i + 1; j < Math.min(m, i + 40); j++) dmin = Math.min(dmin, Math.hypot(pts[2 * i] - pts[2 * j], pts[2 * i + 1] - pts[2 * j + 1]));
  const room = dmin * sc;
  if (m <= 64 && room > k * 6.2) {
    c.save();
    c.font = `${room > k * 8 ? 10 : 8}px 'JetBrains Mono', monospace`;
    c.textAlign = "center"; c.fillStyle = "#b7e9f5";
    for (let i = 0; i < m; i++) {
      const x = cx + pts[2 * i] * sc, y = cy - pts[2 * i + 1] * sc;
      c.fillText(i.toString(2).padStart(k, "0"), x, y - dot - 3);
    }
    c.restore();
  }
}

function axes(c, cx, cy, size, cv) {
  c.save();
  c.strokeStyle = C.grid; c.lineWidth = 1;
  for (let i = -2; i <= 2; i++) {
    const o = (i * size) / 4;
    c.beginPath(); c.moveTo(cx - size / 2, cy + o); c.lineTo(cx + size / 2, cy + o); c.stroke();
    c.beginPath(); c.moveTo(cx + o, cy - size / 2); c.lineTo(cx + o, cy + size / 2); c.stroke();
  }
  c.strokeStyle = C.axis;
  c.beginPath(); c.moveTo(cx - size / 2, cy); c.lineTo(cx + size / 2, cy); c.moveTo(cx, cy - size / 2); c.lineTo(cx, cy + size / 2); c.stroke();
  c.font = FONT; c.fillStyle = C.txt2;
  c.fillText("I", cx + size / 2 - 8, cy - 4);
  c.fillText("Q", cx + 4, cy - size / 2 + 10);
  c.restore();
}

/** Persistent heat-map constellation for the receiver. */
export class RxConst {
  constructor(cv) {
    this.cv = cv;
    this.N = 256;
    this.heat = new Float32Array(this.N * this.N);
    this.img = null;
    this.off = document.createElement("canvas");
    this.off.width = this.off.height = this.N;
    this.range = 1.6;
    this.lut = buildLut();
  }
  reset() { this.heat.fill(0); }
  add(z, decay, range) {
    if (range && Math.abs(range - this.range) / this.range > 0.05) { this.range = range; this.reset(); }
    const N = this.N, R = this.range, h = this.heat;
    for (let i = 0; i < h.length; i++) h[i] *= decay;
    for (let i = 0; i < z.length; i += 2) {
      const x = Math.floor(((z[i] + R) / (2 * R)) * N), y = Math.floor(((R - z[i + 1]) / (2 * R)) * N);
      if (x >= 0 && x < N && y >= 0 && y < N) {
        h[y * N + x] += 1;
        if (x + 1 < N) h[y * N + x + 1] += 0.35;
        if (y + 1 < N) h[(y + 1) * N + x] += 0.35;
        if (x > 0) h[y * N + x - 1] += 0.35;
        if (y > 0) h[(y - 1) * N + x] += 0.35;
      }
    }
  }
  draw(s) {
    const cv = this.cv, c = cv.ctx;
    cv.clear();
    const N = this.N, R = this.range;
    const size = Math.min(cv.w, cv.h) - 8;
    const cx = cv.w / 2, cy = cv.h / 2 + 2;
    let mx = 0;
    for (let i = 0; i < this.heat.length; i++) if (this.heat[i] > mx) mx = this.heat[i];
    const ctx2 = this.off.getContext("2d");
    if (!this.img) this.img = ctx2.createImageData(N, N);
    const d = this.img.data, lut = this.lut;
    const k = mx > 0 ? 1 / Math.log1p(mx) : 0;
    for (let i = 0; i < this.heat.length; i++) {
      const v = Math.min(255, Math.floor(Math.log1p(this.heat[i]) * k * 255));
      d[4 * i] = lut[3 * v]; d[4 * i + 1] = lut[3 * v + 1]; d[4 * i + 2] = lut[3 * v + 2]; d[4 * i + 3] = v ? 255 : 0;
    }
    ctx2.putImageData(this.img, 0, 0);
    axes(c, cx, cy, size, cv);
    const sc = size / (2 * R);
    // decision regions (ideal points)
    if (s.ideal && !s.analog && s.kind !== "fsk") {
      const m = s.ideal.length / 2;
      c.save(); c.strokeStyle = "rgba(255,255,255,.35)"; c.lineWidth = 1;
      const rr = Math.max(2, Math.min(6, 90 / Math.sqrt(m)));
      for (let i = 0; i < m; i++) {
        c.beginPath(); c.arc(cx + s.ideal[2 * i] * sc, cy - s.ideal[2 * i + 1] * sc, rr, 0, 7); c.stroke();
      }
      c.restore();
    }
    c.save();
    c.imageSmoothingEnabled = true;
    c.globalCompositeOperation = "lighter";
    c.drawImage(this.off, cx - size / 2, cy - size / 2, size, size);
    c.restore();
    if (s.kind === "fsk" && s.fskC !== undefined) {
      // decision space: diagonal |c_ok| = max|c_other| is the decision boundary
      const X = (v) => cx + (v - s.fskC) * sc, Y = (v) => cy - (v - s.fskC) * sc;
      c.save();
      c.fillStyle = "rgba(248,113,113,.07)";
      c.beginPath(); c.moveTo(X(s.fskC - R), Y(s.fskC - R)); c.lineTo(X(s.fskC + R), Y(s.fskC + R)); c.lineTo(X(s.fskC - R), Y(s.fskC + R)); c.closePath(); c.fill();
      c.strokeStyle = C.err; c.setLineDash([5, 4]); c.lineWidth = 1.3;
      c.beginPath(); c.moveTo(X(s.fskC - R), Y(s.fskC - R)); c.lineTo(X(s.fskC + R), Y(s.fskC + R)); c.stroke(); c.setLineDash([]);
      c.strokeStyle = "rgba(255,255,255,.6)"; c.beginPath(); c.arc(X(1), Y(0), 5, 0, 7); c.stroke();
      c.restore();
      label(c, "error", X(s.fskC - R * 0.7), Y(s.fskC + R * 0.8), C.err, "left", "600 10px Inter");
      label(c, "|c tono correcto| →", cx + size / 2 - 4, cy + size / 2 - 4, C.txt2, "right");
      c.save(); c.translate(cx - size / 2 + 10, cy); c.rotate(-Math.PI / 2); label(c, "máx |c otros tonos| →", 0, 0, C.txt2, "center"); c.restore();
    }
    if (s.pre && s.pre.length) {
      c.save(); c.fillStyle = C.tx; c.globalAlpha = 0.9;
      for (let i = 0; i < s.pre.length; i += 2) { c.fillRect(cx + s.pre[i] * sc - 1.5, cy - s.pre[i + 1] * sc - 1.5, 3, 3); }
      c.restore();
    }
    if (s.text) label(c, s.text, 6, cv.h - 5, C.txt2);
  }
}

function buildLut() {
  // "plasma-like" gradient: dark blue → magenta → orange → white
  const stops = [[0, [8, 10, 40]], [0.25, [80, 20, 140]], [0.5, [220, 50, 150]], [0.75, [255, 150, 60]], [1, [255, 250, 220]]];
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let a = stops[0], b = stops[stops.length - 1];
    for (let j = 0; j < stops.length - 1; j++) if (t >= stops[j][0] && t <= stops[j + 1][0]) { a = stops[j]; b = stops[j + 1]; break; }
    const u = (t - a[0]) / (b[0] - a[0] || 1);
    for (let q = 0; q < 3; q++) lut[3 * i + q] = a[1][q] + (b[1][q] - a[1][q]) * u;
  }
  return lut;
}

// ------------------------------------------------------------------ eye diagram
export class Eye {
  constructor(cv) { this.cv = cv; this.acc = null; this.off = document.createElement("canvas"); }
  draw(eye, npts, ntr, complex, fsk) {
    const cv = this.cv, c = cv.ctx;
    cv.clear();
    if (!ntr) return;
    const per = complex ? 2 : 1;
    const rows = complex && !fsk ? 2 : 1;
    const m = { l: 18, r: 6, t: 4, b: 12 };
    const H = (cv.h - m.t - m.b) / rows;
    let amp = 0;
    for (let i = 0; i < eye.length; i++) amp = Math.max(amp, Math.abs(eye[i]));
    amp = Math.min(amp, fsk ? 12 : 3) * 1.05 || 1;
    for (let r = 0; r < rows; r++) {
      const y0 = m.t + r * H;
      const Y = (v) => y0 + H / 2 - (v / amp) * (H / 2 - 4);
      const X = (i) => m.l + (i / (npts - 1)) * (cv.w - m.l - m.r);
      c.strokeStyle = C.grid; c.lineWidth = 1;
      c.beginPath(); c.moveTo(m.l, Y(0)); c.lineTo(cv.w - m.r, Y(0)); c.stroke();
      const xm = X((npts - 1) / 2);
      c.strokeStyle = "rgba(251,191,36,.35)"; c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(xm, y0); c.lineTo(xm, y0 + H); c.stroke(); c.setLineDash([]);
      c.save(); c.beginPath(); c.rect(m.l, y0, cv.w - m.l - m.r, H); c.clip();
      c.globalCompositeOperation = "lighter";
      c.strokeStyle = r === 0 ? "rgba(52,211,153,0.16)" : "rgba(96,165,250,0.16)";
      c.lineWidth = 1.1;
      for (let t = 0; t < ntr; t++) {
        const base = t * npts * per + r * npts;
        c.beginPath();
        for (let i = 0; i < npts; i++) { const x = X(i), y = Y(eye[base + i]); if (i) c.lineTo(x, y); else c.moveTo(x, y); }
        c.stroke();
      }
      c.restore();
      label(c, fsk ? "f" : r === 0 ? "I" : "Q", 4, y0 + 12, r === 0 ? C.ok : C.acc, "left", "700 10px Inter");
    }
    label(c, "−T", m.l + 2, cv.h - 2, C.txt2);
    label(c, "0", (cv.w + m.l - m.r) / 2, cv.h - 2, C.warn, "center");
    label(c, "+T", cv.w - m.r - 2, cv.h - 2, C.txt2, "right");
  }
}

// ------------------------------------------------------------------ generic signal plot (I/Q)
export function drawIQ(cv, iq, opt = {}) {
  cv.clear();
  const c = cv.ctx;
  const n = iq.length / 2;
  if (!n) return;
  let amp = 0;
  for (let i = 0; i < iq.length; i++) amp = Math.max(amp, Math.abs(iq[i]));
  amp = amp * 1.1 || 1;
  const m = { l: 26, r: 6, t: 6, b: 12 };
  const f = frame(cv, m, [0, n - 1], [-amp, amp], { yticks: [{ v: 0, label: "0", major: true }, { v: amp / 1.1, label: (amp / 1.1).toFixed(1) }, { v: -amp / 1.1, label: (-amp / 1.1).toFixed(1) }] });
  if (opt.sps) {
    c.save(); c.strokeStyle = "rgba(251,191,36,.15)";
    for (let i = 0; i < n; i += opt.sps) { const x = Math.round(f.X(i + (opt.off || 0))) + 0.5; c.beginPath(); c.moveTo(x, f.y0); c.lineTo(x, f.y1); c.stroke(); }
    c.restore();
  }
  const xs = Array.from({ length: n }, (_, i) => f.X(i));
  const I = [], Q = [];
  for (let i = 0; i < n; i++) { I.push(f.Y(iq[2 * i])); Q.push(f.Y(iq[2 * i + 1])); }
  c.save(); c.beginPath(); c.rect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0); c.clip();
  if (!opt.realOnly) line(c, xs, Q, opt.colorQ || C.acc, 1.2, 4, 0.9);
  line(c, xs, I, opt.colorI || C.ok, 1.3, 5);
  c.restore();
  label(c, "I", f.x1 - 18, f.y0 + 11, opt.colorI || C.ok, "left", "700 10px Inter");
  if (!opt.realOnly) label(c, "Q", f.x1 - 8, f.y0 + 11, opt.colorQ || C.acc, "left", "700 10px Inter");
  if (opt.title) label(c, opt.title, f.x0 + 4, f.y0 + 11, C.txt2);
}

// ------------------------------------------------------------------ probe
export function drawProbe(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const { kind, a, b, psd } = s;
  if (kind === 0) {
    // bits: digital waveform, A = reference (top), B = compare (bottom)
    const n = a.length;
    const m = { l: 8, r: 8, t: 18, b: 8 };
    const W = cv.w - m.l - m.r;
    const rows = b && b.length ? 2 : 1;
    const H = (cv.h - m.t - m.b) / rows;
    const cell = W / n;
    const drawBits = (bits, y0, color, ref) => {
      c.save(); c.strokeStyle = color; c.lineWidth = 1.5; c.shadowColor = color; c.shadowBlur = 5;
      c.beginPath();
      for (let i = 0; i < n; i++) {
        const y = y0 + (bits[i] ? 6 : H - 10);
        const x = m.l + i * cell;
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
        c.lineTo(x + cell, y);
      }
      c.stroke(); c.restore();
      if (ref) for (let i = 0; i < n; i++) if (ref[i] !== bits[i]) {
        c.fillStyle = "rgba(248,113,113,.35)"; c.fillRect(m.l + i * cell, y0, cell, H - 4);
      }
    };
    drawBits(a, m.t, C.tx);
    if (rows === 2) drawBits(b, m.t + H, C.rx, a);
    let err = 0;
    if (b) for (let i = 0; i < n; i++) if (a[i] !== b[i]) err++;
    label(c, `${n} bits${rows === 2 ? ` · errores en ventana: ${err}` : ""}`, 8, 12, err ? C.err : C.txt2);
    return;
  }
  if (kind === 1) {
    // symbols: I/Q stems (A) with reference circles (B)
    const n = a.length / 2;
    let amp = 0;
    for (let i = 0; i < a.length; i++) amp = Math.max(amp, Math.abs(a[i]));
    amp = amp * 1.15 || 1;
    const half = cv.h / 2;
    for (let r = 0; r < 2; r++) {
      const y0 = r * half;
      const f = frame(cv, { l: 22, r: 6, t: y0 + 6, b: cv.h - y0 - half + 4 }, [-0.5, n - 0.5], [-amp, amp], { yticks: [{ v: 0, label: r ? "Q" : "I", major: true }] });
      const col = r ? C.acc : C.ok;
      c.save();
      for (let i = 0; i < n; i++) {
        const x = f.X(i), y = f.Y(a[2 * i + r]);
        c.strokeStyle = col; c.lineWidth = 1.4;
        c.beginPath(); c.moveTo(x, f.Y(0)); c.lineTo(x, y); c.stroke();
        c.fillStyle = col; c.beginPath(); c.arc(x, y, 2.4, 0, 7); c.fill();
        if (b && b.length) { c.strokeStyle = "rgba(255,255,255,.55)"; c.beginPath(); c.arc(x, f.Y(b[2 * i + r]), 3.5, 0, 7); c.stroke(); }
      }
      c.restore();
    }
    return;
  }
  // signal: time (top 60%) + spectrum (bottom 40%)
  const top = Math.floor(cv.h * 0.58);
  const sub = { ctx: c, w: cv.w, h: top, clear() {} };
  const n = a.length / 2;
  let amp = 0;
  for (let i = 0; i < a.length; i++) amp = Math.max(amp, Math.abs(a[i]));
  amp = amp * 1.1 || 1;
  const f = frame(sub, { l: 26, r: 6, t: 4, b: 4 }, [0, n - 1], [-amp, amp], { yticks: [{ v: 0, label: "0", major: true }] });
  const xs = Array.from({ length: n }, (_, i) => f.X(i));
  const I = [], Q = [];
  for (let i = 0; i < n; i++) { I.push(f.Y(a[2 * i])); Q.push(f.Y(a[2 * i + 1])); }
  c.save(); c.beginPath(); c.rect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0); c.clip();
  if (!s.realOnly) line(c, xs, Q, C.acc, 1.1, 3, 0.85);
  line(c, xs, I, C.ok, 1.2, 4);
  c.restore();
  label(c, s.realOnly ? "x(t)" : "I  Q", f.x0 + 4, f.y0 + 11, C.txt2);
  if (psd && psd.length) {
    const sub2 = { ctx: c, w: cv.w, h: cv.h, clear() {} };
    const pn = psd.length;
    const f2 = frame(sub2, { l: 26, r: 6, t: top + 6, b: 12 }, [-0.5, 0.5], [-80, 0], { yticks: [{ v: 0, label: "0" }, { v: -40, label: "-40" }, { v: -80, label: "" }], xticks: [{ v: -0.5, label: "−fs/2" }, { v: 0, label: "0", major: true }, { v: 0.5, label: "+fs/2" }] });
    const xs2 = Array.from({ length: pn }, (_, i) => f2.X(-0.5 + (i + 0.5) / pn));
    const ys2 = Array.from(psd, (v) => f2.Y(Math.max(-80, v)));
    c.save(); c.beginPath(); c.rect(f2.x0, f2.y0, f2.x1 - f2.x0, f2.y1 - f2.y0); c.clip();
    const g = c.createLinearGradient(0, f2.y0, 0, f2.y1);
    g.addColorStop(0, "rgba(251,191,36,.45)"); g.addColorStop(1, "rgba(251,191,36,0)");
    c.fillStyle = g; c.beginPath(); c.moveTo(xs2[0], f2.y1);
    for (let i = 0; i < pn; i++) c.lineTo(xs2[i], ys2[i]);
    c.lineTo(xs2[pn - 1], f2.y1); c.fill();
    line(c, xs2, ys2, C.warn, 1.1);
    c.restore();
    label(c, "dB", 4, f2.y0 + 8, C.txt2);
  }
}

// ------------------------------------------------------------------ BER waterfall
export function drawBer(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const { th, fade, x0, dx, pts, cur, curPost, shannon, uncodedLimit, sweep } = s;
  const xr = [-2, 26], yr = [1e-7, 1];
  const yt = [];
  for (let e = -7; e <= 0; e++) yt.push({ v: Math.pow(10, e), label: e === 0 ? "1" : `1e${e}`, major: true });
  const f = frame(cv, { l: 34, r: 8, t: 6, b: 16 }, xr, yr, { logy: true, xticks: linTicks(xr[0], xr[1], 7, (v) => v + ""), yticks: yt });
  label(c, "Eb/N0 (dB)", f.x1 - 2, f.y1 - 3, C.txt2, "right");
  c.save(); c.beginPath(); c.rect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0); c.clip();
  // Shannon limit region
  if (isFinite(shannon)) {
    c.fillStyle = "rgba(248,113,113,.08)";
    c.fillRect(f.x0, f.y0, f.X(shannon) - f.x0, f.y1 - f.y0);
    c.strokeStyle = "rgba(248,113,113,.7)"; c.setLineDash([4, 3]);
    c.beginPath(); c.moveTo(f.X(shannon), f.y0); c.lineTo(f.X(shannon), f.y1); c.stroke();
    c.strokeStyle = "rgba(248,113,113,.4)";
    c.beginPath(); c.moveTo(f.X(-1.59), f.y0); c.lineTo(f.X(-1.59), f.y1); c.stroke();
    c.setLineDash([]);
  }
  const curve = (ys, color, dash) => {
    const xs = [], yy = [];
    for (let i = 0; i < ys.length; i++) { if (ys[i] < 1e-9) break; xs.push(f.X(x0 + i * dx)); yy.push(f.Y(ys[i])); }
    c.save(); if (dash) c.setLineDash(dash);
    line(c, xs, yy, color, 1.8, dash ? 0 : 6);
    c.restore();
  };
  if (th && th.length) curve(th, C.tx);
  if (fade && fade.length) curve(fade, C.ch, [5, 3]);
  // measured points
  for (const p of pts) {
    if (p.raw && p.raw.n > 0) {
      const ber = p.raw.e / p.raw.n;
      const y = ber > 0 ? f.Y(ber) : f.y1 - 3;
      c.fillStyle = ber > 0 ? C.rx : "rgba(244,114,182,.35)";
      c.beginPath(); c.arc(f.X(p.x), y, 3, 0, 7); c.fill();
    }
    if (p.post && p.post.n > 0) {
      const ber = p.post.e / p.post.n;
      const y = ber > 0 ? f.Y(ber) : f.y1 - 3;
      c.strokeStyle = C.ok; c.lineWidth = 1.5;
      c.beginPath(); c.rect(f.X(p.x) - 3, y - 3, 6, 6); c.stroke();
    }
  }
  if (sweep && sweep.length > 1) {
    const xs = sweep.filter((p) => p.ber > 0).map((p) => f.X(p.x)), ys = sweep.filter((p) => p.ber > 0).map((p) => f.Y(p.ber));
    line(c, xs, ys, C.rx, 1.3, 0, 0.7);
  }
  // current operating point
  if (cur) {
    const t = performance.now() / 400;
    const y = cur.ber > 0 ? f.Y(cur.ber) : f.y1 - 4;
    c.strokeStyle = C.warn; c.lineWidth = 1.5;
    c.beginPath(); c.arc(f.X(cur.x), y, 5 + 2 * Math.sin(t), 0, 7); c.stroke();
    c.fillStyle = C.warn; c.beginPath(); c.arc(f.X(cur.x), y, 2.5, 0, 7); c.fill();
  }
  c.restore();
  // legend
  let lx = f.x0 + 6;
  const leg = (txt, col) => { label(c, txt, lx, f.y0 + 11, col, "left", "600 9.5px Inter"); lx += c.measureText(txt).width + 14; };
  c.font = "600 9.5px Inter";
  leg("— teoría AWGN", C.tx);
  if (fade && fade.length) leg("-- Rayleigh", C.ch);
  leg("● medida (bruta)", C.rx);
  if (curPost) leg("□ tras FEC", C.ok);
  leg("┆ límite Shannon", C.err);
}

// ------------------------------------------------------------------ analog SNR_out vs gamma
export function drawAnalogSnr(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const xr = [-5, 50], yr = [-10, 60];
  const f = frame(cv, { l: 30, r: 8, t: 6, b: 16 }, xr, yr, { xticks: linTicks(xr[0], xr[1], 8, (v) => v + ""), yticks: linTicks(yr[0], yr[1], 5, (v) => v + "") });
  label(c, "γ = S/(N₀W) dB", f.x1 - 2, f.y1 - 3, C.txt2, "right");
  c.save(); c.beginPath(); c.rect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0); c.clip();
  const mk = (fn, color, w = 1.6) => {
    const xs = [], ys = [];
    for (let g = xr[0]; g <= xr[1]; g += 0.25) { xs.push(f.X(g)); ys.push(f.Y(fn(g))); }
    line(c, xs, ys, color, w, w > 1.6 ? 6 : 0, w > 1.6 ? 1 : 0.55);
  };
  const { curves, cur, pts, active } = s;
  for (const cu of curves) mk(cu.fn, cu.color, cu.name === active ? 2.4 : 1);
  for (const p of pts) { c.fillStyle = C.rx; c.beginPath(); c.arc(f.X(p.x), f.Y(p.y), 2.6, 0, 7); c.fill(); }
  if (cur) {
    const t = performance.now() / 400;
    c.strokeStyle = C.warn; c.lineWidth = 1.5;
    c.beginPath(); c.arc(f.X(cur.x), f.Y(cur.y), 5 + 2 * Math.sin(t), 0, 7); c.stroke();
  }
  c.restore();
  let lx = f.x0 + 6;
  c.font = "600 9.5px Inter";
  for (const cu of curves) { label(c, cu.name, lx, f.y0 + 11, cu.color, "left", (cu.name === active ? "700" : "500") + " 9.5px Inter"); lx += c.measureText(cu.name).width + 12; }
  label(c, "● medida", lx, f.y0 + 11, C.rx, "left", "600 9.5px Inter");
}

// ------------------------------------------------------------------ Shannon plane
export function drawPlane(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const xr = [-2, 30], yr = [0.0625, 16];
  const Ylog = (v) => Math.log2(v);
  const m = { l: 28, r: 6, t: 6, b: 16 };
  const x0 = m.l, x1 = cv.w - m.r, y0 = m.t, y1 = cv.h - m.b;
  const X = (v) => x0 + ((v - xr[0]) / (xr[1] - xr[0])) * (x1 - x0);
  const Y = (v) => y1 - ((Ylog(v) - Ylog(yr[0])) / (Ylog(yr[1]) - Ylog(yr[0]))) * (y1 - y0);
  c.strokeStyle = C.grid;
  for (const v of [0.125, 0.25, 0.5, 1, 2, 4, 8, 16]) { const y = Math.round(Y(v)) + 0.5; c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); label(c, v >= 1 ? v + "" : "1/" + 1 / v, x0 - 3, y + 3, C.txt2, "right"); }
  for (let v = 0; v <= 30; v += 5) { const x = Math.round(X(v)) + 0.5; c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke(); label(c, v + "", x, y1 + 11, C.txt2, "center"); }
  c.strokeStyle = C.axis; c.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
  // Shannon bound: Eb/N0 = (2^η − 1)/η
  const xs = [], ys = [];
  for (let e = -4; e <= 4.01; e += 0.05) { const eta = Math.pow(2, e); const eb = 10 * Math.log10((Math.pow(2, eta) - 1) / eta); xs.push(X(eb)); ys.push(Y(eta)); }
  c.save(); c.beginPath(); c.rect(x0, y0, x1 - x0, y1 - y0); c.clip();
  c.fillStyle = "rgba(248,113,113,.10)";
  c.beginPath(); c.moveTo(x0, y0); for (let i = xs.length - 1; i >= 0; i--) c.lineTo(xs[i], ys[i]); c.lineTo(x0, y1); c.closePath(); c.fill();
  line(c, xs, ys, C.err, 1.8, 6);
  // reference: uncoded modulations at BER 1e-5 (approx, rect-free Nyquist)
  const refs = [["BPSK", 9.6, 1], ["QPSK", 9.6, 2], ["8PSK", 13, 3], ["16QAM", 13.4, 4], ["64QAM", 17.8, 6], ["256QAM", 22.5, 8], ["4FSK", 10.4, 0.5], ["8FSK", 8.7, 0.375]];
  c.font = "8.5px Inter";
  for (const [n, x, y] of refs) { c.fillStyle = "rgba(142,164,187,.55)"; c.beginPath(); c.arc(X(x), Y(y), 2, 0, 7); c.fill(); c.fillText(n, X(x) + 3, Y(y) - 2); }
  if (s.cur && isFinite(s.cur.x) && s.cur.eta > 0) {
    const t = performance.now() / 400;
    c.strokeStyle = C.warn; c.lineWidth = 1.6;
    c.beginPath(); c.arc(X(s.cur.x), Y(Math.min(16, Math.max(0.0625, s.cur.eta))), 5 + 2 * Math.sin(t), 0, 7); c.stroke();
    c.fillStyle = C.warn; c.beginPath(); c.arc(X(s.cur.x), Y(Math.min(16, Math.max(0.0625, s.cur.eta))), 2.5, 0, 7); c.fill();
  }
  c.restore();
  label(c, "η (b/s/Hz)", x0 + 4, y0 + 10, C.txt2);
  label(c, "imposible", X(-1), Y(6), "rgba(248,113,113,.8)", "left", "600 9.5px Inter");
  label(c, "Eb/N0 (dB)", x1 - 2, y1 - 3, C.txt2, "right");
}

// ------------------------------------------------------------------ link budget
export function drawLink(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const steps = s.steps; // [{name, v, kind}]
  const vals = steps.map((x) => x.v).concat([s.noise]);
  const top = Math.max(...vals) + 10, bot = Math.min(...vals) - 10;
  const m = { l: 34, r: 8, t: 8, b: 26 };
  const f = frame(cv, m, [0, steps.length], [bot, top], { yticks: linTicks(bot, top, 5, (v) => v) });
  const bw = (f.x1 - f.x0) / steps.length;
  c.font = "600 9px Inter";
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    const x = f.x0 + i * bw;
    const col = st.kind === "tx" ? C.tx : st.kind === "rx" ? C.rx : st.kind === "loss" ? C.ch : C.acc;
    if (i > 0) {
      c.strokeStyle = "rgba(200,220,240,.25)"; c.setLineDash([2, 2]);
      c.beginPath(); c.moveTo(x, f.Y(steps[i - 1].v)); c.lineTo(x + bw * 0.15, f.Y(st.v)); c.stroke(); c.setLineDash([]);
    }
    c.strokeStyle = col; c.lineWidth = 2.5; c.shadowColor = col; c.shadowBlur = 6;
    c.beginPath(); c.moveTo(x + bw * 0.15, f.Y(st.v)); c.lineTo(x + bw * 0.85, f.Y(st.v)); c.stroke(); c.shadowBlur = 0;
    label(c, st.v.toFixed(1), x + bw / 2, f.Y(st.v) - 4, col, "center", "600 9px 'JetBrains Mono'");
    label(c, st.name, x + bw / 2, f.y1 + 10, C.txt, "center", "600 8.5px Inter");
    if (st.sub) label(c, st.sub, x + bw / 2, f.y1 + 20, C.txt2, "center", "8px Inter");
  }
  c.strokeStyle = C.err; c.setLineDash([5, 3]); c.lineWidth = 1.2;
  c.beginPath(); c.moveTo(f.x0, f.Y(s.noise)); c.lineTo(f.x1, f.Y(s.noise)); c.stroke(); c.setLineDash([]);
  label(c, `N = ${s.noise.toFixed(1)} dBm`, f.x1 - 3, f.Y(s.noise) + 11, C.err, "right", "600 9px Inter");
  label(c, "dBm", 3, m.t + 8, C.txt2);
}

// ------------------------------------------------------------------ PCM
export function drawPcm(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const { cont, samples, rec, ov, title } = s;
  const n = cont.length;
  if (!n) return;
  const f = frame(cv, { l: 22, r: 6, t: 14, b: 6 }, [0, n - 1], [-1.15, 1.15], { yticks: [{ v: 0, label: "0", major: true }, { v: 1, label: "1" }, { v: -1, label: "-1" }] });
  c.save(); c.beginPath(); c.rect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0); c.clip();
  line(c, Array.from({ length: n }, (_, i) => f.X(i)), Array.from(cont, (v) => f.Y(v)), "rgba(207,219,231,.55)", 1.2);
  if (rec) line(c, Array.from({ length: rec.length }, (_, i) => f.X(i)), Array.from(rec, (v) => f.Y(v)), C.rx, 1.4, 6);
  if (samples) {
    // quantised staircase + stems
    c.strokeStyle = s.color || C.tx; c.lineWidth = 1.2;
    c.beginPath();
    for (let i = 0; i < samples.length; i++) { const x = f.X(i * ov), xn = f.X(Math.min(n - 1, (i + 1) * ov)); if (i) c.lineTo(x, f.Y(samples[i])); else c.moveTo(x, f.Y(samples[i])); c.lineTo(xn, f.Y(samples[i])); }
    c.globalAlpha = 0.45; c.stroke(); c.globalAlpha = 1;
    for (let i = 0; i < samples.length; i++) {
      const x = f.X(i * ov);
      c.strokeStyle = s.color || C.tx; c.beginPath(); c.moveTo(x, f.Y(0)); c.lineTo(x, f.Y(samples[i])); c.stroke();
      c.fillStyle = s.color || C.tx; c.beginPath(); c.arc(x, f.Y(samples[i]), 2.2, 0, 7); c.fill();
    }
  }
  c.restore();
  if (title) label(c, title, f.x0 + 3, 10, C.txt2, "left", "600 9.5px Inter");
}

export function drawAnalogOut(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const { orig, out } = s;
  const n = Math.min(orig.length, out.length);
  if (!n) return;
  let amp = 0;
  for (let i = 0; i < n; i++) amp = Math.max(amp, Math.abs(orig[i]));
  amp = amp * 1.25 || 1;
  const f = frame(cv, { l: 22, r: 6, t: 14, b: 6 }, [0, n - 1], [-amp, amp], { yticks: [{ v: 0, label: "0", major: true }] });
  const xs = Array.from({ length: n }, (_, i) => f.X(i));
  c.save(); c.beginPath(); c.rect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0); c.clip();
  line(c, xs, Array.from(orig.slice(0, n), (v) => f.Y(v)), C.tx, 1.4, 5, 0.8);
  line(c, xs, Array.from(out.slice(0, n), (v) => f.Y(Math.max(-amp * 2, Math.min(amp * 2, v)))), C.rx, 1.3, 5);
  c.restore();
  label(c, "m(t) original", f.x0 + 4, 10, C.tx, "left", "600 9.5px Inter");
  label(c, "m̂(t) demodulada", f.x0 + 90, 10, C.rx, "left", "600 9.5px Inter");
}

// ------------------------------------------------------------------ source view
export function drawSourceText(cv, s) {
  cv.clear();
  const c = cv.ctx;
  const { items, entropy, avgLen, huff } = s;
  const rowH = 13.5;
  const rows = Math.max(1, Math.floor((cv.h - 30) / rowH));
  label(c, huff ? "Huffman: símbolo → palabra código" : "ASCII: carácter → 8 bits", 6, 11, C.txt2, "left", "600 9.5px Inter");
  const cols = cv.w > 260 ? 2 : 1;
  const colW = cv.w / cols;
  c.font = MONO;
  items.slice(0, rows * cols).forEach((it, i) => {
    const col = Math.floor(i / rows), row = i % rows;
    const x = 6 + col * colW, yy = 26 + row * rowH;
    c.fillStyle = C.warn; c.fillText(it.ch, x, yy);
    let xx = x + 26;
    for (const b of it.code) { c.fillStyle = b === "1" ? C.tx : "#2f5f73"; c.fillText(b, xx, yy); xx += 6.2; }
    if (it.n) { c.fillStyle = C.txt2; c.fillText("×" + it.n, Math.min(col * colW + colW - 26, xx + 6), yy); }
  });
  const eff = avgLen > 0 ? (100 * entropy) / avgLen : 0;
  label(c, `H(X)=${entropy.toFixed(3)} b/símb · L̄=${avgLen.toFixed(3)} · η=${eff.toFixed(1)}%`, 6, cv.h - 4, C.ok, "left", "600 9.5px Inter");
}

export function drawBitGrid(cv, bits, ref, title) {
  cv.clear();
  const c = cv.ctx;
  const n = bits.length;
  if (!n) return;
  const m = { l: 6, r: 6, t: 16, b: 4 };
  const W = cv.w - m.l - m.r, H = cv.h - m.t - m.b;
  const cols = Math.ceil(Math.sqrt((n * W) / H));
  const cell = Math.min(W / cols, H / Math.ceil(n / cols));
  let err = 0;
  for (let i = 0; i < n; i++) {
    const x = m.l + (i % cols) * cell, y = m.t + Math.floor(i / cols) * cell;
    const e = ref && ref[i] !== bits[i];
    if (e) err++;
    c.fillStyle = e ? C.err : bits[i] ? "rgba(34,211,238,.85)" : "rgba(34,211,238,.12)";
    c.fillRect(x, y, Math.max(1, cell - 1), Math.max(1, cell - 1));
  }
  label(c, title + (ref ? ` · ${err} errores` : ""), m.l, 11, err ? C.err : C.txt2, "left", "600 9.5px Inter");
}

// Re-measure every canvas when the window is resized or moved to a screen with another pixel
// density (ResizeObserver does not fire if only devicePixelRatio changes).
const remeasure = () => Cv.all.forEach((cv) => cv.resize());
window.addEventListener("resize", remeasure);
(function watchDpr() {
  matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener("change", () => { remeasure(); watchDpr(); }, { once: true });
})();
