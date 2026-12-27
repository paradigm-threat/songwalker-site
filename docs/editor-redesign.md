# Songwalker editor redesign

The homepage opens on a playable example. Desktop has a visual workspace beside Code. On a phone or in a narrow browser window, the visual workspace opens first and the view switcher can reveal Code. Piano Roll and Tracker edit the same notes. Arrange displays placed phrases and supports swapping adjacent top-level placements.

## Source and playback

The visual workspace reads the compiled Songwalker document in Rust and WebAssembly. Play streams from that same compiled revision, including the exact note positions, gates, and instruments already shown in Piano Roll and Tracker. Each event maps back to its source location, chord member, and placement. Visual operations validate the resulting source before writing into Monaco. Undo and redo use the same history as text edits. Invalid source keeps the previous visual projection visible and blocks writes from that stale projection.

Make Unique copies the definition for a selected top-level placement. Make Editable Copy takes an explicit beat range from compiled notes, trims notes crossing the capture edges, and places the copy after the original notes. Runtime callback capture and arbitrary repositioning through advanced computed passages remain future engine work.

## Build and test

Install with Node 22 or newer and read access to the Songwalker SDK on GitLab. The lockfile pins the SDK source commit that provides the shared editor and audio document.

```sh
npm ci
npm run build
npm run test:source
npm run test:browser
```

For local SDK development, build Songwalker Core with the version of `wasm-bindgen` recorded in Core's Cargo lockfile and rebuild the SDK with those bindings. Set `SONGWALKER_JS_DIST` to that checkout's `dist` directory for a local build or test override.

The browser smoke test checks streamed audio, source updates and undo, the Tracker, Make Unique, TV directional focus, and narrow-screen Code switching. The source tests check chord edits with Unicode text, isolated repeats, generated passage capture, note timing, and placement changes.

## webOS

Package a hosted app pointing at the deployed website. The URL uses the same editor with TV navigation enabled. For Developer Mode smoke tests, use an isolated preview app and pass a LAN development URL. [LG hosted web apps](https://webostv.developer.lge.com/develop/getting-started/web-app-types)

```sh
npm run build:webos -- https://songwalker.net/ /path/to/output
npm run build:webos -- http://LAN_ADDRESS:4173/ /path/to/output --preview
```

## Relay release

The production domain is a static Relay site on the catalog's `park` branch. Build this source with its matching Songwalker SDK. Publish the generated site at the root of a release based on the current park tip. Preserve the existing Relay routing hooks and keep the previous hashed assets available during the fleet rollout. The hooks serve the static HTML. The browser runs the editor and audio as native web code.

Verify the public homepage and a hashed asset on Relay after the park reference advances, then mirror the same release to GitLab.
