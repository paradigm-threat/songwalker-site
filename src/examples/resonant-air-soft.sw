// Resonant air study. A4 = 432 Hz. Brightness moves in a quiet layer over a steady pad.
const warm = Oscillator({
    type: "additive", partials: [1, 0.30, 0.10, 0.04],
    brightness: 0.72, attack: 6, decay: 5, sustain: 0.82, release: 8, gain: 0.18
});
const air = Oscillator({
    type: "saw", highpass: 850, attack: 7, decay: 5, sustain: 0.75,
    release: 9, gain: 0.045
});
const undertone = Oscillator({type: "triangle", gain: 0.045, attack: 7, decay: 5,
    sustain: 0.78, release: 8, lowpass: 780});
const softRoom = Reverb({roomSize: 0.83, damping: 0.66, mix: 0.26});
const slowEcho = Delay({beats: 0.9, feedback: 0.58, mix: 0.56});
const darkHall = Reverb({roomSize: 0.97, damping: 0.68, mix: 0.59});

song.beatsPerMinute = 30;
song.tuningPitch = 432;
song.masterGainDb = -2;
song.peakCeilingDbtp = -12;
song.endMode = "tail";

anchor();
harmony();
undertoneAtTurn();
colour() 40;

track anchor() {
    track.instrument = warm;
    F3*38@38;
}

track harmony() {
    track.instrument = warm;
    track.effects = [softRoom];
    A3*35@11 C4*32@11 G4*21@11 9
    A3*35@11 D4*28@11 F4*23@11 9
    Bb3*30@11 D4*32@11 G4*21@11 9
    A3*35@11 C4*32@11 G4*21@11 11
}

track colour() {
    track.instrument = air;
    track.effects = [slowEcho, darkHall];
    track.automation = {
        cutoff: [[0, 85], [11, 118], [21, 88], [31, 118], [40, 84]],
        resonance: [[0, 20], [8, 40], [21, 25], [28, 40], [40, 18]],
        expression: [[0, 0.25], [8, 0.95], [11, 0.66], [19, 0.92],
                     [27, 0.95], [31, 0.64], [37, 0.82], [40, 0.12]]
    };
    2
    C5*47@11 9
    F4*46@11 9
    D5*44@11 9
    G4*47@8 9
}

track undertoneAtTurn() {
    track.instrument = undertone;
    17
    D4*26@11 11
    C4*24@11 11
}
