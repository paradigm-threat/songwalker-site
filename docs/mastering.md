# Songwalker compression and loudness

In the Editor, select **Instruments → Effects**. **Apply gentle master compression** starts at a 2:1 ratio, a 6 dB soft knee, 20 ms attack, and 150 ms release. Compare at similar listening levels and adjust threshold before adding makeup gain.

**Analyze & apply gain** renders the full stereo mix and its effect tails, then checks the mastered render. It saves `song.masterGainDb` and `song.peakCeilingDbtp` as one undoable source edit. The signed gain is in dB and can boost or attenuate. Reanalyze after changing instruments or mix settings. If required samples are unavailable, or the song has no measurable loudness, the existing gain stays in place.

The target is −16 LUFS integrated with a −1 dBTP peak ceiling. The scan allows up to about 1 dB of limiting to preserve transients and uses 0.2 dB of headroom for interpolation. The peak measurement is a 4× estimate. Confirm delivery requirements against the final export at its actual sample rate. [ITU-R BS.1770](https://www.itu.int/rec/R-REC-BS.1770/en)

To compress a track, declare an effect in Code and put it in that track’s chain. Named compressors appear in the track effects picker. Each track call gets its own detector history, with gain reduction shared by the left and right channels. The example below uses 2.5:1 bass compression. For a lead, start around 2:1 with a wider knee. Attack and release are in seconds.

```songwalker
const steadyBass = Compressor({threshold: -22, ratio: 2.5, knee: 6, attack: 0.015, release: 0.12, makeupGain: 0});
bass();
track bass() {
    track.effects = [steadyBass];
    C3 1;
}
```

**Settings → Limit playback and live audition** protects the combined browser listening output, after listening volume. It defaults to on. The switch keeps the brief listening delay constant while toggling gain protection. Song analysis and WAV export use the authored engine renderer.

## Demo measurements

FFmpeg measured all 19 bundled stereo WAV exports using their pinned samples and each export’s sample rate. The baseline is the preceding production release. The release check requires all 19 examples and a measured true peak below −1 dBTP at both rates.

| Demo | Target LUFS | Before 48 kHz LUFS / dBTP | After 48 kHz LUFS / dBTP | After 44.1 kHz LUFS / dBTP |
| --- | ---: | ---: | ---: | ---: |
| 432 Hz Meditation | −20 | −6.7 / −0.8 | −20.0 / −14.2 | −20.0 / −14.2 |
| Additive Keys | −16 | −25.1 / −15.6 | −16.1 / −6.6 | −16.0 / −6.3 |
| Ambient Drift | −20 | −7.7 / −0.5 | −20.0 / −12.8 | −20.1 / −12.8 |
| Chiptune March | −16 | −16.0 / −2.8 | −16.0 / −2.8 | −16.1 / −2.9 |
| Composite Demo | −16 | −16.0 / −6.2 | −16.0 / −6.2 | −16.0 / −6.2 |
| First Groove | −16 | −16.0 / −2.6 | −16.0 / −2.6 | −16.0 / −2.6 |
| Funk Slap | −16 | −13.4 / −1.7 | −16.0 / −4.3 | −16.0 / −4.3 |
| Harp & Strings | −16 | −8.0 / −0.7 | −16.0 / −8.6 | −16.0 / −8.6 |
| Jazz Café | −16 | −7.9 / −0.4 | −16.0 / −8.6 | −16.0 / −8.6 |
| Latin Groove | −16 | −9.3 / −0.9 | −16.0 / −7.7 | −16.0 / −7.7 |
| Modern Groove | −16 | −24.1 / −11.8 | −16.0 / −3.7 | −16.0 / −3.7 |
| Orchestral Sketch | −16 | −14.3 / −3.5 | −16.0 / −5.3 | −16.0 / −5.3 |
| Piano Ballad | −16 | −13.3 / −2.0 | −16.1 / −4.8 | −16.0 / −5.0 |
| Rock Beat | −16 | −17.6 / −1.2 | −17.6 / −1.2 | −17.6 / −1.2 |
| Evening Choir | −20 | −20.0 / −9.0 | −20.0 / −9.0 | −20.1 / −9.0 |
| Slow Echo | −16 | −16.0 / −5.8 | −16.0 / −5.8 | −16.1 / −5.8 |
| Synth Waves | −16 | −16.2 / −1.2 | −16.2 / −1.2 | −16.2 / −1.2 |
| Tidal Sleep | −20 | −32.3 / −23.1 | −20.0 / −10.8 | −20.0 / −10.9 |
| Voice Greeting | −16 | −16.0 / −13.6 | −16.0 / −13.6 | −16.2 / −13.7 |

432 Hz Meditation, Ambient Drift, Evening Choir and Tidal Sleep use the quieter −20 LUFS target. Rock Beat stays below its loudness target to preserve its drum transients. The 19-demo release uses the verified sample catalog and Modern Essentials factory bank.

## Build and verify

Build the SDK with matching Songwalker Core sources before building this branch of the web player. Generated artifacts are local or release outputs.

```sh
cd ../js
npm run build:with-core -- ../core
cd ../web
export SONGWALKER_JS_DIST="$PWD/../js/dist"
npm run build
npm run test:source
SONGWALKER_MASTERING_ONLY=1 npm run test:browser
node scripts/audit-demo-loudness.mjs --require-complete
```

The demo audit requires Node 24, FFmpeg and FFprobe. Set `SONGWALKER_EXAMPLE_CATALOG` to the release catalog and `SONGWALKER_MODERN_CATALOG` to the factory bank parent directory when they are available. Add `--plan` to print proposed gains without editing source. Set `SONGWALKER_DEMO_WAV_DIRECTORY` to retain both exported WAVs per demo.
