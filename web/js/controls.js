// ShannonLab — parameter controls (declarative definitions + DOM builder).
// SPDX-License-Identifier: AGPL-3.0-or-later
import { si, fx } from "./format.js";

const DIG = 0, ANA = 1;
const isFsk = (g) => g("MOD") >= 16;
const isPsk = (g) => g("MOD") >= 3 && g("MOD") <= 6;
const bitsOpts = [[0, "∞ (ideal)"], [2, "2 bits"], [3, "3 bits"], [4, "4 bits"], [5, "5 bits"], [6, "6 bits"], [8, "8 bits"], [10, "10 bits"], [12, "12 bits"], [14, "14 bits"]];

export const MOD_FAMILIES = [
  ["ASK", [[0, "OOK"], [1, "4-ASK"], [2, "8-ASK"]]],
  ["PSK", [[3, "BPSK"], [4, "QPSK"], [5, "8-PSK"], [6, "16-PSK"]]],
  ["QAM", [[7, "16"], [8, "32"], [9, "64"], [10, "128"], [11, "256"], [12, "1024"], [13, "4096"]]],
  ["APSK", [[14, "16"], [15, "32"]]],
  ["FSK", [[16, "2-FSK"], [17, "4-FSK"], [18, "8-FSK"]]],
];
export const MOD_NAMES = ["OOK", "4-ASK", "8-ASK", "BPSK", "QPSK", "8-PSK", "16-PSK", "16-QAM", "32-QAM", "64-QAM", "128-QAM", "256-QAM", "1024-QAM", "4096-QAM", "16-APSK", "32-APSK", "2-FSK", "4-FSK", "8-FSK"];
export const AN_NAMES = ["AM", "DSB-SC", "SSB-USB", "SSB-LSB", "FM", "PM"];
export const FEC_NAMES = ["Sin FEC", "Repetición (3,1)", "Hamming (7,4)", "Conv. K=7 r=½"];
export const PULSE_NAMES = ["NRZ rect.", "Coseno alzado", "Raíz CA (RRC)"];
export const MSG_NAMES = ["Tono", "Dos tonos", "Voz sintética", "Cuadrada", "Diente de sierra"];

// ------------------------------------------------------------------ definitions
export const TX_DEFS = [
  { grp: "Fuente de información", modes: [DIG] },
  { p: "SRC", label: "Fuente", type: "chips", full: true, opts: [[0, "Texto"], [3, "🖼 Imagen"], [4, "🎞 Clip"], [5, "🎙 Nota de voz"], [1, "PRBS-15"], [2, "PCM"]], modes: [DIG] },
  { p: "MEDIA", label: "Contenido", type: "slot", id: "mediaSlot", full: true, modes: [DIG], when: (g) => g("SRC") >= 3 },
  { p: "TEXT", label: "Mensaje", type: "text", full: true, modes: [DIG], when: (g) => g("SRC") === 0 },
  { p: "SRC_CODE", label: "Cod. fuente", type: "chips", full: true, opts: [[0, "ASCII 8 bits"], [1, "Huffman (entropía)"]], modes: [DIG], when: (g) => g("SRC") === 0 },
  { p: "MSG_TYPE", label: "Señal", type: "select", opts: MSG_NAMES.map((n, i) => [i, n]), modes: [DIG], when: (g) => g("SRC") === 2 },
  { p: "MSG_FREQ", label: "f mensaje", type: "range", min: 50, max: 8000, log: true, fmt: (v) => si(v, "Hz"), modes: [DIG], when: (g) => g("SRC") === 2 },
  { p: "PCM_FS", label: "fs muestreo", type: "range", min: 1000, max: 48000, log: true, fmt: (v) => si(v, "Hz"), modes: [DIG], when: (g) => g("SRC") === 2 },
  { p: "PCM_BITS", label: "Bits/muestra", type: "range", min: 1, max: 16, step: 1, fmt: (v) => v + " b", modes: [DIG], when: (g) => g("SRC") === 2 },
  { p: "PCM_MULAW", label: "Ley µ (G.711)", type: "toggle", modes: [DIG], when: (g) => g("SRC") === 2 },

  { grp: "Codificación de canal", modes: [DIG] },
  { p: "FEC", label: "FEC", type: "chips", full: true, opts: FEC_NAMES.map((n, i) => [i, n]), modes: [DIG] },
  { p: "ILV", label: "Entrelazador", type: "toggle", modes: [DIG] },
  { p: "GRAY", label: "Mapeo Gray", type: "toggle", modes: [DIG] },

  { grp: "Modulación digital", modes: [DIG] },
  { p: "MOD", label: "", type: "mods", full: true, modes: [DIG] },
  { p: "DIFF", label: "Diferencial", type: "toggle", modes: [DIG], when: isPsk },
  { p: "FSK_H", label: "Índice h", type: "range", min: 0.25, max: 2, step: 0.05, fmt: (v) => fx(v, 2), modes: [DIG], when: isFsk },
  { p: "PULSE", label: "Conformado", type: "chips", full: true, opts: PULSE_NAMES.map((n, i) => [i, n]), modes: [DIG], when: (g) => !isFsk(g) },
  { p: "ROLLOFF", label: "Roll-off α", type: "range", min: 0.05, max: 1, step: 0.01, fmt: (v) => fx(v, 2), modes: [DIG], when: (g) => !isFsk(g) && g("PULSE") > 0 },
  { p: "RS", label: "Vel. símbolo", type: "range", min: 1e3, max: 1e9, log: true, fmt: (v) => si(v, "Bd"), modes: [DIG] },

  { grp: "Mensaje analógico", modes: [ANA] },
  { p: "MSG_TYPE", label: "Señal m(t)", type: "chips", full: true, opts: MSG_NAMES.map((n, i) => [i, n]), modes: [ANA] },
  { p: "MSG_FREQ", label: "f mensaje", type: "range", min: 100, max: 5000, log: true, fmt: (v) => si(v, "Hz"), modes: [ANA] },
  { grp: "Modulación analógica", modes: [ANA] },
  { p: "AN_MOD", label: "Modulación", type: "chips", full: true, opts: AN_NAMES.map((n, i) => [i, n]), modes: [ANA] },
  { p: "AM_MU", label: "Índice µ", type: "range", min: 0.05, max: 1.5, step: 0.01, fmt: (v) => fx(v, 2), modes: [ANA], when: (g) => g("AN_MOD") === 0 },
  { p: "FM_DEV", label: "Desviación Δf", type: "range", min: 250, max: 15000, log: true, fmt: (v) => si(v, "Hz"), modes: [ANA], when: (g) => g("AN_MOD") === 4 },
  { p: "PM_KP", label: "kp (rad)", type: "range", min: 0.1, max: 5, step: 0.05, fmt: (v) => fx(v, 2), modes: [ANA], when: (g) => g("AN_MOD") === 5 },

  { grp: "Etapa de RF", modes: [DIG, ANA] },
  { p: "FC", label: "Portadora fc", type: "range", min: 1e5, max: 1e11, log: true, fmt: (v) => si(v, "Hz"), modes: [DIG, ANA] },
  { p: "PTX", label: "Potencia Tx", type: "range", min: -30, max: 60, step: 0.5, fmt: (v) => fx(v, 1) + " dBm", modes: [DIG, ANA] },
  { p: "DAC_BITS", label: "DAC", type: "select", opts: bitsOpts, modes: [DIG, ANA] },
  { p: "PA_ON", label: "PA no lineal", type: "toggle", modes: [DIG, ANA] },
  { p: "PA_IBO", label: "Back-off IBO", type: "range", min: -3, max: 20, step: 0.5, fmt: (v) => fx(v, 1) + " dB", modes: [DIG, ANA], when: (g) => g("PA_ON") > 0 },
];

const cfoRange = (g) => {
  const ref = g("MODE") ? 2000 : Math.min(g("RS") * 0.05, 1e9);
  return [-ref, ref];
};

export const CH_DEFS = [
  { grp: "Ruido y balance de enlace" },
  { p: "LINK_MODE", label: "SNR", type: "chips", full: true, opts: [[0, "Eb/N0 directo"], [1, "Balance de enlace (Friis)"]] },
  { p: "EBN0", label: "Eb/N0", type: "range", min: -4, max: 40, step: 0.1, fmt: (v) => fx(v, 1) + " dB", when: (g) => g("LINK_MODE") === 0, labelFn: (g) => (g("MODE") ? "γ=S/N0W" : "Eb/N0") },
  { p: "DIST", label: "Distancia", type: "range", min: 0.001, max: 100000, log: true, fmt: (v) => si(v * 1000, "m"), when: (g) => g("LINK_MODE") === 1 },
  { p: "GTX", label: "G antena Tx", type: "range", min: 0, max: 60, step: 0.5, fmt: (v) => fx(v, 1) + " dBi", when: (g) => g("LINK_MODE") === 1 },
  { p: "GRX", label: "G antena Rx", type: "range", min: 0, max: 60, step: 0.5, fmt: (v) => fx(v, 1) + " dBi", when: (g) => g("LINK_MODE") === 1 },
  { p: "NF", label: "Figura ruido", type: "range", min: 0, max: 15, step: 0.1, fmt: (v) => fx(v, 1) + " dB" },
  { p: "IMP_RATE", label: "R. impulsivo", type: "range", min: 0, max: 30, step: 0.5, fmt: (v) => (v ? fx(v, 1) + "/10k" : "off") },
  { p: "IMP_LEVEL", label: "Nivel impulsos", type: "range", min: 0, max: 30, step: 0.5, fmt: (v) => fx(v, 0) + " dB", when: (g) => g("IMP_RATE") > 0 },

  { grp: "Propagación" },
  { p: "FADING", label: "Desvanecim.", type: "chips", full: true, opts: [[0, "Ninguno"], [1, "Rayleigh"], [2, "Rice"]] },
  { p: "DOPPLER", label: "Doppler fd", type: "range", min: 0.1, max: 20000, log: true, fmt: (v) => si(v, "Hz"), when: (g) => g("FADING") > 0 },
  { p: "RICE_K", label: "Factor K", type: "range", min: -10, max: 20, step: 0.5, fmt: (v) => fx(v, 1) + " dB", when: (g) => g("FADING") === 2 },
  { p: "MP_ON", label: "Multitrayecto", type: "toggle" },
  { p: "CH_BW", label: "Ancho banda", type: "range", min: 0, max: 4, step: 0.05, fmt: (v) => (v ? fx(v, 2) + (window.__mode ? "·4kHz" : "·Rs") : "∞") },
  { p: "MP_DELAY", label: "Retardo eco", type: "range", min: 0.1, max: 6, step: 0.05, fmt: (v) => fx(v, 2) + " T", when: (g) => g("MP_ON") > 0 },
  { p: "MP_GAIN", label: "Ganancia eco", type: "range", min: -30, max: 0, step: 0.5, fmt: (v) => fx(v, 1) + " dB", when: (g) => g("MP_ON") > 0 },
  { p: "MP_PHASE", label: "Fase eco", type: "range", min: -180, max: 180, step: 1, fmt: (v) => fx(v, 0) + "°", when: (g) => g("MP_ON") > 0 },

  { grp: "Interferencia" },
  { p: "INTERF", label: "Interferente", type: "chips", full: true, opts: [[0, "No"], [1, "Tono CW"], [2, "Canal adyacente"]] },
  { p: "CI", label: "C/I", type: "range", min: -10, max: 40, step: 0.5, fmt: (v) => fx(v, 1) + " dB", when: (g) => g("INTERF") > 0 },
  { p: "INTERF_F", label: "Δf interf.", type: "range", min: -3, max: 3, step: 0.01, fmt: (v) => fx(v, 2) + (window.__mode ? "·4k" : "·Rs"), when: (g) => g("INTERF") > 0 },

  { grp: "Sincronismo (degradaciones)" },
  { p: "CFO", label: "Offset frec.", type: "range", dyn: cfoRange, step: 0, fmt: (v) => si(v, "Hz") },
  { p: "PHASE", label: "Offset fase", type: "range", min: -180, max: 180, step: 1, fmt: (v) => fx(v, 0) + "°" },
  { p: "PN", label: "Ruido fase", type: "range", min: 0, max: 5, step: 0.05, fmt: (v) => fx(v, 2) + "°/√T" },
  { p: "TOFS", label: "Offset tiempo", type: "range", min: -0.5, max: 0.5, step: 0.01, fmt: (v) => fx(v, 2) + " T" },
  { p: "PPM", label: "Deriva reloj", type: "range", min: -2000, max: 2000, step: 10, fmt: (v) => fx(v, 0) + " ppm" },
];

export const RX_DEFS = [
  { grp: "Front-end y detección" },
  { p: "ADC_BITS", label: "ADC", type: "select", opts: bitsOpts },
  { p: "RX_AGC", label: "AGC", type: "toggle", modes: [DIG] },
  { p: "RX_MF", label: "Filtro adaptado", type: "toggle", modes: [DIG], when: (g) => !isFsk(g) },
  { p: "AN_DET", label: "Detector", type: "chips", full: true, opts: [[0, "Envolvente / no coherente"], [1, "Coherente (síncrono)"]], modes: [ANA], when: (g) => g("AN_MOD") < 4 },
  { grp: "Sincronización" },
  { p: "RX_TIMING", label: "Reloj símbolo", type: "chips", full: true, opts: [[0, "Ideal"], [1, "Ninguna"], [2, "Preámbulo + Gardner"]], modes: [DIG] },
  { p: "RX_CARRIER", label: "Portadora", type: "chips", full: true, opts: [[0, "Ideal"], [1, "Ninguna"], [2, "Preámb. + AFC + PLL"], [3, "Pilotos (interp.)"]], modes: [DIG], when: (g) => !isFsk(g) },
  { p: "RX_CARRIER", label: "Portadora", type: "chips", full: true, opts: [[0, "Ideal"], [1, "Ninguna"], [2, "PLL / Costas"]], modes: [ANA] },
  { p: "PLL_BW", label: "BW lazo PLL", type: "range", min: 0.0005, max: 0.05, log: true, fmt: (v) => fx(v, 4) + "·Rs", when: (g) => g("RX_CARRIER") === 2 },
  { p: "RX_EQ", label: "Ecualizador LMS", type: "toggle", modes: [DIG], when: (g) => !isFsk(g) },
  { p: "LMS_MU", label: "Paso µ LMS", type: "range", min: 0.002, max: 0.3, log: true, fmt: (v) => fx(v, 3), modes: [DIG], when: (g) => g("RX_EQ") > 0 && !isFsk(g) },
];

// parameters shown in the simplified ("Básico") interface
export const SIMPLE = new Set(["SRC", "TEXT", "MEDIA", "MOD", "FEC", "MSG_TYPE", "AN_MOD", "EBN0", "FADING", "MP_ON", "INTERF", "CFO", "RX_EQ", "AN_DET"]);

// ------------------------------------------------------------------ builder
export class Controls {
  constructor(root, defs, eng, onChange) {
    this.root = root;
    this.eng = eng;
    this.onChange = onChange;
    this.items = [];
    this.text = "";
    for (const d of defs) this.items.push(this.make(d));
  }
  g = (name) => this.eng.get(name);

  make(d) {
    const root = this.root;
    if (d.grp) {
      const el = document.createElement("div");
      el.className = "grp";
      el.textContent = d.grp;
      root.appendChild(el);
      return { d, el, update: () => {} };
    }
    const el = document.createElement("div");
    el.className = "ctl" + (d.full ? " full" : "") + (d.label ? "" : " nolabel");
    const lab = document.createElement("label");
    lab.textContent = d.label;
    if (d.label) el.appendChild(lab);
    root.appendChild(el);
    const item = { d, el, lab };
    const commit = (v) => {
      this.eng.set(d.p, v);
      this.eng.apply();
      this.onChange(d.p);
    };
    switch (d.type) {
      case "chips":
      case "mods": {
        const box = document.createElement("div");
        box.className = "chips" + (d.type === "mods" ? " mods" : "");
        const btns = [];
        const addBtn = (v, txt, parent) => {
          const b = document.createElement("button");
          b.textContent = txt;
          b.onclick = () => commit(v);
          b.dataset.v = v;
          parent.appendChild(b);
          btns.push(b);
        };
        if (d.type === "mods") {
          for (const [fam, list] of MOD_FAMILIES) {
            const f = document.createElement("span");
            f.className = "fam";
            f.textContent = fam;
            box.appendChild(f);
            for (const [v, t] of list) addBtn(v, t, box);
            const br = document.createElement("div");
            br.style.flexBasis = "100%";
            br.style.height = "0";
            box.appendChild(br);
          }
        } else for (const [v, t] of d.opts) addBtn(v, t, box);
        el.appendChild(box);
        item.update = () => {
          const v = this.g(d.p);
          for (const b of btns) b.classList.toggle("on", +b.dataset.v === v);
        };
        break;
      }
      case "toggle": {
        const b = document.createElement("button");
        b.className = "tog";
        b.onclick = () => commit(this.g(d.p) > 0 ? 0 : 1);
        el.appendChild(b);
        const val = document.createElement("span");
        val.className = "val";
        el.appendChild(val);
        item.update = () => {
          const on = this.g(d.p) > 0;
          b.classList.toggle("on", on);
          val.textContent = on ? "ON" : "OFF";
        };
        break;
      }
      case "select": {
        const s = document.createElement("select");
        for (const [v, t] of d.opts) {
          const o = document.createElement("option");
          o.value = v;
          o.textContent = t;
          s.appendChild(o);
        }
        s.onchange = () => commit(+s.value);
        el.appendChild(s);
        if (!d.full) el.appendChild(document.createElement("span"));
        item.update = () => { s.value = this.g(d.p); };
        break;
      }
      case "slot": {
        const box = document.createElement("div");
        box.id = d.id;
        box.className = "slot";
        el.appendChild(box);
        item.update = () => {};
        break;
      }
      case "text": {
        const t = document.createElement("textarea");
        t.id = "txText";
        t.spellcheck = false;
        t.value = "Hola mundo! ShannonLab: C = B·log2(1+S/N). La información es la resolución de la incertidumbre. 0123456789";
        let timer = 0;
        t.oninput = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            this.eng.setText(t.value || " ");
            this.onChange("TEXT");
          }, 250);
        };
        el.appendChild(t);
        item.textarea = t;
        item.update = () => {};
        break;
      }
      case "range": {
        const r = document.createElement("input");
        r.type = "range";
        r.min = 0;
        r.max = 1000;
        r.step = 1;
        const val = document.createElement("span");
        val.className = "val";
        el.appendChild(r);
        el.appendChild(val);
        const lim = () => (d.dyn ? d.dyn(this.g) : [d.min, d.max]);
        const toVal = (pos) => {
          const [a, b] = lim();
          let v = d.log ? a * Math.pow(b / a, pos / 1000) : a + (b - a) * (pos / 1000);
          if (d.step) v = Math.round(v / d.step) * d.step;
          if (d.log) {
            const e = Math.pow(10, Math.floor(Math.log10(Math.abs(v))) - 2);
            v = Math.round(v / e) * e;
          }
          return +v.toPrecision(6);
        };
        const toPos = (v) => {
          const [a, b] = lim();
          const p = d.log ? (Math.log(v / a) / Math.log(b / a)) * 1000 : ((v - a) / (b - a)) * 1000;
          return Math.max(0, Math.min(1000, p));
        };
        r.oninput = () => {
          const v = toVal(+r.value);
          this.eng.set(d.p, v);
          val.textContent = d.fmt ? d.fmt(v) : v;
          this.eng.apply();
          this.onChange(d.p, true);
        };
        r.ondblclick = () => {};
        item.update = () => {
          const v = this.g(d.p);
          if (document.activeElement !== r) r.value = toPos(v);
          val.textContent = d.fmt ? d.fmt(v) : v;
        };
        break;
      }
    }
    return item;
  }

  refresh(mode, simple = false) {
    // visibility: mode + conditional + group headers without visible children
    let lastGrp = null;
    let grpHasVisible = false;
    const finishGrp = () => {
      if (lastGrp) lastGrp.el.classList.toggle("hidden", !grpHasVisible);
    };
    for (const it of this.items) {
      const d = it.d;
      const modeOk = !d.modes || d.modes.includes(mode);
      if (d.grp) {
        finishGrp();
        lastGrp = it;
        grpHasVisible = false;
        if (!modeOk) { it.el.classList.add("hidden"); lastGrp = null; }
        continue;
      }
      const simpleOk = !simple || SIMPLE.has(d.p);
      const vis = modeOk && simpleOk && (!d.when || d.when(this.g) || (simple && d.p === "EBN0"));
      it.el.classList.toggle("hidden", !vis);
      if (vis) grpHasVisible = true;
      if (d.labelFn && it.lab) it.lab.textContent = d.labelFn(this.g);
      if (vis) it.update();
    }
    finishGrp();
  }
  setText(str) {
    for (const it of this.items) if (it.textarea) it.textarea.value = str;
  }
}
