# Sample libraries

A song can declare a library by alias, index URL, and SHA-256 digest. Optional mirror URLs point to the same index bytes. Call `loadPreset` with the alias and the exact preset name. Use slash-separated index names to select a preset from a sub-index.

```js
library("Voices", "https://samples.example/choir/v1/index.json", "<index SHA-256>",
        "https://mirror.example/choir/v1/index.json");
const choir = loadPreset("Voices/Soft Choir");

chorus();

track chorus() {
    track.instrument = choir;
    A3@1 1
}
```

Keep the existing Songwalker v1 index format. Add an `integrity` object to the root index with a SHA-256 digest for each referenced sub-index, preset descriptor, and external asset. Keys are URL paths relative to the root index directory. Resolve preset paths relative to their own index and sample paths relative to the preset descriptor. Mirrored files use the same paths relative to each mirror index. Archives are verified before expansion. A published index or sample URL may move between mirrors if the bytes stay identical.

Publish immutable HTTPS addresses and use a new version directory when changing any pinned bytes. The browser validates the index and every requested asset before decoding. Hosts serving cross-origin assets must allow browser requests from the player origin. Relative index URLs are resolved from the release base URL. Published releases should record that base or use absolute URLs if the package will be played in another application.

The legacy configured catalog still supports references such as `loadPreset("FluidR3_GM/Acoustic Grand Piano")`. Pick licensed instruments and record their source and redistribution terms before creating public mirrors. This repository generates its own choir instrument note for the homepage. It ships no extracted soundfont files.

Catalog presets used by the examples require full SHA-256 digests for external samples. Verify those digests against the sampled files and test playback with the original samples before publishing an updated catalog. A display short form of a digest cannot be used in a preset descriptor.

## Named drum hits

A sampler preset can publish a kitVoices list with an id, MIDI note, and optional label and suggested alias for each hit. Keep the ID stable across kit revisions. Publish changed keys or samples as a new pinned revision. Give distinct voices distinct keys.

The song stores its own alias and resolved pitch in the instrument note map. A stable voice ID ties the mapping to the kit descriptor when present. A pitch-only mapping such as k: "C2" remains available for existing presets. Descriptive labels can change without invalidating aliases. The player checks voice IDs and triggers against the selected pinned kit before it prepares the samples.

## Playback

The editor uses the same compiled score for the note view, playback, and published packages. Play and WAV export share instrument preparation. Preparation loads only the referenced instruments, decodes their zones, and maps loop points into decoded frames. Keep loops on aligned waveform boundaries and leave enough sample data after the loop for the intended release. Upload original source, the compiled score, and the indexed sample library as separate artifacts.

Ready with a substitution means the named instrument is playing with a fallback. The default is a quiet triangle tone at the intended pitch. In **Tools and settings**, choose a soft sine tone or require original samples instead. A preset can override the default with its own `fallback` object (`waveform`, `gain`, `attack`, and `release`). This decision stays fixed until the next Play. The player names substituted instruments in the status bar.

An instrument graph can layer or split oscillators and sample zones, with nested layers and splits. Use `song.chorusMix`, `song.delayMix`, and `song.roomMix` at beat zero for chorus, echo, and reverb. The mix values run from 0 to 1. Add `song.compressorThreshold` in dBFS for optional compression and use `song.endMode = 'tail'` to let the mix decay. The engine applies these effects in that order and restores their state when seeking. Catalog effect descriptors stay separate from playable instruments.

## Synchronized playback

The JavaScript SDK exposes `SongDocument.package_bytes()`, `SongPresetPreparation.preparePackage()`, and `SongPlayer.playPackage()`. Prepare the package before starting audio. Share the compiled package identity, release base URL, host substitution map, and synchronized playback position. A renderer can advance to the host’s current position when it starts. It reconstructs sustained sample voices and effect state using the same Rust cursor. Hosts carrying PCM can render the same package and send the resulting audio to Live Audio receivers.

These SDK interfaces do not install a new station or extend the existing LANcast wire protocol. Relay, Android TV, and webOS receiver rollout requires an integration that distributes the package and the host’s resolved fallbacks. The station integration should prewarm each next package before handoff and use the host’s clock to compute the join position.

## Homepage assets and local checks

The Vite build generates three Workshop Kit one-shots for the First Groove homepage song and a single-note WAV and composite preset for the Evening Choir example. It emits the pinned indexes and compiled packages for both songs. The choir uses a phase-aligned sample loop, quiet layered synthesis, soft envelopes, 432 Hz tuning, gentle chorus and echo, a short room, and optional compression. Other examples remain available in the selector.

Jazz Café, Funk Slap, and Rock Beat use the versioned Rhythm Kit. It shares the original Workshop kick, snare, and closed hi-hat and adds a ride cymbal. Each song binds its own hit names to the kit's stable voice IDs.

Build the matching core and SDK first. During joint development, point `SONGWALKER_JS_DIST` at the SDK’s local `dist` directory. Use the new GitLab SDK revision in the website dependency lock when releasing the browser bundle.

To include every example in the browser playback check, build with `VITE_LIBRARY_URL=/test-catalog`, then run `SONGWALKER_TEST_CATALOG=/path/to/songwalker-library npm run test:browser`. The test serves your catalog on loopback and checks that each example plays with its configured instruments. Set `VITE_SITE_VARIANT=snesology` for the SNESology build and test.

## Modern Essentials

The original Modern Essentials bank lives in the Songwalker Library GitLab repository. Point `SONGWALKER_MODERN_CATALOG` at that checkout if it is separate from the catalog used for the legacy demo samples. The build checks per-file digests and author and license fields, emits the native preset bank under its index digest, and includes Modern Groove, Additive Keys and Tidal Sleep as playable archives.

In Sounds, filter the bank by family, preview at a quieter level, and apply the selected sound to the current track. Preview uses its own playback instance and leaves the song transport running. The chosen preset is pinned in Code. When editing an existing archive, the bank is added to the archive together with the source edit so it can reopen offline. Mix recipes update song-wide effects in one Undo step.

For an editable native additive oscillator, give `Oscillator` the type `'additive'` and one to sixteen consecutive partial gains between 0 and 1. The first gain is the fundamental. Use a zero to leave out a harmonic. Brightness progressively attenuates higher partials. Songwalker normalizes the partial gains for headroom, fades high partials before Nyquist, and processes the same oscillator in live playback, seek, and export.

`lowpass` and `highpass` are optional oscillator cutoffs in Hz. `tremoloRate` and `tremoloDepth` shape amplitude with a slow oscillator. Add `song.delayBeats` and `song.delayFeedback` at beat zero to adjust the song delay. Its beat length uses the song tempo, with a two-second maximum. Older songs keep their existing delay timing.

Use `vibratoDepth` for peak pitch movement in cents (0 to 100). Use `filterMotion` for peak low-pass cutoff movement in octaves (0 to 2) and set `lowpass` to the cutoff in Hz. Both use `tremoloRate` as their modulation rate. You can set these properties directly in Code.
