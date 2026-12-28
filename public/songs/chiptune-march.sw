song.timing = "explicit";
// Chiptune March — Retro 8-bit style using oscillators
const square = Oscillator({type: 'square', attack: 0.01, release: 0.1})
const pulse = Oscillator({type: 'square', attack: 0.01, release: 0.05, gain: 0.6})
track.beatsPerMinute = 160

melody()
harmony()
bass()

track melody() {
    track.instrument = square
    track.noteLength = 1/8

    // Main theme
    C5
    . C5
    .; . C5
    .  E5
    . G5
    .; .; .
    G4
    .; .; .; .; .; .; .; .
    C5
    . C5
    .; . C5
    .  E5
    . G5
    .; .; .
    A5
    1/2       G5
    1/2

    // B section
    F5
    . F5
    .; . F5
    .  E5
    . E5
    .; . E5
    .
    D5
    . D5
    .; . D5
    .  C5
    1/2; .; .
    D5
    . E5
    . F5
    .; .  E5
    . C5
    . D5
    .; .
    C5
    1/1
}

track harmony() {
    track.instrument = pulse
    track.noteLength = 1/4

    [E4 G4]
    1/2  [E4 G4]
    1/2
    [D4 G4]
    1/2  [D4 G4]
    1/2
    [E4 G4]
    1/2  [E4 G4]
    1/2
    [F4 A4]
    1/2  [E4 G4]
    1/2

    [F4 A4]
    1/2  [E4 G4]
    1/2
    [F4 A4]
    1/2  [E4 G4]
    1/2
    [F4 A4]
    1/2  [E4 G4]
    1/2
    [E4 G4]
    1/1
}

track bass() {
    track.instrument = pulse
    track.noteLength = 1/4

    C3
    1/2  C3
    1/2
    G2
    1/2  G2
    1/2
    C3
    1/2  C3
    1/2
    F2
    1/2  C3
    1/2

    F2
    1/2  C3
    1/2
    F2
    1/2  C3
    1/2
    F2
    1/2  C3
    1/2
    C3
    1/1
}
