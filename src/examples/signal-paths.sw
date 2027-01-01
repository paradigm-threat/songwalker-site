// Dry notes, then two instruments share one echo. The bass uses a parallel compressor.
song.beatsPerMinute = 78;
song.peakCeilingDbtp = -2;

const lead = Oscillator({ type: "triangle", gain: 0.24, attack: 0.012, sustain: 0.65, release: 0.14 });
const answer = Oscillator({ type: "additive", partials: [1, 0.38, 0.18], gain: 0.19, attack: 0.03, release: 0.2 });
const bass = Oscillator({ type: "square", gain: 0.21, cutoff: 52, resonance: 32, attack: 0.015, release: 0.15 });
const echo = Delay({ beats: 0.75, feedback: 0.34, mix: 1 });
const room = Reverb({ roomSize: 0.35, damping: 0.57, mix: 0.15 });
const punch = Compressor({ threshold: -24, ratio: 5, attack: 0.008, release: 0.14, makeupGain: 4 });

song.return = { bus: "space", gain: 0.34, effects: [echo, room] };
song.return = { bus: "weight", gain: 0.28, effects: [punch] };

opening() 4;
response() 4;
response() 4;

track opening() {
    theme();
    lowNotes();
}

track response() {
    sendTheme();
    answerLine();
    sendBass();
}

track sendTheme() {
    track.send = "space";
    theme();
}

track sendBass() {
    track.send = "weight";
    lowNotes();
}

track theme() {
    track.instrument = lead;
    A4*86@0.25 1 E5*77@0.27 1 C5*82@0.25 1 G4*69@0.28 1
}

track answerLine() {
    track.instrument = answer;
    track.send = "space";
    0.5 C5*69@0.2 1 G5*62@0.21 1 E5*68@0.22 1 A4*63@0.29 0.5
}

track lowNotes() {
    track.instrument = bass;
    A2*92@0.38 2 E2*75@0.3 1 G2*82@0.46 1
}
