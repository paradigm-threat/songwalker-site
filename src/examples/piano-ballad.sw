song.masterGainDb = -2.77;
song.peakCeilingDbtp = -1;

// Piano Ballad — Sampler preset + reverb, polyphonic chords
const piano = loadPreset("FluidR3_GM/Acoustic Grand Piano")
song.beatsPerMinute = 36
song.tuningPitch = 440
song.roomMix = 0.18

melody()
chords()

track melody() {
    track.instrument = piano
    track.noteLength = 1/4

    // Phrase 1
    E4
    1/2  G4
    1/2  A4
    1/2  G4
    1/2
    C5
    1/1

    // Phrase 2
    B4
    1/2  A4
    1/2  G4
    1/2  E4
    1/2
    D4
    1/1

    // Phrase 3
    E4
    1/4  F4
    1/4  G4
    1/4  A4
    1/4
    G4
    1/2  E4
    1/2
    C4
    1/1

    // Phrase 4 — resolution
    D4
    1/4  E4
    1/4  F4
    1/4  G4
    1/4
    A4
    1/2  G4
    1/2
    C5
    1/1
}

track chords() {
    track.instrument = piano
    track.noteLength = 1

    // I - IV - V - I
    C3 E3 G3
    1/1
    F3 A3 C4
    1/1
    G3 B3 D4
    1/1
    C3 E3 G3
    1/1

    // vi - IV - V - I
    A2 C3 E3
    1/1
    F3 A3 C4
    1/1
    G3 B3 D4
    1/1
    C3 E3 G3
    1/1
}
