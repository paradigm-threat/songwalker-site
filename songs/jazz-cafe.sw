song.timing = "explicit";
library("FluidR3_GM", "./songwalker-example-catalog/FluidR3_GM/0f9c9fc43ab8d0358c7479b4cd115b2dcfc76c9418eb81ede0b40c250a984409/index.json", "0f9c9fc43ab8d0358c7479b4cd115b2dcfc76c9418eb81ede0b40c250a984409");
// Jazz Café — Smooth jazz combo
const piano = loadPreset("FluidR3_GM/Electric Piano 1")
const bass = loadPreset("FluidR3_GM/Acoustic Bass")
library("Rhythm", "./songwalker-rhythm/v1/index.json", "abd7259e213cccb91aa8619312de687db4b650286a9d6bbb7f034ef75b518a73");
const drums = loadPreset("Rhythm/Rhythm Kit")
drums.noteNames = { ride: { voiceId: "ride", note: "Eb3" } };
track.beatsPerMinute = 110

comping()
walking_bass()
swing()

track comping() {
    track.instrument = piano
    track.noteLength = 1/2

    // Dm7 - G7 - Cmaj7 - A7
    D3 F3 A3 C4
    1/2; 1/4  D3 F3 A3 C4
    1/4
    G3 B3 D4 F4
    1/2; 1/4  G3 B3 D4 F4
    1/4
    C3 E3 G3 B3
    1/2; 1/4  C3 E3 G3 B3
    1/4
    A3 C#4 E4 G4
    1/2; 1/4  A3 C#4 E4 G4
    1/4

    // Dm7 - G7 - Cmaj7
    D3 F3 A3 C4
    1/2; 1/4  D3 F3 A3 C4
    1/4
    G3 B3 D4 F4
    1/2; 1/4  G3 B3 D4 F4
    1/4
    C3 E3 G3 B3
    1/1
    1/1
}

track walking_bass() {
    track.instrument = bass
    track.noteLength = 1/4

    D2
    . F2
    . A2
    . F2
    .
    G2
    . B2
    . D3
    . B2
    .
    C2
    . E2
    . G2
    . E2
    .
    A2
    . C#3
    . E3
    . C#3
    .

    D2
    . F2
    . A2
    . F2
    .
    G2
    . B2
    . D3
    . B2
    .
    C2
    1/2  E2
    1/2
    C2
    1/1
}

track swing() {
    track.instrument = drums
    track.noteLength = 1/4
    for (let i = 0; i < 4; i++) {
        ride*38
        1/4
        ride*29
        1/4
        ride*38
        1/4
        ride*29
        1/4
    }
}
