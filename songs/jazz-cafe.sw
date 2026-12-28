// Jazz Café — Smooth jazz combo
const piano = loadPreset("FluidR3_GM/Electric Piano 1")
const bass = loadPreset("FluidR3_GM/Acoustic Bass")
const drums = loadPreset("FluidR3_GM/Standard")
track.beatsPerMinute = 110

comping()
walking_bass()
swing()

track comping() {
    track.instrument = piano
    track.noteLength = 1/2

    // Dm7 - G7 - Cmaj7 - A7
    D3 0 F3 0 A3 0 C4 /2; 1/4  D3 0 F3 0 A3 0 C4 /4
    G3 0 B3 0 D4 0 F4 /2; 1/4  G3 0 B3 0 D4 0 F4 /4
    C3 0 E3 0 G3 0 B3 /2; 1/4  C3 0 E3 0 G3 0 B3 /4
    A3 0 C#4 0 E4 0 G4 /2; 1/4  A3 0 C#4 0 E4 0 G4 /4

    // Dm7 - G7 - Cmaj7
    D3 0 F3 0 A3 0 C4 /2; 1/4  D3 0 F3 0 A3 0 C4 /4
    G3 0 B3 0 D4 0 F4 /2; 1/4  G3 0 B3 0 D4 0 F4 /4
    C3 0 E3 0 G3 0 B3 /1
    1/1
}

track walking_bass() {
    track.instrument = bass
    track.noteLength = 1/4

    D2 F2 A2 F2
    G2 B2 D3 B2
    C2 E2 G2 E2
    A2 C#3 E3 C#3

    D2 F2 A2 F2
    G2 B2 D3 B2
    C2 /2  E2 /2
    C2 /1
}

track swing() {
    track.instrument = drums
    track.noteLength = 1/4

    // Eb3 = Ride Cymbal 1 (GM drum map)
    for (let i = 0; i < 4; i++) {
        Eb3 *38  /4
        Eb3 *29  /4
        Eb3 *38  /4
        Eb3 *29  /4
    }
}
