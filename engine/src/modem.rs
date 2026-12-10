//! Constellations, bit mapping (Gray / natural), demapping and AWGN theory.
use crate::dsp::{qfunc, C};
use std::f64::consts::PI;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Ook,
    Ask,
    Psk,
    Qam,
    Apsk,
    Fsk,
}

pub struct ModDef {
    pub name: &'static str,
    pub kind: Kind,
    pub m: usize,
}

/// Modulation catalogue. Index = parameter value used by the UI.
pub const MODS: &[ModDef] = &[
    ModDef {
        name: "OOK",
        kind: Kind::Ook,
        m: 2,
    },
    ModDef {
        name: "4-ASK",
        kind: Kind::Ask,
        m: 4,
    },
    ModDef {
        name: "8-ASK",
        kind: Kind::Ask,
        m: 8,
    },
    ModDef {
        name: "BPSK",
        kind: Kind::Psk,
        m: 2,
    },
    ModDef {
        name: "QPSK",
        kind: Kind::Psk,
        m: 4,
    },
    ModDef {
        name: "8-PSK",
        kind: Kind::Psk,
        m: 8,
    },
    ModDef {
        name: "16-PSK",
        kind: Kind::Psk,
        m: 16,
    },
    ModDef {
        name: "16-QAM",
        kind: Kind::Qam,
        m: 16,
    },
    ModDef {
        name: "32-QAM",
        kind: Kind::Qam,
        m: 32,
    },
    ModDef {
        name: "64-QAM",
        kind: Kind::Qam,
        m: 64,
    },
    ModDef {
        name: "128-QAM",
        kind: Kind::Qam,
        m: 128,
    },
    ModDef {
        name: "256-QAM",
        kind: Kind::Qam,
        m: 256,
    },
    ModDef {
        name: "1024-QAM",
        kind: Kind::Qam,
        m: 1024,
    },
    ModDef {
        name: "4096-QAM",
        kind: Kind::Qam,
        m: 4096,
    },
    ModDef {
        name: "16-APSK",
        kind: Kind::Apsk,
        m: 16,
    },
    ModDef {
        name: "32-APSK",
        kind: Kind::Apsk,
        m: 32,
    },
    ModDef {
        name: "2-FSK",
        kind: Kind::Fsk,
        m: 2,
    },
    ModDef {
        name: "4-FSK",
        kind: Kind::Fsk,
        m: 4,
    },
    ModDef {
        name: "8-FSK",
        kind: Kind::Fsk,
        m: 8,
    },
];

#[inline]
pub fn gray(i: usize) -> usize {
    i ^ (i >> 1)
}
pub fn inv_gray(mut g: usize) -> usize {
    let mut b = g;
    while g > 0 {
        g >>= 1;
        b ^= g;
    }
    b
}

pub struct Constellation {
    pub kind: Kind,
    pub m: usize,
    pub k: usize,
    /// point for each bit label (index = label)
    pub pts: Vec<C>,
    /// PSK only: phase index of each label, and label of each phase index
    pub psk_idx: Vec<usize>,
    pub psk_lab: Vec<usize>,
    pub psk_off: f64,
    /// labels of the highest-energy points (used for the preamble)
    pub outer: Vec<usize>,
    pub dmin: f64,
    /// distance spectrum for the union bound: (distance, total Hamming weight / (M k))
    pub spec: Vec<(f64, f64)>,
}

impl Constellation {
    pub fn build(def: &ModDef, use_gray: bool) -> Constellation {
        let m = def.m;
        let k = (m as f64).log2().round() as usize;
        let g = |i: usize| if use_gray { gray(i) } else { i };
        let mut pts = vec![C::default(); m];
        let mut psk_idx = vec![];
        let mut psk_lab = vec![];
        let mut psk_off = 0.0;
        match def.kind {
            Kind::Ook => {
                pts[0] = C::new(0.0, 0.0);
                pts[1] = C::new(1.0, 0.0);
            }
            Kind::Ask => {
                for i in 0..m {
                    pts[g(i)] = C::new((2 * i) as f64 - (m - 1) as f64, 0.0);
                }
            }
            Kind::Psk => {
                psk_off = if m == 4 { PI / 4.0 } else { 0.0 };
                psk_idx = vec![0; m];
                psk_lab = vec![0; m];
                for i in 0..m {
                    let lab = g(i);
                    pts[lab] = C::expj(2.0 * PI * i as f64 / m as f64 + psk_off);
                    psk_idx[lab] = i;
                    psk_lab[i] = lab;
                }
            }
            Kind::Qam => {
                if k % 2 == 0 {
                    let l = 1usize << (k / 2);
                    let kh = k / 2;
                    for lab in 0..m {
                        let bi = lab >> kh;
                        let bq = lab & (l - 1);
                        let ii = if use_gray { inv_gray(bi) } else { bi };
                        let qq = if use_gray { inv_gray(bq) } else { bq };
                        pts[lab] = C::new(
                            (2 * ii) as f64 - (l - 1) as f64,
                            (2 * qq) as f64 - (l - 1) as f64,
                        );
                    }
                } else {
                    // cross constellation (32, 128, ...): (L x L) grid minus corners
                    let l = match m {
                        32 => 6,
                        128 => 12,
                        512 => 24,
                        _ => (((m as f64) * 1.125).sqrt()).round() as usize,
                    };
                    let c = (((l * l - m) / 4) as f64).sqrt().round() as usize;
                    // Quadrant-symmetric labeling: 2 MSBs = quadrant (Gray), rest = position in quadrant
                    let half = l / 2;
                    let mut quad_pts: Vec<(i64, i64)> = vec![];
                    for yy in 0..half {
                        for xx in 0..half {
                            // first quadrant coords (positive), index from origin
                            if xx >= half - c && yy >= half - c {
                                continue;
                            }
                            quad_pts.push((xx as i64, yy as i64));
                        }
                    }
                    let per_q = quad_pts.len();
                    let qsign = [(1i64, 1i64), (-1, 1), (-1, -1), (1, -1)];
                    for q in 0..4 {
                        for (j, &(xx, yy)) in quad_pts.iter().enumerate() {
                            let lab = (gray(q) * per_q + j).min(m - 1);
                            let (sx, sy) = qsign[q];
                            pts[lab] =
                                C::new((sx * (2 * xx + 1)) as f64, (sy * (2 * yy + 1)) as f64);
                        }
                    }
                }
            }
            Kind::Apsk => {
                let rings: Vec<(usize, f64, f64)> = if m == 16 {
                    vec![(4, 1.0, PI / 4.0), (12, 2.7, PI / 12.0)]
                } else {
                    vec![(4, 1.0, PI / 4.0), (12, 2.84, PI / 12.0), (16, 5.27, 0.0)]
                };
                let mut lab = 0;
                for (n, r, off) in rings {
                    for i in 0..n {
                        let ph = 2.0 * PI * i as f64 / n as f64 + off;
                        let li = if n.is_power_of_two() { g(i) } else { i };
                        pts[lab + li] = C::expj(ph).scale(r);
                    }
                    lab += n;
                }
            }
            Kind::Fsk => {
                // no I/Q constellation: represent tones on the real axis for display
                for i in 0..m {
                    pts[g(i)] = C::new((2 * i) as f64 - (m - 1) as f64, 0.0);
                }
            }
        }
        if def.kind != Kind::Fsk {
            let p: f64 = pts.iter().map(|c| c.norm2()).sum::<f64>() / m as f64;
            let s = 1.0 / p.sqrt();
            for c in pts.iter_mut() {
                *c = c.scale(s);
            }
        }
        // outer points for preamble
        let emax = pts.iter().map(|c| c.norm2()).fold(0.0, f64::max);
        let mut outer: Vec<usize> = (0..m).filter(|&i| pts[i].norm2() > emax * 0.98).collect();
        if def.kind == Kind::Ook || def.kind == Kind::Ask || def.kind == Kind::Fsk {
            outer = (0..m).collect();
            if def.kind == Kind::Ask {
                outer = (0..m).filter(|&i| pts[i].norm2() > emax * 0.98).collect();
            }
        }
        let mut dmin = f64::MAX;
        let mut spec: Vec<(f64, f64)> = vec![];
        if m <= 256 {
            for i in 0..m {
                for j in (i + 1)..m {
                    dmin = dmin.min((pts[i] - pts[j]).abs());
                }
            }
            let lim = dmin * 1.001;
            let mut acc = 0.0;
            for i in 0..m {
                for j in 0..m {
                    if i != j && (pts[i] - pts[j]).abs() <= lim {
                        acc += (i ^ j).count_ones() as f64;
                    }
                }
            }
            spec.push((dmin, acc / (m as f64 * k as f64)));
        } else {
            let l = (m as f64).sqrt();
            dmin = 2.0 / (2.0 * (m as f64 - 1.0) / 3.0).sqrt();
            let _ = l;
        }
        Constellation {
            kind: def.kind,
            m,
            k,
            pts,
            psk_idx,
            psk_lab,
            psk_off,
            outer,
            dmin,
            spec,
        }
    }

    /// Nearest-neighbour hard decision → label
    #[inline]
    pub fn decide(&self, z: C) -> usize {
        match self.kind {
            Kind::Psk => {
                let m = self.m as f64;
                let a = z.arg() - self.psk_off;
                let i = ((a / (2.0 * PI) * m).round() as i64).rem_euclid(self.m as i64) as usize;
                self.psk_lab[i]
            }
            _ => {
                let mut best = 0;
                let mut bd = f64::MAX;
                for (i, p) in self.pts.iter().enumerate() {
                    let d = (z - *p).norm2();
                    if d < bd {
                        bd = d;
                        best = i;
                    }
                }
                best
            }
        }
    }

    /// Theoretical BER in AWGN (nearest-neighbour union approximation) at Eb/N0 (linear).
    pub fn ber_awgn(&self, ebn0: f64, fsk_h: f64) -> f64 {
        let k = self.k as f64;
        let esn0 = ebn0 * k;
        match self.kind {
            Kind::Fsk => {
                // non-coherent orthogonal M-FSK (exact for h integer)
                let m = self.m;
                let _ = fsk_h;
                let mut ps = 0.0;
                let mut binom = 1.0;
                for n in 1..m {
                    binom = binom * (m - n) as f64 / n as f64;
                    let sgn = if n % 2 == 1 { 1.0 } else { -1.0 };
                    ps += sgn * binom / (n as f64 + 1.0)
                        * (-(n as f64) * esn0 / (n as f64 + 1.0)).exp();
                }
                (ps * (m as f64 / 2.0) / (m as f64 - 1.0)).clamp(0.0, 0.5)
            }
            Kind::Psk if self.m == 2 => qfunc((2.0 * ebn0).sqrt()),
            Kind::Psk if self.m == 4 => qfunc((2.0 * ebn0).sqrt()),
            Kind::Qam if self.spec.is_empty() => {
                // large square Gray QAM closed form
                let m = self.m as f64;
                (4.0 / k * (1.0 - 1.0 / m.sqrt()) * qfunc((3.0 * k * ebn0 / (m - 1.0)).sqrt()))
                    .min(0.5)
            }
            Kind::Ook => qfunc(ebn0.sqrt()),
            _ => {
                // Union bound over nearest neighbours weighted by Hamming distance.
                let n0 = 1.0 / esn0;
                let mut acc = 0.0;
                for &(d, w) in &self.spec {
                    acc += w * qfunc(d / (2.0 * n0).sqrt());
                }
                acc.min(0.5)
            }
        }
    }
}

/// Average BER over Rayleigh fading (numerical integration over exponential SNR pdf).
pub fn ber_rayleigh(c: &Constellation, ebn0_mean: f64, h: f64) -> f64 {
    let n = 400;
    let gmax = ebn0_mean * 20.0;
    let dg = gmax / n as f64;
    let mut acc = 0.0;
    for i in 0..n {
        let g = (i as f64 + 0.5) * dg;
        acc += c.ber_awgn(g, h) * (-g / ebn0_mean).exp() / ebn0_mean * dg;
    }
    acc.min(0.5)
}
