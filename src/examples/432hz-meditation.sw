song.masterGainDb = -13.35;
song.peakCeilingDbtp = -1;

// 432 Hz Meditation — Alternate tuning, long envelopes
const pad = Oscillator({type: 'sine', attack: 1.0, sustain: 0.8, release: 2.0})
const bowl = loadPreset("FluidR3_GM/Pad 2 (warm)")
const overtone = Oscillator({type: "additive", partials: [1, 0.10, 0.02], gain: 0.075,
    attack: 1.6, decay: 1.2, sustain: 0.62, release: 2.4, lowpass: 880});
song.beatsPerMinute = 30
song.tuningPitch = 432

drone()
texture()

track drone() {
    track.instrument = pad
    track.gain = 0.55
    track.noteLength = 2

    // Long sustained tones — A=432 Hz tuning
    A3
    1/4
    E3
    1/4
    A3
    1/2  E3
    1/2
    track.instrument = overtone;
    D3
    1/4
    A3
    1/4
}

track texture() {
    track.instrument = bowl
    track.gain = 0.58
    track.noteLength = 1

    track.automation = { expression: [[0, 0.55], [1, 0.73], [2.25, 0.64], [4, 0.52]] };
    // Gentle melodic movement
    1/2
    A4
    1/2
    E4
    1/2  F#4
    1/2
    A4
    1/4
    1/2
    D4
    1/2  E4
    1/2
    A4
    1/4
}
