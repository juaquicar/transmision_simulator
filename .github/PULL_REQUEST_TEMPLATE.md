## Qué cambia

## Validación
- [ ] `cargo test --release --manifest-path engine/Cargo.toml` pasa
- [ ] `./build.sh` genera el WASM y la web arranca sin errores en consola
- [ ] Si toca el motor DSP: el resultado se ha contrastado con la teoría (BER, SNR, espectro…)
- [ ] Si añade parámetros: `tools/gen_consts.py` ejecutado y `web/js/consts.js` actualizado
