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

FFmpeg measured each stereo WAV before and after at 48 kHz. The 44.1 kHz column reports the independently measured peak of the finished WAV at the web player’s export rate. Limiter reduction is the maximum measured by Songwalker in the finished 48 kHz render.

| Demo | Before LUFS | Before dBTP | After LUFS | After dBTP | After 44.1 kHz dBTP | Limiter reduction |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chiptune March | −21.4 | −8.6 | −16.0 | −2.8 | −2.9 | 0.0 dB |
| Composite Demo | −28.2 | −18.4 | −16.0 | −6.2 | −6.2 | 0.0 dB |
| First Groove | −24.9 | −11.7 | −16.0 | −2.6 | −2.6 | 0.0 dB |
| Rock Beat | −27.1 | −9.8 | −17.6 | −1.2 | −1.2 | 1.0 dB |
| Evening Choir | −31.8 | −20.8 | −20.0 | −9.0 | −9.0 | 0.0 dB |
| Slow Echo | −23.8 | −13.6 | −16.0 | −5.8 | −5.8 | 0.0 dB |
| Synth Waves | −25.2 | −9.5 | −16.2 | −1.2 | −1.2 | 1.0 dB |
| Voice Greeting | −16.4 | −14.1 | −16.0 | −13.6 | −13.7 | 0.0 dB |

Rock Beat keeps its drum transients. Evening Choir stays quieter as a sleep demo. Rock Beat’s kit already ships with the player, so the example is available in the base build. Eight other examples require the release sample catalog. Generated Modern Essentials examples require the factory bank. The verified catalogs for those demos were unavailable locally.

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
node scripts/audit-demo-loudness.mjs
```

The demo audit requires Node 24, FFmpeg and FFprobe. Set `SONGWALKER_EXAMPLE_CATALOG` to the release catalog and `SONGWALKER_MODERN_CATALOG` to the factory bank parent directory when they are available. Add `--plan` to print proposed gains without editing source.
