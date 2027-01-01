// Producer Space, "Can You Feel The Rhythm", Soulful House Vocals. CC0 1.0.
// Original at 0:00, Natural at 0:02.5, Hard Tune at 0:05.
// Match the targets and timing in both corrected passes. Sustain through the consonants.
library("HumanVocal", "./songwalker-human-vocal/v1/index.json", "@VOCAL_INDEX_SHA256@");
library("Workshop", "./songwalker-drums/index.json", "@DRUM_INDEX_SHA256@");
const drums = loadPreset("Workshop/Workshop Kit");
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" }
};
const codaBass = Oscillator({ type: "triangle", gain: 0.14, attack: 0.035, release: 0.18 });
const codaKeys = Oscillator({ type: "sine", gain: 0.11, attack: 0.12, release: 0.38 });
const dry = loadPreset("HumanVocal/Dry Vocal");
const natural = loadPreset("HumanVocal/Natural Vocal");
const hard = loadPreset("HumanVocal/Hard Tune Vocal");
song.beatsPerMinute = 60;
song.masterGainDb = -3;
song.peakCeilingDbtp = -1;

original() 2.5;
naturalTake() 2.5;
hardTake() 3;

// Hear the same vocal in a short arrangement at 0:08.
withBand() 4;
withBand();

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

track withBand() {
    naturalTake();
    bandBass();
    bandKeys();
    bandPulse();
}

track bandBass() {
    track.instrument = codaBass;
    G#2*68@0.8 1 D#3*49@0.65 1 E2*63@0.85 1 B2*45@0.60
}

track bandKeys() {
    track.instrument = codaKeys;
    G#3*42@3.7 B3*49@3.7 D#4*46@3.7 F#4*36@3.7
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
