song.masterGainDb = -1.74;
song.peakCeilingDbtp = -1;

// Orchestral Sketch — Strings and brass ensemble
const strings = loadPreset("FluidR3_GM/String Ensemble 1")
const brass = loadPreset("FluidR3_GM/Brass Section")
const timpani = loadPreset("FluidR3_GM/Timpani")
const brassHall = Reverb({roomSize: 0.58, damping: 0.68, mix: 0.16});
song.beatsPerMinute = 44

strings_part()
brass_part()
timpani_part()

track strings_part() {
    track.instrument = strings
    track.noteLength = 1/2

    // Majestic opening
    C3 G3 E4
    1/1
    D3 A3 F4
    1/1
    E3 B3 G4
    1/2  D3 A3 F4
    1/2
    C3 G3 E4
    1/1

    track.automation = { expression: [[0, 0.72], [2, 0.86], [4, 0.82], [6, 0.96]] };
    // Rising passage
    F3 C4 A4
    1/1
    G3 D4 B4
    1/1
    A3 E4 C5
    1/2  G3 D4 B4
    1/2
    C3 G3 C4 E4
    1/2
}

track brass_part() {
    track.instrument = brass
    track.effects = [brassHall];
    track.noteLength = 1/4

    // Fanfare enters after 2 bars
    1/2
    1/2
    G4
    1/2  A4
    1/4  B4
    1/4
    C5
    1/1

    C5
    1/4  B4
    1/4  A4
    1/4  G4
    1/4
    A4
    1/2  B4
    1/2
    C5
    1/2  D5
    1/2
    E5
    1/2
}

track timpani_part() {
    track.instrument = timpani
    track.noteLength = 1/4

    C2*77
    1/1
    1/1
    1/1
    C2*58
    1/2  G2*58
    1/2

    C2*77
    1/1
    1/1
    C2*41@0.14
    1/4  C2*54@0.18
    1/4  C2*67
    1/4  G2*67
    1/4
    C2*86
    1/2
}
