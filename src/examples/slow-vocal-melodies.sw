// "Aaahh" by maurolupo, CC0 1.0. Same continuous vowel in three passes.
// 0:00 Original, 0:04.5 Natural, 0:09 Hard Tune.
// The two edited passes give the sustained vowel different melodies.
library("SlowVocal", "./songwalker-slow-vocal/v1/index.json", "@VOCAL_INDEX_SHA256@");
const dry = loadPreset("SlowVocal/Dry Vocal");
const natural = loadPreset("SlowVocal/Natural Vocal");
const hard = loadPreset("SlowVocal/Hard Tune Vocal");
song.beatsPerMinute = 60;
song.masterGainDb = 1;
song.peakCeilingDbtp = -1;

original() 4.5;
newMelody() 4.5;
alternateMelody();

track original() {
    track.instrument = dry;
    G#5@@TAKE_SECONDS@ 4.5
}

track newMelody() {
    track.instrument = natural;
    E5@1.02 0.9
    A5@1.02 0.9
    F#5@1.02 0.9
    E5@0.9
}

track alternateMelody() {
    track.instrument = hard;
    C#5@0.9 0.9
    G#5@0.9 0.9
    D#5@0.9 0.9
    B5@0.9
}
