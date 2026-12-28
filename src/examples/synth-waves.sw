song.timing = "explicit";
// Synth Waves — Oscillator lead, pad and bass over sampled percussion
const lead = Oscillator({type: 'sawtooth', attack: 0.05, release: 0.3})
const pad = Oscillator({type: 'triangle', gain: 0.3, attack: 0.5, release: 1.0})
const sub = Oscillator({type: 'sine', gain: 0.5})
track.beatsPerMinute = 128

library("Rhythm", "./songwalker-rhythm/v1/index.json", "abd7259e213cccb91aa8619312de687db4b650286a9d6bbb7f034ef75b518a73");
const drums = loadPreset("Rhythm/Rhythm Kit");
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" },
};

percussion();
synth_lead()
synth_pad()
sub_bass()

track synth_lead() {
    track.instrument = lead
    track.noteLength = 1/8

    // Arpeggiated pattern
    C4
    . D4
    . Eb4
    . F4
    . G4
    . F4
    . Eb4
    . D4
    .
    C4
    . Eb4
    . G4
    . Bb4
    . G4
    . Eb4
    . C4
    .; .

    // Second phrase
    F4
    . G4
    . Ab4
    . Bb4
    . C5
    . Bb4
    . Ab4
    . G4
    .
    F4
    . Ab4
    . C5
    . Eb5
    . C5
    . Ab4
    . F4
    .; .
}

track synth_pad() {
    track.instrument = pad
    track.noteLength = 1

    // Sustained chords
    C3 Eb3 G3
    1/2
    F3 Ab3 C4
    1/2
    G3 Bb3 D4
    1/2
    C3 Eb3 G3
    1/2
}

track sub_bass() {
    track.instrument = sub
    track.noteLength = 1/2

    C2
    1/2; 1/2
    F2
    1/2; 1/2
    G2
    1/2; 1/2
    C2
    1/2; 1/2
}

track percussion() {
    track.instrument = drums;
    kick*74@0.25 hat*38@0.1 0.5
    hat*43@0.1 0.5
    snare*62@0.2 hat*35@0.1 0.5
    hat*47@0.1 0.5
    kick*68@0.25 hat*39@0.1 0.5
    kick*48@0.2 0.5
    snare*64@0.2 hat*38@0.1 0.5
    hat*44@0.1 0.5
}
