song.masterGainDb = 11.8;
song.peakCeilingDbtp = -1;

// Evening Choir
// The sample library provides the choir. The pad is synthesized as you play.
library("Evening", "./songwalker-samples/index.json", "@CHOIR_INDEX_SHA256@");
const choir = loadPreset("Evening/Soft Choir");
const pad = Oscillator({type: 'sine', attack: 2.4, decay: 0.9, sustain: 0.7, release: 3.0, gain: 0.12});

const glow = Oscillator({type: "additive", partials: [1, 0.12], gain: 0.07,
    attack: 3.8, decay: 3, sustain: 0.65, release: 4.4, lowpass: 850});
song.beatsPerMinute = 24;
song.tuningPitch = 432;
song.endMode = 'tail';
song.roomMix = 0.17;
song.chorusMix = 0.06;
song.delayMix = 0.035;
song.compressorThreshold = -24;

voices() 0
anchor() 0
chords()

track voices() {
    track.instrument = choir;
    F3*38@5 A3*38@5 C4*38@5
    4
    F3*35@5 Bb3*35@5 D4*35@5
    4
    E3*34@5 G3*34@5 C4*34@5
    4
    F3*34@5 A3*34@5 C4*34@5
    4
}

track anchor() {
    track.instrument = pad;
    F2*28@9
    8
    C3*26@9
    8
}

track chords() {
    track.instrument = pad;
    A3*24@5 C4*24@5
    4
    Bb3*23@5 D4*23@5
    4
    track.instrument = glow;
    G3*22@5 C4*22@5
    4
    A3*20@5 C4*20@5
    4
}
