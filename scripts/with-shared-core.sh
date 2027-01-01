#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
if [[ -n "${SONGWALKER_JS_DIST:-}" ]]; then
    exec "$@"
fi

revision=a52601c7f1851793db5b4e0163307af375bcb105
workspace="$PWD/.songwalker-build"
lock="$PWD/scripts/shared-core.Cargo.lock"
wasm="$workspace/wasm-$revision-$(git hash-object "$lock")"
mkdir -p "$workspace"
staging=$(mktemp -d "$workspace/sdk.XXXXXX")
trap 'rm -rf "$staging"' EXIT

if [[ ! -f "$wasm/songwalker_core_bg.wasm" ]]; then
    repo=${SONGWALKER_CORE_CHECKOUT:-}
    if [[ -z "$repo" ]]; then
        repo="$staging/repo"
        git init --bare --quiet "$repo"
        git -C "$repo" fetch --quiet --depth=1 ssh://git@gitlab.com/clevertree/songwalker-core.git "$revision"
    fi
    mkdir "$staging/core"
    git -C "$repo" archive "$revision" | tar -xf - -C "$staging/core"
    cp "$lock" "$staging/core/Cargo.lock"
    CARGO_TARGET_DIR="$workspace/target" wasm-pack build "$staging/core" --target web \
        --out-dir "$staging/wasm" --no-pack --no-opt --locked

    # Publish one complete generated directory, including when two builds
    # independently prepare the same pinned revision.
    node --input-type=module - "$staging/wasm" "$wasm" <<'JS'
import { renameSync } from 'node:fs';
const [from, to] = process.argv.slice(2);
try { renameSync(from, to); } catch (error) {
    if (error.code !== 'EEXIST' && error.code !== 'ENOTEMPTY') throw error;
}
JS
fi

# Keep the locked SDK's JavaScript and its chip engine. The pinned Core
# replaces only the generated bindings and WASM it uses for song playback.
mkdir "$staging/dist"
cp -R node_modules/songwalker-js/dist/. "$staging/dist/"
for file in songwalker_core.js songwalker_core.d.ts songwalker_core_bg.wasm songwalker_core_bg.wasm.d.ts; do
    cp "$wasm/$file" "$staging/dist/wasm/$file"
done
export SONGWALKER_JS_DIST="$staging/dist"
"$@"
