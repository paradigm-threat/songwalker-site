// Four audition patches for the MIDI keyboard. Each phrase plays the same voicing.
library("Audition", "./songwalker-audition/v1/index.json", "@AUDITION_INDEX_SHA256@");
song.beatsPerMinute = 48;
song.tuningPitch = 432;
song.peakCeilingDbtp = -12;
song.endMode = "tail";

const warmPad = Oscillator({
    type: "additive", partials: [1, 0.35, 0.16, 0.08, 0.035],
    brightness: 0.7, attack: 1.5, decay: 3, sustain: 0.78, release: 3,
    gain: 0.13, lowpass: 1200, tremoloRate: 0.063, tremoloDepth: 0.07, filterMotion: 0.7
});
const resonantKeys = Oscillator({
    type: "saw", attack: 0.025, decay: 0.45, sustain: 0.54, release: 1.0,
    gain: 0.073, cutoff: 81, resonance: 36,
    cutoffEnvelope: {attack: 0.08, decay: 0.65, sustain: 0.28, release: 0.72, depth: 0.39}
});
const pluckedHybrid = loadPreset("Audition/Plucked Hybrid");
const softChoirHybrid = loadPreset("Audition/Soft Choir Hybrid");
const darkHall = Reverb({roomSize: 0.86, damping: 0.72, mix: 0.27});
const echo = Delay({beats: 0.75, feedback: 0.39, mix: 0.24});

warmPadPhrase() 7;
resonantKeysPhrase() 7;
pluckedHybridPhrase() 7;
softChoirHybridPhrase() 7;

track warmPadPhrase() {
    track.instrument = warmPad;
    track.effects = [echo, darkHall];
    F3*42@2 A3*36@2 E4*31@2 3
    A3*56@1.5 C4*49@1.5 G4*42@1.5 3
}

track resonantKeysPhrase() {
    track.instrument = resonantKeys;
    track.effects = [echo, darkHall];
    F3*42@2 A3*36@2 E4*31@2 3
    A3*56@1.5 C4*49@1.5 G4*42@1.5 3
}

track pluckedHybridPhrase() {
    track.instrument = pluckedHybrid;
    track.effects = [echo, darkHall];
    F3*42@2 A3*36@2 E4*31@2 3
    A3*56@1.5 C4*49@1.5 G4*42@1.5 3
}

track softChoirHybridPhrase() {
    track.instrument = softChoirHybrid;
    track.effects = [echo, darkHall];
    F3*42@2 A3*36@2 E4*31@2 3
    A3*56@1.5 C4*49@1.5 G4*42@1.5 3
}
