// Silver Moon · Original intentionally sharp vocal, Natural correction, then Hard Tune.
// The first three passes use the same recording and written melody.
library("SilverMoon", "./songwalker-vocal/v1/index.json", "@VOCAL_INDEX_SHA256@");
const dry = loadPreset("SilverMoon/Dry Vocal");
const natural = loadPreset("SilverMoon/Natural Vocal");
const hard = loadPreset("SilverMoon/Hard Tune Vocal");
song.beatsPerMinute = 60;
song.masterGainDb = 8;
song.peakCeilingDbtp = -1;

original() 5;
naturalTake() 5;
hardTake() 5;
robotTake();

track original() {
    track.instrument = dry;
    F3@@TAKE_SECONDS@ 5
}

track naturalTake() {
    track.instrument = natural;
    F3@0.65 0.65
    A3@0.68 0.68
    G3@0.95 0.95
    E3@1.10
}

track hardTake() {
    track.instrument = hard;
    F3@0.65 0.65
    A3@0.68 0.68
    G3@0.95 0.95
    E3@1.10
}

track robotTake() {
    track.instrument = hard;
    F3@0.32 0.32
    C4@0.33 0.33
    A3@0.34 0.34
    F4@0.34 0.34
    D4@0.47 0.47
    G3@0.48 0.48
    C4@0.24 0.24
    G3@0.24 0.24
    A3@0.24 0.24
    E3@0.38
}
