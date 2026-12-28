// Orchestral Sketch — Strings and brass ensemble
const strings = loadPreset("FluidR3_GM/String Ensemble 1")
const brass = loadPreset("FluidR3_GM/Brass Section")
const timpani = loadPreset("FluidR3_GM/Timpani")
track.beatsPerMinute = 88

strings_part()
brass_part()
timpani_part()

track strings_part() {
    track.instrument = strings
    track.noteLength = 1/2

    // Majestic opening
    C3 0 G3 0 E4 /1
    D3 0 A3 0 F4 /1
    E3 0 B3 0 G4 /2  D3 0 A3 0 F4 /2
    C3 0 G3 0 E4 /1

    // Rising passage
    F3 0 C4 0 A4 /1
    G3 0 D4 0 B4 /1
    A3 0 E4 0 C5 /2  G3 0 D4 0 B4 /2
    C3 0 G3 0 C4 0 E4 /2
}

track brass_part() {
    track.instrument = brass
    track.noteLength = 1/4

    // Fanfare enters after 2 bars
    1/2
    1/2
    G4 /2  A4 /4  B4 /4
    C5 /1

    C5 /4  B4 /4  A4 /4  G4 /4
    A4 /2  B4 /2
    C5 /2  D5 /2
    E5 /2
}

track timpani_part() {
    track.instrument = timpani
    track.noteLength = 1/4

    C2 *77 /1
    1/1
    1/1
    C2 *58 /2  G2 *58 /2

    C2 *77 /1
    1/1
    C2 *48 /4  C2 *48 /4  C2 *67 /4  G2 *67 /4
    C2 *86 /2
}
