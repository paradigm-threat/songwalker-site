// Three passes. Listen for the bass dip moving when the kick moves.
song.beatsPerMinute = 98;
song.peakCeilingDbtp = -2;

const kick = Oscillator({
    type: "sine", gain: 0.75, attack: 0.002, decay: 0.21, sustain: 0, release: 0.04,
    pitchEnvelope: { attack: 0, decay: 0.075, sustain: 0, release: 0.03, depth: 2600 }
});
const bass = Oscillator({
    type: "saw", gain: 0.42, attack: 0.012, sustain: 0.78, release: 0.16,
    highpass: 31, cutoff: 49, resonance: 29, unisonDetune: 10
});
const duck = Compressor({ sidechain: "kick", threshold: -25, ratio: 6, knee: 5, attack: 0.008, release: 0.22 });

clean() 4;
ducked() 4;
syncopated() 4;

track clean() {
    straightKick();
    bassLine();
}

track ducked() {
    keyedKick();
    duckingBass();
}

track syncopated() {
    movingKick();
    duckingBass();
}

track straightKick() {
    track.instrument = kick;
    A1*107@0.42 1 A1*102@0.42 1 A1*107@0.42 1 A1*102@0.42 1
}

track keyedKick() {
    track.send = "kick";
    straightKick();
}

track movingKick() {
    track.instrument = kick;
    track.send = "kick";
    0.5 A1*107@0.42 1 A1*102@0.42 0.75 A1*107@0.42 1.25 A1*102@0.36 0.5
}

track duckingBass() {
    track.effects = [duck];
    bassLine();
}

track bassLine() {
    track.instrument = bass;
    A1*106@1.75 2 E2*100@0.8 1 G2*93@0.34 0.5 E2*90@0.36 0.5
}
