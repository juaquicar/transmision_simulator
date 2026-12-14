// ShannonLab — application: wiring engine, controls, diagram and plots.
// Copyright (C) 2026 Juan Manuel Quijada — SPDX-License-Identifier: MIT OR Apache-2.0
import "./fit.js";
import { Engine } from "./engine.js";
import { Controls, TX_DEFS, CH_DEFS, RX_DEFS, MOD_NAMES, AN_NAMES, FEC_NAMES } from "./controls.js";
import { Chain, PROBES_DIG, PROBES_ANA } from "./chain.js";
import { PRESETS } from "./presets.js";
import * as P from "./plots.js";
import { si, db, fx, sciHtml } from "./format.js";
import { Media, KIND, drawMedia, psnr, playVoice, mulawDec, CLIP } from "./media.js";

const $ = (id) => document.getElementById(id);
const eng = await Engine.load("shannonlab.wasm");
const DEFAULTS = eng.snapshot();
const DEFAULT_TEXT = "Hola mundo! ShannonLab: C = B·log2(1+S/N). La información es la resolución de la incertidumbre. 0123456789";
let text = DEFAULT_TEXT;
const g = (n) => eng.get(n);
const mode = () => (g("MODE") > 0 ? 1 : 0);

// ------------------------------------------------------------------ state
const st = {
  simple: (() => { try { return localStorage.getItem("shannonlab.ui") !== "adv"; } catch (e) { return true; } })(),
  running: true,
  speed: 1,
  sig: "",
  berPts: new Map(),
  last: { err: 0, bits: 0, perr: 0, pbits: 0 },
  sweep: null,
  sweepPts: [],
  anaPts: [],
  audio: null,
  audioOn: false,
  audioSrc: "rx",
  nextT: 0,
  frames: 0,
};
window.__mode = 0;

// ------------------------------------------------------------------ UI build
const onChange = (p, live) => {
  if (p === "TEXT") text = $("txText").value || " ";
  if (p === "SRC") syncPayload();
  refreshAll();
  if (!st.running && !live) stepOnce();
};
const txC = new Controls($("txControls"), TX_DEFS, eng, onChange);
const chC = new Controls($("chControls"), CH_DEFS, eng, onChange);
const rxC = new Controls($("rxControls"), RX_DEFS, eng, onChange);

const cv = {
  txConst: new P.Cv($("cvTxConst")),
  source: new P.Cv($("cvSource")),
  txBB: new P.Cv($("cvTxBB")),
  scope: new P.Cv($("cvScope")),
  spec: new P.Cv($("cvSpec")),
  probe: new P.Cv($("cvProbe")),
  rxConst: new P.Cv($("cvRxConst")),
  eye: new P.Cv($("cvEye")),
  out: new P.Cv($("cvOut")),
  ber: new P.Cv($("cvBer")),
  plane: new P.Cv($("cvPlane")),
  link: new P.Cv($("cvLink")),
};
const rxHeat = new P.RxConst(cv.rxConst);
const eyeR = new P.Eye(cv.eye);
const chain = new Chain($("chainSvg"), (id) => { eng.set("PROBE", id); eng.apply(); refreshAll(); if (!st.running) stepOnce(); });

// multimedia sources (image / clip / voice note)
const media = new Media(eng, () => { renderSlot(true); if (!st.running) stepOnce(); });
function syncPayload() {
  const src = g("SRC");
  if (src >= 3) media.sync(src);
  else if (src === 0) eng.setText(text);
}
function renderSlot(force) {
  const box = $("mediaSlot");
  if (!box) return;
  const src = g("SRC"), kind = KIND[src];
  if (!kind) return;
  const inf = media.info(kind);
  const key = kind + inf.name + media.busy;
  if (!force && box.__k === key) return;
  box.__k = key;
  const live = kind === "voice" ? "🎙 Grabar 2,5 s" : kind === "image" ? "📷 Foto" : "📷 Grabar clip";
  const accept = kind === "image" ? "image/*" : kind === "clip" ? "video/*" : "audio/*";
  box.innerHTML = `<div class="media-row"><button class="btn" data-a="file">📁 Archivo</button><button class="btn" data-a="live">${live}</button><button class="btn" data-a="sample">↺ Ejemplo</button>${kind === "voice" ? '<button class="btn" data-a="play">🔊 Escuchar</button>' : ""}<input type="file" accept="${accept}" hidden></div>
    <div class="media-info">${media.busy ? `<b class="busy">${media.busy}</b>` : esc(inf.name)} · ${inf.fmt} · <b>${si(inf.bits, "bit")}</b> sin comprimir</div>`;
  const inp = box.querySelector("input");
  inp.onchange = () => { if (inp.files[0]) media.fromFile(kind, inp.files[0], src); };
  box.querySelectorAll("button").forEach((b) => (b.onclick = () => {
    const a = b.dataset.a;
    if (a === "file") inp.click();
    else if (a === "live") (kind === "voice" ? media.recordVoice(src) : media.fromCamera(kind, src));
    else if (a === "sample") media.reset(kind, src);
    else if (a === "play") { ensureAudio(); playVoice(st.audio, media.items.voice.mu); }
  }));
}

// presets
const presetSel = $("preset");
{
  const groups = new Map();
  PRESETS.forEach((pr, i) => {
    const o = document.createElement("option"); o.value = i; o.textContent = pr.name;
    if (!pr.p) { presetSel.appendChild(o); return; }
    const gname = pr.grp || "🎓 Didácticos (teoría)";
    if (!groups.has(gname)) { const og = document.createElement("optgroup"); og.label = gname; groups.set(gname, og); }
    groups.get(gname).appendChild(o);
  });
  for (const og of groups.values()) presetSel.appendChild(og);
}
presetSel.onchange = () => { applyPreset(PRESETS[+presetSel.value]); };
function applyPreset(pr, keepText) {
  if (!pr || !pr.p) return;
  const params = eng.params;
  for (let i = 0; i < 64; i++) params[i] = DEFAULTS[i];
  for (const k in pr.p) eng.set(k, pr.p[k]);
  eng.apply();
  if (!keepText) { text = DEFAULT_TEXT; txC.setText(text); eng.setText(text); }
  if (g("SRC") >= 3) media.sync(g("SRC"));
  rxHeat.reset();
  toast(pr.name);
  refreshAll();
}

// basic / advanced interface
function setUi(simple) {
  st.simple = simple;
  try { localStorage.setItem("shannonlab.ui", simple ? "simple" : "adv"); } catch (e) {}
  if (simple && g("LINK_MODE") === 1) { eng.set("LINK_MODE", 0); eng.apply(); }
  refreshAll();
}
document.querySelectorAll("#uiSwitch button").forEach((b) => (b.onclick = () => setUi(b.dataset.ui === "simple")));

// mode switch
document.querySelectorAll("#modeSwitch button").forEach((b) => (b.onclick = () => setMode(+b.dataset.mode)));
function setMode(m) {
  eng.set("MODE", m);
  if (m === 1 && g("PROBE") < 5 && g("PROBE") !== 0 && g("PROBE") !== 4) eng.set("PROBE", 7);
  if (m === 1 && ![0, 4, 5, 6, 7].includes(g("PROBE"))) eng.set("PROBE", 7);
  if (m === 0 && g("PROBE") === 7) eng.set("PROBE", 5);
  if (m === 1 && Math.abs(g("CFO")) > 2000) eng.set("CFO", 0);
  eng.apply();
  rxHeat.reset();
  refreshAll();
}

// header buttons
$("btnRun").onclick = () => setRunning(!st.running);
function setRunning(r) {
  st.running = r;
  $("btnRun").textContent = r ? "❚❚ Pausa" : "▶ Ejecutar";
}
$("btnStep").onclick = () => { setRunning(false); stepOnce(); };
$("btnReset").onclick = () => { eng.resetStats(); st.berPts.clear(); st.sweepPts = []; st.anaPts = []; rxHeat.reset(); toast("Estadísticas reiniciadas"); };
// speed: 0..60 → slow motion ×0.01…×1 (logarithmic), 60..100 → ×1…×8 bursts per frame
function speedOf(v) { return v <= 60 ? Math.pow(10, -2 + (2 * v) / 60) : Math.round(1 + ((v - 60) / 40) * 7); }
$("speed").oninput = (e) => {
  st.speed = speedOf(+e.target.value);
  st.acc = 1;
  $("speedVal").textContent = st.speed >= 1 ? `×${st.speed}` : st.speed >= 0.1 ? `×${st.speed.toFixed(2)}` : `×${st.speed.toFixed(3)}`;
};
$("btnHelp").onclick = () => $("help").classList.remove("hidden");
$("helpClose").onclick = () => $("help").classList.add("hidden");
$("help").onclick = (e) => { if (e.target.id === "help") $("help").classList.add("hidden"); };
$("btnSweep").onclick = () => (st.sweep ? stopSweep() : startSweep());
$("btnShare").onclick = () => {
  const diff = {};
  const p = eng.params;
  for (const k in DEFAULTS) if (p[k] !== DEFAULTS[k] && +k !== 55) diff[k] = p[k];
  const h = "#" + encodeURIComponent(JSON.stringify({ p: diff, t: text !== DEFAULT_TEXT ? text : undefined }));
  history.replaceState(null, "", h);
  navigator.clipboard?.writeText(location.href);
  toast("Enlace con la configuración copiado al portapapeles");
};
document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT" && e.target.type === "text") return;
  if (e.code === "Space") { e.preventDefault(); setRunning(!st.running); }
  if (e.key === "s") { setRunning(false); stepOnce(); }
  if (e.key === "r") $("btnReset").click();
  if (e.key === "d") setMode(0);
  if (e.key === "a") setMode(1);
  if (e.key === "b") setUi(!st.simple);
  if (e.key === "Escape") $("help").classList.add("hidden");
});

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.tm);
  toast.tm = setTimeout(() => t.classList.remove("show"), 1800);
}

// URL hash restore
try {
  if (location.hash.length > 3) {
    const o = JSON.parse(decodeURIComponent(location.hash.slice(1)));
    for (const k in o.p || {}) eng.params[+k] = o.p[k];
    if (o.t) { text = o.t; txC.setText(text); eng.setText(text); }
    eng.apply();
    if (g("SRC") >= 3) media.sync(g("SRC"));
  }
} catch (e) { console.warn(e); }

// ------------------------------------------------------------------ refresh UI
function refreshAll() {
  const m = mode();
  window.__mode = m;
  document.querySelectorAll("#modeSwitch button").forEach((b) => b.classList.toggle("on", +b.dataset.mode === m));
  const simple = st.simple;
  document.body.classList.toggle("simple", simple);
  document.body.classList.toggle("ana", m === 1);
  document.body.classList.toggle("media", m === 0 && g("SRC") >= 3);
  document.querySelectorAll("#uiSwitch button").forEach((b) => b.classList.toggle("on", (b.dataset.ui === "simple") === simple));
  txC.refresh(m, simple);
  chC.refresh(m, simple);
  rxC.refresh(m, simple);
  renderSlot();
  const pr = g("PROBE");
  $("probeName").textContent = (m ? PROBES_ANA : PROBES_DIG)[pr] || "—";
  // signature for BER point store
  const p = eng.params;
  const ex = new Set([17, 18, 19, 20, 21, 12, 55, 16, 60]);
  const sig = Array.from(p).filter((_, i) => !ex.has(i)).join(",") + text;
  if (sig !== st.sig) { st.sig = sig; st.berPts.clear(); st.sweepPts = []; st.anaPts = []; rxHeat.reset(); }
}

// ------------------------------------------------------------------ simulation step
function stepOnce() {
  eng.step(1);
  collect();
  render();
}

function collect() {
  const m = eng;
  if (mode() === 0) {
    const err = m.m("ERR"), bits = m.m("BITS"), perr = m.m("POST_ERR"), pbits = m.m("POST_BITS");
    if (bits < st.last.bits) st.last = { err: 0, bits: 0, perr: 0, pbits: 0 };
    const x = Math.round(m.m("EBN0") * 2) / 2;
    if (!st.sweep && isFinite(x)) {
      let pt = st.berPts.get(x);
      if (!pt) { pt = { x, raw: { e: 0, n: 0 }, post: { e: 0, n: 0 } }; st.berPts.set(x, pt); }
      pt.raw.e += err - st.last.err; pt.raw.n += bits - st.last.bits;
      if (g("FEC") > 0 || g("SRC") === 0 || g("SRC") >= 3) { pt.post.e += perr - st.last.perr; pt.post.n += pbits - st.last.pbits; }
    }
    st.last = { err, bits, perr, pbits };
  } else if (!st.sweep) {
    const x = Math.round(m.m("AN_GAMMA"));
    const y = m.m("AN_SNR_OUT");
    if (m.m("FRAMES") > 3 && isFinite(y)) {
      const old = st.anaPts.find((p) => p.x === x);
      if (old) old.y = y; else st.anaPts.push({ x, y });
    }
  }
}

// ------------------------------------------------------------------ BER sweep
function startSweep() {
  const m = mode();
  st.sweep = { m, saved: { EBN0: g("EBN0"), LINK_MODE: g("LINK_MODE") }, x: m ? -2 : -2, frames: 0 };
  st.sweepPts = [];
  if (m) st.anaPts = [];
  $("btnSweep").classList.add("busy");
  eng.set("LINK_MODE", 0);
  eng.set("EBN0", st.sweep.x);
  eng.apply();
  refreshAll();
}
function stopSweep() {
  const s = st.sweep;
  if (!s) return;
  eng.set("EBN0", s.saved.EBN0);
  eng.set("LINK_MODE", s.saved.LINK_MODE);
  eng.apply();
  st.sweep = null;
  $("btnSweep").classList.remove("busy");
  $("btnSweep").textContent = "📉 Barrido BER";
  st.last = { err: 0, bits: 0, perr: 0, pbits: 0 };
  refreshAll();
}
function sweepTick() {
  const s = st.sweep;
  const t0 = performance.now();
  while (performance.now() - t0 < 28) {
    eng.step(1);
    s.frames++;
    let done = false, val = 0;
    if (s.m === 0) {
      const err = eng.m("ERR"), bits = eng.m("BITS");
      if ((err >= 300 && bits > 2e4) || bits >= 1.5e6 || s.frames >= 600) { done = true; val = err / bits; }
    } else if (s.frames >= 8) { done = true; val = eng.m("AN_SNR_OUT"); }
    if (done) {
      if (s.m === 0) {
        const x = s.x, pp = eng.m("POST_BITS") > 0 ? eng.m("POST_ERR") / eng.m("POST_BITS") : NaN;
        st.sweepPts.push({ x, ber: val });
        const pt = { x, raw: { e: eng.m("ERR"), n: eng.m("BITS") }, post: { e: eng.m("POST_ERR"), n: eng.m("POST_BITS") } };
        if (!(g("FEC") > 0 || g("SRC") === 0 || g("SRC") >= 3)) pt.post.n = 0;
        st.berPts.set(x, pt);
        s.x += 1;
        if (s.x > 26 || (val === 0 && (!isFinite(pp) || pp === 0))) { stopSweep(); toast("Barrido BER completado"); return; }
      } else {
        st.anaPts.push({ x: s.x, y: val });
        s.x += 2;
        if (s.x > 50) { stopSweep(); toast("Barrido SNR completado"); return; }
      }
      s.frames = 0;
      eng.set("EBN0", s.x);
      eng.apply();
      $("btnSweep").textContent = `⏹ ${s.m ? "γ" : "Eb/N0"} = ${s.x} dB`;
      break;
    }
  }
}

// ------------------------------------------------------------------ audio
function ensureAudio() {
  if (!st.audio) st.audio = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
  if (st.audio.state === "suspended") st.audio.resume();
  st.nextT = st.audio.currentTime + 0.05;
}
function scheduleAudio(samples) {
  const a = st.audio;
  const buf = a.createBuffer(1, samples.length, 48000);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < samples.length; i++) ch[i] = Math.max(-1, Math.min(1, samples[i] * 0.6));
  const src = a.createBufferSource();
  src.buffer = buf;
  src.connect(a.destination);
  if (st.nextT < a.currentTime) st.nextT = a.currentTime + 0.03;
  src.start(st.nextT);
  st.nextT += samples.length / 48000;
}
let pcmLoop = null;
function playPcm() {
  ensureAudio();
  const a = st.audio;
  const x = eng.out("PCM_AUDIO");
  const fs = g("PCM_FS");
  if (!x.length) return;
  const reps = Math.ceil((1.5 * fs) / x.length);
  const n = Math.floor((x.length * reps * 48000) / fs);
  const buf = a.createBuffer(1, n, 48000);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) { const t = (i * fs) / 48000; const k = Math.floor(t) % x.length; ch[i] = x[k] * 0.5; }
  if (pcmLoop) try { pcmLoop.stop(); } catch (e) {}
  pcmLoop = a.createBufferSource();
  pcmLoop.buffer = buf;
  pcmLoop.connect(a.destination);
  pcmLoop.start();
}

// ------------------------------------------------------------------ render
function setKpi(id, html) { const e = $(id); if (e.__h !== html) { e.innerHTML = html; e.__h = html; } }

function render() {
  const m = mode();
  const M = (n) => eng.m(n);
  const analog = m === 1;
  const modi = g("MOD");
  const fsk = !analog && modi >= 16;
  const k = M("K");

  // ---------- header KPIs
  if (!analog) {
    setKpi("txKpi", `Rb <b>${si(M("RB_NET"), "b/s")}</b> · Rs <b>${si(g("RS"), "Bd")}</b> · <b>${g("PTX").toFixed(1)}</b> dBm`);
    setKpi("chKpi", `E<sub>b</sub>/N<sub>0</sub> <b>${fx(M("EBN0"), 1)} dB</b> · B <b>${si(M("BW"), "Hz")}</b> · C <b>${si(M("CAP"), "b/s")}</b>`);
    setKpi("rxKpi", `BER <b>${sciHtml(M("BER"))}</b> · MER <b>${fsk ? "—" : fx(M("MER"), 1) + " dB"}</b>`);
  } else {
    setKpi("txKpi", `${AN_NAMES[g("AN_MOD")]} · fc <b>${si(g("FC"), "Hz")}</b> · <b>${g("PTX").toFixed(1)}</b> dBm`);
    setKpi("chKpi", `γ <b>${fx(M("AN_GAMMA"), 1)} dB</b> · B<sub>T</sub> <b>${si(M("AN_BT"), "Hz")}</b>`);
    setKpi("rxKpi", `SNR<sub>out</sub> <b>${fx(M("AN_SNR_OUT"), 1)} dB</b> (teo ${fx(M("AN_SNR_TH"), 1)})`);
  }

  // ---------- TX constellation
  const txc = eng.out("TX_CONST");
  if (analog) {
    P.drawTxConst(cv.txConst, { pts: [], bb: txc, analog: true, k: 1 });
    $("txConstInfo").textContent = "envolvente compleja";
  } else {
    const kind = fsk ? "fsk" : "lin";
    const labels = fsk ? Array.from({ length: txc.length / 2 }, (_, i) => { const lab = g("GRAY") ? i ^ (i >> 1) : i; return lab.toString(2).padStart(k, "0"); }) : null;
    P.drawTxConst(cv.txConst, { pts: txc, k, bb: eng.out("TX_BB"), kind, labels });
    $("txConstInfo").textContent = `${MOD_NAMES[modi]} · ${k} bit/símb${g("GRAY") ? " · Gray" : ""}`;
  }

  // ---------- source view
  if (analog) {
    $("srcTitle").textContent = "Mensaje m(t)";
    const mo = eng.out("MSG_ORIG");
    const iq = new Float32Array(mo.length * 2);
    for (let i = 0; i < mo.length; i++) iq[2 * i] = mo[i];
    P.drawIQ(cv.source, iq, { realOnly: true, colorI: P.C.tx, title: "21 ms" });
  } else if (g("SRC") === 0) {
    $("srcTitle").textContent = "Codificación de fuente";
    const bytes = new TextEncoder().encode(text);
    const cnt = new Map();
    for (const b of bytes) cnt.set(b, (cnt.get(b) || 0) + 1);
    const huff = g("SRC_CODE") > 0;
    const codes = new Map();
    if (huff) {
      const h = eng.out("HUFF");
      for (let i = 0; i < h.length;) { const b = h[i], l = h[i + 1]; codes.set(b, Array.from(h.slice(i + 2, i + 2 + l)).join("")); i += 2 + l; }
    }
    const items = [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([b, n]) => ({
      ch: b === 32 ? "␣" : b < 32 || b > 126 ? b.toString(16).padStart(2, "0") : String.fromCharCode(b),
      code: huff ? codes.get(b) || "" : b.toString(2).padStart(8, "0"),
      n,
    }));
    P.drawSourceText(cv.source, { items, entropy: M("ENTROPY"), avgLen: M("AVG_LEN"), huff });
  } else if (g("SRC") >= 3) {
    const kind = KIND[g("SRC")], inf = media.info(kind);
    $("srcTitle").textContent = `${kind === "image" ? "Imagen" : kind === "clip" ? "Clip" : "Nota de voz"} original · ${si(inf.bytes, "B")} = ${si(inf.bits, "bit")}`;
    drawMedia(cv.source, kind, media.items[kind], media.bytes(kind), { title: inf.fmt, color: P.C.tx });
  } else if (g("SRC") === 1) {
    $("srcTitle").textContent = "PRBS-15 (x¹⁵+x¹⁴+1)";
    P.drawBitGrid(cv.source, eng.out("MSG_REF").slice(0, 1024), null, "secuencia pseudoaleatoria");
  } else {
    $("srcTitle").textContent = `PCM: fs=${si(g("PCM_FS"), "Hz")}, ${g("PCM_BITS")} bits${g("PCM_MULAW") ? ", ley µ" : ""}`;
    const cont = eng.out("MSG_CONT");
    if (cont.length) P.drawPcm(cv.source, { cont, samples: eng.out("PCM_TX"), ov: 16, title: M("ALIAS") ? "⚠ fs < 2·fmax → ALIASING" : "muestreo + cuantificación" });
  }

  // ---------- TX baseband
  const bb = eng.out("TX_BB");
  P.drawIQ(cv.txBB, bb, { sps: analog ? 0 : M("SPS"), off: 0, colorI: P.C.ok, colorQ: P.C.acc });
  $("bbInfo").textContent = analog ? "s̃(t) = sI + j·sQ" : `PAPR ${fx(M("PAPR"), 1)} dB · ${M("SPS")} muestras/símb.`;

  // ---------- scope
  P.drawScope(cv.scope, { tx: eng.out("TX_WAVE"), rx: eng.out("RX_WAVE"), bits: analog ? null : eng.out("TX_BITS"), k, analog, sps: analog ? 0 : M("SPS"), reveal: st.running && st.speed < 1 && !st.sweep ? st.reveal ?? 1 : 1 });
  $("scopeInfo").textContent = analog ? "· ventana 6 ms · portadora a escala (fc real " + si(g("FC"), "Hz") + ")" : `· 16 símbolos · portadora a escala ×${M("IF_VIS")} ciclos/símbolo (fc real ${si(g("FC"), "Hz")})`;

  // ---------- spectrum
  const fs = M("FS");
  P.drawSpectrum(cv.spec, {
    psdTx: eng.out("PSD_TX"), psdRx: eng.out("PSD_RX"), n0: M("NOISE_PSD"), hf: eng.out("H_FREQ"), fs, fc: g("FC"),
    bw: analog ? M("AN_BT") : M("BW"), ptx: g("PTX"), prx: M("PRX"), snrB: M("SNR_B"),
  });
  $("specInfo").textContent = `· span ${si(fs, "Hz")} · RBW ${si(fs / 512, "Hz")} · PSD Welch`;

  // ---------- probe
  const pk = M("PROBE_KIND");
  P.drawProbe(cv.probe, { kind: pk === 3 ? 2 : pk, a: eng.out("PROBE_A"), b: eng.out("PROBE_B"), psd: eng.out("PROBE_PSD"), realOnly: analog && [0, 7].includes(g("PROBE")) });

  // ---------- RX constellation
  const rc = eng.out("RX_CONST");
  const decay = st.running ? 0.86 : 0;
  let range = 1.6;
  if (analog) { let r = 0; for (let i = 0; i < rc.length; i++) r = Math.max(r, Math.abs(rc[i])); range = Math.max(0.5, r * 1.15); }
  else if (fsk) range = 0.95;
  else { let r = 0; for (let i = 0; i < txc.length; i++) r = Math.max(r, Math.abs(txc[i])); range = r * 1.35; }
  const FSKC = 0.8;
  if (fsk) for (let i = 0; i < rc.length; i++) rc[i] -= FSKC;
  rxHeat.add(rc, decay, range);
  rxHeat.draw({ ideal: analog || fsk ? null : txc, pre: analog || fsk ? null : eng.out("RX_PRE"), analog, kind: fsk ? "fsk" : "lin", fskC: fsk ? FSKC : undefined, text: analog ? "trayectoria fasorial recibida (tras sinc.)" : fsk ? "espacio de decisión no coherente" : "● preámbulo   ▒ datos (persistencia)" });
  $("rxConstInfo").textContent = analog ? "" : fsk ? "" : `EVM ${fx(M("EVM"), 2)} % · MER ${fx(M("MER"), 1)} dB`;

  // ---------- eye / analog waveform
  if (analog) {
    $("eyeTitle").textContent = "m(t) vs m̂(t)";
    P.drawAnalogOut(cv.eye, { orig: eng.out("MSG_ORIG").slice(0, 600), out: eng.out("MSG_OUT").slice(0, 600) });
  } else {
    $("eyeTitle").textContent = fsk ? "Ojo de frecuencia instantánea" : "Diagrama de ojo (tras filtro adaptado)";
    const complexMod = !(modi <= 3);
    eyeR.draw(eng.out("EYE"), M("EYE_NPTS"), M("EYE_NTR"), fsk ? true : true, fsk);
    if (!complexMod && !fsk) {} // I and Q both shown
  }

  // ---------- output panel
  renderOutput(analog, fsk);

  // ---------- metrics
  renderMetrics(analog, fsk);
  renderTiles(analog);

  // ---------- BER / analog SNR chart
  if (!analog) {
    $("berTitle").innerHTML = `BER vs E<sub>b</sub>/N<sub>0</sub> — ${MOD_NAMES[modi]}${g("FEC") ? " + " + FEC_NAMES[g("FEC")] : ""}`;
    const th = eng.out("BER_TH");
    const raw = M("BER");
    P.drawBer(cv.ber, {
      th, fade: eng.out("BER_FADE"), x0: -4, dx: 0.5,
      pts: [...st.berPts.values()],
      cur: { x: M("EBN0"), ber: raw },
      curPost: g("FEC") > 0,
      shannon: M("SHANNON_EBN0"),
      sweep: st.sweepPts,
    });
  } else {
    $("berTitle").innerHTML = "SNR de salida vs γ = S<sub>R</sub>/(N<sub>0</sub>W)";
    const mu = g("AM_MU"), beta = g("FM_DEV") / 5000, kp = g("PM_KP");
    const pm = 0.5; // tone reference
    const thr = 10 * Math.log10(20 * (beta + 1));
    const curves = [
      { name: "AM env.", color: "#fbbf24", fn: (x) => x + 10 * Math.log10((mu * mu * pm) / (1 + mu * mu * pm)) },
      { name: "DSB/SSB", color: "#22d3ee", fn: (x) => x },
      { name: `FM β=${beta.toFixed(1)}`, color: "#f472b6", fn: (x) => (x > thr ? x + 10 * Math.log10(3 * beta * beta * pm) : x + 10 * Math.log10(3 * beta * beta * pm) - 2.2 * (thr - x)) },
      { name: `PM kp=${kp}`, color: "#a78bfa", fn: (x) => x + 10 * Math.log10(kp * kp * pm) },
    ];
    const am = g("AN_MOD");
    const active = am === 0 ? "AM env." : am <= 3 ? "DSB/SSB" : am === 4 ? curves[2].name : curves[3].name;
    P.drawAnalogSnr(cv.ber, { curves, active, cur: { x: M("AN_GAMMA"), y: M("AN_SNR_OUT") }, pts: st.anaPts });
  }
  P.drawPlane(cv.plane, { cur: analog ? null : { x: M("EBN0"), eta: M("ETA") } });

  // ---------- link budget
  const fspl = M("FSPL");
  const prx = M("PRX");
  const ptx = g("PTX");
  const B = analog ? M("AN_BT") : M("BW");
  const linkMode = g("LINK_MODE") > 0;
  const steps = linkMode
    ? [
        { name: "Ptx", v: ptx, kind: "tx" },
        { name: "PIRE", v: ptx + g("GTX"), kind: "tx", sub: `+${g("GTX")} dBi` },
        { name: "−FSPL", v: ptx + g("GTX") - fspl, kind: "loss", sub: `${fspl.toFixed(1)} dB` },
        { name: "Prx", v: prx, kind: "rx", sub: `+${g("GRX")} dBi` },
      ]
    : [
        { name: "Ptx", v: ptx, kind: "tx" },
        { name: "Prx req.", v: prx, kind: "rx", sub: "(Eb/N0 fijado)" },
      ];
  P.drawLink(cv.link, { steps, noise: M("N0") + 10 * Math.log10(B) });
  const lc = cv.link.ctx;
  let req = NaN;
  if (!analog) {
    const th = eng.out("BER_TH");
    for (let i = 0; i < th.length; i++) if (th[i] < 1e-6) { req = -4 + 0.5 * i; break; }
  }
  const marg = analog ? M("AN_GAMMA") - 10 : M("EBN0") - req;
  if (isFinite(marg)) {
    lc.save(); lc.font = "700 10px Inter"; lc.textAlign = "right";
    lc.fillStyle = marg >= 0 ? P.C.ok : P.C.err;
    lc.fillText(`${analog ? "Margen sobre γ=10 dB" : "Margen (BER 10⁻⁶)"}: ${marg >= 0 ? "+" : ""}${marg.toFixed(1)} dB`, cv.link.w - 10, 20);
    lc.restore();
  }
  chain.render(g, m, g("PROBE"), st.running);
}

function renderOutput(analog, fsk) {
  const card = document.querySelector(".card.out");
  const out = $("rxOut");
  if (analog) {
    card.classList.add("plot");
    $("outTitle").textContent = "Audio recibido (bloque de 85 ms a 48 kHz)";
    const html = `<div class="audio-btns"><button class="btn ${st.audioOn && st.audioSrc === "rx" ? "primary" : ""}" data-a="rx">🔊 Demodulada</button><button class="btn ${st.audioOn && st.audioSrc === "orig" ? "primary" : ""}" data-a="orig">🔊 Original</button><button class="btn" data-a="off">🔇</button></div>`;
    if (out.__h !== html) {
      out.innerHTML = html; out.__h = html;
      out.querySelectorAll("button").forEach((b) => (b.onclick = () => {
        const a = b.dataset.a;
        if (a === "off") { st.audioOn = false; }
        else { st.audioOn = true; st.audioSrc = a; ensureAudio(); }
        out.__h = null;
      }));
    }
    const au = eng.out(st.audioSrc === "orig" ? "AUDIO_ORIG" : "AUDIO");
    const iq = new Float32Array(au.length * 2);
    for (let i = 0; i < au.length; i++) iq[2 * i] = au[i];
    P.drawIQ(cv.out, iq, { realOnly: true, colorI: st.audioSrc === "orig" ? P.C.tx : P.C.rx });
    return;
  }
  const src = g("SRC");
  if (src === 0) {
    card.classList.remove("plot");
    $("outTitle").textContent = `Destino: texto decodificado · ${eng.m("CHAR_ERR")} caracteres erróneos`;
    const rx = eng.out("RX_TEXT");
    const tx = new TextEncoder().encode(text);
    const rxb = Uint8Array.from(rx);
    let html = "";
    // character-by-character comparison on decoded UTF-8 when sizes match, bytes otherwise
    const dec = new TextDecoder("utf-8", { fatal: false });
    const txs = [...text];
    const rxs = [...dec.decode(rxb)];
    for (let i = 0; i < Math.max(txs.length, rxs.length) && i < 400; i++) {
      const a = txs[i], b = rxs[i];
      const ch = b === undefined ? "∅" : b.replace(/[\x00-\x1f]/g, "·");
      html += a === b ? esc(ch) : `<span class="e">${esc(ch)}</span>`;
    }
    const ok = eng.m("CHAR_ERR") === 0;
    html = `<span class="${ok ? "ok" : "bad"}">${ok ? "✔" : "✘"}</span> ` + html;
    if (out.__h !== html) { out.innerHTML = html; out.__h = html; }
  } else if (src >= 3) {
    card.classList.add("plot");
    const kind = KIND[src], ref = media.bytes(kind);
    const rx = Uint8Array.from(eng.out("RX_TEXT"));
    const be = eng.m("CHAR_ERR");
    let q;
    if (kind === "voice") {
      let se = 0, sx = 0;
      for (let i = 0; i < ref.length; i++) { const a = mulawDec(ref[i]), b = mulawDec(rx[i] ?? 0xff); se += (a - b) ** 2; sx += a * a; }
      q = se === 0 ? "SNR ∞" : `SNR ${fx(10 * Math.log10(sx / se), 1)} dB`;
    } else { const v = psnr(ref, rx); q = isFinite(v) ? `PSNR ${fx(v, 1)} dB` : "PSNR ∞ (idéntica)"; }
    $("outTitle").textContent = `Destino: ${kind === "image" ? "imagen" : kind === "clip" ? "clip" : "nota de voz"} recibida · ${si(be, "", 3)} bytes erróneos · ${q}`;
    const html = kind === "voice" ? `<div class="audio-btns"><button class="btn" data-a="rx">🔊 Recibida</button><button class="btn" data-a="tx">🔊 Original</button></div>` : "";
    if (out.__h !== html) {
      out.innerHTML = html; out.__h = html;
      out.querySelectorAll("button").forEach((b) => (b.onclick = () => {
        ensureAudio();
        const mu = b.dataset.a === "tx" ? media.items.voice.mu : Uint8Array.from(eng.out("RX_TEXT")).slice(0, media.items.voice.mu.length);
        st.voicePlay = playVoice(st.audio, mu);
      }));
    }
    let playPos = null;
    if (st.voicePlay && st.audio) { const u = (st.audio.currentTime - st.voicePlay.t0) / st.voicePlay.dur; if (u >= 0 && u <= 1) playPos = u; }
    drawMedia(cv.out, kind, media.items[kind], rx, { color: P.C.rx, title: be === 0 ? "✔ recibida sin errores" : "píxeles / muestras dañados por el canal", titleColor: be === 0 ? P.C.ok : P.C.warn, playPos });
  } else if (src === 1) {
    card.classList.add("plot");
    $("outTitle").textContent = "Destino: PRBS-15 decodificada (mapa de errores)";
    if (out.__h !== "") { out.innerHTML = ""; out.__h = ""; }
    P.drawBitGrid(cv.out, eng.out("ERRMAP").slice(0, 2048), eng.out("MSG_REF").slice(0, 2048), "bits de mensaje tras decodificación");
  } else {
    card.classList.add("plot");
    $("outTitle").textContent = `Destino: PCM reconstruido (interpolación sinc) · SNR ${fx(eng.m("PCM_SNR"), 1)} dB`;
    const html = `<div class="audio-btns"><button class="btn" data-a="pcm">🔊 Escuchar PCM</button></div>`;
    if (out.__h !== html) { out.innerHTML = html; out.__h = html; out.querySelector("button").onclick = () => playPcm(); }
    P.drawPcm(cv.out, { cont: eng.out("MSG_CONT"), samples: eng.out("PCM_RX"), rec: eng.out("PCM_REC"), ov: 16, color: P.C.rx, title: "— original   — reconstruida   ● muestras recibidas" });
  }
}
function esc(s) { return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }

function met(k, v, cls = "") { return `<div class="met ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`; }
function renderMetrics(analog, fsk) {
  const M = (n) => eng.m(n);
  let h = "";
  if (!analog) {
    const ber = M("BER"), post = M("BER_POST");
    const bcls = ber === 0 ? "good" : ber < 1e-3 ? "warn" : "bad";
    const pcls = post === 0 ? "good" : post < 1e-4 ? "warn" : "bad";
    const cm = g("RX_CARRIER");
    const lock = M("SYNC_LOCK") > 0;
    const syncTxt = fsk ? "NO COHER." : cm === 0 ? "IDEAL" : cm === 1 ? "LIBRE" : cm === 3 ? "PILOTOS" : lock ? "LOCK" : "UNLOCK";
    const syncCls = fsk || cm === 0 ? "good" : cm === 1 ? "warn" : lock ? "good" : "bad";
    h += met("E<sub>b</sub>/N<sub>0</sub>", fx(M("EBN0"), 1) + "<small> dB</small>");
    h += met("E<sub>s</sub>/N<sub>0</sub>", fx(M("ESN0"), 1) + "<small> dB</small>");
    h += met("SNR en B", fx(M("SNR_B"), 1) + "<small> dB</small>");
    h += met("MER medido", fsk ? "—" : fx(M("MER"), 1) + "<small> dB</small>", "hl");
    h += met("EVM rms", fsk ? "—" : fx(M("EVM"), 2) + "<small> %</small>");
    h += met("BER bruta", sciHtml(ber), bcls + " hl");
    { const pk = g("FEC") || g("SRC") === 0 || g("SRC") >= 3; h += met("BER tras decod.", pk ? sciHtml(post) : "—", pk ? pcls : ""); }
    h += met("BER teórica", sciHtml(M("BER_TH")));
    h += met("Errores / bits", `${si(M("ERR"), "", 3)}<small>/${si(M("BITS"), "", 3)}</small>`);
    h += met("SER", sciHtml(M("SER")));
    h += met("CFO estimado", fsk || g("RX_CARRIER") === 1 ? "—" : si(M("CFO_EST"), "Hz", 3));
    h += met("Portadora", syncTxt, syncCls);
    h += met("Temporiz. τ̂", fx(M("TIM_EST"), 3) + "<small> T</small>");
    h += met("σ<sub>φ</sub> PLL", isFinite(M("PLL_ERR")) ? fx(M("PLL_ERR"), 1) + "<small>°</small>" : "—");
    h += met("Desvanecim.", g("FADING") ? fx(M("FADE_DB"), 1) + "<small> dB</small>" : "—");
    h += met("C/N<sub>0</sub>", fx(M("CN0"), 1) + "<small> dBHz</small>");
  } else {
    const so = M("AN_SNR_OUT"), th = M("AN_SNR_TH"), gm = M("AN_GAMMA");
    h += met("γ = S/N₀W", fx(gm, 1) + "<small> dB</small>");
    h += met("SNR salida", fx(so, 1) + "<small> dB</small>", (so > 30 ? "good" : so > 15 ? "warn" : "bad") + " hl");
    h += met("SNR teórica", fx(th, 1) + "<small> dB</small>");
    h += met("Fig. de mérito", fx(so - gm, 1) + "<small> dB</small>");
    h += met("Ancho B<sub>T</sub>", si(M("AN_BT"), "Hz"));
    h += met("SNR en B<sub>T</sub>", fx(M("SNR_B"), 1) + "<small> dB</small>");
    h += met("P<sub>rx</sub>", fx(M("PRX"), 1) + "<small> dBm</small>");
    h += met("C/N<sub>0</sub>", fx(M("CN0"), 1) + "<small> dBHz</small>");
    h += met("PAPR Tx", fx(M("PAPR"), 1) + "<small> dB</small>");
    h += met("σ<sub>φ</sub> PLL", isFinite(M("PLL_ERR")) ? fx(M("PLL_ERR"), 1) + "<small>°</small>" : "—");
    h += met("CFO estimado", isFinite(M("CFO_EST")) ? si(M("CFO_EST"), "Hz", 3) : "—");
    h += met("Desvanecim.", g("FADING") ? fx(M("FADE_DB"), 1) + "<small> dB</small>" : "—");
  }
  const el = $("metrics");
  if (el.__h !== h) { el.innerHTML = h; el.__h = h; }
}

function tile(k, v, cls = "") { return `<div class="tile ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`; }
function renderTiles(analog) {
  const M = (n) => eng.m(n);
  let h = "";
  if (!analog) {
    const src = g("SRC");
    if (src >= 3) {
      const bits = M("MSG_BITS");
      h += tile("Entropía H(X)", fx(M("ENTROPY"), 3) + "<small> bit/byte</small>");
      h += tile("Compresión ideal", fx(8 / Math.max(0.01, M("ENTROPY")), 2) + "<small> : 1</small>", "sh");
      h += tile("Tiempo de envío", fx(bits / Math.max(1, M("RB_NET")), bits / M("RB_NET") < 1 ? 3 : 2) + "<small> s</small>");
    } else if (src === 0) {
      h += tile("Entropía H(X)", fx(M("ENTROPY"), 3) + "<small> bit/car</small>");
      h += tile("Longitud media L̄", fx(M("AVG_LEN"), 3) + "<small> bit/car</small>");
      h += tile("Eficiencia fuente", fx((100 * M("ENTROPY")) / M("AVG_LEN"), 1) + "<small> %</small>");
    } else if (src === 2) {
      h += tile("Tasa PCM fs·n", si(M("SRC_RATE"), "b/s"));
      h += tile("SQNR teórica", fx(M("PCM_SQNR_TH"), 1) + "<small> dB</small>");
      h += tile("SQNR medida", fx(M("PCM_SQNR"), 1) + "<small> dB</small>", M("ALIAS") ? "sh" : "");
    } else {
      h += tile("Fuente", "PRBS-15");
      h += tile("Periodo", "32767<small> bits</small>");
      h += tile("H(X)", "1<small> bit/bit</small>");
    }
    h += tile("Tasa código R<sub>c</sub>", fx(M("RC"), 3));
    h += tile("R<sub>b</sub> = R<sub>s</sub>·k·R<sub>c</sub>", si(M("RB_NET"), "b/s"));
    h += tile("Ancho de banda B", si(M("BW"), "Hz"));
    h += tile("η = R<sub>b</sub>/B", fx(M("ETA"), 2) + "<small> b/s/Hz</small>");
    h += tile("C = B·log₂(1+S/N)", si(M("CAP"), "b/s"), "sh");
    h += tile("R<sub>b</sub>/C", fx(100 * M("RB_OVER_C"), 1) + "<small> %</small>", M("RB_OVER_C") > 1 ? "sh" : "");
    h += tile("E<sub>b</sub>/N<sub>0</sub> mín (Shannon)", fx(M("SHANNON_EBN0"), 2) + "<small> dB</small>", "sh");
    h += tile("Distancia a Shannon", fx(M("SHANNON_MARGIN"), 1) + "<small> dB</small>");
    h += tile("Nyquist R<sub>s</sub>/2", si(g("RS") / 2, "Hz"));
  } else {
    const am = g("AN_MOD");
    const W = 5000;
    h += tile("Ancho mensaje W", si(W, "Hz"));
    h += tile("Ancho transmitido B<sub>T</sub>", si(M("AN_BT"), "Hz"));
    h += tile("Expansión B<sub>T</sub>/W", fx(M("AN_BT") / W, 2));
    if (am === 4) { h += tile("β = Δf/W", fx(g("FM_DEV") / W, 2)); h += tile("Carson 2(Δf+W)", si(2 * (g("FM_DEV") + W), "Hz")); h += tile("Umbral FM ≈", fx(10 * Math.log10(20 * (g("FM_DEV") / W + 1)), 1) + "<small> dB γ</small>", "sh"); }
    else if (am === 0) { const mu = g("AM_MU"); h += tile("Índice µ", fx(mu, 2), mu > 1 ? "sh" : ""); h += tile("Eficiencia η<sub>AM</sub>", fx((100 * mu * mu * 0.5) / (1 + mu * mu * 0.5), 1) + "<small> %</small>"); h += tile("Sobremodulación", mu > 1 ? "SÍ" : "no", mu > 1 ? "sh" : ""); }
    else if (am === 5) { h += tile("kp", fx(g("PM_KP"), 2) + "<small> rad</small>"); h += tile("Δφ pico", fx(g("PM_KP"), 2) + "<small> rad</small>"); h += tile("Ganancia kp²·Pm", fx(10 * Math.log10(g("PM_KP") ** 2 * 0.5), 1) + "<small> dB</small>"); }
    else { h += tile("Portadora", am === 1 ? "suprimida" : "suprimida"); h += tile("Banda", am === 1 ? "doble" : am === 2 ? "superior" : "inferior"); h += tile("Detección", "coherente"); }
    h += tile("SNR salida", fx(M("AN_SNR_OUT"), 1) + "<small> dB</small>", "sh");
    h += tile("C = B<sub>T</sub>·log₂(1+SNR)", si(M("CAP"), "b/s"), "sh");
    h += tile("PAPR", fx(M("PAPR"), 1) + "<small> dB</small>");
    h += tile("Portadora fc", si(g("FC"), "Hz"));
    h += tile("FSPL", fx(M("FSPL"), 1) + "<small> dB</small>");
  }
  const el = $("tiles");
  if (el.__h !== h) { el.innerHTML = h; el.__h = h; }
}

// ------------------------------------------------------------------ main loop
let lastStep = 0;
function loop(t) {
  if (st.sweep) {
    sweepTick();
    render();
  } else if (st.running) {
    const analog = mode() === 1;
    if (analog && st.audioOn && st.audio) {
      // pace the simulation with the audio clock
      let n = 0;
      while (st.nextT - st.audio.currentTime < 0.25 && n < 6) {
        eng.step(1);
        collect();
        scheduleAudio(eng.out(st.audioSrc === "orig" ? "AUDIO_ORIG" : "AUDIO"));
        n++;
      }
      render();
    } else if (st.speed < 1) {
      // slow motion: one burst every 1/speed display frames, scope beam sweeps meanwhile
      st.acc = (st.acc ?? 1) + st.speed;
      if (st.acc >= 1) {
        st.acc -= 1;
        eng.step(1);
        collect();
        st.revealT0 = t;
        st.revealDur = Math.max(200, (1000 / 60 / st.speed) * 0.9);
      }
      st.reveal = Math.min(1, (t - (st.revealT0 ?? 0)) / (st.revealDur || 1));
      render();
    } else {
      st.reveal = 1;
      eng.step(st.speed);
      collect();
      render();
    }
  } else if (t - lastStep > 250) {
    render();
    lastStep = t;
  }
  requestAnimationFrame(loop);
}
refreshAll();
stepOnce();
requestAnimationFrame(loop);

// expose for automation (video recording / debugging)
window.shannon = { media, setUi, eng, applyPreset, PRESETS, setMode, refreshAll, setRunning, startSweep, st, toast, rxHeat };
