#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."
workspace=$(pwd -P)
relay=$(cd "${2:?Provide the Relay Runtime checkout}" && pwd -P)

case "${1:?Choose build or test}" in
    build)
        wasm-pack build "$relay" --target web --out-dir "$workspace/public/_songwalker-relay" --no-pack --no-opt --features wasm
        ;;
    test)
        core=$(cd "${3:?Provide the Songwalker Core checkout}" && pwd -P)
        # Keep the dependency cache between runs and isolate each test manifest.
        mkdir -p "$workspace/.instrument-hook-tests"
        harness=$(mktemp -d "$workspace/.instrument-hook-tests/native.XXXXXX")
        trap 'rm -rf "$harness"' EXIT
        cp tests/instrument-hooks-native.rs "$harness/main.rs"
        cat > "$harness/Cargo.toml" <<'MANIFEST'
[package]
name = "songwalker-instrument-hook-contract"
version = "0.0.0"
edition = "2021"

[[bin]]
name = "songwalker-instrument-hook-contract"
path = "main.rs"

[dependencies]
serde_json = "1"
MANIFEST
        python3 -c 'import json, sys; print("relay-runtime = { path = " + json.dumps(sys.argv[1]) + " }"); print("songwalker_core = { path = " + json.dumps(sys.argv[2]) + " }")' "$relay" "$core" >> "$harness/Cargo.toml"
        CARGO_TARGET_DIR="$workspace/.instrument-hook-tests/target" \
            cargo run --manifest-path "$harness/Cargo.toml" -- "$workspace/src/instrument-hooks"
        ;;
    *)
        echo "Choose build or test." >&2
        exit 2
        ;;
esac
