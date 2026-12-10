// ShannonLab — interactive block diagram of the full TX → channel → RX chain.
// SPDX-License-Identifier: MIT OR Apache-2.0
import { MOD_NAMES, AN_NAMES, FEC_NAMES, PULSE_NAMES } from "./controls.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
};

export const PROBES_DIG = { 0: "Bits de fuente (tras cod. fuente)", 1: "Bits codificados (FEC + entrelazado)", 2: "Símbolos complejos (mapper)", 3: "Banda base conformada (filtro Tx)", 4: "Salida DAC + amplificador", 5: "Señal recibida (salida del canal)", 6: "Salida del filtro adaptado", 7: "Muestras de símbolo (sinc. + ecualizador)", 8: "Bits detectados vs transmitidos" };
export const PROBES_ANA = { 0: "Mensaje m(t) (banda limitada W)", 4: "Señal modulada (salida PA)", 5: "Señal recibida (salida del canal)", 6: "Tras filtro de FI (B_T)", 7: "Mensaje demodulado m̂(t)" };

function blocksDigital(g) {
  const src = ["Texto", "PRBS-15", "PCM", "Imagen", "Clip", "Voz"][g("SRC")];
  const scode = g("SRC") === 0 ? (g("SRC_CODE") ? "Huffman" : "ASCII-8") : g("SRC") === 2 ? `${g("PCM_BITS")} b/muestra` : g("SRC") === 5 ? "ley µ 8 b" : g("SRC") >= 3 ? "RGB 24 b" : "—";
  const fsk = g("MOD") >= 16;
  const ch = [];
  if (g("FADING")) ch.push(g("FADING") === 1 ? "Rayleigh" : "Rice");
  if (g("MP_ON")) ch.push("eco");
  if (g("CH_BW") > 0) ch.push("BW");
  if (g("INTERF")) ch.push("interf.");
  if (g("CFO") || g("PHASE") || g("PN")) ch.push("fase/CFO");
  if (g("TOFS") || g("PPM")) ch.push("reloj");
  if (g("IMP_RATE")) ch.push("impulsos");
  return {
    tx: [
      { t: "Fuente", s: src },
      { t: "Cod. fuente", s: scode, off: g("SRC") === 1, probe: 0 },
      { t: "Cod. canal", s: FEC_NAMES[g("FEC")].replace("Repetición", "Rep."), off: g("FEC") === 0 },
      { t: "Entrelazador", s: g("ILV") ? "32 col." : "off", off: !g("ILV"), probe: 1 },
      { t: "Mapper", s: MOD_NAMES[g("MOD")] + (g("GRAY") ? " Gray" : ""), probe: 2 },
      { t: fsk ? "VCO (CPFSK)" : "Filtro Tx", s: fsk ? `h=${g("FSK_H")}` : PULSE_NAMES[g("PULSE")].split(" ")[0] + (g("PULSE") ? ` α=${g("ROLLOFF")}` : ""), probe: 3 },
      { t: "DAC", s: g("DAC_BITS") ? g("DAC_BITS") + " bits" : "ideal", off: !g("DAC_BITS") },
      { t: "PA", s: g("PA_ON") ? `IBO ${g("PA_IBO")} dB` : "lineal", off: !g("PA_ON"), probe: 4 },
    ],
    ch: { t: "CANAL", s: ["AWGN", ...ch].join(" · "), probe: 5 },
    rx: [
      { t: "ADC", s: g("ADC_BITS") ? g("ADC_BITS") + " bits" : "ideal", off: !g("ADC_BITS") },
      { t: fsk ? "Banco correl." : "Filtro adapt.", s: fsk ? "no coherente" : g("RX_MF") ? "g(−t)" : "off", off: !fsk && !g("RX_MF"), probe: 6 },
      { t: "Sinc. símbolo", s: ["ideal", "ninguna", "Gardner"][g("RX_TIMING")], off: g("RX_TIMING") === 1 },
      { t: "Sinc. portad.", s: fsk ? "—" : ["ideal", "ninguna", "AFC+PLL", "pilotos"][g("RX_CARRIER")], off: fsk || g("RX_CARRIER") === 1 },
      { t: "AGC", s: g("RX_AGC") ? "preámbulo" : "off", off: !g("RX_AGC") || fsk },
      { t: "Ecualizador", s: g("RX_EQ") ? "LMS 15 coef." : "off", off: !g("RX_EQ") || fsk, probe: 7 },
      { t: "Decisor", s: "mín. distancia", probe: 8 },
      { t: "Desentrel.", s: g("ILV") ? "32 col." : "off", off: !g("ILV") },
      { t: "Decod. canal", s: ["—", "mayoría", "síndrome", "Viterbi"][g("FEC")], off: g("FEC") === 0 },
      { t: "Decod. fuente", s: scode, off: g("SRC") === 1 },
      { t: "Destino", s: src },
    ],
  };
}

function blocksAnalog(g) {
  const ch = [];
  if (g("FADING")) ch.push(g("FADING") === 1 ? "Rayleigh" : "Rice");
  if (g("MP_ON")) ch.push("eco");
  if (g("INTERF")) ch.push("interf.");
  if (g("CFO") || g("PHASE") || g("PN")) ch.push("fase/CFO");
  if (g("IMP_RATE")) ch.push("impulsos");
  const m = g("AN_MOD");
  const det = m === 4 ? "discriminador" : m === 5 ? "fase" : g("AN_DET") ? "coherente" : "envolvente";
  return {
    tx: [
      { t: "Mensaje", s: ["tono", "2 tonos", "voz", "cuadrada", "sierra"][g("MSG_TYPE")] },
      { t: "Filtro W", s: "5 kHz", probe: 0 },
      { t: "Modulador", s: AN_NAMES[m] },
      { t: "DAC", s: g("DAC_BITS") ? g("DAC_BITS") + " bits" : "ideal", off: !g("DAC_BITS") },
      { t: "PA", s: g("PA_ON") ? `IBO ${g("PA_IBO")} dB` : "lineal", off: !g("PA_ON"), probe: 4 },
    ],
    ch: { t: "CANAL", s: ["AWGN", ...ch].join(" · "), probe: 5 },
    rx: [
      { t: "ADC", s: g("ADC_BITS") ? g("ADC_BITS") + " bits" : "ideal", off: !g("ADC_BITS") },
      { t: "Filtro FI", s: "B_T", probe: 6 },
      { t: "Sinc. portad.", s: ["ideal", "ninguna", "PLL"][g("RX_CARRIER")], off: g("RX_CARRIER") === 1 || m === 4 },
      { t: "Demodulador", s: det, probe: 7 },
      { t: "Filtro W", s: "5 kHz" },
      { t: "Altavoz 🔊", s: "48 kHz" },
    ],
  };
}

export class Chain {
  constructor(svg, onProbe) {
    this.svg = svg;
    this.onProbe = onProbe;
    new ResizeObserver(() => this.lastKey = null).observe(svg);
    this.lastKey = null;
  }
  render(g, mode, probe, running) {
    const b = mode ? blocksAnalog(g) : blocksDigital(g);
    const key = JSON.stringify(b) + probe + this.svg.clientWidth + mode;
    this.svg.classList.toggle("paused", !running);
    if (key === this.lastKey) return;
    this.lastKey = key;
    const svg = this.svg;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const W = svg.clientWidth || 1200, H = svg.clientHeight || 78;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const defs = el("defs", {}, svg);
    const lg = el("linearGradient", { id: "flowg", x1: 0, x2: 1, gradientUnits: "userSpaceOnUse", x1: 0, x2: W }, defs);
    el("stop", { offset: "0", "stop-color": "#22d3ee" }, lg);
    el("stop", { offset: ".5", "stop-color": "#a78bfa" }, lg);
    el("stop", { offset: "1", "stop-color": "#f472b6" }, lg);
    const nTx = b.tx.length, nRx = b.rx.length;
    const pad = 8;
    const chW = Math.max(150, W * 0.1);
    const avail = W - 2 * pad - chW - 24;
    const slot = avail / (nTx + nRx);
    const bw = slot * 0.86;
    const y = 24, bh = 38;
    const ym = y + bh / 2;
    const items = [];
    let x = pad;
    for (const blk of b.tx) { items.push({ ...blk, x, w: bw, kind: "tx" }); x += slot; }
    x += 12 - (slot - bw);
    items.push({ ...b.ch, x, w: chW, kind: "ch" });
    x += chW + 12;
    for (const blk of b.rx) { items.push({ ...blk, x, w: bw, kind: "rx" }); x += slot; }
    // wire + flow
    el("line", { x1: items[0].x, x2: items[items.length - 1].x + bw, y1: ym, y2: ym, class: "wire" }, svg);
    el("line", { x1: items[0].x, x2: items[items.length - 1].x + bw, y1: ym, y2: ym, class: "flow", stroke: "url(#flowg)" }, svg);
    // section labels
    const sect = (txt, x0, x1, col) => {
      const t = el("text", { x: (x0 + x1) / 2, y: 13, class: "sect", fill: col, "text-anchor": "middle" }, svg);
      t.textContent = txt;
      el("line", { x1: x0, x2: x1, y1: 17, y2: 17, stroke: col, "stroke-opacity": 0.35 }, svg);
    };
    const txEnd = items[nTx - 1].x + bw, chI = items[nTx];
    sect("TRANSMISOR", items[0].x, txEnd, "#22d3ee");
    sect("CANAL", chI.x, chI.x + chI.w, "#a78bfa");
    sect("RECEPTOR", items[nTx + 1].x, items[items.length - 1].x + bw, "#f472b6");
    const col = { tx: "#22d3ee", ch: "#a78bfa", rx: "#f472b6" };
    items.forEach((it, i) => {
      const gb = el("g", { class: "blk" + (it.off ? " off" : "") }, svg);
      const r = el("rect", { x: it.x, y, width: it.w, height: bh, stroke: col[it.kind] }, gb);
      if (it.kind === "ch") { r.setAttribute("fill", "rgba(167,139,250,.12)"); r.setAttribute("stroke-width", 1.8); }
      const fs = Math.min(10.5, (it.w / Math.max(6, it.t.length)) * 1.55);
      const t = el("text", { x: it.x + it.w / 2, y: y + 16, style: `font-size:${fs}px` }, gb);
      t.textContent = it.t;
      const s = el("text", { x: it.x + it.w / 2, y: y + 30, class: "sub", style: `font-size:${Math.min(9, (it.w / Math.max(6, it.s.length)) * 1.6)}px` }, gb);
      s.textContent = it.s;
      const tt = el("title", {}, gb);
      tt.textContent = `${it.t}: ${it.s}`;
      if (it.probe !== undefined) {
        const next = items[i + 1];
        const px = next ? (it.x + it.w + next.x) / 2 : it.x + it.w + 6;
        const gp = el("g", { class: "probe" + (probe === it.probe ? " sel" : "") }, svg);
        el("circle", { cx: px, cy: ym, r: 5, class: "ring" }, gp);
        el("circle", { cx: px, cy: ym, r: 4.5, class: "dot" }, gp);
        el("circle", { cx: px, cy: ym, r: 11, fill: "transparent" }, gp);
        const pt = el("title", {}, gp);
        pt.textContent = "Sonda: " + ((mode ? PROBES_ANA : PROBES_DIG)[it.probe] || "");
        gp.addEventListener("click", () => this.onProbe(it.probe));
      }
    });
  }
}
