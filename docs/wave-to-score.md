# Wave-to-score preview

Open **Editor → Song files → Analyze audio file…** or find the same action in **Commands**. Select a local WAV, MP3, or FLAC. A dedicated browser worker feeds local file slices into the Rust note engine. Cancel terminates the worker. Creating a draft uses Studio’s existing unsaved-song prompt.

Review the tempo, beats per bar, and first downbeat. Keep the observed timing or quantize the note starts against the reviewed grid. Draft tracks start at gain zero with no authored instrument. **Embed original audio** preserves the initial file bytes in a SongWalker archive. The fixed-pitch Source Audio sampler starts at zero. Download the JSON report to retain original timings and available bend observations.

## Repeat the quality baseline

The generator creates mathematical tones and noise for measurement. The reference schedules specify note times, pitches, roles, hits, meter, and tempo before the analyzer runs. No third-party media is required.

~~~sh
python3 tests/wave-fixtures.py .wave-qa
cargo build --locked --release --manifest-path note-engine/Cargo.toml --example wave_baseline
python3 tests/wave-baseline.py note-engine/target/release/examples/wave_baseline .wave-qa --compiler /path/to/songwalker_cli
ffmpeg -i .wave-qa/solo.wav .wave-qa/solo.mp3
ffmpeg -i .wave-qa/solo.wav .wave-qa/solo.flac
npm run build
SONGWALKER_WAVE_FIXTURES=.wave-qa npm run test:browser
~~~

The release build ran on macOS 26.7.3. F1 uses one-to-one matching and the proposed windows. Every generated score reopened. Dashes denote a fixture without evidence for the metric.

| Fixture | Beat F1 | Downbeat F1 | Note onset and pitch F1 | Note release F1 | Drum F1 | Peak RSS | Elapsed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Solo | 1.000 | 0.000 | 0.960 | 0.880 | — | 40.5 MB | 0.20 s |
| Chords | 1.000 | 0.000 | 0.986 | 0.986 | — | 40.7 MB | 0.21 s |
| Drums | 1.000 | 0.000 | 0.000 | 0.000 | 1.000 | 40.7 MB | 0.17 s |
| Dense | 1.000 | 0.000 | 0.133 | 0.000 | 1.000 | 35.8 MB | 0.22 s |
| Changing grid | 1.000 | 0.000 | 1.000 | 1.000 | — | 36.3 MB | 1.14 s |
| 65 s with chunk seams | — | — | 1.000 | 1.000 | — | 43.3 MB | 1.58 s |

The initial dense drum F1 was 0.667. The refined detector reached 1.000 on this fixture. An 80-cent synthetic bend produced a 44.6-cent estimate. The unassigned dense estimate recovered 50% of annotated bass onsets, 0% of lead, and 2.8% of other onsets. Those recall values measure pitch and time in the mix and do not establish attribution.

The Studio and CLI produced byte-identical archives using the same WAV and options. WAV, MP3, and FLAC archive renders measured the first onset at 0.250385 seconds against the 0.25-second annotation. On a stable note, the correlation with the original waveform was at least 0.999998. These fixtures are mono. The CLI reported 7.1 seconds of rendered WAV for the 6.5-second source, including the current engine’s render tail.

## Release status

Run the benchmark with `--release-gate` for a machine-readable failure report and nonzero exit code while the release criteria are unmet. The proposed release thresholds remain provisional. Dense transcription and downbeat scores miss their targets. The release suite still needs independently reviewed real recordings and four ground-truth stems to measure separation. Source count, automatic meter changes, oversize linked-source playback, and trim or split by source offset need implementation and verified reopen. The feature stays on a development branch pending the release gate.
