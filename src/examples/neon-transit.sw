// Original electro groove with a four-bar bass phrase and 808-style percussion.
library("Machine", "./songwalker-808/v1/index.json", "@RETRO_MACHINE_SHA256@");
const kit = loadPreset("Machine/Analog 808");
const bass = Oscillator({type: "triangle", gain: 0.16, attack: 0.012, release: 0.13});
song.beatsPerMinute = 108;
song.masterGainDb = 5.4;
song.peakCeilingDbtp = -1;
song.endMode = "tail";

rhythm();
lowLine();

track rhythm() {
    track.instrument = kit;
    C2*103@.2 F#2*75@.1 . F#2*55@.1 . 1/2
    D2*88@.2 F#2*60@.1 3/4 C2*89@.2 .
    A#2*68@.2 1/2 C2*96@.2 F#2*69@.1 1/2
    D2*90@.2 D#2*63@.2 3/4 C2*78@.2 .
    C2*101@.2 F#2*68@.1 3/4 G#3*62@.2 .
    D2*92@.2 F#2*58@.1 1/2 C2*82@.2 1/2
    F#2*73@.1 3/4 C2*94@.2 .
    D2*93@.2 A#2*59@.2 1/2 A2*65@.2 . D3*68@.2 .
}

track lowLine() {
    track.instrument = bass;
    D2@.65 3/4 D3@.18 . 1/2 C3@.3 1/2 A2@.55 1 D2@.45 1
    F2@.6 3/4 E2@.18 . 1/2 C3@.34 1/2 A2@.57 1 D2@.6 1
}
