song.masterGainDb = -12.31;
song.peakCeilingDbtp = -1;

// Ambient Drift — Ethereal pads and textures
const warmPad = loadPreset("Aspirin/Pad 2 (warm)")
const newAge = loadPreset("Aspirin/Pad 1 (new age)")
const choir = loadPreset("Aspirin/Choir Aahs")
song.beatsPerMinute = 30
song.tuningPitch = 432

pad_layer()
shimmer()
voices()

track pad_layer() {
    track.instrument = warmPad
    track.gain = 0.65
    track.noteLength = 2

    track.automation = { expression: [[0, 0.64], [0.75, 0.81], [1.5, 0.73], [3, 0.62]] };
    // Long evolving chords
    A2 E3 A3
    1/4
    D3 A3 D4
    1/4
    E3 B3 E4
    1/4
    A2 E3 A3
    1/4
}

track shimmer() {
    track.instrument = newAge
    track.gain = 0.70
    track.noteLength = 1

    // Gentle movement over pads
    1/2
    E4
    1/2
    A4
    1/4
    1/2
    F#4
    1/2
    E4
    1/4
    1/2
    A4
    1/2
}

track voices() {
    track.instrument = choir
    track.gain = 0.67
    track.noteLength = 1

    track.effects = [Reverb({roomSize: 0.67, damping: 0.76, mix: 0.18})];
    // Sparse choir accents
    1/4
    A4
    1/4
    1/4
    E4
    1/4
}
