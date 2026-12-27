// Evening Choir
// The sample library provides the choir. The pad is synthesized as you play.
library("Evening", "./songwalker-samples/index.json", "bedf707cc39ac7672c10bfa4bd922fe31e96d01267f60a32615b01b9dd2f7007");
const choir = loadPreset("Evening/Soft Choir");
const pad = Oscillator({type: 'sine', attack: 2.4, decay: 0.9, sustain: 0.7, release: 3.0, mixer: 0.12});

track.beatsPerMinute = 48;
track.tuningPitch = 432;
song.endMode = 'tail';
song.roomMix = 0.17;
song.chorusMix = 0.06;
song.delayMix = 0.035;
song.compressorThreshold = -24;

voices(choir) 0
anchor(pad) 0
chords(pad)

track voices(inst) {
    track.instrument = inst;
    [F3, A3, C4]*38@5 4
    [F3, Bb3, D4]*35@5 4
    [E3, G3, C4]*34@5 4
    [F3, A3, C4]*34@5 4
}

track anchor(inst) {
    track.instrument = inst;
    F2*28@9 8
    C3*26@9 8
}

track chords(inst) {
    track.instrument = inst;
    [A3, C4]*24@5 4
    [Bb3, D4]*23@5 4
    [G3, C4]*22@5 4
    [A3, C4]*20@5 4
}
