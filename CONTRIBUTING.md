# Contribuir a ShannonLab

¡Gracias por tu interés! ShannonLab pretende ser una herramienta docente **rigurosa**: cada cambio en el motor debe poder contrastarse con la teoría.

## Flujo de trabajo

1. Abre un *issue* describiendo el problema o la propuesta (usa el enlace 🔗 para compartir el escenario exacto).
2. Haz un *fork*, crea una rama (`feat/ofdm`, `fix/gardner-jitter`…) y envía un *pull request* contra `main`.
3. La CI ejecuta `cargo test` y compila el WASM; ambos deben pasar.

## Entorno

```bash
rustup target add wasm32-unknown-unknown
./build.sh && python3 -m http.server -d web 8080
cargo test --release --manifest-path engine/Cargo.toml
```

## Guía técnica

- **Parámetros nuevos**: añádelos en `engine/src/params.rs` (índice, valor por defecto y, si obligan a reconstruir filtros/constelaciones, a `STRUCTURAL`). Ejecuta `python3 tools/gen_consts.py` y declara el control en `web/js/controls.js`.
- **Métricas / buffers**: misma tabla (`M_*`, `O_*`); el JS los lee por nombre a través de `consts.js`.
- **Sin dependencias**: el motor no usa crates externos y la web no usa frameworks ni *bundlers*. Mantén esa propiedad salvo acuerdo previo.
- **Validación**: si tocas modulación, canal o receptor, añade o ajusta un test en `engine/src/lib.rs` que compare con la expresión teórica (BER, SNR, etc.).
- **Estilo**: `cargo fmt`; JS en módulos ES con 2 espacios. Textos de interfaz en español.

## Ideas abiertas

OFDM con prefijo cíclico, MSK/GMSK, códigos LDPC/turbo, decodificación soft, diversidad/MIMO, canales selectivos tipo EPA/ETU, i18n de la interfaz.

## Licencia de las contribuciones

ShannonLab tiene doble licencia, [MIT](LICENSE-MIT) o [Apache-2.0](LICENSE-APACHE), a elección de quien lo use. Al enviar una contribución (un *pull request*, parche, código, tests, documentación o datos) confirmas que:

1. La has escrito tú, o tienes derecho a aportarla, y no incluye código copiado de proyectos con una licencia incompatible con MIT y Apache-2.0 (por ejemplo, código GPL o AGPL, o código sin licencia).
2. La publicas bajo la misma doble licencia, MIT o Apache-2.0, como el resto del proyecto.

Conservas el copyright de tu contribución.
