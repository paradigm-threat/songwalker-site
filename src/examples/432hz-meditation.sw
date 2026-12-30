song.masterGainDb = -13.35;
song.peakCeilingDbtp = -1;

// 432 Hz Meditation — Alternate tuning, long envelopes
const pad = Oscillator({type: 'sine', attack: 1.0, sustain: 0.8, release: 2.0})
const bowl = loadPreset("FluidR3_GM/Pad 2 (warm)")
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
    D3
    1/4
    A3
    1/4
}

track texture() {
    track.instrument = bowl
    track.gain = 0.58
    track.noteLength = 1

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
