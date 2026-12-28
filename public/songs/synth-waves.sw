song.timing = "explicit";
// Synth Waves — Pure oscillator presets, no samples
const lead = Oscillator({type: 'sawtooth', attack: 0.05, release: 0.3})
const pad = Oscillator({type: 'triangle', gain: 0.3, attack: 0.5, release: 1.0})
const sub = Oscillator({type: 'sine', gain: 0.5})
track.beatsPerMinute = 128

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
    [C3 Eb3 G3]
    1/2
    [F3 Ab3 C4]
    1/2
    [G3 Bb3 D4]
    1/2
    [C3 Eb3 G3]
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
