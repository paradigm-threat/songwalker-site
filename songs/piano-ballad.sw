song.timing = "explicit";
library("FluidR3_GM", "./songwalker-example-catalog/FluidR3_GM/0f9c9fc43ab8d0358c7479b4cd115b2dcfc76c9418eb81ede0b40c250a984409/index.json", "0f9c9fc43ab8d0358c7479b4cd115b2dcfc76c9418eb81ede0b40c250a984409");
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
