song.masterGainDb = 9.27;
song.peakCeilingDbtp = -1;

song.masterThreshold = -17;
song.masterRatio = 1.6;
song.masterAttack = 0.02;
song.masterRelease = 0.15;
const partCompressor = Compressor({threshold: -20, ratio: 2.0, knee: 6, attack: 0.015, release: 0.12});
// Synth Waves — slow analog colors, sparse lead echoes, and an electro kit.
library("Electro", "./songwalker-electro/v1/index.json", "@ELECTRO_INDEX_SHA256@");
const drums = loadPreset("Electro/Electro Kit");
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    clap: { voiceId: "clap", note: "D#2" },
    hat: { voiceId: "hat.closed", note: "F#2" },
    openhat: { voiceId: "hat.open", note: "A#2" },
};
const lead = Oscillator({
    type: "additive",
    partials: [1, 0.44, 0.2, 0, 0.09],
    brightness: 0.9,
    gain: 0.22,
    attack: 0.025,
    decay: 0.115,
    sustain: 0.56,
    release: 0.12,
    lowpass: 2600,
    tremoloRate: 1.1,
    vibratoDepth: 5
});
const pad = Oscillator({type: "triangle", gain: 0.12, attack: 0.20, release: 0.25, lowpass: 1050});
const bass = Oscillator({type: "sine", gain: 0.16, attack: 0.025, decay: 0.16, sustain: 0.70, release: 0.10});

const pluck = Oscillator({type: "triangle", gain: 0.18, attack: 0.004,
    decay: 0.13, sustain: 0.29, release: 0.24});
const chordEcho = Delay({beats: 3/4, feedback: 0.28, mix: 0.13});
const chordRoom = Reverb({mix: 0.16});
const leadEcho = Delay({beats: 3/4, feedback: 0.32, mix: 0.17});
const leadRoom = Reverb({mix: 0.12});

song.beatsPerMinute = 82;
song.endMode = "tail";

percussion();
bassPulse();
progression();
leadPhrase();

track percussion() {
    track.instrument = drums;
    for (let bar = 0; bar < 4; bar++) {
        kick*103@0.22
        1/2
        hat*55@0.1
        1/2
        clap*106@0.2
        1/2
        hat*43@0.1
        1/2
        kick*94@0.22
        1/2
        hat*53@0.1
        1/2
        clap*106@0.2
        1/2
        openhat*43@0.18
        1/2
    }
}

track bassPulse() {
    track.instrument = bass;
    C3*75@0.7 2 G2*67@0.65 2
    F2*75@0.7 2 C3*67@0.65 2
    G2*75@0.7 2 D3*67@0.65 2
    C3*73@0.7 2 G2*70@0.65 2
}

// Use the same major chord at hand-picked roots in C major.
track progression() {
    warmChord()^C4 4
    warmChord()^F4 4
    warmChord()^G4 4
    warmChord()^C4 4
}

track warmChord() {
    track.instrument = pad;
    track.root = C4
    track.effects = [chordEcho, chordRoom];
    C4*37@1.25 E4*34@1.25 G4*32@1.25
}

track leadPhrase() {
    track.instrument = lead;
    track.effects = [partCompressor, leadEcho, leadRoom];
    E4*80@0.31 2 G4*72@0.25 2
    A4*77@0.29 2 C5*66@0.25 2
    track.instrument = pluck;
    G4*76@0.30 2 D5*74@0.25 2
    E5*77@0.29 2 C5*70@0.27 0.5
}
