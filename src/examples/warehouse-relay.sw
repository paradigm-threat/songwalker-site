// Original warehouse house groove with an offbeat hat and a short modal bassline.
library("Machine", "./songwalker-909/v1/index.json", "@RETRO_MACHINE_SHA256@");
const kit = loadPreset("Machine/Hybrid 909");
const bass = Oscillator({type: "sawtooth", gain: 0.10, cutoff: 36, attack: 0.012, release: 0.08});
song.beatsPerMinute = 128;
song.masterGainDb = 4.1;
song.peakCeilingDbtp = -1;
song.endMode = "tail";

percussion();
bassLine();

track percussion() {
    track.instrument = kit;
    C2*96@.15 F#2*47@.1 1/2 A#2*69@.16 1/2
    C2*91@.15 D#2*82@.15 1/2 A#2*61@.16 1/2
    C2*97@.15 F#2*52@.1 1/2 D#3*62@.18 1/2
    C2*94@.15 D2*75@.15 1/2 A#2*70@.16 1/2
    C2*97@.15 C#3*59@.18 1/2 A#2*63@.16 1/2
    C2*92@.15 D#2*87@.15 1/2 F#2*57@.1 1/2
    C2*98@.15 1/2 A#2*70@.16 1/2
    C2*93@.15 D#2*81@.15 1/2 B2*65@.14 . D3*63@.12 .
}

track bassLine() {
    track.instrument = bass;
    1/2 F2@.31 1 F2@.30 3/4 Ab2@.17 . C3@.24 1/2 F2@.37 1
    1/2 F2@.29 1 Eb2@.28 3/4 G2@.16 . Bb2@.22 1/2 F2@.35 1
}
