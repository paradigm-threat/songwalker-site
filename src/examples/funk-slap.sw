song.masterGainDb = -2.61;
song.peakCeilingDbtp = -1;

// Funk Slap — Slap bass, clavinet, and drums
const clav = loadPreset("FluidR3_GM/Clavinet")
const bass = loadPreset("FluidR3_GM/Slap Bass 1")
library("Rhythm", "./songwalker-rhythm/v1/index.json", "abd7259e213cccb91aa8619312de687db4b650286a9d6bbb7f034ef75b518a73");
const drums = loadPreset("Rhythm/Rhythm Kit")
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" }
};
song.beatsPerMinute = 50

clavinet()
slap_bass()
groove()

track clavinet() {
    track.instrument = clav
    track.noteLength = 1/8

    // Funky clavinet riff
    for (let i = 0; i < 2; i++) {
        E4
        .; . E4
        .; . G4
        .; . E4
        .; .
        . A4
        .; . G4
        . E4
        .; .; .; .
        E4
        .; . E4
        .; . G4
        .; . A4
        .; .
        G4
        . E4
        .; .; .; .; .; .; .
    }
}

track slap_bass() {
    track.instrument = bass
    track.noteLength = 1/8

    for (let i = 0; i < 2; i++) {
        E2
        .; .; . E2
        .; . G2
        .; .; .
        A2
        .; .; . E2
        .; .; . G2
        . E2
        .
        E2
        .; .; . E2
        .; . G2
        .; .; .
        A2
        .; . G2
        .; . E2
        .; .; .; .
    }
}

track groove() {
    track.instrument = drums
    track.noteLength = 1/8
    for (let i = 0; i < 4; i++) {
        kick
        . hat
        .; . hat
        . snare
        . hat
        .; . hat
        .
    }
}
