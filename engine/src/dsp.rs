//! Basic DSP primitives: complex numbers, RNG, FFT, FIR design, interpolation.
use std::f64::consts::PI;
use std::ops::{Add, AddAssign, Mul, MulAssign, Neg, Sub, SubAssign};

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct C {
    pub re: f64,
    pub im: f64,
}

impl C {
    #[inline]
    pub const fn new(re: f64, im: f64) -> Self {
        C { re, im }
    }
    #[inline]
    pub fn expj(th: f64) -> Self {
        C::new(th.cos(), th.sin())
    }
    #[inline]
    pub fn conj(self) -> Self {
        C::new(self.re, -self.im)
    }
    #[inline]
    pub fn norm2(self) -> f64 {
        self.re * self.re + self.im * self.im
    }
    #[inline]
    pub fn abs(self) -> f64 {
        self.norm2().sqrt()
    }
    #[inline]
    pub fn arg(self) -> f64 {
        self.im.atan2(self.re)
    }
    #[inline]
    pub fn scale(self, k: f64) -> Self {
        C::new(self.re * k, self.im * k)
    }
}
impl Add for C {
    type Output = C;
    #[inline]
    fn add(self, o: C) -> C {
        C::new(self.re + o.re, self.im + o.im)
    }
}
impl Sub for C {
    type Output = C;
    #[inline]
    fn sub(self, o: C) -> C {
        C::new(self.re - o.re, self.im - o.im)
    }
}
impl Mul for C {
    type Output = C;
    #[inline]
    fn mul(self, o: C) -> C {
        C::new(
            self.re * o.re - self.im * o.im,
            self.re * o.im + self.im * o.re,
        )
    }
}
impl Mul<f64> for C {
    type Output = C;
    #[inline]
    fn mul(self, k: f64) -> C {
        C::new(self.re * k, self.im * k)
    }
}
impl Neg for C {
    type Output = C;
    fn neg(self) -> C {
        C::new(-self.re, -self.im)
    }
}
impl AddAssign for C {
    #[inline]
    fn add_assign(&mut self, o: C) {
        self.re += o.re;
        self.im += o.im;
    }
}
impl SubAssign for C {
    fn sub_assign(&mut self, o: C) {
        self.re -= o.re;
        self.im -= o.im;
    }
}
impl MulAssign for C {
    fn mul_assign(&mut self, o: C) {
        *self = *self * o;
    }
}

/// xorshift64* PRNG with Box–Muller gaussian generator.
pub struct Rng {
    s: u64,
    spare: Option<f64>,
}
impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng {
            s: seed.max(1),
            spare: None,
        }
    }
    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.s;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.s = x;
        x.wrapping_mul(0x2545F4914F6CDD1D)
    }
    /// Uniform in (0,1)
    #[inline]
    pub fn uniform(&mut self) -> f64 {
        ((self.next_u64() >> 11) as f64 + 0.5) / (1u64 << 53) as f64
    }
    #[inline]
    pub fn bit(&mut self) -> u8 {
        (self.next_u64() >> 63) as u8
    }
    pub fn below(&mut self, n: usize) -> usize {
        (self.uniform() * n as f64) as usize % n.max(1)
    }
    /// Standard normal N(0,1)
    pub fn gauss(&mut self) -> f64 {
        if let Some(v) = self.spare.take() {
            return v;
        }
        let u1 = self.uniform();
        let u2 = self.uniform();
        let r = (-2.0 * u1.ln()).sqrt();
        let th = 2.0 * PI * u2;
        self.spare = Some(r * th.sin());
        r * th.cos()
    }
    /// Circular complex gaussian with total variance `var` (var/2 per dimension)
    #[inline]
    pub fn cgauss(&mut self, var: f64) -> C {
        let s = (var * 0.5).sqrt();
        C::new(self.gauss() * s, self.gauss() * s)
    }
}

/// In-place radix-2 FFT. `buf.len()` must be a power of two.
pub fn fft(buf: &mut [C], inverse: bool) {
    let n = buf.len();
    if n <= 1 {
        return;
    }
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            buf.swap(i, j);
        }
    }
    let mut len = 2;
    let sign = if inverse { 1.0 } else { -1.0 };
    while len <= n {
        let ang = sign * 2.0 * PI / len as f64;
        let wl = C::expj(ang);
        let mut i = 0;
        while i < n {
            let mut w = C::new(1.0, 0.0);
            for k in 0..len / 2 {
                let u = buf[i + k];
                let v = buf[i + k + len / 2] * w;
                buf[i + k] = u + v;
                buf[i + k + len / 2] = u - v;
                w = w * wl;
            }
            i += len;
        }
        len <<= 1;
    }
    if inverse {
        let k = 1.0 / n as f64;
        for v in buf.iter_mut() {
            *v = v.scale(k);
        }
    }
}

fn normalize_energy(h: &mut [f64]) {
    let e: f64 = h.iter().map(|v| v * v).sum();
    if e > 0.0 {
        let k = 1.0 / e.sqrt();
        for v in h.iter_mut() {
            *v *= k;
        }
    }
}

/// Root raised cosine, unit energy, span in symbols (total), sps samples/symbol.
pub fn rrc_taps(alpha: f64, sps: usize, span: usize) -> Vec<f64> {
    let n = span * sps + 1;
    let mid = (n / 2) as f64;
    let a = alpha.max(1e-4);
    let mut h = vec![0.0; n];
    for (i, hv) in h.iter_mut().enumerate() {
        let t = (i as f64 - mid) / sps as f64;
        *hv = if t.abs() < 1e-9 {
            1.0 - a + 4.0 * a / PI
        } else if ((4.0 * a * t).abs() - 1.0).abs() < 1e-9 {
            a / 2f64.sqrt()
                * ((1.0 + 2.0 / PI) * (PI / (4.0 * a)).sin()
                    + (1.0 - 2.0 / PI) * (PI / (4.0 * a)).cos())
        } else {
            ((PI * t * (1.0 - a)).sin() + 4.0 * a * t * (PI * t * (1.0 + a)).cos())
                / (PI * t * (1.0 - (4.0 * a * t).powi(2)))
        };
    }
    normalize_energy(&mut h);
    h
}

/// Raised cosine (Nyquist) pulse, unit energy.
pub fn rc_taps(alpha: f64, sps: usize, span: usize) -> Vec<f64> {
    let n = span * sps + 1;
    let mid = (n / 2) as f64;
    let a = alpha.max(1e-4);
    let mut h = vec![0.0; n];
    for (i, hv) in h.iter_mut().enumerate() {
        let t = (i as f64 - mid) / sps as f64;
        let sinc = if t.abs() < 1e-12 {
            1.0
        } else {
            (PI * t).sin() / (PI * t)
        };
        let den = 1.0 - (2.0 * a * t).powi(2);
        *hv = if den.abs() < 1e-9 {
            PI / 4.0 * sinc
        } else {
            sinc * (PI * a * t).cos() / den
        };
    }
    normalize_energy(&mut h);
    h
}

/// Rectangular NRZ pulse, unit energy, `sps` taps.
pub fn rect_taps(sps: usize) -> Vec<f64> {
    vec![1.0 / (sps as f64).sqrt(); sps]
}

/// Windowed-sinc (Blackman) low-pass, DC gain 1. `fc` = cutoff / fs (0..0.5).
pub fn lowpass_taps(fc: f64, ntaps: usize) -> Vec<f64> {
    let n = ntaps | 1;
    let mid = (n / 2) as f64;
    let mut h = vec![0.0; n];
    let mut sum = 0.0;
    for (i, hv) in h.iter_mut().enumerate() {
        let x = i as f64 - mid;
        let s = if x.abs() < 1e-12 {
            2.0 * fc
        } else {
            (2.0 * PI * fc * x).sin() / (PI * x)
        };
        let w = 0.42 - 0.5 * (2.0 * PI * i as f64 / (n - 1) as f64).cos()
            + 0.08 * (4.0 * PI * i as f64 / (n - 1) as f64).cos();
        *hv = s * w;
        sum += *hv;
    }
    for v in h.iter_mut() {
        *v /= sum;
    }
    h
}

/// Hilbert transformer FIR (odd length, Hamming window).
pub fn hilbert_taps(ntaps: usize) -> Vec<f64> {
    let n = ntaps | 1;
    let mid = (n / 2) as i64;
    (0..n)
        .map(|i| {
            let k = i as i64 - mid;
            let w = 0.54 - 0.46 * (2.0 * PI * i as f64 / (n - 1) as f64).cos();
            if k % 2 == 0 {
                0.0
            } else {
                2.0 / (PI * k as f64) * w
            }
        })
        .collect()
}

/// Full linear convolution of complex signal with real taps (len x + len h - 1).
pub fn conv(x: &[C], h: &[f64]) -> Vec<C> {
    if x.is_empty() || h.is_empty() {
        return x.to_vec();
    }
    let n = x.len() + h.len() - 1;
    let mut y = vec![C::default(); n];
    for (i, &xv) in x.iter().enumerate() {
        if xv.re == 0.0 && xv.im == 0.0 {
            continue;
        }
        for (k, &hk) in h.iter().enumerate() {
            let o = &mut y[i + k];
            o.re += xv.re * hk;
            o.im += xv.im * hk;
        }
    }
    y
}

/// "Same"-aligned filtering: output[n] corresponds to input[n] (delay compensated).
pub fn filter_same(x: &[C], h: &[f64]) -> Vec<C> {
    let d = h.len() / 2;
    let y = conv(x, h);
    y[d..d + x.len()].to_vec()
}

pub fn filter_same_real(x: &[f64], h: &[f64]) -> Vec<f64> {
    let cx: Vec<C> = x.iter().map(|&v| C::new(v, 0.0)).collect();
    filter_same(&cx, h).iter().map(|c| c.re).collect()
}

/// Catmull-Rom cubic interpolation of a complex sequence at fractional index t.
#[inline]
pub fn interp(x: &[C], t: f64) -> C {
    let n = x.len() as i64;
    if n == 0 {
        return C::default();
    }
    let i = t.floor() as i64;
    let f = t - i as f64;
    let g = |k: i64| -> C {
        if k < 0 || k >= n {
            C::default()
        } else {
            x[k as usize]
        }
    };
    let p0 = g(i - 1);
    let p1 = g(i);
    let p2 = g(i + 1);
    let p3 = g(i + 2);
    let f2 = f * f;
    let f3 = f2 * f;
    let a = -0.5 * f3 + f2 - 0.5 * f;
    let b = 1.5 * f3 - 2.5 * f2 + 1.0;
    let c = -1.5 * f3 + 2.0 * f2 + 0.5 * f;
    let d = 0.5 * f3 - 0.5 * f2;
    p0 * a + p1 * b + p2 * c + p3 * d
}

/// Welch PSD (Hann, 50% overlap), fft-shifted, normalised so that sum(bins) = mean power.
pub fn welch(x: &[C], nfft: usize) -> Vec<f64> {
    let mut acc = vec![0.0; nfft];
    if x.len() < nfft {
        return acc;
    }
    let win: Vec<f64> = (0..nfft)
        .map(|i| 0.5 - 0.5 * (2.0 * PI * i as f64 / nfft as f64).cos())
        .collect();
    let wpow: f64 = win.iter().map(|w| w * w).sum();
    let mut segs = 0;
    let mut start = 0;
    let mut buf = vec![C::default(); nfft];
    while start + nfft <= x.len() {
        for i in 0..nfft {
            buf[i] = x[start + i].scale(win[i]);
        }
        fft(&mut buf, false);
        for i in 0..nfft {
            acc[i] += buf[i].norm2();
        }
        segs += 1;
        start += nfft / 2;
    }
    let k = 1.0 / (segs as f64 * wpow * nfft as f64);
    let mut out = vec![0.0; nfft];
    for i in 0..nfft {
        out[i] = acc[(i + nfft / 2) % nfft] * k;
    }
    out
}

/// Complementary error function (Numerical Recipes, ~1e-7 rel accuracy).
pub fn erfc(x: f64) -> f64 {
    let z = x.abs();
    let t = 1.0 / (1.0 + 0.5 * z);
    let r = t
        * (-z * z - 1.26551223
            + t * (1.00002368
                + t * (0.37409196
                    + t * (0.09678418
                        + t * (-0.18628806
                            + t * (0.27886807
                                + t * (-1.13520398
                                    + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))))
            .exp();
    if x >= 0.0 {
        r
    } else {
        2.0 - r
    }
}

#[inline]
pub fn qfunc(x: f64) -> f64 {
    0.5 * erfc(x / 2f64.sqrt())
}

#[inline]
pub fn db(x: f64) -> f64 {
    10.0 * x.max(1e-300).log10()
}
#[inline]
pub fn undb(x: f64) -> f64 {
    10f64.powf(x / 10.0)
}

#[inline]
pub fn wrap_pi(mut a: f64) -> f64 {
    while a > PI {
        a -= 2.0 * PI;
    }
    while a < -PI {
        a += 2.0 * PI;
    }
    a
}

/// Uniform mid-rise quantiser of a real value in [-fs, fs] with `bits` bits.
#[inline]
pub fn quantize(v: f64, bits: u32, fs: f64) -> f64 {
    if bits == 0 {
        return v;
    }
    let levels = (1u64 << bits) as f64;
    let step = 2.0 * fs / levels;
    let c = v.clamp(-fs, fs - step * 1e-6);
    ((c / step).floor() + 0.5) * step
}

/// Hilbert transform of a real sequence via FFT (zero-padded to a power of two).
pub fn hilbert_fft(x: &[f64]) -> Vec<f64> {
    let n = x.len().next_power_of_two();
    let mut b: Vec<C> = (0..n)
        .map(|i| C::new(*x.get(i).unwrap_or(&0.0), 0.0))
        .collect();
    fft(&mut b, false);
    b[0] = C::default();
    b[n / 2] = C::default();
    for (k, v) in b.iter_mut().enumerate().skip(1) {
        if k < n / 2 {
            *v = C::new(v.im, -v.re); // × (−j)
        } else if k > n / 2 {
            *v = C::new(-v.im, v.re); // × (+j)
        }
    }
    fft(&mut b, true);
    b.iter().take(x.len()).map(|c| c.re).collect()
}
