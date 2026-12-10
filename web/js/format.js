// Formatting helpers. SPDX-License-Identifier: AGPL-3.0-or-later
const PFX = [[1e12, "T"], [1e9, "G"], [1e6, "M"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "µ"], [1e-9, "n"]];
export function si(v, unit = "", digits = 3) {
  if (!isFinite(v)) return "—";
  if (v === 0) return "0 " + unit;
  const a = Math.abs(v);
  for (const [k, p] of PFX) if (a >= k * 0.9995) return trim((v / k).toPrecision(digits)) + " " + p + unit;
  return v.toExponential(2) + " " + unit;
}
function trim(s) { return s.includes("e") || !s.includes(".") ? s : s.replace(/\.?0+$/, ""); }
export function db(v, d = 1) { return isFinite(v) ? v.toFixed(d) + " dB" : "—"; }
export function fx(v, d = 2) { return isFinite(v) ? v.toFixed(d) : "—"; }
export function sci(v) {
  if (!isFinite(v)) return "—";
  if (v === 0) return "0";
  if (v >= 0.01) return v.toFixed(4);
  return v.toExponential(2).replace("e", "·10^").replace("+", "");
}
export function sciHtml(v) {
  if (!isFinite(v)) return "—";
  if (v === 0) return "0";
  if (v >= 0.01) return v.toFixed(4);
  const [m, e] = v.toExponential(2).split("e");
  return `${m}·10<sup>${parseInt(e)}</sup>`;
}
