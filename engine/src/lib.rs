//! ShannonLab engine — end-to-end analog & digital telecommunication system
//! simulator compiled to WebAssembly.
//!
//! Copyright (C) 2026 Juan Manuel Quijada
//! SPDX-License-Identifier: MIT OR Apache-2.0
//!
//! The engine works on the complex-baseband equivalent of the passband system.
//! Every call to [`Sim::step`] simulates one burst (digital) or one block of
//! audio (analog) through: source → source coding → channel coding →
//! interleaver → mapper → pulse shaping → DAC → PA → channel (clock/timing,
//! multipath, band limiting, fading, CFO/phase noise, interference, AWGN,
//! impulsive noise) → ADC → matched filter → timing recovery → carrier
//! recovery → AGC → equaliser → decision → decoding → sink.

pub mod coding;
pub mod dsp;
pub mod modem;
pub mod params;

use coding::*;
use dsp::*;
use modem::*;
use params::*;
use std::cell::RefCell;
use std::f64::consts::PI;

const LEAD: usize = 8;
const NPRE: usize = 64;
const ND: usize = 480;
const PIL_EVERY: usize = 16;
const TAIL: usize = 8;
const NSYM: usize = LEAD + NPRE + ND + TAIL;
const SPAN: usize = 8;
const NFFT: usize = 512;
const NTAP: usize = 15;
const CTAP: usize = 4;
const ILV_COLS: usize = 32;
const AN_FS: f64 = 48000.0;
const AN_N: usize = 4096;
const AN_W: f64 = 5000.0;
const PCM_NS: usize = 256;
const BER_X0: f64 = -4.0;
const BER_DX: f64 = 0.5;
const BER_NX: usize = 81;

pub struct Sim {
    pub p: [f64; NP],
    prev: [f64; NP],
    rng: Rng,
    rng_ch: Rng,
    pub text: Vec<u8>,
    text_stage: Vec<u8>,
    text_changed: bool,
    // modem
    cons: Constellation,
    sps: usize,
    pulse: Vec<f64>,
    preamble: Vec<usize>,
    pilots: Vec<usize>,
    tone_of_label: Vec<usize>,
    // message
    msg_bits: Vec<u8>,
    fec_len: usize,
    coded: Vec<u8>,
    rx_coded: Vec<u8>,
    pos: usize,
    filled: usize,
    huff: Option<Huffman>,
    pcm_x: Vec<f64>,
    pcm_q: Vec<f64>,
    // channel state
    t_abs: f64,
    cfo_phase: f64,
    pn_phase: f64,
    fade: Vec<(f64, f64)>,
    fade_los: f64,
    eq: Vec<C>,
    afc: f64,
    psd_tx: Vec<f64>,
    psd_rx: Vec<f64>,
    // stats
    st_err: f64,
    st_bits: f64,
    st_serr: f64,
    st_syms: f64,
    st_perr: f64,
    st_pbits: f64,
    st_cerr: f64,
    st_evm_num: f64,
    st_evm_den: f64,
    frames: f64,
    // analog state
    an_t: f64,
    fm_phase: f64,
    pll_phase: f64,
    pll_freq: f64,
    an_snr_acc: (f64, f64),
    // outputs
    pub m: [f64; NM],
    pub out: Vec<Vec<f32>>,
}

thread_local! {
    static SIM: RefCell<Option<Sim>> = RefCell::new(None);
}

fn with<R>(f: impl FnOnce(&mut Sim) -> R) -> R {
    SIM.with(|s| {
        let mut b = s.borrow_mut();
        if b.is_none() {
            *b = Some(Sim::new());
        }
        f(b.as_mut().unwrap())
    })
}

#[inline]
fn push_c(v: &mut Vec<f32>, c: C) {
    v.push(c.re as f32);
    v.push(c.im as f32);
}

/// Test message generator shared by the analog modulator and the PCM source.
/// Returns m(t) with |m| <= 1.
pub fn message(kind: i32, f: f64, t: f64) -> f64 {
    let w = 2.0 * PI * f;
    match kind {
        0 => 0.95 * (w * t).sin(),
        1 => 0.5 * (w * t).sin() + 0.45 * (2.0 * PI * f * 1.618 * t).sin(),
        2 => {
            // synthetic voiced speech: glottal harmonics shaped by two formants,
            // vibrato and syllabic envelope
            let f0 = 0.2 * f * (1.0 + 0.03 * (2.0 * PI * 5.0 * t).sin());
            let mut acc = 0.0;
            for h in 1..=18 {
                let fh = f0 * h as f64;
                let a1 = 1.0 / (1.0 + ((fh - 700.0) / 180.0).powi(2));
                let a2 = 0.6 / (1.0 + ((fh - 1250.0) / 220.0).powi(2));
                let a3 = 0.3 / (1.0 + ((fh - 2600.0) / 300.0).powi(2));
                let a = (a1 + a2 + a3 + 0.08) / (h as f64).sqrt();
                // Schroeder phases → low crest factor
                let ph = PI * (h * (h - 1)) as f64 / 18.0;
                acc += a * (2.0 * PI * fh * t + ph).sin();
            }
            let env = 0.6 + 0.4 * (2.0 * PI * 3.0 * t).sin().abs();
            (0.58 * acc * env).clamp(-0.98, 0.98)
        }
        3 => {
            if (w * t).sin() >= 0.0 {
                0.9
            } else {
                -0.9
            }
        }
        _ => {
            let ph = (f * t).fract();
            0.9 * (2.0 * ph - 1.0)
        }
    }
}

fn mulaw(x: f64) -> f64 {
    x.signum() * (1.0 + 255.0 * x.abs()).ln() / 256f64.ln()
}
fn mulaw_inv(y: f64) -> f64 {
    y.signum() * ((256f64).powf(y.abs()) - 1.0) / 255.0
}

impl Sim {
    pub fn new() -> Sim {
        let p = defaults();
        let def = &MODS[p[MOD] as usize];
        let mut s = Sim {
            p,
            prev: [f64::NAN; NP],
            rng: Rng::new(0x1234_5678),
            rng_ch: Rng::new(0x9e37_79b9),
            text: "Hola mundo! ShannonLab: C = B·log2(1+S/N). La información es la resolución de la incertidumbre. 0123456789".as_bytes().to_vec(),
            text_stage: vec![],
            text_changed: true,
            cons: Constellation::build(def, true),
            sps: 8,
            pulse: vec![],
            preamble: vec![],
            pilots: vec![],
            tone_of_label: vec![],
            msg_bits: vec![],
            fec_len: 0,
            coded: vec![],
            rx_coded: vec![],
            pos: 0,
            filled: 0,
            huff: None,
            pcm_x: vec![],
            pcm_q: vec![],
            t_abs: 0.0,
            cfo_phase: 0.0,
            pn_phase: 0.0,
            fade: vec![],
            fade_los: 0.0,
            eq: vec![],
            afc: 0.0,
            psd_tx: vec![0.0; NFFT],
            psd_rx: vec![0.0; NFFT],
            st_err: 0.0,
            st_bits: 0.0,
            st_serr: 0.0,
            st_syms: 0.0,
            st_perr: 0.0,
            st_pbits: 0.0,
            st_cerr: 0.0,
            st_evm_num: 0.0,
            st_evm_den: 0.0,
            frames: 0.0,
            an_t: 0.0,
            fm_phase: 0.0,
            pll_phase: 0.0,
            pll_freq: 0.0,
            an_snr_acc: (0.0, 0.0),
            m: [0.0; NM],
            out: vec![vec![]; NO],
        };
        s.apply();
        s
    }

    fn analog(&self) -> bool {
        self.p[MODE] > 0.5
    }

    pub fn reset_stats(&mut self) {
        self.st_err = 0.0;
        self.st_bits = 0.0;
        self.st_serr = 0.0;
        self.st_syms = 0.0;
        self.st_perr = 0.0;
        self.st_pbits = 0.0;
        self.st_cerr = 0.0;
        self.st_evm_num = 0.0;
        self.st_evm_den = 0.0;
        self.frames = 0.0;
        self.an_snr_acc = (0.0, 0.0);
    }

    /// Apply parameter changes: rebuild what is needed.
    pub fn apply(&mut self) {
        let structural = self.text_changed || STRUCTURAL.iter().any(|&i| self.p[i] != self.prev[i]);
        let any = structural || (0..NP).any(|i| self.p[i] != self.prev[i] && i != PROBE);
        if structural {
            self.rebuild();
        }
        if self.p[FADING] != self.prev[FADING]
            || self.p[RICE_K] != self.prev[RICE_K]
            || self.fade.is_empty()
        {
            self.init_fading();
        }
        if structural
            || self.p[MP_ON] != self.prev[MP_ON]
            || self.p[RX_EQ] != self.prev[RX_EQ]
            || self.p[MP_DELAY] != self.prev[MP_DELAY]
        {
            self.reset_eq();
        }
        if any {
            self.reset_stats();
            self.psd_tx.iter_mut().for_each(|v| *v = 0.0);
            self.psd_rx.iter_mut().for_each(|v| *v = 0.0);
        }
        if self.p[SEED] != self.prev[SEED] {
            self.rng_ch = Rng::new(0x9e37_79b9 ^ (self.p[SEED] as u64).wrapping_mul(0x5851_f42d));
        }
        self.prev = self.p;
        self.text_changed = false;
        self.link_budget();
        self.theory_curves();
    }

    fn reset_eq(&mut self) {
        self.afc = 0.0;
        self.eq = vec![C::default(); NTAP];
        self.eq[CTAP] = C::new(1.0, 0.0);
    }

    fn init_fading(&mut self) {
        let mut r = Rng::new(0xfade_0001 ^ (self.p[SEED] as u64));
        self.fade = (0..16)
            .map(|_| ((2.0 * PI * r.uniform()).cos(), 2.0 * PI * r.uniform()))
            .collect();
        self.fade_los = 2.0 * PI * r.uniform();
    }

    fn rebuild(&mut self) {
        let midx = (self.p[MOD] as usize).min(MODS.len() - 1);
        let def = &MODS[midx];
        self.cons = Constellation::build(def, self.p[GRAY] > 0.5);
        self.sps = if def.kind == Kind::Fsk { 16 } else { 8 };
        let alpha = self.p[ROLLOFF].clamp(0.01, 1.0);
        // filter span adapted to the roll-off so truncation ISI stays below ~-45 dB
        let span = ((6.0 / alpha).round() as usize).clamp(SPAN, 40) & !1;
        self.pulse = match self.p[PULSE] as i32 {
            0 => rect_taps(self.sps),
            1 => rc_taps(alpha, self.sps, span),
            _ => rrc_taps(alpha, self.sps, span),
        };
        // tone index of each label (FSK)
        let m = self.cons.m;
        self.tone_of_label = (0..m)
            .map(|l| ((self.cons.pts[l].re * 0.0 + 0.0) as usize, l).1)
            .collect();
        if def.kind == Kind::Fsk {
            let g = self.p[GRAY] > 0.5;
            for i in 0..m {
                let lab = if g { gray(i) } else { i };
                self.tone_of_label[lab] = i;
            }
        }
        // preamble (fixed pseudo-random sequence of outer points)
        let mut r = Rng::new(0xbeef);
        let outer = self.cons.outer.clone();
        self.preamble = (0..NPRE).map(|_| outer[r.below(outer.len())]).collect();
        if def.kind == Kind::Ook {
            self.preamble = (0..NPRE)
                .map(|i| if (i * 7 + i / 3) % 3 == 0 { 0 } else { 1 })
                .collect();
        }
        let mut r = Rng::new(0x9170);
        self.pilots = (0..ND / PIL_EVERY + 1)
            .map(|_| outer[r.below(outer.len())])
            .collect();
        if def.kind == Kind::Ook {
            self.pilots = vec![1; ND / PIL_EVERY + 1];
        }
        // message
        self.huff = None;
        self.pcm_x.clear();
        self.pcm_q.clear();
        let src = self.p[SRC] as i32;
        self.msg_bits = match src {
            0 => {
                if self.p[SRC_CODE] > 0.5 {
                    let h = Huffman::build(&self.text);
                    let b = h.encode(&self.text);
                    self.huff = Some(h);
                    b
                } else {
                    bytes_to_bits(&self.text)
                }
            }
            1 => prbs15(2048),
            2 => self.build_pcm(),
            // image / clip / voice note: raw uncompressed bytes prepared by the UI
            _ => bytes_to_bits(&self.text),
        };
        if self.msg_bits.is_empty() {
            self.msg_bits = vec![0; 8];
        }
        let fec = Fec::from(self.p[FEC]);
        let c = fec.encode(&self.msg_bits);
        self.fec_len = c.len();
        self.coded = if self.p[ILV] > 0.5 {
            interleave(&c, ILV_COLS)
        } else {
            c
        };
        self.rx_coded = vec![0; self.coded.len()];
        self.pos = 0;
        self.filled = 0;
        self.an_t = 0.0;
        self.fm_phase = 0.0;
        self.pll_phase = 0.0;
        self.pll_freq = 0.0;
        // tx constellation output
        let mut tc = vec![];
        for pt in &self.cons.pts {
            push_c(&mut tc, *pt);
        }
        self.out[O_TX_CONST] = tc;
        // source statistics
        let ent = if src == 0 || src >= 3 {
            entropy_bytes(&self.text)
        } else {
            0.0
        };
        self.m[M_ENTROPY] = ent;
        self.m[M_AVG_LEN] = match (&self.huff, src) {
            (Some(h), _) => h.avg_len,
            (None, 0) => 8.0,
            (None, s) if s >= 3 => 8.0,
            _ => 0.0,
        };
        self.m[M_MSG_BITS] = self.msg_bits.len() as f64;
        self.m[M_CODED_BITS] = self.coded.len() as f64;
        let mut hc = vec![];
        if let Some(h) = &self.huff {
            for (b, code) in h.codes.iter().enumerate() {
                if !code.is_empty() {
                    hc.push(b as f32);
                    hc.push(code.len() as f32);
                    hc.extend(code.iter().map(|&x| x as f32));
                }
            }
        }
        self.out[O_HUFF] = hc;
        let mut tt: Vec<f32> = self.text.iter().map(|&b| b as f32).collect();
        if src != 0 {
            tt.clear();
        }
        self.out[O_TX_TEXT] = tt;
        self.m[M_TX_TEXT_LEN] = self.text.len() as f64;
    }

    fn build_pcm(&mut self) -> Vec<u8> {
        let fs = self.p[PCM_FS].max(500.0);
        let nb = (self.p[PCM_BITS] as u32).clamp(1, 16);
        let kind = self.p[MSG_TYPE] as i32;
        let f = self.p[MSG_FREQ];
        let mu = self.p[PCM_MULAW] > 0.5;
        let mut bits = Vec::with_capacity(PCM_NS * nb as usize);
        let levels = 1u32 << nb;
        for i in 0..PCM_NS {
            let x = message(kind, f, i as f64 / fs);
            let y = if mu { mulaw(x) } else { x };
            let q = (((y + 1.0) * 0.5 * levels as f64).floor() as i64).clamp(0, levels as i64 - 1)
                as u32;
            for b in (0..nb).rev() {
                bits.push(((q >> b) & 1) as u8);
            }
            self.pcm_x.push(x);
            self.pcm_q.push(Self::pcm_value(q, nb, mu));
        }
        bits
    }

    fn pcm_value(q: u32, nb: u32, mu: bool) -> f64 {
        let levels = (1u32 << nb) as f64;
        let y = (q as f64 + 0.5) / levels * 2.0 - 1.0;
        if mu {
            mulaw_inv(y)
        } else {
            y
        }
    }

    fn fec(&self) -> Fec {
        Fec::from(self.p[FEC])
    }

    /// Link budget / SNR bookkeeping.
    fn link_budget(&mut self) {
        let m = &mut self.m;
        let p = &self.p;
        if p[MODE] > 0.5 {
            // analog
            let w = AN_W;
            let n0 = -174.0 + p[NF];
            let fspl =
                20.0 * p[DIST].max(1e-4).log10() + 20.0 * (p[FC] / 1e6).max(1e-6).log10() + 32.44;
            let (gamma_db, prx) = if p[LINK_MODE] > 0.5 {
                let prx = p[PTX] + p[GTX] + p[GRX] - fspl;
                (prx - n0 - db(w), prx)
            } else {
                (p[EBN0], p[EBN0] + n0 + db(w))
            };
            m[M_AN_GAMMA] = gamma_db;
            m[M_PRX] = prx;
            m[M_FSPL] = fspl;
            m[M_CN0] = prx - n0;
            m[M_N0] = n0;
            m[M_NOISE_PSD] = n0;
            m[M_PSD_REF] = prx;
            m[M_PTX] = p[PTX];
            m[M_NOISE_VAR] = AN_FS / (undb(gamma_db) * w);
            m[M_AN_FS] = AN_FS;
            m[M_FS] = AN_FS;
            let bt = match p[AN_MOD] as i32 {
                0 | 1 => 2.0 * w,
                2 | 3 => w,
                4 => 2.0 * (p[FM_DEV] + w),
                _ => 2.0 * (p[PM_KP] * w + w),
            };
            m[M_AN_BT] = bt;
            m[M_BW] = bt;
            m[M_SNR_B] = prx - (n0 + db(bt));
            m[M_NOISE_B] = n0 + db(bt);
            m[M_CAP] = bt * (1.0 + undb(m[M_SNR_B])).log2();
            return;
        }
        let rs = p[RS].max(1.0);
        let k = self.cons.k as f64;
        let rc = Fec::from(p[FEC]).rate();
        let bw = {
            let h = p[FSK_H];
            if self.cons.kind == Kind::Fsk {
                ((self.cons.m - 1) as f64 * h + 2.0) * rs
            } else if p[PULSE] < 0.5 {
                2.0 * rs
            } else {
                rs * (1.0 + p[ROLLOFF])
            }
        };
        let n0 = -174.0 + p[NF];
        let fspl =
            20.0 * p[DIST].max(1e-4).log10() + 20.0 * (p[FC] / 1e6).max(1e-6).log10() + 32.44;
        let (esn0, prx) = if p[LINK_MODE] > 0.5 {
            let prx = p[PTX] + p[GTX] + p[GRX] - fspl;
            (prx - n0 - db(rs), prx)
        } else {
            let esn0 = p[EBN0] + db(k * rc);
            (esn0, esn0 + db(rs) + n0)
        };
        let ebn0 = esn0 - db(k * rc);
        m[M_ESN0] = esn0;
        m[M_EBN0] = ebn0;
        m[M_PRX] = prx;
        m[M_FSPL] = fspl;
        m[M_CN0] = prx - n0;
        m[M_N0] = n0;
        m[M_NOISE_PSD] = n0;
        m[M_PSD_REF] = prx;
        m[M_PTX] = p[PTX];
        m[M_BW] = bw;
        m[M_SNR_B] = esn0 - db(bw / rs);
        m[M_NOISE_B] = n0 + db(bw);
        let pil = if p[PILOTS] > 0.5 && self.cons.kind != Kind::Fsk {
            (PIL_EVERY - 1) as f64 / PIL_EVERY as f64
        } else {
            1.0
        };
        m[M_RB_GROSS] = rs * k;
        m[M_RB_NET] = rs * k * rc * pil;
        m[M_RC] = rc;
        m[M_ETA] = m[M_RB_NET] / bw;
        m[M_CAP] = bw * (1.0 + undb(m[M_SNR_B])).log2();
        m[M_RB_OVER_C] = m[M_RB_NET] / m[M_CAP].max(1e-9);
        let eta = m[M_ETA];
        m[M_SHANNON_EBN0] = db(((2f64).powf(eta) - 1.0) / eta);
        m[M_SHANNON_MARGIN] = ebn0 - m[M_SHANNON_EBN0];
        m[M_K] = k;
        m[M_M] = self.cons.m as f64;
        m[M_SPS] = self.sps as f64;
        m[M_FS] = rs * self.sps as f64;
        m[M_NOISE_VAR] = 1.0 / undb(esn0);
        m[M_BER_TH] = if p[FADING] as i32 == 1 {
            ber_rayleigh(&self.cons, undb(ebn0 + db(rc)), p[FSK_H])
        } else {
            self.cons.ber_awgn(undb(ebn0 + db(rc)), p[FSK_H])
        };
        if p[SRC] as i32 == 2 {
            let fs = p[PCM_FS];
            let nb = p[PCM_BITS];
            m[M_SRC_RATE] = fs * nb;
            m[M_PCM_SQNR_TH] = 6.02 * nb + 1.76;
            m[M_PCM_FS] = fs;
            m[M_PCM_NS] = PCM_NS as f64;
            let f = p[MSG_FREQ];
            let fmax = match p[MSG_TYPE] as i32 {
                0 => f,
                1 => f * 1.618,
                2 => 0.2 * f * 18.0,
                _ => f * 9.0,
            };
            m[M_PCM_FMAX] = fmax;
            m[M_ALIAS] = if fmax > fs / 2.0 { 1.0 } else { 0.0 };
        } else {
            m[M_ALIAS] = 0.0;
        }
    }

    fn theory_curves(&mut self) {
        if self.analog() {
            self.out[O_BER_TH].clear();
            self.out[O_BER_FADE].clear();
            return;
        }
        let h = self.p[FSK_H];
        let mut a = Vec::with_capacity(BER_NX);
        let mut b = Vec::with_capacity(BER_NX);
        for i in 0..BER_NX {
            let x = BER_X0 + i as f64 * BER_DX;
            a.push(self.cons.ber_awgn(undb(x), h) as f32);
            if self.p[FADING] > 0.5 {
                b.push(ber_rayleigh(&self.cons, undb(x), h) as f32);
            }
        }
        self.out[O_BER_TH] = a;
        self.out[O_BER_FADE] = b;
    }

    // ================================================================= DIGITAL
    pub fn step(&mut self) {
        if self.analog() {
            self.step_analog();
        } else {
            self.step_digital();
        }
        self.frames += 1.0;
        self.m[M_FRAMES] = self.frames;
    }

    fn sym_delay_tx(&self) -> f64 {
        if self.cons.kind == Kind::Fsk {
            0.0
        } else {
            (self.pulse.len() - 1) as f64 / 2.0
        }
    }

    fn step_digital(&mut self) {
        let sps = self.sps;
        let m = self.cons.m;
        let k = self.cons.k;
        let is_fsk = self.cons.kind == Kind::Fsk;
        let is_psk = self.cons.kind == Kind::Psk;
        let diff = is_psk && self.p[DIFF] > 0.5;

        // ---------------- transmitter: bits → labels → points
        let pil_on = self.p[PILOTS] > 0.5 && !is_fsk;
        let is_pil = |jp: usize| pil_on && jp % PIL_EVERY == PIL_EVERY - 1;
        let nd_data = (0..ND).filter(|&j| !is_pil(j)).count();
        let nb = nd_data * k;
        let lc = self.coded.len();
        let start_pos = self.pos;
        let mut bits = Vec::with_capacity(nb);
        for i in 0..nb {
            bits.push(self.coded[(start_pos + i) % lc]);
        }
        self.pos = (start_pos + nb) % lc;
        let mut labels = vec![0usize; NSYM];
        let mut pts = vec![C::default(); NSYM];
        for j in 0..NPRE {
            labels[LEAD + j] = self.preamble[j];
            pts[LEAD + j] = self.cons.pts[self.preamble[j]];
        }
        let mut cprev = if diff {
            self.cons.psk_idx[self.preamble[NPRE - 1]]
        } else {
            0
        };
        let mut data_idx: Vec<usize> = Vec::with_capacity(nd_data);
        for j in 0..ND {
            let jj = LEAD + NPRE + j;
            if is_pil(j) {
                let pl = self.pilots[j / PIL_EVERY];
                labels[jj] = pl;
                pts[jj] = self.cons.pts[pl];
                continue;
            }
            let di = data_idx.len();
            data_idx.push(jj);
            let mut l = 0usize;
            for b in 0..k {
                l = (l << 1) | bits[di * k + b] as usize;
            }
            labels[jj] = l;
            if diff {
                let c = (cprev + self.cons.psk_idx[l]) % m;
                cprev = c;
                pts[jj] = C::expj(2.0 * PI * c as f64 / m as f64 + self.cons.psk_off);
            } else {
                pts[jj] = self.cons.pts[l];
            }
        }
        for j in 0..TAIL {
            let l = self.rng.below(m);
            labels[LEAD + NPRE + ND + j] = l;
            pts[LEAD + NPRE + ND + j] = self.cons.pts[l];
        }

        // ---------------- pulse shaping / FSK modulation
        let s: Vec<C> = if is_fsk {
            let h = self.p[FSK_H];
            let a = 1.0 / (sps as f64).sqrt();
            let mut ph = 0.0;
            let mut v = Vec::with_capacity(NSYM * sps + sps);
            for j in 0..NSYM {
                let tone = self.tone_of_label[labels[j]] as f64;
                let f = (2.0 * tone - (m as f64 - 1.0)) * h / 2.0;
                let amp = if j < LEAD { 0.0 } else { a };
                for _ in 0..sps {
                    v.push(C::expj(ph).scale(amp));
                    ph += 2.0 * PI * f / sps as f64;
                }
            }
            v.extend(std::iter::repeat(C::default()).take(sps));
            v
        } else {
            let mut up = vec![C::default(); NSYM * sps];
            for j in 0..NSYM {
                up[j * sps] = pts[j];
            }
            conv(&up, &self.pulse)
        };
        let rms = (1.0 / sps as f64).sqrt();
        // DAC
        let dac_bits = self.p[DAC_BITS] as u32;
        let mut s_pa: Vec<C> = if dac_bits > 0 {
            let fsc = 3.0 * rms;
            s.iter()
                .map(|c| C::new(quantize(c.re, dac_bits, fsc), quantize(c.im, dac_bits, fsc)))
                .collect()
        } else {
            s.clone()
        };
        // PA (Rapp AM/AM p=2 + Saleh-like AM/PM)
        if self.p[PA_ON] > 0.5 {
            let asat = rms * undb(self.p[PA_IBO]).sqrt();
            for c in s_pa.iter_mut() {
                let r = c.abs();
                if r > 0.0 {
                    let x = r / asat;
                    let g = 1.0 / (1.0 + x.powi(4)).powf(0.25);
                    let dphi = (PI / 12.0) * x * x / (1.0 + x * x);
                    *c = *c * C::expj(dphi).scale(g);
                }
            }
        }
        let pmean = s_pa.iter().map(|c| c.norm2()).sum::<f64>() / s_pa.len() as f64;
        let pmax = s_pa.iter().map(|c| c.norm2()).fold(0.0, f64::max);
        self.m[M_PAPR] = db(pmax / pmean.max(1e-30));

        // ---------------- channel
        let mut rot = vec![];
        let (r, d_bw, fade_db) = self.channel(
            &s_pa,
            sps as f64,
            self.p[RS] * sps as f64,
            self.m[M_NOISE_VAR],
            &mut rot,
            None,
        );
        self.m[M_FADE_DB] = fade_db;

        // ADC
        let adc_bits = self.p[ADC_BITS] as u32;
        let r: Vec<C> = if adc_bits > 0 {
            let pr = r.iter().map(|c| c.norm2()).sum::<f64>() / r.len() as f64;
            let fsc = 3.0 * pr.sqrt();
            r.iter()
                .map(|c| C::new(quantize(c.re, adc_bits, fsc), quantize(c.im, adc_bits, fsc)))
                .collect()
        } else {
            r
        };

        // PSD (exponentially averaged)
        let ptx = welch(&s_pa, NFFT);
        let prx = welch(&r, NFFT);
        let a = if self.frames < 1.0 { 0.0 } else { 0.8 };
        for i in 0..NFFT {
            self.psd_tx[i] = a * self.psd_tx[i] + (1.0 - a) * ptx[i];
            self.psd_rx[i] = a * self.psd_rx[i] + (1.0 - a) * prx[i];
        }
        self.export_psd(sps as f64, self.p[RS] * sps as f64);

        // ---------------- receiver
        let mf_on = self.p[RX_MF] > 0.5 && !is_fsk;
        let y = if mf_on {
            conv(&r, &self.pulse)
        } else {
            r.clone()
        };
        let d_rx = if mf_on {
            (self.pulse.len() - 1) as f64 / 2.0
        } else {
            0.0
        };
        let d_tx = self.sym_delay_tx();
        let eps = self.p[PPM] * 1e-6;
        let tau = self.p[TOFS] * sps as f64;
        let ideal_pos = |j: usize| ((j * sps) as f64 + d_tx + tau) / (1.0 + eps) + d_bw + d_rx;
        let nom_pos = |j: usize| (j * sps) as f64 + d_tx + d_rx;
        let fsk_off = if is_fsk { 0.0 } else { 0.0 };
        let _ = fsk_off;

        let pre_pts: Vec<C> = self.preamble.iter().map(|&l| self.cons.pts[l]).collect();
        let tone_freqs: Vec<f64> = (0..m)
            .map(|i| (2.0 * i as f64 - (m as f64 - 1.0)) * self.p[FSK_H] / 2.0)
            .collect();
        // FSK correlator bank at a symbol starting at fractional position `p`
        let fsk_corr = |p0: f64, y: &[C]| -> Vec<f64> {
            let mut out = vec![0.0; m];
            for (i, f) in tone_freqs.iter().enumerate() {
                let mut acc = C::default();
                for t in 0..sps {
                    let v = interp(y, p0 + t as f64);
                    acc += v * C::expj(-2.0 * PI * f * t as f64 / sps as f64);
                }
                out[i] = acc.abs() / (sps as f64).sqrt();
            }
            out
        };

        // timing
        let tmode = self.p[RX_TIMING] as i32;
        let mut positions = vec![0.0f64; NSYM];
        let mut tim_err_acc = 0.0;
        match tmode {
            0 => {
                for j in 0..NSYM {
                    positions[j] = ideal_pos(j);
                }
            }
            1 => {
                for j in 0..NSYM {
                    positions[j] = nom_pos(j);
                }
            }
            _ => {
                // coarse data-aided search on the preamble
                let mut best = (f64::MIN, 0.0);
                let span = 2.0 * sps as f64;
                let step = 0.25;
                let mut dlt = -span;
                while dlt <= span {
                    let mut metric = 0.0;
                    if is_fsk {
                        for j in 0..NPRE {
                            let c = fsk_corr(nom_pos(LEAD + j) + dlt, &y);
                            metric += c[self.tone_of_label[self.preamble[j]]];
                        }
                    } else {
                        for blk in 0..(NPRE / 8) {
                            let mut acc = C::default();
                            for j in blk * 8..blk * 8 + 8 {
                                acc += interp(&y, nom_pos(LEAD + j) + dlt) * pre_pts[j].conj();
                            }
                            metric += acc.abs();
                        }
                    }
                    if metric > best.0 {
                        best = (metric, dlt);
                    }
                    dlt += step;
                }
                let dlt = best.1;
                for j in 0..LEAD {
                    positions[j] = nom_pos(j) + dlt;
                }
                if is_fsk {
                    // no tracking for FSK: fixed estimate
                    for j in LEAD..NSYM {
                        positions[j] = nom_pos(j) + dlt;
                    }
                } else {
                    // Gardner TED, PI loop
                    let pw: f64 = (0..NPRE)
                        .map(|j| interp(&y, nom_pos(LEAD + j) + dlt).norm2())
                        .sum::<f64>()
                        / NPRE as f64;
                    let gsc = if self.cons.m >= 1024 {
                        0.25
                    } else if self.cons.m >= 128 {
                        0.5
                    } else {
                        1.0
                    };
                    let kp = 0.01 * sps as f64 * gsc;
                    let ki = 0.00015 * sps as f64 * gsc * gsc;
                    let mut pos = nom_pos(LEAD) + dlt;
                    let mut integ = 0.0;
                    let mut yprev = interp(&y, pos - sps as f64);
                    for j in LEAD..NSYM {
                        positions[j] = pos;
                        let yk = interp(&y, pos);
                        let ym = interp(&y, pos - sps as f64 / 2.0);
                        let e = ((yprev - yk) * ym.conj()).re / pw.max(1e-12);
                        let e = e.clamp(-1.0, 1.0);
                        tim_err_acc += e * e;
                        integ += ki * e;
                        integ = integ.clamp(-0.05 * sps as f64, 0.05 * sps as f64);
                        yprev = yk;
                        pos += sps as f64 + kp * e + integ;
                    }
                }
            }
        }
        let first_pay = LEAD + NPRE;
        self.m[M_TIM_EST] = (positions[first_pay] - nom_pos(first_pay)) / sps as f64;
        let _ = tim_err_acc;

        // ---------------- detection
        let cmode = self.p[RX_CARRIER] as i32;
        let mut rx_labels = vec![0usize; nd_data];
        let mut z_out: Vec<C> = Vec::with_capacity(ND);
        let mut pre_out: Vec<C> = Vec::with_capacity(NPRE);
        let mut phase_at = vec![0.0f64; NSYM];
        let mut gain = 1.0;
        let mut pll_err2 = 0.0;
        let mut evm_num = 0.0;
        let mut evm_den = 0.0;

        if is_fsk {
            for (j, &jj) in data_idx.iter().enumerate() {
                let c = fsk_corr(positions[jj], &y);
                let mut bi = 0;
                for i in 1..m {
                    if c[i] > c[bi] {
                        bi = i;
                    }
                }
                let g = self.p[GRAY] > 0.5;
                rx_labels[j] = if g { gray(bi) } else { bi };
            }
            // display: non-coherent decision space (|c_correct|, max |c_other|);
            // errors are the points above the diagonal
            for j in 0..ND {
                let jj = first_pay + j;
                let c = fsk_corr(positions[jj], &y);
                let tt = self.tone_of_label[labels[jj]];
                let other = (0..m)
                    .filter(|&i| i != tt)
                    .map(|i| c[i])
                    .fold(0.0, f64::max);
                z_out.push(C::new(c[tt], other));
            }
            self.m[M_CFO_EST] = f64::NAN;
            self.m[M_PLL_ERR] = f64::NAN;
        } else {
            let mut samp: Vec<C> = positions.iter().map(|&p| interp(&y, p)).collect();
            // carrier: ideal / none / preamble-aided + DD-PLL
            match cmode {
                0 => {
                    for j in 0..NSYM {
                        let idx = (positions[j] - d_rx)
                            .round()
                            .clamp(0.0, (rot.len() - 1) as f64)
                            as usize;
                        samp[j] = samp[j] * C::expj(-rot[idx]);
                        phase_at[j] = rot[idx];
                    }
                    self.m[M_CFO_EST] = self.p[CFO];
                }
                1 => {
                    self.m[M_CFO_EST] = 0.0;
                }
                _ => {
                    // remove the AFC estimate carried over from previous bursts
                    for j in 0..NSYM {
                        samp[j] = samp[j] * C::expj(-self.afc * (j as f64 - LEAD as f64));
                    }
                    // with the equaliser on, measure phase/CFO at its output (ISI removed)
                    let eq_now = self.p[RX_EQ] > 0.5 && cmode == 2;
                    let z: Vec<C> = (0..NPRE)
                        .map(|j| {
                            let jj = LEAD + j;
                            let v = if eq_now {
                                let mut acc = C::default();
                                for i in 0..NTAP {
                                    let idx = jj as i64 + CTAP as i64 - i as i64;
                                    if idx >= 0 && (idx as usize) < samp.len() {
                                        acc += self.eq[i] * samp[idx as usize];
                                    }
                                }
                                acc
                            } else {
                                samp[jj]
                            };
                            v * pre_pts[j].conj()
                        })
                        .collect();
                    // cascaded autocorrelation CFO estimator (lags 1 → 4 → 16)
                    let mut w = 0.0;
                    for &lag in &[1usize, 4, 16] {
                        let mut acc = C::default();
                        for j in 0..NPRE - lag {
                            acc += z[j + lag] * z[j].conj();
                        }
                        if acc.norm2() > 0.0 {
                            let corr = acc * C::expj(-w * lag as f64);
                            w += corr.arg() / lag as f64;
                        }
                    }
                    let jc = (NPRE as f64 - 1.0) / 2.0;
                    let mut a2 = C::default();
                    for j in 0..NPRE {
                        a2 += z[j] * C::expj(-w * (j as f64 - jc));
                    }
                    // shrink the residual CFO estimate according to its Cramér-Rao variance
                    let amp = a2.abs() / NPRE as f64;
                    let pz = z.iter().map(|v| v.norm2()).sum::<f64>() / NPRE as f64;
                    let snr = amp * amp / (pz - amp * amp).max(1e-12);
                    let nn = NPRE as f64;
                    let crb = 6.0 / (snr * nn * (nn * nn - 1.0));
                    let w = w * w * w / (w * w + 4.0 * crb);
                    let mut a2 = C::default();
                    for j in 0..NPRE {
                        a2 += z[j] * C::expj(-w * (j as f64 - jc));
                    }
                    let ph0 = a2.arg();
                    for j in 0..NSYM {
                        let ph = ph0 + w * (j as f64 - LEAD as f64 - jc);
                        samp[j] = samp[j] * C::expj(-ph);
                        phase_at[j] = ph + self.afc * (j as f64 - LEAD as f64);
                    }
                    // update the inter-burst AFC only with trustworthy preambles
                    if snr > 1.0 {
                        self.afc = (self.afc + w).clamp(-0.3, 0.3);
                    }
                    self.m[M_CFO_EST] = self.afc / (2.0 * PI) * self.p[RS];
                }
            }
            // AGC from preamble
            if self.p[RX_AGC] > 0.5 {
                let ps: f64 = pre_pts.iter().map(|c| c.norm2()).sum();
                let pr: f64 = (0..NPRE).map(|j| samp[LEAD + j].norm2()).sum();
                gain = (ps / pr.max(1e-30)).sqrt();
                if self.cons.kind == Kind::Ook || self.cons.kind == Kind::Ask {
                    // amplitude-sensitive: estimate gain coherently
                    let mut num = 0.0;
                    for j in 0..NPRE {
                        num += (samp[LEAD + j] * pre_pts[j].conj()).re;
                    }
                    if num > 0.0 {
                        gain = ps / num;
                    }
                }
                for v in samp.iter_mut() {
                    *v = v.scale(gain);
                }
            }
            self.m[M_GAIN_EQ] = db(gain * gain);
            // equaliser + PLL (decision directed after preamble)
            let use_eq = self.p[RX_EQ] > 0.5 && cmode != 3;
            let use_pll = cmode == 2;
            // pilot-aided channel estimation with linear interpolation (mode 3)
            let mut hint = vec![C::new(1.0, 0.0); NSYM];
            let use_pint = cmode == 3;
            if use_pint {
                let mut anchors: Vec<(f64, C)> = vec![];
                let mut acc = C::default();
                for j in NPRE - 8..NPRE {
                    acc += samp[LEAD + j]
                        * pre_pts[j].conj().scale(1.0 / pre_pts[j].norm2().max(1e-9));
                }
                anchors.push(((LEAD + NPRE) as f64 - 4.5, acc.scale(1.0 / 8.0)));
                for jp in 0..ND {
                    if is_pil(jp) {
                        let j = LEAD + NPRE + jp;
                        let pp = pts[j];
                        if pp.norm2() > 1e-9 {
                            anchors.push((j as f64, samp[j] * pp.conj().scale(1.0 / pp.norm2())));
                        }
                    }
                }
                for j in LEAD..NSYM {
                    let t = j as f64;
                    let k2 = anchors
                        .iter()
                        .position(|a| a.0 >= t)
                        .unwrap_or(anchors.len() - 1);
                    let h = if k2 == 0 || anchors[k2].0 < t {
                        anchors[k2].1
                    } else {
                        let (t0, h0) = anchors[k2 - 1];
                        let (t1, h1) = anchors[k2];
                        let u = (t - t0) / (t1 - t0).max(1e-9);
                        h0.scale(1.0 - u) + h1.scale(u)
                    };
                    hint[j] = h;
                }
            }
            let bn = self.p[PLL_BW].clamp(1e-4, 0.2);
            let zeta = 0.707;
            let th = bn / (zeta + 0.25 / zeta);
            let kp = 4.0 * zeta * th / (1.0 + 2.0 * zeta * th + th * th);
            let ki = 4.0 * th * th / (1.0 + 2.0 * zeta * th + th * th);
            let mu = self.p[LMS_MU];
            let half = CTAP;
            let xwin = |j: usize, samp: &Vec<C>| -> [C; NTAP] {
                let mut w = [C::default(); NTAP];
                for i in 0..NTAP {
                    let idx = j as i64 + half as i64 - i as i64;
                    if idx >= 0 && (idx as usize) < samp.len() {
                        w[i] = samp[idx as usize];
                    }
                }
                w
            };
            // training passes on the preamble
            if use_eq {
                for _pass in 0..3 {
                    for jp in 0..NPRE {
                        let j = LEAD + jp;
                        let xv = xwin(j, &samp);
                        let mut zz = C::default();
                        let mut pw = 1e-9;
                        for i in 0..NTAP {
                            zz += self.eq[i] * xv[i];
                            pw += xv[i].norm2();
                        }
                        let e = pre_pts[jp] - zz;
                        for i in 0..NTAP {
                            self.eq[i] += e * xv[i].conj() * (mu / pw);
                        }
                    }
                }
            }
            let mut phi = 0.0;
            let mut freq = 0.0;
            let mut dcount = 0usize;
            // decision-directed updates are gated by the running MSE (reliable decisions only)
            let dthr = (self.cons.dmin / 2.0).powi(2);
            let mut mse = 0.0;
            let mut slip: Option<f64> = None;
            let mut cprev = if diff {
                self.cons.psk_idx[self.preamble[NPRE - 1]]
            } else {
                0
            };
            for j in LEAD..LEAD + NPRE + ND {
                let xv = xwin(j, &samp);
                let mut zeq = C::default();
                let mut pw = 1e-9;
                if use_eq {
                    for i in 0..NTAP {
                        zeq += self.eq[i] * xv[i];
                        pw += xv[i].norm2();
                    }
                } else if use_pint {
                    let h = hint[j];
                    zeq = samp[j] * h.conj().scale(1.0 / h.norm2().max(1e-12));
                } else {
                    zeq = samp[j];
                }
                let rotp = C::expj(-phi);
                let z = zeq * rotp;
                let is_pre = j < LEAD + NPRE;
                let is_pilot = !is_pre && is_pil(j - LEAD - NPRE);
                let known = is_pre || is_pilot;
                let (dpt, lab) = if known {
                    (pts[j], labels[j])
                } else {
                    let l = self.cons.decide(z);
                    (self.cons.pts[l], l)
                };
                // pilots: re-anchor the carrier phase after a cycle slip
                // (confirmed by two consecutive pilots to avoid noise-triggered jumps)
                if is_pilot && use_pll {
                    let ef = (z * dpt.conj()).arg();
                    if ef.abs() > PI / 4.0 {
                        if let Some(prev) = slip {
                            if prev * ef > 0.0 {
                                phi += ef;
                                slip = None;
                            } else {
                                slip = Some(ef);
                            }
                        } else {
                            slip = Some(ef);
                        }
                    } else {
                        slip = None;
                    }
                }
                let err_n = (z - dpt).norm2();
                mse = 0.95 * mse + 0.05 * err_n;
                let reliable = known || mse < dthr;
                if known {
                    pre_out.push(z);
                } else {
                    let jd = dcount;
                    dcount += 1;
                    z_out.push(z);
                    if diff {
                        let c = self.cons.psk_idx[lab];
                        let dl = (c + m - cprev) % m;
                        cprev = c;
                        rx_labels[jd] = self.cons.psk_lab[dl];
                    } else {
                        rx_labels[jd] = lab;
                    }
                    let txp = pts[j];
                    let refp = if diff { txp } else { self.cons.pts[labels[j]] };
                    evm_num += (z - refp).norm2();
                    evm_den += refp.norm2();
                }
                if use_pll && dpt.norm2() > 1e-6 && reliable {
                    let e = ((z * dpt.conj()).im / dpt.norm2()).clamp(-1.0, 1.0);
                    pll_err2 += e * e;
                    freq = (freq + ki * e).clamp(-0.2, 0.2);
                    phi += kp * e + freq;
                }
                phase_at[j] += phi;
                if use_eq && reliable {
                    let e = dpt * C::expj(phi) - zeq;
                    for i in 0..NTAP {
                        self.eq[i] += e * xv[i].conj() * (mu / pw);
                    }
                }
            }
            self.m[M_PLL_ERR] = if use_pll {
                (pll_err2 / (NPRE + ND) as f64).sqrt() * 180.0 / PI
            } else {
                f64::NAN
            };
            if use_pll {
                // feed the PLL frequency integrator back into the inter-burst AFC (only when locked)
                if pll_err2 / ((NPRE + ND) as f64) < 0.06 {
                    self.afc = (self.afc + 0.5 * freq).clamp(-0.3, 0.3);
                }
                self.m[M_CFO_EST] = self.afc / (2.0 * PI) * self.p[RS];
            }
            self.m[M_SYNC_LOCK] = if self.m[M_PLL_ERR].is_nan() || self.m[M_PLL_ERR] < 12.0 {
                1.0
            } else {
                0.0
            };
            let mut tq = vec![];
            for t in &self.eq {
                push_c(&mut tq, *t);
            }
            self.out[O_EQ_TAPS] = tq;
        }

        // ---------------- bits, BER, SER
        let mut rx_bits = vec![0u8; nb];
        let mut serr = 0;
        for j in 0..nd_data {
            let l = rx_labels[j];
            if l != labels[data_idx[j]] {
                serr += 1;
            }
            for b in 0..k {
                rx_bits[j * k + b] = ((l >> (k - 1 - b)) & 1) as u8;
            }
        }
        let mut berr = 0;
        for i in 0..nb {
            if rx_bits[i] != bits[i] {
                berr += 1;
            }
            self.rx_coded[(start_pos + i) % lc] = rx_bits[i];
        }
        self.st_err += berr as f64;
        self.st_bits += nb as f64;
        self.st_serr += serr as f64;
        self.st_syms += nd_data as f64;
        self.st_evm_num += evm_num;
        self.st_evm_den += evm_den;
        self.m[M_BER] = self.st_err / self.st_bits.max(1.0);
        self.m[M_SER] = self.st_serr / self.st_syms.max(1.0);
        self.m[M_ERR] = self.st_err;
        self.m[M_BITS] = self.st_bits;
        self.m[M_BER_INST] = berr as f64 / nb as f64;
        self.m[M_SER_INST] = serr as f64 / nd_data as f64;
        self.m[M_FRAME_ERR] = berr as f64;
        if is_fsk {
            self.m[M_EVM] = f64::NAN;
            self.m[M_MER] = f64::NAN;
            self.m[M_ESN0_RX] = f64::NAN;
        } else {
            let evm = (self.st_evm_num / self.st_evm_den.max(1e-30)).sqrt();
            self.m[M_EVM] = evm * 100.0;
            self.m[M_MER] = -20.0 * evm.max(1e-9).log10();
            self.m[M_ESN0_RX] = self.m[M_MER];
            self.m[M_EBN0_EFF] = self.m[M_MER] - db(k as f64 * self.fec().rate());
        }

        // ---------------- message decoding
        self.decode_message(nb);

        // ---------------- displays
        let mut rc = vec![];
        for z in &z_out {
            push_c(&mut rc, *z);
        }
        self.out[O_RX_CONST] = rc;
        let mut rp = vec![];
        for z in &pre_out {
            push_c(&mut rp, *z);
        }
        self.out[O_RX_PRE] = rp;
        self.out[O_TX_BITS] = bits.iter().take(256).map(|&b| b as f32).collect();
        self.out[O_RX_BITS] = rx_bits.iter().take(256).map(|&b| b as f32).collect();
        let mut ts = vec![];
        let mut rs_ = vec![];
        for j in 0..96.min(nd_data) {
            push_c(&mut ts, pts[data_idx[j]]);
            push_c(&mut rs_, *z_out.get(j).unwrap_or(&C::default()));
        }
        self.out[O_TX_SYMS] = ts;
        self.out[O_RX_SYMS] = rs_;

        // eye diagram (2 symbols per trace, 0.5-sample resolution)
        let mut eye = vec![];
        let npts = 4 * sps + 1;
        let ntr = 120.min(ND - 2);
        if is_fsk {
            // instantaneous frequency (discriminator) eye
            let h = self.p[FSK_H].max(0.05);
            let sc = sps as f64 / (2.0 * PI) / (h / 2.0);
            for tr in 0..ntr {
                let p0 = positions[first_pay + tr] - sps as f64 / 2.0;
                for t in 0..npts {
                    let tt = p0 + t as f64 * 0.5;
                    let a = interp(&y, tt);
                    let b = interp(&y, tt - 1.0);
                    eye.push(((a * b.conj()).arg() * sc) as f32);
                }
            }
        } else {
            for tr in 0..ntr {
                let j = first_pay + tr + 1;
                let p0 = positions[j] - sps as f64;
                let rotc = C::expj(-phase_at[j]).scale(gain);
                for t in 0..npts {
                    let v = interp(&y, p0 + t as f64 * 0.5) * rotc;
                    eye.push(v.re as f32);
                }
                for t in 0..npts {
                    let v = interp(&y, p0 + t as f64 * 0.5) * rotc;
                    eye.push(v.im as f32);
                }
            }
        }
        self.out[O_EYE] = eye;
        self.m[M_EYE_NPTS] = npts as f64;
        self.m[M_EYE_NTR] = ntr as f64;

        // passband views (16 symbols window, 2 carrier cycles / symbol, x8 interpolation)
        let nwin = 16 * sps;
        let w0 = (first_pay * sps) as f64 + d_tx;
        let cyc = 2.0;
        let up = 8;
        let mut tw = Vec::with_capacity(nwin * up);
        let mut rw = Vec::with_capacity(nwin * up);
        let mut bb = Vec::with_capacity(nwin * 2);
        let mut rbb = Vec::with_capacity(nwin * 2);
        let rx_sc = gain;
        for i in 0..nwin * up {
            let t = i as f64 / up as f64;
            let ph = 2.0 * PI * cyc * t / sps as f64;
            let a = interp(&s_pa, w0 + t).scale(rms.recip());
            let b = interp(&r, w0 + t + (d_bw)).scale(rms.recip() * rx_sc);
            tw.push((a * C::expj(ph)).re as f32);
            rw.push((b * C::expj(ph)).re as f32);
        }
        for i in 0..nwin {
            let a = interp(&s_pa, w0 + i as f64).scale(rms.recip());
            push_c(&mut bb, a);
            let b = interp(&y, w0 + i as f64 + d_rx + d_bw).scale(gain);
            push_c(&mut rbb, b);
        }
        self.out[O_TX_WAVE] = tw;
        self.out[O_RX_WAVE] = rw;
        self.out[O_TX_BB] = bb;
        self.out[O_RX_BB] = rbb;
        self.m[M_IF_VIS] = cyc;

        // probe
        self.probe_digital(
            &bits, &rx_bits, &pts, &data_idx, &z_out, &s, &s_pa, &r, &y, w0, d_rx, d_bw, gain,
        );

        // channel frequency response (multipath + band limit), 128 pts over ±fs/2
        self.export_hfreq(sps as f64);
    }

    #[allow(clippy::too_many_arguments)]
    fn probe_digital(
        &mut self,
        bits: &[u8],
        rx_bits: &[u8],
        pts: &[C],
        data_ref: &[usize],
        z_out: &[C],
        s: &[C],
        s_pa: &[C],
        r: &[C],
        y: &[C],
        w0: f64,
        d_rx: f64,
        d_bw: f64,
        gain: f64,
    ) {
        let sps = self.sps;
        let probe = self.p[PROBE] as i32;
        let mut a = vec![];
        let mut b = vec![];
        let mut psd = vec![];
        let kind;
        let rms_inv = (sps as f64).sqrt();
        let win = 24 * sps;
        match probe {
            0 => {
                kind = 0.0;
                let n = 128.min(self.msg_bits.len());
                let st = (self.pos + self.coded.len() - bits.len() % self.coded.len())
                    % self.coded.len();
                let _ = st;
                a = self.msg_bits.iter().take(n).map(|&v| v as f32).collect();
                let dec = self.out[O_ERRMAP].clone();
                b = dec.iter().take(n).map(|&v| v).collect();
            }
            1 => {
                kind = 0.0;
                a = bits.iter().take(128).map(|&v| v as f32).collect();
                b = rx_bits.iter().take(128).map(|&v| v as f32).collect();
            }
            2 => {
                kind = 1.0;
                for j in 0..48 {
                    push_c(&mut a, pts[LEAD + NPRE + j]);
                }
            }
            3 | 4 | 5 | 6 => {
                kind = 2.0;
                let (sig, off, sc): (&[C], f64, f64) = match probe {
                    3 => (s, 0.0, rms_inv),
                    4 => (s_pa, 0.0, rms_inv),
                    5 => (r, d_bw, rms_inv),
                    _ => (y, d_rx + d_bw, gain),
                };
                for i in 0..win {
                    push_c(&mut a, interp(sig, w0 + off + i as f64).scale(sc));
                }
                let pz = welch(sig, 256);
                let ptot: f64 = pz.iter().sum::<f64>().max(1e-30);
                psd = pz.iter().map(|&v| db(v / ptot) as f32).collect();
            }
            7 => {
                kind = 1.0;
                for j in 0..48.min(z_out.len()) {
                    push_c(&mut a, z_out[j]);
                    push_c(&mut b, pts[data_ref[j]]);
                }
            }
            _ => {
                kind = 0.0;
                a = rx_bits.iter().take(128).map(|&v| v as f32).collect();
                b = bits.iter().take(128).map(|&v| v as f32).collect();
            }
        }
        self.m[M_PROBE_KIND] = kind;
        self.m[M_PROBE_N] = a.len() as f64;
        self.out[O_PROBE_A] = a;
        self.out[O_PROBE_B] = b;
        self.out[O_PROBE_PSD] = psd;
    }

    fn export_psd(&mut self, sps: f64, fs: f64) {
        let df = fs / NFFT as f64;
        let ptx = self.p[PTX];
        let prx = self.m[M_PSD_REF];
        // nominal mean power per sample is 1/sps (digital) or 1 (analog)
        let nom = if self.analog() { 1.0 } else { 1.0 / sps };
        self.out[O_PSD_TX] = self
            .psd_tx
            .iter()
            .map(|&v| (db(v / nom) + ptx - db(df)) as f32)
            .collect();
        self.out[O_PSD_RX] = self
            .psd_rx
            .iter()
            .map(|&v| (db(v / nom) + prx - db(df)) as f32)
            .collect();
    }

    fn export_hfreq(&mut self, sps: f64) {
        let n = 128;
        let mut hf = Vec::with_capacity(n);
        let bwf = self.p[CH_BW];
        let bw_taps = if bwf > 0.0 {
            Some(lowpass_taps(
                (bwf / 2.0 / sps).min(0.49),
                8 * sps as usize + 1,
            ))
        } else {
            None
        };
        for i in 0..n {
            let f = (i as f64 / n as f64 - 0.5) * sps; // in units of Rs (or W)
            let mut hv = C::new(1.0, 0.0);
            if self.p[MP_ON] > 0.5 {
                let a = undb(self.p[MP_GAIN]).sqrt();
                let d = self.p[MP_DELAY];
                hv += C::expj(self.p[MP_PHASE] * PI / 180.0 - 2.0 * PI * f * d).scale(a);
            }
            if let Some(h) = &bw_taps {
                let mut acc = C::default();
                let mid = (h.len() / 2) as f64;
                for (kk, &hk) in h.iter().enumerate() {
                    acc += C::expj(-2.0 * PI * f / sps * (kk as f64 - mid)).scale(hk);
                }
                hv = hv * acc;
            }
            hf.push(db(hv.norm2()).max(-60.0) as f32);
        }
        self.out[O_H_FREQ] = hf;
    }

    /// The channel. `sym` = samples per "symbol" (delay unit), `fs` = sample rate (Hz).
    /// Returns (rx signal, delay of band-limiting filter, instantaneous fading gain dB).
    fn channel(
        &mut self,
        s: &[C],
        sym: f64,
        fs: f64,
        noise_var: f64,
        rot: &mut Vec<f64>,
        adv: Option<usize>,
    ) -> (Vec<C>, f64, f64) {
        let n = s.len() + 2 * sym.ceil() as usize + 16;
        let (cfo0, t0) = (self.cfo_phase, self.t_abs);
        let p = self.p;
        // 1. clock offset + timing offset
        let eps = p[PPM] * 1e-6;
        let tau = p[TOFS] * sym;
        let mut x: Vec<C> = (0..n)
            .map(|i| interp(s, i as f64 * (1.0 + eps) - tau))
            .collect();
        // 2. two-ray multipath
        if p[MP_ON] > 0.5 {
            let a = C::expj(p[MP_PHASE] * PI / 180.0).scale(undb(p[MP_GAIN]).sqrt());
            let d = p[MP_DELAY] * sym;
            let x0 = x.clone();
            for i in 0..n {
                x[i] += interp(&x0, i as f64 - d) * a;
            }
        }
        // 3. band limiting
        let mut d_bw = 0.0;
        if p[CH_BW] > 0.0 {
            let h = lowpass_taps((p[CH_BW] / 2.0 / sym).min(0.49), 8 * sym as usize + 1);
            d_bw = (h.len() / 2) as f64;
            let y = conv(&x, &h);
            x = y[..n].to_vec();
        }
        // 4. fading + 5. CFO / phase offset / phase noise
        rot.clear();
        rot.resize(n, 0.0);
        let fading = p[FADING] as i32;
        let fd = p[DOPPLER];
        let kr = undb(p[RICE_K]);
        let (a_los, a_sc) = if fading == 2 {
            ((kr / (kr + 1.0)).sqrt(), (1.0 / (kr + 1.0)).sqrt())
        } else {
            (0.0, 1.0)
        };
        let nf = self.fade.len().max(1) as f64;
        let dw = 2.0 * PI * p[CFO] / fs;
        let pn_sigma = p[PN] * PI / 180.0 / sym.sqrt();
        let ph0 = p[PHASE] * PI / 180.0;
        let mut fade_acc = 0.0;
        for i in 0..n {
            let t = (self.t_abs + i as f64) / fs;
            let mut g = C::new(1.0, 0.0);
            if fading > 0 {
                let mut sc = C::default();
                for &(c, ph) in &self.fade {
                    sc += C::expj(2.0 * PI * fd * c * t + ph);
                }
                g = sc.scale(a_sc / nf.sqrt());
                if fading == 2 {
                    g += C::expj(2.0 * PI * fd * 0.7 * t + self.fade_los).scale(a_los);
                }
            }
            fade_acc += g.norm2();
            self.pn_phase += pn_sigma * self.rng_ch.gauss();
            let th = ph0 + self.cfo_phase + self.pn_phase;
            self.cfo_phase = wrap_pi(self.cfo_phase + dw);
            rot[i] = th + g.arg();
            x[i] = x[i] * g * C::expj(th);
        }
        if pn_sigma == 0.0 {
            self.pn_phase = 0.0;
        } else {
            self.pn_phase = wrap_pi(self.pn_phase);
        }
        self.t_abs += n as f64;
        if let Some(a) = adv {
            // continuous processing (analog): persistent state advances by `a` samples only
            self.cfo_phase = wrap_pi(cfo0 + dw * a as f64);
            self.t_abs = t0 + a as f64;
        }
        // 6. interference
        let psig = 1.0 / sym;
        let analog = self.analog();
        let psig = if analog { 1.0 } else { psig };
        let it = p[INTERF] as i32;
        if it > 0 {
            let pi_ = psig / undb(p[CI]);
            let fi = p[INTERF_F] / sym;
            if it == 1 {
                let a = pi_.sqrt();
                let ph = 2.0 * PI * self.rng_ch.uniform();
                for (i, v) in x.iter_mut().enumerate() {
                    *v += C::expj(2.0 * PI * fi * (self.t_abs + i as f64) + ph).scale(a);
                }
            } else {
                // adjacent-channel QPSK interferer (RRC 0.35)
                let ss = sym.round().max(2.0) as usize;
                let h = rrc_taps(0.35, ss, SPAN);
                let nsy = n / ss + SPAN + 2;
                let mut up = vec![C::default(); nsy * ss];
                for j in 0..nsy {
                    let q = self.rng_ch.next_u64();
                    up[j * ss] = C::new(
                        if q & 1 == 0 { 1.0 } else { -1.0 },
                        if q & 2 == 0 { 1.0 } else { -1.0 },
                    )
                    .scale(0.5f64.sqrt());
                }
                let iv = conv(&up, &h);
                let a = (pi_ * ss as f64).sqrt();
                for (i, v) in x.iter_mut().enumerate() {
                    *v += iv[i + h.len() / 2] * C::expj(2.0 * PI * fi * i as f64).scale(a);
                }
            }
        }
        // 7. AWGN + impulsive noise
        for v in x.iter_mut() {
            *v += self.rng_ch.cgauss(noise_var);
        }
        let ir = p[IMP_RATE] / 10000.0;
        if ir > 0.0 {
            let amp = psig * undb(p[IMP_LEVEL]);
            let mut i = 0;
            while i < n {
                if self.rng_ch.uniform() < ir {
                    let len = (sym / 2.0).max(2.0) as usize;
                    for kk in 0..len {
                        if i + kk < n {
                            let dec = (-(kk as f64) / (len as f64 / 3.0)).exp();
                            x[i + kk] += self.rng_ch.cgauss(amp * dec * dec);
                        }
                    }
                    i += len;
                }
                i += 1;
            }
        }
        (x, d_bw, db(fade_acc / n as f64))
    }

    fn decode_message(&mut self, nb_frame: usize) {
        let fec = self.fec();
        let c = if self.p[ILV] > 0.5 {
            deinterleave(&self.rx_coded, ILV_COLS, self.fec_len)
        } else {
            self.rx_coded[..self.fec_len.min(self.rx_coded.len())].to_vec()
        };
        let dec = fec.decode(&c, self.msg_bits.len());
        let mut perr = 0usize;
        let mut emap = Vec::with_capacity(dec.len().min(4096));
        for (i, (&a, &b)) in dec.iter().zip(self.msg_bits.iter()).enumerate() {
            if a != b {
                perr += 1;
            }
            if i < 4096 {
                emap.push(a as f32);
            }
        }
        // count post-decoding errors only once the whole coded message has been received
        self.filled += nb_frame;
        if self.filled >= self.coded.len() {
            let frac = (nb_frame as f64 / self.coded.len() as f64).min(1.0);
            self.st_perr += perr as f64 * frac;
            self.st_pbits += self.msg_bits.len() as f64 * frac;
        }
        self.m[M_BER_POST] = self.st_perr / self.st_pbits.max(1.0);
        self.m[M_POST_ERR] = self.st_perr;
        self.m[M_POST_BITS] = self.st_pbits;
        self.out[O_ERRMAP] = emap;
        self.out[O_MSG_REF] = self.msg_bits.iter().take(4096).map(|&b| b as f32).collect();
        match self.p[SRC] as i32 {
            s if s == 0 || s >= 3 => {
                let bytes = if let Some(h) = &self.huff {
                    h.decode(&dec, self.text.len())
                } else {
                    bits_to_bytes(&dec)
                };
                let mut ce = 0;
                for i in 0..self.text.len() {
                    if bytes.get(i) != Some(&self.text[i]) {
                        ce += 1;
                    }
                }
                self.m[M_CHAR_ERR] = ce as f64;
                self.m[M_RX_TEXT_LEN] = bytes.len() as f64;
                self.out[O_RX_TEXT] = bytes.iter().map(|&b| b as f32).collect();
            }
            2 => {
                let nbits = (self.p[PCM_BITS] as u32).clamp(1, 16);
                let mu = self.p[PCM_MULAW] > 0.5;
                let mut rx = Vec::with_capacity(PCM_NS);
                for i in 0..PCM_NS {
                    let mut q = 0u32;
                    for b in 0..nbits as usize {
                        q = (q << 1) | dec[i * nbits as usize + b] as u32;
                    }
                    rx.push(Self::pcm_value(q, nbits, mu));
                }
                self.pcm_display(&rx);
            }
            _ => {}
        }
    }

    fn pcm_display(&mut self, rx: &[f64]) {
        let fs = self.p[PCM_FS].max(500.0);
        let kind = self.p[MSG_TYPE] as i32;
        let f = self.p[MSG_FREQ];
        let nshow = 40;
        let ov = 16;
        let mut cont = vec![];
        let mut rec = vec![];
        for i in 0..nshow * ov {
            let t = i as f64 / ov as f64;
            cont.push(message(kind, f, t / fs) as f32);
            // windowed-sinc reconstruction (ideal LPF at fs/2)
            let mut acc = 0.0;
            let c = t.round() as i64;
            for kk in (c - 24).max(0)..(c + 25).min(rx.len() as i64) {
                let x = t - kk as f64;
                let sinc = if x.abs() < 1e-9 {
                    1.0
                } else {
                    (PI * x).sin() / (PI * x)
                };
                let w = 0.5 + 0.5 * (PI * x / 25.0).cos();
                acc += rx[kk as usize] * sinc * w;
            }
            rec.push(acc as f32);
        }
        self.out[O_MSG_CONT] = cont;
        self.out[O_PCM_REC] = rec;
        self.out[O_PCM_TX] = self.pcm_q.iter().take(nshow).map(|&v| v as f32).collect();
        self.out[O_PCM_RX] = rx.iter().take(nshow).map(|&v| v as f32).collect();
        self.out[O_MSG_ORIG] = self.pcm_x.iter().take(nshow).map(|&v| v as f32).collect();
        self.out[O_PCM_AUDIO] = rx.iter().map(|&v| v as f32).collect();
        let sig: f64 = self.pcm_x.iter().map(|v| v * v).sum();
        let nq: f64 = self
            .pcm_x
            .iter()
            .zip(self.pcm_q.iter())
            .map(|(a, b)| (a - b).powi(2))
            .sum();
        let nr: f64 = self
            .pcm_x
            .iter()
            .zip(rx.iter())
            .map(|(a, b)| (a - b).powi(2))
            .sum();
        self.m[M_PCM_SQNR] = db(sig / nq.max(1e-30));
        self.m[M_PCM_SNR] = db(sig / nr.max(1e-30));
    }

    // ================================================================= ANALOG
    fn step_analog(&mut self) {
        let fs = AN_FS;
        let n = AN_N;
        let gd = 512usize; // guard samples on each side (overlapping blocks → no edge transients)
        let ne = n + 2 * gd;
        let w = AN_W;
        let kind = self.p[MSG_TYPE] as i32;
        let fm = self.p[MSG_FREQ];
        let modt = self.p[AN_MOD] as i32;
        let mu = self.p[AM_MU];
        let dev = self.p[FM_DEV];
        let kp = self.p[PM_KP];
        let lp_msg = lowpass_taps(w / fs, 129);
        let t_start = self.an_t - gd as f64 / fs;
        let raw: Vec<f64> = (0..ne)
            .map(|i| message(kind, fm, t_start + i as f64 / fs))
            .collect();
        let msg = filter_same_real(&raw, &lp_msg);
        self.an_t += n as f64 / fs;
        let pm: f64 = msg[gd..gd + n].iter().map(|v| v * v).sum::<f64>() / n as f64;
        let mh = hilbert_fft(&msg);
        let mut s: Vec<C> = match modt {
            0 => msg.iter().map(|&v| C::new(1.0 + mu * v, 0.0)).collect(),
            1 => msg.iter().map(|&v| C::new(v, 0.0)).collect(),
            2 => msg
                .iter()
                .zip(mh.iter())
                .map(|(&a, &b)| C::new(a, b))
                .collect(),
            3 => msg
                .iter()
                .zip(mh.iter())
                .map(|(&a, &b)| C::new(a, -b))
                .collect(),
            4 => {
                let k = 2.0 * PI * dev / fs;
                let mut cum = vec![0.0; ne];
                let mut acc = 0.0;
                for i in 0..ne {
                    acc += msg[i];
                    cum[i] = acc;
                }
                let base = cum[gd];
                let v: Vec<C> = cum
                    .iter()
                    .map(|&c| C::expj(self.fm_phase + k * (c - base)))
                    .collect();
                self.fm_phase = wrap_pi(self.fm_phase + k * (cum[gd + n] - base));
                v
            }
            _ => msg.iter().map(|&v| C::expj(kp * v)).collect(),
        };
        let pnom = match modt {
            0 => 1.0 + mu * mu * pm,
            1 => pm,
            2 | 3 => 2.0 * pm,
            _ => 1.0,
        };
        let sc = 1.0 / pnom.max(1e-9).sqrt();
        for v in s.iter_mut() {
            *v = v.scale(sc);
        }
        // PA / DAC
        if self.p[PA_ON] > 0.5 {
            let asat = undb(self.p[PA_IBO]).sqrt();
            for c in s.iter_mut() {
                let r = c.abs();
                if r > 0.0 {
                    let x = r / asat;
                    let g = 1.0 / (1.0 + x.powi(4)).powf(0.25);
                    *c = *c * C::expj((PI / 12.0) * x * x / (1.0 + x * x)).scale(g);
                }
            }
        }
        let dac_bits = self.p[DAC_BITS] as u32;
        if dac_bits > 0 {
            for c in s.iter_mut() {
                *c = C::new(quantize(c.re, dac_bits, 3.0), quantize(c.im, dac_bits, 3.0));
            }
        }
        let sv = &s[gd..gd + n];
        let pmax = sv.iter().map(|c| c.norm2()).fold(0.0, f64::max);
        let pmean = sv.iter().map(|c| c.norm2()).sum::<f64>() / n as f64;
        self.m[M_PAPR] = db(pmax / pmean.max(1e-30));
        // channel (delay unit: 1/(4 kHz))
        let sym = fs / 4000.0;
        let mut rot = vec![];
        let (mut r, d_bw, fdb) = self.channel(&s, sym, fs, self.m[M_NOISE_VAR], &mut rot, Some(n));
        r.truncate(ne);
        self.m[M_FADE_DB] = fdb;
        let adc_bits = self.p[ADC_BITS] as u32;
        if adc_bits > 0 {
            let pr = r.iter().map(|c| c.norm2()).sum::<f64>() / r.len() as f64;
            let fsc = 3.0 * pr.sqrt();
            for c in r.iter_mut() {
                *c = C::new(quantize(c.re, adc_bits, fsc), quantize(c.im, adc_bits, fsc));
            }
        }
        let ptx = welch(&s[gd..gd + n], NFFT);
        let prx = welch(&r[gd..gd + n], NFFT);
        let a = if self.frames < 1.0 { 0.0 } else { 0.8 };
        for i in 0..NFFT {
            self.psd_tx[i] = a * self.psd_tx[i] + (1.0 - a) * ptx[i];
            self.psd_rx[i] = a * self.psd_rx[i] + (1.0 - a) * prx[i];
        }
        self.export_psd(1.0, fs);
        // Rx IF filter (pre-detection bandwidth B_T)
        let bt = self.m[M_AN_BT];
        let rr: Vec<C> = match modt {
            2 | 3 => {
                let sgn = if modt == 2 { 1.0 } else { -1.0 };
                let sh: Vec<C> = r
                    .iter()
                    .enumerate()
                    .map(|(i, v)| *v * C::expj(-sgn * PI * w * i as f64 / fs))
                    .collect();
                let f = filter_same(&sh, &lowpass_taps(w / 2.0 / fs * 1.08, 257));
                f.iter()
                    .enumerate()
                    .map(|(i, v)| *v * C::expj(sgn * PI * w * i as f64 / fs))
                    .collect()
            }
            _ => filter_same(&r, &lowpass_taps((bt / 2.0 / fs * 1.08).min(0.49), 129)),
        };
        // carrier synchronisation
        let cmode = self.p[RX_CARRIER] as i32;
        let envelope = self.p[AN_DET] < 0.5 && modt <= 3;
        let bn = self.p[PLL_BW].clamp(1e-4, 0.2) * 0.2;
        let zeta = 0.707;
        let th = bn / (zeta + 0.25 / zeta);
        let kpl = 4.0 * zeta * th / (1.0 + 2.0 * zeta * th + th * th);
        let kil = 4.0 * th * th / (1.0 + 2.0 * zeta * th + th * th);
        let mut dr = Vec::with_capacity(ne);
        let mut pe2 = 0.0;
        let mut saved = (self.pll_phase, self.pll_freq);
        for (i, &v) in rr.iter().enumerate() {
            if i == n {
                saved = (self.pll_phase, self.pll_freq);
            }
            let corr = match cmode {
                0 => {
                    let idx = ((i as f64) - d_bw)
                        .round()
                        .clamp(0.0, (rot.len() - 1) as f64) as usize;
                    C::expj(-rot[idx])
                }
                1 => C::new(1.0, 0.0),
                _ => C::expj(-self.pll_phase),
            };
            let z = v * corr;
            if cmode == 2 && v.norm2() > 1e-12 && modt != 2 && modt != 3 && modt != 4 {
                let e = match modt {
                    1 => 0.5 * wrap_pi((z * z).arg()),
                    _ => z.arg(),
                };
                if i >= gd && i < gd + n {
                    pe2 += e * e;
                }
                self.pll_freq += kil * e;
                self.pll_phase = wrap_pi(self.pll_phase + kpl * e + self.pll_freq);
            }
            dr.push(z);
        }
        self.pll_phase = saved.0;
        self.pll_freq = saved.1;
        let pll_used = cmode == 2 && modt != 2 && modt != 3 && modt != 4;
        self.m[M_PLL_ERR] = if pll_used {
            (pe2 / n as f64).sqrt() * 180.0 / PI
        } else {
            f64::NAN
        };
        self.m[M_CFO_EST] = if pll_used {
            self.pll_freq * fs / (2.0 * PI)
        } else {
            f64::NAN
        };
        // demodulation
        let len = dr.len();
        let mut y: Vec<f64> = match modt {
            // discriminator: backward phase difference matches the modulator's integrator exactly
            4 => (0..len)
                .map(|i| {
                    (dr[i] * dr[i.saturating_sub(1)].conj()).arg() * fs / (2.0 * PI * dev.max(1.0))
                })
                .collect(),
            5 => {
                let mut v = Vec::with_capacity(len);
                let mut acc = dr[0].arg();
                v.push(acc);
                for i in 1..len {
                    acc += (dr[i] * dr[i - 1].conj()).arg();
                    v.push(acc / kp.max(1e-3));
                }
                v
            }
            _ => {
                if envelope {
                    dr.iter().map(|z| z.abs()).collect()
                } else {
                    dr.iter().map(|z| z.re).collect()
                }
            }
        };
        let mean = y[gd..gd + n].iter().sum::<f64>() / n as f64;
        for v in y.iter_mut() {
            *v -= mean;
        }
        let y = filter_same_real(&y, &lp_msg);
        // align with message (search lag), DC-free LS gain, output SNR
        let w0 = gd + 64;
        let w1 = gd + n - 64;
        let mm = msg[w0..w1].iter().sum::<f64>() / (w1 - w0) as f64;
        let mut best = (f64::MIN, 0i64);
        for lag in -40i64..=40 {
            let mut c = 0.0;
            for i in w0..w1 {
                c += (msg[i] - mm) * y[(i as i64 + lag) as usize];
            }
            if c.abs() > best.0 {
                best = (c.abs(), lag);
            }
        }
        let lag = best.1;
        let at = |i: usize| y[(i as i64 + lag) as usize];
        let ym = (w0..w1).map(at).sum::<f64>() / (w1 - w0) as f64;
        let mut num = 0.0;
        let mut den = 0.0;
        for i in w0..w1 {
            num += (msg[i] - mm) * (at(i) - ym);
            den += (at(i) - ym).powi(2);
        }
        let g = num / den.max(1e-30);
        let mut es = 0.0;
        let mut ps = 0.0;
        for i in w0..w1 {
            let e = (msg[i] - mm) - g * (at(i) - ym);
            es += e * e;
            ps += (msg[i] - mm).powi(2);
        }
        self.an_snr_acc.0 += ps;
        self.an_snr_acc.1 += es;
        self.m[M_AN_SNR_OUT] = db(self.an_snr_acc.0 / self.an_snr_acc.1.max(1e-30));
        let gam = undb(self.m[M_AN_GAMMA]);
        let mpk = msg[gd..gd + n]
            .iter()
            .fold(0.0f64, |a, &b| a.max(b.abs()))
            .max(1e-9);
        let pmn = pm / (mpk * mpk);
        self.m[M_AN_SNR_TH] = db(match modt {
            0 => mu * mu * pm / (1.0 + mu * mu * pm) * gam,
            1 | 2 | 3 => gam,
            4 => 3.0 * (dev / w).powi(2) * pmn * gam,
            _ => kp * kp * pm * gam,
        });
        self.m[M_DELTA_F] = dev;
        // outputs
        let nshow = 1024;
        let o0 = gd + 256;
        self.out[O_MSG_ORIG] = msg[o0..o0 + nshow].iter().map(|&v| v as f32).collect();
        self.out[O_MSG_OUT] = (o0..o0 + nshow).map(|i| (g * at(i)) as f32).collect();
        self.out[O_AUDIO] = (gd..gd + n)
            .map(|i| (g * at(i)).clamp(-1.5, 1.5) as f32)
            .collect();
        self.out[O_AUDIO_ORIG] = msg[gd..gd + n].iter().map(|&v| v as f32).collect();
        let mut ph = vec![];
        for i in (gd..gd + n).step_by(3).take(1200) {
            push_c(&mut ph, dr[i]);
        }
        self.out[O_RX_CONST] = ph;
        let mut tph = vec![];
        for i in (gd..gd + n).step_by(3).take(1200) {
            push_c(&mut tph, s[i]);
        }
        self.out[O_TX_CONST] = tph;
        self.out[O_RX_PRE].clear();
        self.out[O_EYE].clear();
        self.m[M_EYE_NTR] = 0.0;
        // passband views: 6 ms window, visual IF 10 kHz, x4 interpolation
        let wv = (gd + 512) as f64;
        let nw = 288;
        let up = 4;
        let fif = 10000.0;
        let mut tw = vec![];
        let mut rw = vec![];
        for i in 0..nw * up {
            let t = i as f64 / up as f64;
            let ph = 2.0 * PI * fif * t / fs;
            tw.push((interp(&s, wv + t) * C::expj(ph)).re as f32);
            rw.push((interp(&r, wv + t + d_bw) * C::expj(ph)).re as f32);
        }
        self.out[O_TX_WAVE] = tw;
        self.out[O_RX_WAVE] = rw;
        let mut bb = vec![];
        for i in 0..nw {
            push_c(&mut bb, interp(&s, wv + i as f64));
        }
        self.out[O_TX_BB] = bb;
        let mut rbb = vec![];
        for i in 0..nw {
            push_c(&mut rbb, dr[(wv as usize + i).min(dr.len() - 1)]);
        }
        self.out[O_RX_BB] = rbb;
        // probe (analog): 0 message, 4 modulated, 5 channel out, 6 IF filtered, 7 demod
        let probe = self.p[PROBE] as i32;
        let sig: Vec<C> = match probe {
            0 | 1 | 2 => msg[gd..gd + n].iter().map(|&v| C::new(v, 0.0)).collect(),
            3 | 4 => s[gd..gd + n].to_vec(),
            5 => r[gd..gd + n].to_vec(),
            6 => rr[gd..gd + n].to_vec(),
            _ => (gd..gd + n).map(|i| C::new(g * at(i), 0.0)).collect(),
        };
        let mut a = vec![];
        for i in 0..480 {
            push_c(&mut a, sig[512 + i]);
        }
        let pz = welch(&sig, 256);
        let ptot: f64 = pz.iter().sum::<f64>().max(1e-30);
        self.out[O_PROBE_A] = a;
        self.out[O_PROBE_B].clear();
        self.out[O_PROBE_PSD] = pz.iter().map(|&v| db(v / ptot) as f32).collect();
        self.m[M_PROBE_KIND] = 3.0;
        self.m[M_PROBE_N] = 960.0;
        self.export_hfreq(sym);
        self.m[M_SYNC_LOCK] = if self.m[M_PLL_ERR].is_nan() || self.m[M_PLL_ERR] < 20.0 {
            1.0
        } else {
            0.0
        };
    }
}

impl Default for Sim {
    fn default() -> Self {
        Sim::new()
    }
}

// ===================================================================== FFI
#[no_mangle]
pub extern "C" fn sl_init() {
    with(|_| {});
}
#[no_mangle]
pub extern "C" fn sl_params_ptr() -> *mut f64 {
    with(|s| s.p.as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn sl_metrics_ptr() -> *const f64 {
    with(|s| s.m.as_ptr())
}
#[no_mangle]
pub extern "C" fn sl_apply() {
    with(|s| s.apply());
}
#[no_mangle]
pub extern "C" fn sl_step(n: u32) {
    with(|s| {
        for _ in 0..n.max(1) {
            s.step();
        }
    });
}
#[no_mangle]
pub extern "C" fn sl_reset_stats() {
    with(|s| s.reset_stats());
}
#[no_mangle]
pub extern "C" fn sl_out_ptr(id: u32) -> *const f32 {
    with(|s| {
        s.out
            .get(id as usize)
            .map(|v| v.as_ptr())
            .unwrap_or(std::ptr::null())
    })
}
#[no_mangle]
pub extern "C" fn sl_out_len(id: u32) -> u32 {
    with(|s| s.out.get(id as usize).map(|v| v.len() as u32).unwrap_or(0))
}
#[no_mangle]
pub extern "C" fn sl_text_alloc(len: u32) -> *mut u8 {
    with(|s| {
        s.text_stage = vec![0u8; len as usize];
        s.text_stage.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn sl_text_commit() {
    with(|s| {
        let t = std::mem::take(&mut s.text_stage);
        if t != s.text {
            s.text = if t.is_empty() { b" ".to_vec() } else { t };
            s.text_changed = true;
        }
        s.apply();
    });
}
#[no_mangle]
pub extern "C" fn sl_mod_count() -> u32 {
    MODS.len() as u32
}
#[no_mangle]
pub extern "C" fn sl_ber_axis(i: u32) -> f64 {
    BER_X0 + i as f64 * BER_DX
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(modi: usize, ebn0: f64, frames: usize, cfg: impl Fn(&mut Sim)) -> Sim {
        let mut s = Sim::new();
        s.p[MOD] = modi as f64;
        s.p[EBN0] = ebn0;
        s.p[SRC] = 1.0;
        cfg(&mut s);
        s.apply();
        for _ in 0..frames {
            s.step();
        }
        s
    }

    #[test]
    fn ber_matches_theory_awgn() {
        for (mi, eb) in [
            (3usize, 6.0),
            (4, 6.0),
            (5, 10.0),
            (7, 10.0),
            (9, 14.0),
            (14, 12.0),
            (1, 12.0),
        ] {
            for tm in [0.0, 2.0] {
                let s = run(mi, eb, 60, |s| {
                    s.p[RX_TIMING] = tm;
                    s.p[RX_CARRIER] = tm;
                });
                let th = s.m[M_BER_TH];
                let ber = s.m[M_BER];
                println!(
                    "{} Eb/N0={} sync={} BER={:.3e} th={:.3e}",
                    MODS[mi].name, eb, tm, ber, th
                );
                assert!(
                    ber < th * 3.0 + 1e-4 && ber > th * 0.3 - 1e-4,
                    "{} ber {} th {}",
                    MODS[mi].name,
                    ber,
                    th
                );
            }
        }
    }

    #[test]
    fn fsk_ber() {
        let s = run(16, 10.0, 60, |s| s.p[RX_TIMING] = 0.0);
        println!("2FSK BER {:.3e} th {:.3e}", s.m[M_BER], s.m[M_BER_TH]);
        assert!(s.m[M_BER] < s.m[M_BER_TH] * 3.0 + 1e-4);
        let s = run(17, 10.0, 40, |s| s.p[RX_TIMING] = 2.0);
        println!("4FSK BER {:.3e} th {:.3e}", s.m[M_BER], s.m[M_BER_TH]);
        assert!(s.m[M_BER] < s.m[M_BER_TH] * 3.0 + 1e-3);
    }

    #[test]
    fn sync_with_impairments() {
        let s = run(4, 30.0, 30, |s| {
            s.p[CFO] = 3000.0;
            s.p[PHASE] = 70.0;
            s.p[TOFS] = 0.37;
            s.p[PPM] = 100.0;
        });
        println!(
            "QPSK impaired BER {:.3e} timing {:.3} cfo {:.1}",
            s.m[M_BER], s.m[M_TIM_EST], s.m[M_CFO_EST]
        );
        assert!(s.m[M_BER] < 1e-3);
    }

    #[test]
    fn equalizer_multipath() {
        let s = run(7, 30.0, 40, |s| {
            s.p[MP_ON] = 1.0;
            s.p[MP_DELAY] = 1.0;
            s.p[MP_GAIN] = -4.0;
            s.p[RX_EQ] = 1.0;
        });
        let mut s = s;
        s.reset_stats();
        for _ in 0..20 {
            s.step();
        }
        println!(
            "16QAM multipath+EQ BER {:.3e} MER {:.1}",
            s.m[M_BER], s.m[M_MER]
        );
        assert!(s.m[M_BER] < 1e-3);
    }

    #[test]
    fn text_roundtrip_fec() {
        let s = run(4, 4.0, 30, |s| {
            s.p[SRC] = 0.0;
            s.p[FEC] = 3.0;
            s.p[ILV] = 1.0;
        });
        println!(
            "post-FEC BER {:.3e} raw {:.3e}",
            s.m[M_BER_POST], s.m[M_BER]
        );
        assert!(s.m[M_BER_POST] < s.m[M_BER]);
        let s = run(9, 25.0, 10, |s| {
            s.p[SRC] = 0.0;
            s.p[SRC_CODE] = 1.0;
        });
        let rx: Vec<u8> = s.out[O_RX_TEXT].iter().map(|&v| v as u8).collect();
        assert_eq!(rx, s.text);
    }

    #[test]
    fn pcm_and_analog() {
        let s = run(4, 20.0, 10, |s| {
            s.p[SRC] = 2.0;
        });
        println!("PCM SQNR {:.1} SNR {:.1}", s.m[M_PCM_SQNR], s.m[M_PCM_SNR]);
        assert!(s.m[M_PCM_SQNR] > 30.0);
        for am in 0..6 {
            let s = run(4, 30.0, 6, |s| {
                s.p[MODE] = 1.0;
                s.p[AN_MOD] = am as f64;
                s.p[MSG_TYPE] = 0.0;
                s.p[MSG_FREQ] = 1000.0;
                s.p[AN_DET] = 1.0;
            });
            println!(
                "analog {} SNRout {:.1} th {:.1}",
                am, s.m[M_AN_SNR_OUT], s.m[M_AN_SNR_TH]
            );
            assert!(s.m[M_AN_SNR_OUT] > 15.0, "analog mod {}", am);
        }
    }
}
