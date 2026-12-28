song.timing = "explicit";
library("FluidR3_GM", "./songwalker-example-catalog/FluidR3_GM/0f9c9fc43ab8d0358c7479b4cd115b2dcfc76c9418eb81ede0b40c250a984409/index.json", "0f9c9fc43ab8d0358c7479b4cd115b2dcfc76c9418eb81ede0b40c250a984409");
// Latin Groove — Nylon guitar, flute, and percussion
const guitar = loadPreset("FluidR3_GM/Acoustic Guitar (nylon)")
const flute = loadPreset("FluidR3_GM/Flute")
const bass = loadPreset("FluidR3_GM/Acoustic Bass")
track.beatsPerMinute = 105

rhythm_guitar()
flute_melody()
bass_line()

track rhythm_guitar() {
    track.instrument = guitar
    track.noteLength = 1/4

    // Bossa-nova style pattern
    for (let i = 0; i < 2; i++) {
        A3 C4 E4
        1/4; 1/8  A3 C4 E4
        1/8
        1/4  D3 F3 A3
        1/4
        D3 F3 A3
        1/4; 1/8  D3 F3 A3
        1/8
        1/4  E3 G#3 B3
        1/4

        A3 C4 E4
        1/4; 1/8  A3 C4 E4
        1/8
        1/4  F3 A3 C4
        1/4
        E3 G#3 B3
        1/2; 1/2
    }
}

track flute_melody() {
    track.instrument = flute
    track.noteLength = 1/4

    1/2
    E5
    1/4  F5
    1/8  E5
    1/8
    D5
    1/4  C5
    1/4
    B4
    1/2

    A4
    1/4  B4
    1/4
    C5
    1/4  D5
    1/4
    E5
    1/2
    1/2

    E5
    1/4  D5
    1/4
    C5
    1/4  B4
    1/4
    A4
    1/1

    1/1
}

track bass_line() {
    track.instrument = bass
    track.noteLength = 1/4

    for (let i = 0; i < 2; i++) {
        A2
        1/2  E2
        1/2
        D2
        1/2  A2
        1/2
        A2
        1/2  C3
        1/2
        E2
        1/1
    }
}
