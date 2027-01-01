song.masterGainDb = 5.76;
song.peakCeilingDbtp = -1;

const partCompressor = Compressor({threshold: -24, ratio: 2.5, knee: 6, attack: 0.015, release: 0.12});
// Chiptune March — a relaxed four-bar lead, bass, and sampled retro backbeat.
library("Retro", "./snesology-retro/v1/index.json", "@RETRO_INDEX_SHA256@");
const kit = loadPreset("Retro/Retro Kit");
kit.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" },
    tom: { voiceId: "tom.low", note: "A2" }
};

const square = Oscillator({type: "square", gain: 0.12, attack: 0.016, release: 0.12});
const pulse = Oscillator({type: "triangle", gain: 0.19, attack: 0.012, release: 0.14});
const octaveReply = Oscillator({type: "additive", partials: [1, 0.45, 0.22], gain: 0.13, attack: 0.006, release: 0.11});
const room = Reverb({roomSize: 0.25, damping: 0.64, mix: 0.10});
song.beatsPerMinute = 92;
song.endMode = "tail";

melody();
bass();
drums();

track melody() {
    track.instrument = square;
    track.effects = [room];
    C5@0.65 1
    E5@0.4 1/2
    G5@1.05 1.5
    E5@0.6 1

    F5@0.65 1
    E5@0.4 1/2
    C5@1.05 1.5
    A4@0.6 1

    track.instrument = octaveReply;
    B4@0.24 1
    D5@0.19 1/2
    G5@0.44 1 G6*52@0.16 0.5
    F5@0.4 1

    track.instrument = square;
    E5@0.65 1
    D5@0.6 1
    C5@1.45 2
}

track bass() {
    track.instrument = pulse;
    track.effects = [partCompressor];
    C3@1.4 2 G2@1.35 2
    F2@1.4 2 C3@1.35 2
    G2@1.4 2 D3@1.35 2
    C3@2.7 4
}

track drums() {
    backbeat() 4
    backbeat() 4
    backbeat() 4
    closingBeat() 4
}

track backbeat() {
    track.instrument = kit;
    kick*98 hat*47 1
    snare*86 hat*43 1
    kick*87 hat*50 1
    snare*89 1/2
    hat*41 1/2
}

track closingBeat() {
    track.instrument = kit;
    kick*98 hat*47 1
    snare*86 1
    tom*64 1/2
    tom*75 1/2
    kick*91 1
}
