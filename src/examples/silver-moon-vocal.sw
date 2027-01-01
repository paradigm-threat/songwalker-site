// Silver Moon · Original intentionally sharp vocal, Natural correction, then Hard Tune.
// The first three passes use the same recording and written melody.
library("SilverMoon", "./songwalker-vocal/v1/index.json", "@VOCAL_INDEX_SHA256@");
library("Workshop", "./songwalker-drums/index.json", "@DRUM_INDEX_SHA256@");
const drums = loadPreset("Workshop/Workshop Kit");
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" }
};
const codaBass = Oscillator({ type: "triangle", gain: 0.14, attack: 0.035, release: 0.18 });
const codaKeys = Oscillator({ type: "sine", gain: 0.11, attack: 0.12, release: 0.38 });
const dry = loadPreset("SilverMoon/Dry Vocal");
const natural = loadPreset("SilverMoon/Natural Vocal");
const hard = loadPreset("SilverMoon/Hard Tune Vocal");
song.beatsPerMinute = 60;
song.masterGainDb = 8;
song.peakCeilingDbtp = -1;

original() 5;
naturalTake() 5;
hardTake() 5;
robotTake() 4;

// Hear the same vocal in a short arrangement at 0:19.
withBand() 4;
withBand();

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

track withBand() {
    naturalTake();
    bandBass();
    bandKeys();
    bandPulse();
}

track bandBass() {
    track.instrument = codaBass;
    F2*68@0.8 1 C3*49@0.65 1 D2*63@0.85 1 A2*45@0.60
}

track bandKeys() {
    track.instrument = codaKeys;
    F3*42@3.7 A3*49@3.7 C4*46@3.7 E4*36@3.7
}

track bandPulse() {
    track.instrument = drums;
    track.gain = 0.30;
    kick*66@0.22 hat*34@0.10 1
    snare*53@0.18 hat*31@0.10 1
    kick*60@0.21 hat*32@0.10 0.5
    hat*25@0.12 0.5
    snare*50@0.18 hat*31@0.12
}
