// ShannonLab — multimedia sources: image, short clip and voice note.
// The payload is sent UNCOMPRESSED (raw RGB pixels / 8-bit µ-law samples) so that
// every bit error is visible as a wrong pixel or audible as a click, just like a raw link.
// SPDX-License-Identifier: MIT OR Apache-2.0
import { C } from "./plots.js";

export const IMG = { w: 64, h: 48 };
export const CLIP = { w: 40, h: 30, n: 8, fps: 4 };
export const VOICE = { fs: 8000, dur: 2.5 };

export const SRC_IMAGE = 3, SRC_CLIP = 4, SRC_VOICE = 5;
export const KIND = { 3: "image", 4: "clip", 5: "voice" };

// ------------------------------------------------------------------ G.711 µ-law
export function mulawEnc(x) {
  const BIAS = 0x84, CLIP_ = 32635;
  let s = Math.max(-1, Math.min(1, x)) * 32767;
  const sign = s < 0 ? 0x80 : 0;
  if (sign) s = -s;
  s = Math.min(CLIP_, s) + BIAS;
  let exp = 7;
  for (let m = 0x4000; (s & m) === 0 && exp > 0; m >>= 1) exp--;
  const man = (s >> (exp + 3)) & 0x0f;
  return ~(sign | (exp << 4) | man) & 0xff;
}
export function mulawDec(u) {
  u = ~u & 0xff;
  const sign = u & 0x80, exp = (u >> 4) & 7, man = u & 0x0f;
  let s = (((man << 3) + 0x84) << exp) - 0x84;
  return (sign ? -s : s) / 32768;
}

// ------------------------------------------------------------------ helpers
const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
function drawCover(ctx, src, sw, sh, w, h) {
  const s = Math.max(w / sw, h / sh);
  const dw = sw * s, dh = sh * s;
  ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
}
function rgbOf(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < d.length; i += 4) { out[j++] = d[i]; out[j++] = d[i + 1]; out[j++] = d[i + 2]; }
  return out;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ built-in samples
function sampleImage() {
  const { w, h } = IMG;
  const c = canvas(w, h), x = c.getContext("2d");
  const sky = x.createLinearGradient(0, 0, 0, h * 0.6);
  sky.addColorStop(0, "#1e3a8a"); sky.addColorStop(1, "#f472b6");
  x.fillStyle = sky; x.fillRect(0, 0, w, h);
  x.fillStyle = "#fde047"; x.beginPath(); x.arc(46, 20, 8, 0, 7); x.fill();
  x.fillStyle = "#312e81"; x.beginPath(); x.moveTo(0, 32); x.lineTo(14, 16); x.lineTo(26, 28); x.lineTo(38, 14); x.lineTo(56, 30); x.lineTo(64, 26); x.lineTo(64, 48); x.lineTo(0, 48); x.fill();
  const sea = x.createLinearGradient(0, 32, 0, h);
  sea.addColorStop(0, "#0e7490"); sea.addColorStop(1, "#022c3a");
  x.fillStyle = sea; x.fillRect(0, 33, w, 15);
  x.fillStyle = "rgba(253,224,71,.8)";
  for (let i = 0; i < 6; i++) x.fillRect(40 - i, 35 + 2 * i, 12 + 2 * i, 1);
  // colour bars as a reference strip
  const bars = ["#ffffff", "#ffff00", "#00ffff", "#00ff00", "#ff00ff", "#ff0000", "#0000ff", "#000000"];
  bars.forEach((b, i) => { x.fillStyle = b; x.fillRect(i * 8, 0, 8, 4); });
  return { kind: "image", w, h, rgb: rgbOf(x, w, h), name: "ejemplo (atardecer + barras de color)" };
}
function sampleClip() {
  const { w, h, n } = CLIP;
  const frames = [];
  const c = canvas(w, h), x = c.getContext("2d");
  for (let f = 0; f < n; f++) {
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#0f172a"); g.addColorStop(1, "#4c1d95");
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    // rotating colour wheel
    for (let k = 0; k < 6; k++) {
      x.fillStyle = `hsl(${k * 60 + f * 45},90%,60%)`;
      x.beginPath(); x.moveTo(30, 9);
      x.arc(30, 9, 7, (k * Math.PI) / 3 + f * 0.6, ((k + 1) * Math.PI) / 3 + f * 0.6); x.fill();
    }
    // bouncing ball
    const t = f / n;
    const bx = 4 + t * 26, by = h - 6 - Math.abs(Math.sin(t * Math.PI * 2)) * 18;
    x.fillStyle = "#22d3ee"; x.beginPath(); x.arc(bx, by, 4, 0, 7); x.fill();
    x.fillStyle = "#34d399"; x.fillRect(0, h - 2, w, 2);
    frames.push(rgbOf(x, w, h));
  }
  return { kind: "clip", w, h, n, frames, name: "ejemplo (pelota + rueda de color)" };
}
function sampleVoice() {
  // synthetic voice: glottal pulse train through vowel formant resonators ("a-e-i-o-u")
  const { fs, dur } = VOICE;
  const N = Math.round(fs * dur);
  const F = { a: [730, 1090, 2440], e: [530, 1840, 2480], i: [270, 2290, 3010], o: [570, 840, 2410], u: [300, 870, 2240] };
  const seq = ["a", "e", "i", "o", "u"];
  const y = new Float32Array(N);
  const st = [[0, 0], [0, 0], [0, 0]];
  let ph = 0;
  for (let i = 0; i < N; i++) {
    const t = i / fs;
    const seg = Math.min(seq.length - 1, Math.floor((t / dur) * seq.length));
    const u = (t / dur) * seq.length - seg;
    const env = Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 0.6;
    const f0 = 125 + 25 * Math.sin(2 * Math.PI * 0.8 * t) + 4 * Math.sin(2 * Math.PI * 5.5 * t);
    ph += f0 / fs;
    let src = 0;
    if (ph >= 1) { ph -= 1; src = 1; }
    src += (Math.random() - 0.5) * 0.02;
    let acc = 0;
    F[seq[seg]].forEach((fc, k) => {
      const bw = 80 + 40 * k, r = Math.exp((-Math.PI * bw) / fs), th = (2 * Math.PI * fc) / fs;
      const a1 = 2 * r * Math.cos(th), a2 = -r * r;
      const v = src * (1 - r) + a1 * st[k][0] + a2 * st[k][1];
      st[k][1] = st[k][0]; st[k][0] = v;
      acc += v / (k + 1);
    });
    y[i] = acc * env;
  }
  return voiceFromFloat(y, "ejemplo (vocales sintéticas a-e-i-o-u)");
}
function voiceFromFloat(x, name) {
  let pk = 1e-9;
  for (const v of x) pk = Math.max(pk, Math.abs(v));
  const pcm = new Float32Array(x.length);
  const mu = new Uint8Array(x.length);
  for (let i = 0; i < x.length; i++) { pcm[i] = (x[i] / pk) * 0.9; mu[i] = mulawEnc(pcm[i]); }
  return { kind: "voice", fs: VOICE.fs, pcm, mu, name };
}

// ------------------------------------------------------------------ manager
export class Media {
  constructor(eng, onUpdate) {
    this.eng = eng;
    this.onUpdate = onUpdate;
    this.items = { image: sampleImage(), clip: sampleClip(), voice: sampleVoice() };
    this.busy = "";
  }
  bytes(kind) {
    const m = this.items[kind];
    if (kind === "image") return m.rgb;
    if (kind === "clip") { const n = m.frames.length, sz = m.w * m.h * 3, out = new Uint8Array(n * sz); m.frames.forEach((f, i) => out.set(f, i * sz)); return out; }
    return m.mu;
  }
  sync(src) {
    const kind = KIND[src];
    if (kind) this.eng.setBytes(this.bytes(kind));
  }
  info(kind) {
    const m = this.items[kind];
    const b = this.bytes(kind).length;
    const fmt = kind === "image" ? `${m.w}×${m.h} RGB 24 bit` : kind === "clip" ? `${m.n} fotogramas ${m.w}×${m.h} RGB @ ${CLIP.fps} fps` : `${(m.mu.length / m.fs).toFixed(1)} s · 8 kHz · 8 bit ley µ`;
    return { fmt, bytes: b, bits: b * 8, name: m.name };
  }
  set(kind, item, src) { this.items[kind] = item; this.sync(src); this.onUpdate(); }
  reset(kind, src) { this.set(kind, kind === "image" ? sampleImage() : kind === "clip" ? sampleClip() : sampleVoice(), src); }

  // ---------------- loaders
  async fromFile(kind, file, src) {
    this.busy = "procesando…"; this.onUpdate();
    try {
      if (kind === "image") {
        const bmp = await createImageBitmap(file);
        const c = canvas(IMG.w, IMG.h), x = c.getContext("2d");
        drawCover(x, bmp, bmp.width, bmp.height, IMG.w, IMG.h);
        this.set(kind, { kind, w: IMG.w, h: IMG.h, rgb: rgbOf(x, IMG.w, IMG.h), name: file.name }, src);
      } else if (kind === "clip") {
        const v = document.createElement("video");
        v.muted = true; v.playsInline = true; v.src = URL.createObjectURL(file);
        await new Promise((r, e) => { v.onloadeddata = r; v.onerror = e; });
        const span = Math.min(v.duration || 2, 4);
        const c = canvas(CLIP.w, CLIP.h), x = c.getContext("2d");
        const frames = [];
        for (let i = 0; i < CLIP.n; i++) {
          v.currentTime = (span * i) / CLIP.n;
          await new Promise((r) => (v.onseeked = r));
          drawCover(x, v, v.videoWidth, v.videoHeight, CLIP.w, CLIP.h);
          frames.push(rgbOf(x, CLIP.w, CLIP.h));
        }
        URL.revokeObjectURL(v.src);
        this.set(kind, { kind, w: CLIP.w, h: CLIP.h, n: CLIP.n, frames, name: file.name }, src);
      } else {
        const buf = await file.arrayBuffer();
        this.set(kind, await this.decodeVoice(buf, file.name), src);
      }
    } catch (e) { this.err(e); }
    this.busy = ""; this.onUpdate();
  }
  async decodeVoice(arrayBuf, name) {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const ab = await ac.decodeAudioData(arrayBuf);
    ac.close();
    const dur = Math.min(ab.duration, VOICE.dur);
    const off = new OfflineAudioContext(1, Math.max(1, Math.round(dur * VOICE.fs)), VOICE.fs);
    const s = off.createBufferSource(); s.buffer = ab; s.connect(off.destination); s.start();
    const r = await off.startRendering();
    return voiceFromFloat(r.getChannelData(0), name);
  }
  async fromCamera(kind, src) {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 } });
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play();
      const W = kind === "image" ? IMG.w : CLIP.w, H = kind === "image" ? IMG.h : CLIP.h;
      const c = canvas(W, H), x = c.getContext("2d");
      if (kind === "image") {
        for (let k = 3; k > 0; k--) { this.busy = `foto en ${k}…`; this.onUpdate(); await sleep(700); }
        drawCover(x, v, v.videoWidth, v.videoHeight, W, H);
        this.set(kind, { kind, w: W, h: H, rgb: rgbOf(x, W, H), name: "cámara" }, src);
      } else {
        const frames = [];
        for (let i = 0; i < CLIP.n; i++) {
          this.busy = `grabando ${i + 1}/${CLIP.n}`; this.onUpdate();
          drawCover(x, v, v.videoWidth, v.videoHeight, W, H);
          frames.push(rgbOf(x, W, H));
          await sleep(1000 / CLIP.fps);
        }
        this.set(kind, { kind, w: W, h: H, n: CLIP.n, frames, name: "cámara" }, src);
      }
    } catch (e) { this.err(e); }
    if (stream) stream.getTracks().forEach((t) => t.stop());
    this.busy = ""; this.onUpdate();
  }
  async recordVoice(src) {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      const done = new Promise((r) => (rec.onstop = r));
      rec.start();
      const t0 = performance.now();
      while (performance.now() - t0 < VOICE.dur * 1000) {
        this.busy = `🔴 grabando ${((VOICE.dur * 1000 - (performance.now() - t0)) / 1000).toFixed(1)} s`; this.onUpdate();
        await sleep(100);
      }
      rec.stop(); await done;
      const blob = new Blob(chunks, { type: rec.mimeType });
      this.set("voice", await this.decodeVoice(await blob.arrayBuffer(), "micrófono"), src);
    } catch (e) { this.err(e); }
    if (stream) stream.getTracks().forEach((t) => t.stop());
    this.busy = ""; this.onUpdate();
  }
  err(e) { console.warn(e); this.busy = ""; window.shannon?.toast?.("No se pudo cargar: " + (e.message || e)); }
}

// ------------------------------------------------------------------ rendering
function blitRGB(ctx, rgb, w, h, off = 0) {
  const id = new ImageData(w, h);
  for (let i = 0, j = off; i < w * h; i++) {
    id.data[4 * i] = rgb[j++] ?? 0; id.data[4 * i + 1] = rgb[j++] ?? 0; id.data[4 * i + 2] = rgb[j++] ?? 0; id.data[4 * i + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
}
function fit(cv, w, h, pad = 18) {
  const s = Math.min((cv.w - 12) / w, (cv.h - pad - 6) / h);
  return { s, x: (cv.w - w * s) / 2, y: pad + (cv.h - pad - h * s) / 2 };
}
function label(cv, txt, color = C.txt) {
  const c = cv.ctx; c.font = "10px Inter, system-ui, sans-serif"; c.fillStyle = color; c.textAlign = "left"; c.fillText(txt, 6, 12);
}
const tmp = {};
function off(w, h) { const k = w + "x" + h; return (tmp[k] ||= canvas(w, h)); }

/** draw image (or clip frame) bytes scaled with crisp pixels. err: optional byte-error highlight */
function drawPixels(cv, rgb, w, h, frameOff, box) {
  const o = off(w, h), x = o.getContext("2d");
  blitRGB(x, rgb, w, h, frameOff);
  const c = cv.ctx;
  c.imageSmoothingEnabled = false;
  c.drawImage(o, box.x, box.y, w * box.s, h * box.s);
  c.strokeStyle = C.axis; c.strokeRect(box.x - 0.5, box.y - 0.5, w * box.s + 1, h * box.s + 1);
}

export function psnr(a, b) {
  let se = 0; const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { const d = a[i] - (b[i] ?? 0); se += d * d; }
  const mse = se / Math.max(1, n);
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
}

export function drawMedia(cv, kind, item, bytes, opt = {}) {
  cv.clear();
  const t = opt.t ?? performance.now() / 1000;
  if (kind === "image") {
    const box = fit(cv, item.w, item.h);
    drawPixels(cv, bytes, item.w, item.h, 0, box);
  } else if (kind === "clip") {
    const f = Math.floor(t * CLIP.fps) % item.n;
    const sz = item.w * item.h * 3;
    const box = fit(cv, item.w, item.h, 26);
    drawPixels(cv, bytes, item.w, item.h, f * sz, box);
    // film strip
    const c = cv.ctx, sw = Math.min(14, (cv.w - 20) / item.n);
    for (let i = 0; i < item.n; i++) { c.fillStyle = i === f ? (opt.color || C.tx) : C.grid; c.fillRect(cv.w / 2 - (item.n * sw) / 2 + i * sw + 1, 16, sw - 2, 4); }
  } else {
    // voice: waveform of the decoded µ-law samples
    const c = cv.ctx;
    const n = bytes.length;
    const y0 = 18, H = cv.h - y0 - 6, mid = y0 + H / 2;
    c.strokeStyle = C.grid; c.beginPath(); c.moveTo(4, mid); c.lineTo(cv.w - 4, mid); c.stroke();
    c.strokeStyle = opt.color || C.tx; c.lineWidth = 1; c.beginPath();
    const W = cv.w - 8;
    for (let px = 0; px < W; px++) {
      let mn = 1, mx = -1;
      const a = Math.floor((px * n) / W), b = Math.max(a + 1, Math.floor(((px + 1) * n) / W));
      for (let i = a; i < b; i++) { const v = mulawDec(bytes[i] ?? 0xff); if (v < mn) mn = v; if (v > mx) mx = v; }
      c.moveTo(4 + px + 0.5, mid - mx * H * 0.5); c.lineTo(4 + px + 0.5, mid - mn * H * 0.5);
    }
    c.stroke();
    if (opt.playPos != null) { const x = 4 + opt.playPos * W; c.strokeStyle = C.warn; c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y0 + H); c.stroke(); }
  }
  if (opt.title) label(cv, opt.title, opt.titleColor);
}

export function playVoice(ac, mu, fs = VOICE.fs) {
  const buf = ac.createBuffer(1, mu.length, fs);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < mu.length; i++) ch[i] = mulawDec(mu[i]) * 0.9;
  const s = ac.createBufferSource(); s.buffer = buf; s.connect(ac.destination); s.start();
  return { src: s, t0: ac.currentTime, dur: mu.length / fs };
}
