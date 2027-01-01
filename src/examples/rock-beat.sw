song.masterGainDb = 9.64;
song.peakCeilingDbtp = -1;

// Rock Beat — four bars at 88 BPM, with sampled drums up front.
library("Rhythm", "./songwalker-rhythm/v1/index.json", "abd7259e213cccb91aa8619312de687db4b650286a9d6bbb7f034ef75b518a73");
const drums = loadPreset("Rhythm/Rhythm Kit");
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" },
    ride: { voiceId: "ride", note: "Eb3" },
};
const bass = Oscillator({type: "triangle", gain: 0.15, attack: 0.012, decay: 0.16, sustain: 0.64, release: 0.09, lowpass: 900});
const rhythm = Oscillator({
    type: "additive",
    partials: [1, 0.48, 0.32, 0.13, 0.08],
    brightness: 0.86,
    gain: 0.10,
    attack: 0.008,
    decay: 0.18,
    sustain: 0.45,
    release: 0.11,
    highpass: 110,
    lowpass: 2300
});

const chorusComp = Compressor({threshold: -28, ratio: 2, attack: 0.02, release: 0.14});
song.beatsPerMinute = 88;
song.roomMix = 0.035;

backbeat();
bassline();
powerChords();

track backbeat() {
    track.instrument = drums;
    for (let bar = 0; bar < 2; bar++) {
        // Kick on 1 and 3, snare on 2 and 4, closed hats on the eighths.
        kick*114@0.25 hat*51@0.1 0.5
        hat*36@0.1 0.5
        snare*116@0.25 hat*50@0.1 0.5
        hat*37@0.1 0.5
        kick*108@0.25 hat*51@0.1 0.5
        hat*36@0.1 0.5
        snare*116@0.25 hat*50@0.1 0.5
        hat*40@0.1 0.5
    }
    for (let bar = 0; bar < 2; bar++) {
        kick*111@0.25 ride*60@0.35 1
        snare*112@0.25 ride*43@0.32 1
        kick*104@0.25 ride*57@0.35 1
        snare*115@0.25 ride*47@0.40 1
    }
}

track bassline() {
    track.instrument = bass;
    E2*81@0.75 1 E2*68@0.35 1 E2*76@0.75 1 D2*63@0.35 1
    G2*80@0.75 1 G2*67@0.35 1 G2*77@0.75 1 F#2*64@0.35 1
    A2*81@0.75 1 A2*68@0.35 1 A2*76@0.75 1 G2*63@0.35 1
    E2*83@0.75 1 E2*70@0.35 1 E2*75@1.25 2
}

track powerChords() {
    track.instrument = rhythm;
    E3*66@0.75 B3*60@0.75 2 E3*59@0.5 B3*53@0.5 2
    G3*66@0.75 D4*60@0.75 2 G3*59@0.5 D4*53@0.5 2
    track.effects = [chorusComp];
    A3*66@0.75 E4*60@0.75 2 A3*59@0.5 E4*53@0.5 2
    E3*68@0.75 B3*62@0.75 2 E3*61@1.2 B3*55@1.2 2
}
