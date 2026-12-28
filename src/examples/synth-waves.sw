song.timing = "explicit";
// Synth Waves — slow analog colors, sparse lead echoes, and an electro kit.
library("Electro", "./songwalker-electro/v1/index.json", "@ELECTRO_INDEX_SHA256@");
const drums = loadPreset("Electro/Electro Kit");
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    clap: { voiceId: "clap", note: "D#2" },
    hat: { voiceId: "hat.closed", note: "F#2" },
    openhat: { voiceId: "hat.open", note: "A#2" },
};
const lead = Oscillator({type: "additive", partials: [1, 0.44, 0.2, 0, 0.09], brightness: 0.9,
    gain: 0.22, attack: 0.025, decay: 0.115, sustain: 0.56, release: 0.12,
    lowpass: 2600, tremoloRate: 1.1, vibratoDepth: 5});
const leadEcho = Oscillator({type: "additive", partials: [1, 0.44, 0.2, 0, 0.09], brightness: 0.7,
    gain: 0.17, attack: 0.031, decay: 0.12, sustain: 0.46, release: 0.13, lowpass: 1200});
const pad = Oscillator({type: "triangle", gain: 0.12, attack: 0.20, release: 0.25, lowpass: 1050});
const bass = Oscillator({type: "sine", gain: 0.16, attack: 0.025, decay: 0.16, sustain: 0.70, release: 0.10});

track.beatsPerMinute = 82;
song.roomMix = 0.04;

percussion();
bassPulse();
padSwells();
// Stagger the two filtered repeats behind the dry lead.
leadPhrase() 0.75;
leadEchoPhrase*52() 0.75;
leadEchoPhrase*20();

track percussion() {
    track.instrument = drums;
    for (let bar = 0; bar < 4; bar++) {
        kick*103@0.22 0.5
        hat*55@0.1 0.5
        clap*106@0.2 0.5
        hat*43@0.1 0.5
        kick*94@0.22 0.5
        hat*53@0.1 0.5
        clap*106@0.2 0.5
        openhat*43@0.18 0.5
    }
}

track bassPulse() {
    track.instrument = bass;
    A2*75@0.7 2 A2*67@0.65 2
    F2*75@0.7 2 F2*67@0.65 2
    C3*75@0.7 2 C3*67@0.65 2
    G2*73@0.7 2 A2*70@0.65 2
}

track padSwells() {
    track.instrument = pad;
    1.5
    A3*45@0.8 C4*37@0.8 4
    F3*45@0.8 C4*37@0.8 4
    G3*45@0.8 C4*37@0.8 4
    G3*45@0.8 D4*37@0.8 1.5
}

track leadPhrase() {
    track.instrument = lead;
    A4*80@0.31 2 C5*72@0.25 2
    E5*77@0.29 2 C5*66@0.25 2
    G4*76@0.30 2 C5*74@0.25 2
    D5*77@0.29 2 A4*70@0.27 0.5
}

track leadEchoPhrase() {
    track.instrument = leadEcho;
    A4*80@0.26 2 C5*72@0.24 2
    E5*77@0.26 2 C5*66@0.24 2
    G4*76@0.26 2 C5*74@0.24 2
    D5*77@0.26 2 A4*70@0.24 0.5
}
