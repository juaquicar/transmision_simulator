#!/usr/bin/env bash
# Build the WebAssembly engine and assemble the static site in ./web
set -euo pipefail
cd "$(dirname "$0")"
python3 tools/gen_consts.py
cargo build --release --target wasm32-unknown-unknown --manifest-path engine/Cargo.toml
cp engine/target/wasm32-unknown-unknown/release/shannonlab_engine.wasm web/shannonlab.wasm
if command -v wasm-opt >/dev/null; then wasm-opt -O3 web/shannonlab.wasm -o web/shannonlab.wasm; fi
echo "OK → web/ (serve with: python3 -m http.server -d web 8080)"
