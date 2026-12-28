// First Groove — a section places three parts on the same beat.
library("Workshop", "./songwalker-drums/index.json", "b31c0efa1a167a9e876ddfbaddcbaef655c4de522498453c120a13bb8a04ccda");
const kit = loadPreset("Workshop/Workshop Kit");
const roundedBass = Oscillator({
    type: 'triangle',
    gain: 0.24,
    attack: 0.02,
    decay: 0.16,
    sustain: 0.64,
    release: 0.16
});
const glassLead = Oscillator({
    type: 'sine',
    gain: 0.20,
    attack: 0.04,
    decay: 0.15,
    sustain: 0.78,
    release: 0.24
});

track.beatsPerMinute = 108;
song.chorusMix = 0.065;
song.delayMix = 0.05;
song.roomMix = 0.10;
song.endMode = 'tail';

// Each section starts these three track functions together. The caller advances eight beats.
section(kit, roundedBass, glassLead) 8;
section(kit, roundedBass, glassLead) 8;

track section(drums, bass, lead) {
    percussion(drums) 0;
    bassline(bass) 0;
    melody(lead) 0;
}

track percussion(kit) {
    track.instrument = kit;
    // C2 kick, D2 snare, F#2 closed hi-hat.
    [C2, F#2]*87@0.5 1
    [D2, F#2]*72@0.5 0.5 F#2*41@0.2 0.5
    C2*83@0.5 1
    [D2, F#2]*74@0.5 1
    [C2, F#2]*87@0.5 0.5 F#2*37@0.2 0.5
    D2*75@0.5 1
    [C2, F#2]*82@0.5 1
    D2*79@0.5 0.5 F#2*45@0.2 0.5
}

track bassline(sound) {
    track.instrument = sound;
    D2*78@0.8 1.5 A2*60@0.4 0.5
    F2*73@0.8 1.5 C3*62@0.37 0.5
    G2*74@0.9 1.5 D3*63@0.38 0.5
    A2*76@0.8 1.5 C3*59@0.38 0.5
}

track melody(sound) {
    track.instrument = sound;
    0.5
    F4*72@0.64 0.75 A4*67@0.56 0.75
    C5*73@0.85 1.25 G4*62@0.63 0.75
    D5*74@1.1 1.5 A4*65@0.55 0.75
    G4*64@0.57 0.75 E4*59@0.72 1
}
