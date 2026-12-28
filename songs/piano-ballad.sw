// Piano Ballad — Sampler preset + reverb, polyphonic chords
const piano = loadPreset("FluidR3_GM/Acoustic Grand Piano")
track.beatsPerMinute = 72
track.tuningPitch = 440
song.roomMix = 0.18

melody()
chords()

track melody() {
    track.instrument = piano
    track.noteLength = 1/4

    // Phrase 1
    E4 /2  G4 /2  A4 /2  G4 /2
    C5 /1

    // Phrase 2
    B4 /2  A4 /2  G4 /2  E4 /2
    D4 /1

    // Phrase 3
    E4 /4  F4 /4  G4 /4  A4 /4
    G4 /2  E4 /2
    C4 /1

    // Phrase 4 — resolution
    D4 /4  E4 /4  F4 /4  G4 /4
    A4 /2  G4 /2
    C5 /1
}

track chords() {
    track.instrument = piano
    track.noteLength = 1

    // I - IV - V - I
    C3 0 E3 0 G3 /1
    F3 0 A3 0 C4 /1
    G3 0 B3 0 D4 /1
    C3 0 E3 0 G3 /1

    // vi - IV - V - I
    A2 0 C3 0 E3 /1
    F3 0 A3 0 C4 /1
    G3 0 B3 0 D4 /1
    C3 0 E3 0 G3 /1
}
