song.masterGainDb = 9.07;
song.peakCeilingDbtp = -1;

const partCompressor = Compressor({threshold: -24, ratio: 2.5, knee: 6, attack: 0.015, release: 0.12});
// First Groove — a section places three parts on the same beat.
library("Workshop", "./songwalker-drums/index.json", "@DRUM_INDEX_SHA256@");
const kit = loadPreset("Workshop/Workshop Kit");
kit.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" }
};

// In Code, expand the braces to see the settings or use the gear to edit them visually.
const roundedBass = Oscillator({type: 'triangle', gain: 0.24, attack: 0.02, decay: 0.16, sustain: 0.64, release: 0.16});
const glassLead = Oscillator({
    type: 'sine',
    gain: 0.20,
    attack: 0.04,
    decay: 0.15,
    sustain: 0.78,
    release: 0.24
});

song.beatsPerMinute = 54;
song.chorusMix = 0.065;
song.delayMix = 0.05;
song.roomMix = 0.10;
song.endMode = 'tail';

// Each section starts these three track functions together. The caller advances eight beats.
section() 8;
section() 8;

track section() {
    percussion();
    bassline();
    melody();
}

track percussion() {
    track.instrument = kit;
    kick*87@.5 hat*87@.5 1
    snare*72@.5 hat*72@.5 0.5
    hat*41@.2 0.5
    kick*83@.5 1
    snare*74@.5 hat*74@.5 1
    kick*87@.5 hat*87@.5 0.5
    hat*37@.2 0.5
    snare*75@.5 1
    kick*82@.5 hat*82@.5 1
    snare*79@.5 0.5
    hat*45@.2 0.5
}

track bassline() {
    track.instrument = roundedBass;
    track.effects = [partCompressor];
    D2*78@.8 1.5
    A2*60@.4 0.5
    F2*73@.8 1.5
    C3*62@.37 0.5
    G2*74@.9 1.5
    D3*63@.38 0.5
    A2*76@.8 1.5
    C3*59@.38 0.5
}

track melody() {
    track.instrument = glassLead;
    0.5
    F4*72@.64 0.75
    A4*67@.56 0.75
    C5*73@.85 1.25
    G4*62@.63 0.75
    D5*74@1.1 1.5
    A4*65@.55 0.75
    G4*64@.57 0.75
    E4*59@.72 1
}
