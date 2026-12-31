#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
wasm-pack build note-engine --target web --out-dir "$(pwd)/public/_note-engine" --no-pack --no-opt --locked
wasm-pack build note-engine --target web --out-dir "$(pwd)/public/_phrase-engine" --out-name songwalker_phrase_engine --no-pack --no-opt --locked --no-default-features
