# Songwalker macOS preview

The preview packages the existing Vite editor. Use the same Songwalker SDK as the browser editor, with the preset rack APIs available. Build from the web repository root.

~~~sh
npm ci
npm run build
cargo test --manifest-path desktop/Cargo.toml --locked
cargo build --manifest-path desktop/Cargo.toml --release --locked
~~~

For an app bundle, use Tauri CLI 2 in `desktop/` after building the frontend. The working preview is packaged under the `net.songwalker.desktop.preview` identifier so it can run beside the existing macOS app.

The preview uses native open and save panels, native menu commands, and CoreMIDI input. In Settings, **Check native output** routes a connected MIDI device directly to the standalone’s cpal/CoreAudio backend. It plays a built-in test tone at a conservative level through the system output, with the browser audition path bypassed for those notes. Regular song and preset playback continue to use Web Audio in this preview. Complete native playback and output selection before switching the default app.

The native output test depends on the standalone crate at a pinned GitLab revision. Use an authenticated GitLab checkout for the dependency, the same as for Songwalker Core.

The host tests exercise binary file transfer and MIDI connection changes. For hardware verification, connect a controller in Settings, audition a note, release it, and test disconnect and reconnect. Open a local Songwalker archive, edit a preset, save it with the native panel, and reopen the archive in the browser.
