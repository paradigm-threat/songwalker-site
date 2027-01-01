song.masterGainDb = -6.75;
song.peakCeilingDbtp = -1;

// Latin Groove — Nylon guitar, flute, and percussion
const guitar = loadPreset("FluidR3_GM/Acoustic Guitar (nylon)")
const flute = loadPreset("FluidR3_GM/Flute")
const bass = loadPreset("FluidR3_GM/Acoustic Bass")
const clave = Oscillator({type: "sine", gain: 0.21, attack: 0.001, decay: 0.055, sustain: 0, release: 0.03,
    pitchEnvelope: {attack: 0, decay: 0.019, sustain: 0, release: 0.025, depth: 440}});
song.beatsPerMinute = 52

library("Rhythm", "./songwalker-rhythm/v1/index.json", "abd7259e213cccb91aa8619312de687db4b650286a9d6bbb7f034ef75b518a73");
const drums = loadPreset("Rhythm/Rhythm Kit");
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" },
};

percussion();
claveResponse();
rhythm_guitar()
flute_melody()
bass_line()

track rhythm_guitar() {
    track.instrument = guitar
    track.gain = 0.70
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
    track.gain = 0.74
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
    track.gain = 0.75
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

track percussion() {
    track.instrument = drums;
    for (let measure = 0; measure < 2; measure++) {
        kick*63@0.25 hat*32@0.1 0.5
        hat*46@0.12 1
        kick*55@0.25 0.5
        hat*44@0.12 0.5
        snare*38@0.16 0.5
        hat*40@0.1 0.75
        hat*30@0.1 0.25
    }
}

track claveResponse() {
    track.instrument = clave;
    4
    A5*50@0.09 0.75 A5*42@0.08 0.75 A5*52@0.09 1
    A5*44@0.08 0.5 A5*55@0.09 1
}
