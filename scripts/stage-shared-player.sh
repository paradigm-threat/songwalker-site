#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
catalog=$(cd "${1:?Provide the ClevOS Home source checkout}" && pwd -P)
revision="$(cat scripts/music-ui.rev)"
actual="$(git -C "$catalog" rev-parse HEAD)"
[[ "$actual" == "$revision" ]] || { echo "Check out ClevOS Home at $revision before staging the shared player." >&2; exit 1; }
music="$catalog/assets/components/music"
test -r "$music/ct-music.js"
test -r "$music/music-studio.js"
test -r "$music/music-queue.js"
target=public/shared-music
mkdir -p "$target"
for name in ct-music.js music-{capabilities,core,queue,channel,library,local,vgm,soulseek,output,studio}.js \
  music-theme.css music-packs.json library-defaults.json fonts icons app-icon wasm archive; do
    if [[ -e "$music/$name" ]]; then
        cp -R "$music/$name" "$target/"
    fi
done
cp "$catalog/assets/clevertree-room/media-controller.js" "$target/"
printf '%s\n' "$actual" > "$target/source-revision.txt"
