// Synth audition bank with compressor A/B, a glide lead, and a retro low-end groove.
library("Audition", "./songwalker-audition/v1/index.json", "@AUDITION_INDEX_SHA256@");
song.beatsPerMinute = 48;
song.tuningPitch = 432;
song.peakCeilingDbtp = -2;
song.endMode = "tail";

const warmPad = loadPreset("Audition/Warm Pad");
const resonantKeys = loadPreset("Audition/Resonant Keys");
const pluckedHybrid = loadPreset("Audition/Plucked Hybrid");
const softChoirHybrid = loadPreset("Audition/Soft Choir Hybrid");
const brightSweep = loadPreset("Audition/Bright Sweep");
const hollowReed = loadPreset("Audition/Hollow Reed");
const retroSawBlade = loadPreset("Audition/Retro Saw Blade");
const voltageKick = loadPreset("Audition/Voltage Kick");
const subDive = loadPreset("Audition/Sub Dive");
const octavePulseBass = loadPreset("Audition/Octave Pulse Bass");
const detunedSubline = loadPreset("Audition/Detuned Subline");
const sweepCompressor = Compressor({
    threshold: -16, ratio: 3, knee: 5, attack: 0.004, release: 0.18, makeupGain: 5.5
});
const darkHall = Reverb({roomSize: 0.86, damping: 0.72, mix: 0.27});
const echo = Delay({beats: 0.75, feedback: 0.39, mix: 0.24});

warmPadPhrase() 7;
resonantKeysPhrase() 7;
pluckedHybridPhrase() 7;
softChoirHybridPhrase() 7;

// The same sweep twice at the same input gain. Only the second pass has the track compressor.
drySweep() 5;
compressedSweep() 5;
reedPhrase() 4;
retroSawBladePhrase() 8;
voltageKickPhrase() 4;
subDivePhrase() 5;
octavePulsePhrase() 4;
retroLowEndGroove() 8;
detunedSublinePhrase() 9;

track warmPadPhrase() {
    track.instrument = warmPad;
    track.effects = [echo, darkHall];
    F3*42@2 A3*36@2 E4*31@2 3
    A3*56@1.5 C4*49@1.5 G4*42@1.5 3
    D4*43@0.9 1
}

track resonantKeysPhrase() {
    track.instrument = resonantKeys;
    track.effects = [echo, darkHall];
    F3*42@2 A3*36@2 E4*31@2 3
    A3*56@1.5 C4*49@1.5 G4*42@1.5 3
    E4*66@0.29 0.5 G4*57@0.31 0.5
}

track pluckedHybridPhrase() {
    track.instrument = pluckedHybrid;
    track.effects = [echo, darkHall];
    F3*42@2 A3*36@2 E4*31@2 3
    A3*56@1.5 C4*49@1.5 G4*42@1.5 3
    D4*72@0.14 0.5 A4*61@0.19 0.5
}

track softChoirHybridPhrase() {
    track.instrument = softChoirHybrid;
    track.effects = [echo, darkHall];
    F3*42@2 A3*36@2 E4*31@2 3
    A3*56@1.5 C4*49@1.5 G4*42@1.5 3
    C4*49@0.96 1
}

track drySweep() {
    sweepChords();
}

track compressedSweep() {
    track.effects = [sweepCompressor];
    sweepChords();
}

track sweepChords() {
    track.instrument = brightSweep;
    D3*91@1.5 F3*88@1.5 A3*96@1.5 E4*84@1.5 2
    Bb2*82@0.75 F3*87@0.75 A3*93@0.75 D4*87@0.75 1
    G3*102@0.55 C4*98@0.55 1
    A3*90@0.40 1
}

track reedPhrase() {
    track.instrument = hollowReed;
    F3*76@1 A3*70@1 D4*79@1 1.5
    C4*70@1 E4*77@1 G4*72@1 1.5
    D4*64@0.46 1
}

track retroSawBladePhrase() {
    track.instrument = retroSawBlade;
    track.effects = [
        Delay({ beats: 0.224, feedback: 0.34, mix: 0.23 }),
        Reverb({ roomSize: 0.37, damping: 0.63, mix: 0.045 })
    ];
    // The curve opens the same cutoff that the MIDI wheel controls in live audition.
    track.automation = { cutoff: [[0, 76], [1, 80], [3, 127], [4.5, 127], [6, 85]] };
    A3*99@0.9 0.65
    C4*99@0.85 0.65
    E4*99@1.05 0.85
    G4*99@0.82 0.6
    E4*99@0.78 0.6
    C4*99@0.85 0.65
    A3*99@1.2 2.3
}

track voltageKickPhrase() {
    track.instrument = voltageKick;
    track.beatsPerMinute = 96;
    A1*113@0.45 1
    A1*95@0.45 1
    A1*106@0.45 1
    A1*91@0.37 0.75 A1*102@0.31 0.25
    A1*116@0.45 1
    A1*93@0.45 1
    A1*106@0.45 1
    A1*96@0.45 1
}

track subDivePhrase() {
    track.instrument = subDive;
    track.beatsPerMinute = 96;
    A1*111@1.65 3
    E1*100@1.60 3
    A1*109@2.60 4
}

track octavePulsePhrase() {
    track.instrument = octavePulseBass;
    track.beatsPerMinute = 96;
    0.45
    A1*105@0.28 0.55 A2*84@0.29 0.68 E2*101@0.23 0.32
    0.34 A1*110@0.25 0.66 G2*90@0.20 0.48 E2*94@0.22 0.52
    0.33 F1*105@0.25 0.67 F2*92@0.30 0.50 C2*93@0.25 0.50
    0.30 G1*101@0.28 0.70 E2*98@0.22 0.40 A1*110@0.44 0.60
}

track retroLowEndGroove() {
    track.beatsPerMinute = 96;
    lowEndKick() 0
    lowEndBass() 0
    12.4
    grooveDrop();
}

track lowEndKick() {
    track.gain = 0.85;
    voltageKickPhrase() 8;
    voltageKickPhrase() 8;
}

track lowEndBass() {
    track.gain = 0.75;
    octavePulsePhrase() 8;
    octavePulsePhrase() 8;
}

track grooveDrop() {
    track.instrument = subDive;
    track.gain = 0.46;
    A1*108@1.6 2
}

track detunedSublinePhrase() {
    track.instrument = detunedSubline;
    track.beatsPerMinute = 96;
    track.effects = [
        Delay({ beats: 0.48, feedback: 0.31, mix: 0.19 }),
        Reverb({ roomSize: 0.42, damping: 0.68, mix: 0.04 })
    ];
    // In live audition the wheel opens this filter instead.
    track.automation = { cutoff: [[0, 14], [3, 14], [7, 93], [10, 70], [14, 14]] };
    A1*112@3.2 2.4
    C2*112@1.25 0.9
    E2*112@1.2 0.7
    A2*112@1.55 1.1
    E2*112@1.0 0.65
    C2*112@1.15 0.75
    A1*112@1.35 1.9
    E1*105@1.60 1.1
    G1*105@1.50 0.9
    A1*105@3.35 4.9
    track.effects = [];
    E2*76@0.22 0.30 A1*84@0.23 0.30
}
