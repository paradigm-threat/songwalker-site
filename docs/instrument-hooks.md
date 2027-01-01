# Songwalker instrument editors

Open **Editor → Instruments** and choose a named sound. The panel shows the resolved template and how many tracks use it, including named sounds with no uses. Playing MIDI here auditions the selection. Edit the fields to hear a draft, use **Cancel** to discard it, or use **Apply** to update the shared instrument in one undoable edit. **Duplicate for this track** creates a separate instrument for the focused track when its binding can be isolated. Preview input continues to take precedence over an armed recording while Instruments is open.

| Template | Controls |
| --- | --- |
| Oscillator | Waveform, envelope, gain, tuning, filter, tremolo, and additive partials |
| Voice | Starter voice, overlap, release, gain, formant scaling, and breath |
| Chip | File, song or sample mode, subsong, release, and voice mute; **Detect voices and samples** uses the existing chip reader |
| Kit | Hit aliases and notes; pinned voice bindings use **Sample tools** |
| Sampler | Key map, recording, range, root, fine tuning, and audition in Instruments → Samples. **Copy into song** makes a pinned sampler editable. |

Computed values stay editable in Code. Pinned library presets can be auditioned as published. Save a copy to change their sample mappings. Switching instruments discards the uncommitted draft.

## Renderer contract

Each bundled CleverScript file under `src/instrument-hooks/` uses Relay Runtime to emit one `songwalkerInstrumentEditor` element with a template ID and contract version. Songwalker Core owns the versioned field descriptions, constraints, and action IDs in Rust. The web host renders the fields as HTML controls. Hosts wire declared actions to their existing asset inspectors and song transactions. Hooks contain no widget layout, file loads, or source-writing code. A native host can render the same contract using its own controls. The native test executes every bundled hook against Relay Runtime and Songwalker Core.

## Local build and verification

Use matching instrument-editor revisions of Songwalker Core and the SDK. Build the SDK using its `build:with-core` script and point `SONGWALKER_JS_DIST` at the resulting `dist`. From Songwalker Web:

```sh
npm run build:instrument-hooks -- /path/to/relay-runtime
npm run test:instrument-hooks -- /path/to/relay-runtime /path/to/songwalker-core
SONGWALKER_JS_DIST=/path/to/songwalker-js/dist npm run build:site
SONGWALKER_INSTRUMENTS_ONLY=1 npm run test:browser
```

Relay Runtime `4c14073cbb6e721240c0f9fe99357cb723b1c688` was used for this integration. Its local Rust dependencies must be available as described by its manifest. For both websites, use `build:site` and publish the generated `_songwalker-relay/` directory with the site. The build checks the packaged JavaScript and WASM by loading them together and running all five bundled hooks against the SDK contract. Run the browser smoke test against the same output directory that will be deployed. If a visual editor fails to load, the DAW announces the error and keeps the applicable source and sample tools available.
