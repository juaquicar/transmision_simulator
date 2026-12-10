// ShannonLab — thin wrapper over the Rust/WebAssembly DSP engine.
// SPDX-License-Identifier: MIT OR Apache-2.0
import { P, M, O } from "./consts.js";
export { P, M, O };

export class Engine {
  static async load(url = "shannonlab.wasm") {
    const res = await fetch(url);
    let inst;
    try {
      ({ instance: inst } = await WebAssembly.instantiateStreaming(res, {}));
    } catch (e) {
      const buf = await (await fetch(url)).arrayBuffer();
      ({ instance: inst } = await WebAssembly.instantiate(buf, {}));
    }
    return new Engine(inst.exports);
  }
  constructor(x) {
    this.x = x;
    x.sl_init();
    this.pPtr = x.sl_params_ptr();
    this.mPtr = x.sl_metrics_ptr();
  }
  get mem() { return this.x.memory.buffer; }
  get params() { return new Float64Array(this.mem, this.pPtr, 64); }
  get metrics() { return new Float64Array(this.mem, this.mPtr, 96); }
  get(name) { return this.params[P[name]]; }
  set(name, v) { this.params[P[name]] = v; }
  apply() { this.x.sl_apply(); }
  step(n = 1) { this.x.sl_step(n); }
  resetStats() { this.x.sl_reset_stats(); }
  m(name) { return this.metrics[M[name]]; }
  out(name) {
    const id = O[name];
    const len = this.x.sl_out_len(id);
    if (!len) return new Float32Array(0);
    return new Float32Array(this.mem, this.x.sl_out_ptr(id), len).slice();
  }
  setText(str) { this.setBytes(new TextEncoder().encode(str)); }
  setBytes(bytes) {
    const ptr = this.x.sl_text_alloc(bytes.length);
    new Uint8Array(this.mem, ptr, bytes.length).set(bytes);
    this.x.sl_text_commit();
  }
  berAxis(i) { return this.x.sl_ber_axis(i); }
  snapshot() { return Array.from(this.params); }
}
