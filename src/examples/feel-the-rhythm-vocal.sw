// Producer Space, "Can You Feel The Rhythm", Soulful House Vocals. CC0 1.0.
// Original at 0:00, Natural at 0:02.5, Hard Tune at 0:05.
// Match the targets and timing in both corrected passes. Sustain through the consonants.
library("HumanVocal", "./songwalker-human-vocal/v1/index.json", "@VOCAL_INDEX_SHA256@");
const dry = loadPreset("HumanVocal/Dry Vocal");
const natural = loadPreset("HumanVocal/Natural Vocal");
const hard = loadPreset("HumanVocal/Hard Tune Vocal");
song.beatsPerMinute = 60;
song.masterGainDb = -3;
song.peakCeilingDbtp = -1;

original() 2.5;
naturalTake() 2.5;
hardTake();

track original() {
    track.instrument = dry;
    C4@@TAKE_SECONDS@ 2.5
}

track naturalTake() {
    track.instrument = natural;
    phrase();
}

track hardTake() {
    track.instrument = hard;
    phrase();
}

track phrase() {
    D#4@0.41 0.41
    E4@0.12 0.12
    F#4@0.15 0.15
    D4@0.57 0.57
    C#4@@TAIL_SECONDS@
}
