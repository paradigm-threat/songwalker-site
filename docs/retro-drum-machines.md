# SongWalker retro drum machines

Open **Neon Transit** for the 808-style electro kit, **Warehouse Relay** for the 909-style house kit, and **Kick Circuit Comparison** to hear an alternating one-bar A/B. All three grooves are original. Use **Neon Transit (Live 808)** to hear the same electro score with a real-time oscillator kit. The three kits and three standalone percussion synths are available through Instruments → Browse presets. The kits use General MIDI drum notes. Each SongWalker archive embeds the assets its example needs and can be reopened offline.

| Kit | Sound design | Voices |
| --- | --- | --- |
| Analog 808 Live | Per-hit oscillator envelopes, pitch sweeps, and filtered, detuned layers | 12 |
| Analog 808 | Slow sine body with a fast pitch drop, pitched noise snare, metallic hats, and twin-tone cowbell | 12 |
| Hybrid 909 | Faster pitch transient, brighter snare and clap, and quantized synthetic cymbal textures | 12 |

All three kits have long and short kicks, rim, snare, clap, two hats, three toms, and crash. Both 808 kits add cowbell. Hybrid 909 adds ride. Common bindings include kick C2, rim C♯2, snare D2, clap D♯2, closed hat F♯2, open hat A♯2, and crash C♯3.

## Sampled and live

- The build renders the original drum models once at 44.1 kHz as mono PCM WAV. SongWalker plays them with its one-shot sampler. This keeps each hit repeatable and portable, and it leaves room for more detailed metal timbres without increasing per-voice compute.
- **Analog 808 Live** synthesizes all twelve voices in the SongWalker audio engine when a MIDI note arrives. Its catalog contains only JSON. Unmapped notes are silent. Filters and envelopes form each hit, and detuned oscillator layers give the snare and cymbals their texture. The snare uses a filtered metallic layer instead of a dedicated white-noise oscillator.
- The standalone live kick and bell presets also use the oscillator engine. The presets have editable oscillator source settings for envelope, pitch sweep, filtering, and level. There are no audio files for these presets. Kick Circuit Comparison uses the same timing and velocity pattern in both halves, with a base pitch close to 49 Hz on the live side.
- The original TR-909 combined analog synthesis with sampled hats and cymbals. The SongWalker textures are new synthesis with gentle quantization. [Roland TR-909 history](https://www.roland.com/us/promos/roland_tr-909/)

## Provenance

The kits use original source and include no audio from an external pack or drum machine ROM. Generated one-shots are offered under CC0 1.0. Source code uses the existing project terms. [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)

The archived Fischer 808 one-shots are a useful comparison candidate because the mirror identifies the set as CC0. Sample.cloud publishes a CC0 set with generated 808- and 909-style hits. MusicRadar's free pack permits use in music and restricts redistribution of the samples. None of those packs is a build dependency. Prefer original synthesis. If a future kit uses a third-party recording, verify explicit redistribution rights and host the reviewed files under our control rather than linking to an external pack. [Fischer 808 set](https://github.com/tidalcycles/sounds-tr808-fischer), [Sample.cloud Electronic Drum Hits](https://sample.cloud/packs/electronic-drum-hits), [MusicRadar SampleRadar terms](https://www.musicradar.com/music-tech/samples/sampleradar-167-free-processed-808-and-909-samples)

## Release measurements

The pinned core reopened and rendered each archive at 44.1 and 48 kHz. FFmpeg measured the same rounded results at both rates.

| Demo | Integrated loudness | True peak |
| --- | --- | --- |
| Neon Transit | −16.3 LUFS | −1.3 dBTP |
| Neon Transit (Live 808) | −16.3 LUFS | −2.5 dBTP |
| Warehouse Relay | −16.9 LUFS | −1.3 dBTP |
| Kick Circuit Comparison | −16.1 LUFS | −5.1 dBTP |
