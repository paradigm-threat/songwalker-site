#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
cli=${SONGWALKER_CLI_CHECKOUT:-}
if [[ -z "$cli" ]]; then
    if [[ -d ../songwalker-cli/convert-wasm ]]; then
        cli="$(cd ../songwalker-cli && pwd)"
    elif [[ -d /tmp/sw-ui-worktrees/songwalker-cli/convert-wasm ]]; then
        cli=/tmp/sw-ui-worktrees/songwalker-cli
    fi
fi
out="$(pwd)/public/_convert-engine"
mkdir -p "$out"
if [[ -z "$cli" || ! -f "$cli/convert-wasm/Cargo.toml" ]]; then
    if [[ -f "$out/songwalker_convert_wasm_bg.wasm" && -f "$out/songwalker_chip.wasm" ]]; then
        echo "Using the committed chip conversion engine."
        exit 0
    fi
    echo "Chip conversion engine is missing. Set SONGWALKER_CLI_CHECKOUT to the CLI checkout." >&2
    exit 1
fi
sdk=${SONGWALKER_JS_DIST:-}
if [[ -z "$sdk" && -f node_modules/songwalker-js/dist/wasm/songwalker_chip.wasm ]]; then
    sdk="$(pwd)/node_modules/songwalker-js/dist"
fi
if [[ -z "$sdk" && -f /tmp/songwalker-js-build/dist/wasm/songwalker_chip.wasm ]]; then
    sdk=/tmp/songwalker-js-build/dist
fi
if [[ -z "$sdk" || ! -f "$sdk/wasm/songwalker_chip.wasm" ]]; then
    echo "Chip decoder wasm is missing. Set SONGWALKER_JS_DIST." >&2
    exit 1
fi
cp "$sdk/wasm/songwalker_chip.wasm" "$out/songwalker_chip.wasm"
wasm-pack build "$cli/convert-wasm" --target web --out-dir "$out" --no-pack --no-opt
