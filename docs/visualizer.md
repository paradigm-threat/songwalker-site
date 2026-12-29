# Songwalker visualizer

The compact visualizer strip appears below the Editor toolbar. Use **Visualizer strip** on the toolbar to hide or show it. Songwalker remembers that choice. Choose **Visualizer** in the Editor’s View control to see the full spectrum and SPC voice meters. Commands also has a toggle for the strip. Use **Pause visualizer** to freeze the display. Reduce Motion starts it paused.

The spectrum includes Songwalker playback and instrument audition after their listening gains. SPC meters describe source voices before the master mix and effects. The decoder records eight peak levels every 20 ms during a single render. Songwalker uses the current chip cursor and scheduled audio time to select the readings. Speaker output channels and chip voices are separate concepts. A file that supplies only mixed audio still shows the spectrum.

Build the chip decoder and Core SDK before building the app. The shared bar renderer is packaged from the matching Clevertree Components checkout that Music uses.

```sh
# From Songwalker Core
ZIG=/path/to/zig bash scripts/build-chip-wasm.sh /path/to/songwalker-js/src/wasm
# From Songwalker Web, after rebuilding the SDK against that Core checkout
npm run build:visualizer -- /path/to/clevertree-components /path/to/music-wasm-output
SONGWALKER_JS_DIST=/path/to/songwalker-js/dist npm run build
SONGWALKER_VISUALIZER_ONLY=1 npm run test:browser
```

Build Music’s FFT using `wasm-pack build crates/ct-music-wasm --target web --no-pack` in the Components checkout. Songwalker feeds the native analyzer with the latest post-gain WebAudio samples. The decoder, analyzer, and renderer outputs are build artifacts. Keep them local or package them with deployment releases.
