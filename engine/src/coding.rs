//! Source coding (ASCII / Huffman), channel coding (repetition, Hamming(7,4),
//! convolutional K=7 r=1/2 with hard Viterbi) and block interleaving.

pub fn bytes_to_bits(b: &[u8]) -> Vec<u8> {
    let mut v = Vec::with_capacity(b.len() * 8);
    for &x in b {
        for i in (0..8).rev() {
            v.push((x >> i) & 1);
        }
    }
    v
}
pub fn bits_to_bytes(b: &[u8]) -> Vec<u8> {
    b.chunks(8)
        .map(|c| c.iter().fold(0u8, |a, &x| (a << 1) | (x & 1)) << (8 - c.len()))
        .collect()
}

// ---------------------------------------------------------------- Huffman
pub struct Huffman {
    pub codes: Vec<Vec<u8>>, // per byte value
    // decoding tree: nodes (left,right) ; leaf if value >= 0
    nodes: Vec<(i32, i32, i32)>, // (left, right, symbol or -1)
    pub entropy: f64,
    pub avg_len: f64,
}

impl Huffman {
    pub fn build(data: &[u8]) -> Huffman {
        let mut freq = [0usize; 256];
        for &b in data {
            freq[b as usize] += 1;
        }
        let n = data.len().max(1) as f64;
        let mut entropy = 0.0;
        for &f in freq.iter() {
            if f > 0 {
                let p = f as f64 / n;
                entropy -= p * p.log2();
            }
        }
        // nodes: weight, left, right, sym
        let mut nodes: Vec<(i32, i32, i32)> = vec![];
        let mut heap: Vec<(usize, usize)> = vec![]; // (weight, node index)
        for (s, &f) in freq.iter().enumerate() {
            if f > 0 {
                nodes.push((-1, -1, s as i32));
                heap.push((f, nodes.len() - 1));
            }
        }
        if heap.is_empty() {
            nodes.push((-1, -1, 32));
            heap.push((1, 0));
        }
        if heap.len() == 1 {
            // single-symbol message: add dummy sibling
            nodes.push((-1, -1, 0));
            heap.push((0, nodes.len() - 1));
        }
        while heap.len() > 1 {
            heap.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
            let a = heap.pop().unwrap();
            let b = heap.pop().unwrap();
            nodes.push((a.1 as i32, b.1 as i32, -1));
            heap.push((a.0 + b.0, nodes.len() - 1));
        }
        let root = heap[0].1;
        let mut codes = vec![vec![]; 256];
        let mut stack = vec![(root, vec![])];
        while let Some((ni, code)) = stack.pop() {
            let (l, r, s) = nodes[ni];
            if s >= 0 {
                codes[s as usize] = code;
            } else {
                let mut c0 = code.clone();
                c0.push(0);
                let mut c1 = code;
                c1.push(1);
                stack.push((l as usize, c0));
                stack.push((r as usize, c1));
            }
        }
        // root last: move root to index 0 view by storing root index in a separate slot
        let mut avg = 0.0;
        for (s, &f) in freq.iter().enumerate() {
            if f > 0 {
                avg += f as f64 / n * codes[s].len() as f64;
            }
        }
        let mut h = Huffman {
            codes,
            nodes,
            entropy,
            avg_len: avg,
        };
        h.nodes.push((root as i32, -2, -2)); // sentinel holding root index
        h
    }
    pub fn encode(&self, data: &[u8]) -> Vec<u8> {
        let mut v = vec![];
        for &b in data {
            v.extend_from_slice(&self.codes[b as usize]);
        }
        v
    }
    pub fn decode(&self, bits: &[u8], max_syms: usize) -> Vec<u8> {
        let root = self.nodes.last().unwrap().0 as usize;
        let mut out = vec![];
        let mut ni = root;
        for &b in bits {
            let (l, r, _) = self.nodes[ni];
            ni = if b == 0 { l as usize } else { r as usize };
            let (_, _, s) = self.nodes[ni];
            if s >= 0 {
                out.push(s as u8);
                ni = root;
                if out.len() >= max_syms {
                    break;
                }
            }
        }
        out
    }
}

pub fn entropy_bytes(data: &[u8]) -> f64 {
    let mut freq = [0usize; 256];
    for &b in data {
        freq[b as usize] += 1;
    }
    let n = data.len().max(1) as f64;
    freq.iter()
        .filter(|&&f| f > 0)
        .map(|&f| {
            let p = f as f64 / n;
            -p * p.log2()
        })
        .sum()
}

// ---------------------------------------------------------------- FEC
#[derive(Clone, Copy, PartialEq)]
pub enum Fec {
    None,
    Rep3,
    Hamming74,
    Conv,
}

impl Fec {
    pub fn from(v: f64) -> Fec {
        match v as i32 {
            1 => Fec::Rep3,
            2 => Fec::Hamming74,
            3 => Fec::Conv,
            _ => Fec::None,
        }
    }
    pub fn rate(&self) -> f64 {
        match self {
            Fec::None => 1.0,
            Fec::Rep3 => 1.0 / 3.0,
            Fec::Hamming74 => 4.0 / 7.0,
            Fec::Conv => 0.5,
        }
    }
    pub fn name(&self) -> &'static str {
        match self {
            Fec::None => "sin FEC",
            Fec::Rep3 => "Repetición (3,1)",
            Fec::Hamming74 => "Hamming (7,4)",
            Fec::Conv => "Convolucional K=7 r=1/2",
        }
    }
    pub fn encode(&self, b: &[u8]) -> Vec<u8> {
        match self {
            Fec::None => b.to_vec(),
            Fec::Rep3 => b.iter().flat_map(|&x| [x, x, x]).collect(),
            Fec::Hamming74 => {
                let mut v = vec![];
                for c in b.chunks(4) {
                    let mut d = [0u8; 4];
                    d[..c.len()].copy_from_slice(c);
                    let p1 = d[0] ^ d[1] ^ d[3];
                    let p2 = d[0] ^ d[2] ^ d[3];
                    let p3 = d[1] ^ d[2] ^ d[3];
                    v.extend_from_slice(&[p1, p2, d[0], p3, d[1], d[2], d[3]]);
                }
                v
            }
            Fec::Conv => conv_encode(b),
        }
    }
    pub fn decode(&self, c: &[u8], nbits: usize) -> Vec<u8> {
        let mut out = match self {
            Fec::None => c.to_vec(),
            Fec::Rep3 => c
                .chunks(3)
                .map(|t| {
                    if t.iter().map(|&x| x as u32).sum::<u32>() * 2 > t.len() as u32 {
                        1
                    } else {
                        0
                    }
                })
                .collect(),
            Fec::Hamming74 => {
                let mut v = vec![];
                for w in c.chunks(7) {
                    let mut r = [0u8; 7];
                    r[..w.len()].copy_from_slice(w);
                    let s1 = r[0] ^ r[2] ^ r[4] ^ r[6];
                    let s2 = r[1] ^ r[2] ^ r[5] ^ r[6];
                    let s3 = r[3] ^ r[4] ^ r[5] ^ r[6];
                    let syn = (s1 as usize) | ((s2 as usize) << 1) | ((s3 as usize) << 2);
                    if syn != 0 {
                        r[syn - 1] ^= 1;
                    }
                    v.extend_from_slice(&[r[2], r[4], r[5], r[6]]);
                }
                v
            }
            Fec::Conv => viterbi(c),
        };
        out.resize(nbits, 0);
        out
    }
}

const G0: u32 = 0o171;
const G1: u32 = 0o133;
const K: usize = 7;

pub fn conv_encode(b: &[u8]) -> Vec<u8> {
    let mut st = 0u32;
    let mut v = Vec::with_capacity((b.len() + K - 1) * 2);
    for &x in b.iter().chain(std::iter::repeat(&0u8).take(K - 1)) {
        st = ((st << 1) | x as u32) & 0x7f;
        v.push(((st & G0).count_ones() & 1) as u8);
        v.push(((st & G1).count_ones() & 1) as u8);
    }
    v
}

/// Hard-decision Viterbi decoder (64 states), terminated trellis.
pub fn viterbi(c: &[u8]) -> Vec<u8> {
    let ns = 1usize << (K - 1);
    let steps = c.len() / 2;
    if steps == 0 {
        return vec![];
    }
    const INF: u32 = u32::MAX / 4;
    let mut pm = vec![INF; ns];
    pm[0] = 0;
    let mut surv = vec![0u8; steps * ns]; // decision bit: which predecessor
    let mut out_tab = vec![(0u8, 0u8); ns * 2];
    for s in 0..ns {
        for b in 0..2 {
            let reg = ((s << 1) | b) as u32 & 0x7f;
            out_tab[s * 2 + b] = (
                ((reg & G0).count_ones() & 1) as u8,
                ((reg & G1).count_ones() & 1) as u8,
            );
        }
    }
    let mut npm = vec![INF; ns];
    for t in 0..steps {
        let r0 = c[2 * t];
        let r1 = c[2 * t + 1];
        for v in npm.iter_mut() {
            *v = INF;
        }
        for s in 0..ns {
            if pm[s] >= INF {
                continue;
            }
            for b in 0..2usize {
                let nsx = ((s << 1) | b) & (ns - 1);
                let (o0, o1) = out_tab[s * 2 + b];
                let m = pm[s] + (o0 ^ r0) as u32 + (o1 ^ r1) as u32;
                if m < npm[nsx] {
                    npm[nsx] = m;
                    // predecessor msb (bit shifted out)
                    surv[t * ns + nsx] = ((s >> (K - 2)) & 1) as u8;
                }
            }
        }
        std::mem::swap(&mut pm, &mut npm);
    }
    // traceback from state 0 (terminated) or best
    let mut s = 0usize;
    if pm[0] >= INF {
        s = (0..ns).min_by_key(|&i| pm[i]).unwrap();
    }
    let mut bits = vec![0u8; steps];
    for t in (0..steps).rev() {
        bits[t] = (s & 1) as u8;
        let msb = surv[t * ns + s] as usize;
        s = (s >> 1) | (msb << (K - 2));
    }
    bits.truncate(steps.saturating_sub(K - 1));
    bits
}

// ---------------------------------------------------------------- Interleaver
/// Block interleaver: write row-wise into `cols` columns, read column-wise.
pub fn interleave(b: &[u8], cols: usize) -> Vec<u8> {
    let rows = (b.len() + cols - 1) / cols;
    let mut out = Vec::with_capacity(rows * cols);
    for c in 0..cols {
        for r in 0..rows {
            out.push(*b.get(r * cols + c).unwrap_or(&0));
        }
    }
    out
}
pub fn deinterleave(b: &[u8], cols: usize, n: usize) -> Vec<u8> {
    let rows = (n + cols - 1) / cols;
    let mut out = vec![0u8; rows * cols];
    let mut i = 0;
    for c in 0..cols {
        for r in 0..rows {
            if i < b.len() {
                out[r * cols + c] = b[i];
            }
            i += 1;
        }
    }
    out.truncate(n);
    out
}

/// PRBS-15 (x^15 + x^14 + 1)
pub fn prbs15(n: usize) -> Vec<u8> {
    let mut s: u16 = 0x7fff;
    (0..n)
        .map(|_| {
            let b = ((s >> 14) ^ (s >> 13)) & 1;
            s = ((s << 1) | b) & 0x7fff;
            b as u8
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn conv_roundtrip() {
        let b = prbs15(500);
        let mut c = conv_encode(&b);
        for i in (0..c.len()).step_by(37) {
            c[i] ^= 1;
        }
        assert_eq!(viterbi(&c), b);
    }
    #[test]
    fn hamming_roundtrip() {
        let b = prbs15(400);
        let mut c = Fec::Hamming74.encode(&b);
        for i in (0..c.len()).step_by(7) {
            c[i + 3] ^= 1;
        }
        assert_eq!(Fec::Hamming74.decode(&c, b.len()), b);
    }
    #[test]
    fn huffman_roundtrip() {
        let t = b"hola mundo, esto es una prueba de huffman";
        let h = Huffman::build(t);
        let e = h.encode(t);
        assert_eq!(h.decode(&e, t.len()), t.to_vec());
        assert!(h.avg_len >= h.entropy);
    }
    #[test]
    fn interleaver_roundtrip() {
        let b = prbs15(333);
        let i = interleave(&b, 16);
        assert_eq!(deinterleave(&i, 16, b.len()), b);
    }
}
