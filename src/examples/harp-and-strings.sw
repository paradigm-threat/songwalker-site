song.masterGainDb = -7.98;
song.peakCeilingDbtp = -1;

// Harp & Strings — Gentle classical piece
const harp = loadPreset("FluidR3_GM/Orchestral Harp")
const strings = loadPreset("FluidR3_GM/String Ensemble 1")
const celeste = loadPreset("FluidR3_GM/Celesta")
const celesteRoom = Reverb({roomSize: 0.46, damping: 0.72, mix: 0.19});
song.beatsPerMinute = 36

harp_arpeggios()
string_bed()
celeste_melody()

track harp_arpeggios() {
    track.instrument = harp
    track.noteLength = 1/8

    // Flowing arpeggios
    C4
    . E4
    . G4
    . C5
    . G4
    . E4
    . C4
    . E4
    .
    F4
    . A4
    . C5
    . F5
    . C5
    . A4
    . F4
    . A4
    .
    G4
    . B4
    . D5
    . G5
    . D5
    . B4
    . G4
    . B4
    .
    E4
    . G4
    . C5
    . E5
    . C5
    . G4
    . E4
    . G4
    .

    C4
    . E4
    . G4
    . C5
    . G4
    . E4
    . C4
    . E4
    .
    D4
    . F4
    . A4
    . D5
    . A4
    . F4
    . D4
    . F4
    .
    G3
    . B3
    . D4
    . G4
    . D4
    . B3
    . G3
    . B3
    .
    C4
    . E4
    . G4
    . C5
    1/2
}

track string_bed() {
    track.instrument = strings
    track.noteLength = 1

    track.automation = { expression: [[0, 0.64], [1.5, 0.76], [3, 0.88], [4, 0.68]] };
    // Sustained harmonies
    C3 G3
    1/2
    F3 C4
    1/2
    G3 D4
    1/2
    C3 G3
    1/2

    C3 G3
    1/2
    D3 A3
    1/2
    G2 D3
    1/2
    C3 G3
    1/2
}

track celeste_melody() {
    track.instrument = celeste
    track.effects = [celesteRoom];
    track.noteLength = 1/4

    // Delicate melody entering after 2 bars
    1/4
    E5
    1/4  G5
    1/4  C6
    1/4
    B5
    1/2  A5
    1/2
    G5
    1/1

    E5
    1/4  F5
    1/4  G5
    1/4  A5
    1/4
    G5
    1/2  E5
    1/2
    D5
    1/2; 1/2
    C5
    1/2
}
