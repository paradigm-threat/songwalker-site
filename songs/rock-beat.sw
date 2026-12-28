song.timing = "explicit";
library("FluidR3_GM", "./songwalker-example-catalog/FluidR3_GM/0f9c9fc43ab8d0358c7479b4cd115b2dcfc76c9418eb81ede0b40c250a984409/index.json", "0f9c9fc43ab8d0358c7479b4cd115b2dcfc76c9418eb81ede0b40c250a984409");
// Rock Beat — Drum kit + bass + guitar, multi-track
library("Rhythm", "./songwalker-rhythm/v1/index.json", "abd7259e213cccb91aa8619312de687db4b650286a9d6bbb7f034ef75b518a73");
const drums = loadPreset("Rhythm/Rhythm Kit")
drums.noteNames = { kick: { voiceId: "kick", note: "C2" }, snare: { voiceId: "snare", note: "D2" }, hat: { voiceId: "hat.closed", note: "F#2" } };
const bass = loadPreset("FluidR3_GM/Electric Bass (finger)")
const guitar = loadPreset("FluidR3_GM/Overdriven Guitar")
track.beatsPerMinute = 120

beat()
bassline()
riff()

track beat() {
    track.instrument = drums
    track.noteLength = 1/4
    for (let i = 0; i < 4; i++) {
        // Standard rock pattern
        kick*86
        .           hat*48
        1/2
        hat*48
        .          snare*77
        1/2
        kick*86
        .           hat*48
        1/2
        hat*48
        .          snare*77
        1/2
    }
}

track bassline() {
    track.instrument = bass
    track.noteLength = 1/4

    for (let i = 0; i < 4; i++) {
        E2
        1/2  E2
        1/4  G2
        1/4
        A2
        1/2  A2
        1/4  B2
        1/4
    }
}

track riff() {
    track.instrument = guitar
    track.noteLength = 1/8

    for (let i = 0; i < 4; i++) {
        E4
        . E4
        .; . E4
        .  G4
        1/4
        A4
        . A4
        .; . A4
        .  G4
        1/4
    }
}
