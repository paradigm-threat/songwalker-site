// "Aaahh" by maurolupo, CC0 1.0. Same continuous vowel in three passes.
// 0:00 Original, 0:04.5 Natural, 0:09 Hard Tune.
// The two edited passes give the sustained vowel different melodies.
library("SlowVocal", "./songwalker-slow-vocal/v1/index.json", "@VOCAL_INDEX_SHA256@");
library("Workshop", "./songwalker-drums/index.json", "@DRUM_INDEX_SHA256@");
const drums = loadPreset("Workshop/Workshop Kit");
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" }
};
const upperVoice = loadPreset("SlowVocal/Uuuhh Harmony");
const lowerVoice = loadPreset("SlowVocal/Looo Answer");
const bass = Oscillator({ type: "triangle", gain: 0.22, attack: 0.045, release: 0.24 });
const keys = Oscillator({ type: "sine", gain: 0.12, attack: 0.15, release: 0.70 });
const vocalRoom = Reverb({ roomSize: 0.30, damping: 0.72, mix: 0.10 });
const keysRoom = Reverb({ roomSize: 0.38, damping: 0.68, mix: 0.16 });
const dry = loadPreset("SlowVocal/Dry Vocal");
const natural = loadPreset("SlowVocal/Natural Vocal");
const hard = loadPreset("SlowVocal/Hard Tune Vocal");
song.beatsPerMinute = 60;
song.masterGainDb = 1;
song.peakCeilingDbtp = -1;

original() 4.5;
newMelody() 4.5;
alternateMelody() 5;

// The band enters at 0:14. Alternate the close verse texture with a three-voice refrain.
verse() 8;
refrain() 8;
answerVerse() 8;
refrain() 8;
outro();

track original() {
    track.instrument = dry;
    G#5@@TAKE_SECONDS@ 4.5
}

track newMelody() {
    track.instrument = natural;
    E5@1.02 0.9
    A5@1.02 0.9
    F#5@1.02 0.9
    E5@0.9
}

track alternateMelody() {
    track.instrument = hard;
    C#5@0.9 0.9
    G#5@0.9 0.9
    D#5@0.9 0.9
    B5@0.9
}

track verse() {
    foundation();
    verseLead();
    4 lowerAnswer();
}

track refrain() {
    foundation();
    chorusLead();
    upperLine() 4;
    upperTurn();
    lowerCounter();
}

track answerVerse() {
    foundation();
    4 lowerAnswer();
    alternateLead();
    upperTurn();
}

track outro() {
    endingKeys();
    lowerCounter();
    upperLine();
}

track foundation() {
    bassline();
    chords();
    pulse() 4;
    pulse();
}

track pulse() {
    track.instrument = drums;
    track.gain = 0.48;
    kick*72@0.22 hat*36@0.13 0.5
    hat*30@0.12 0.5
    snare*54@0.19 hat*34@0.12 0.5
    hat*28@0.12 0.5
    kick*62@0.21 0.75
    kick*42@0.16 0.25
    snare*55@0.20 hat*36@0.12 0.5
    hat*28@0.12 0.5
}

track bassline() {
    track.instrument = bass;
    C#2*72@1.25 1.5 G#2*47@0.32 0.5
    A1*68@1.2 1.5 E2*52@0.34 0.5
    E2*70@1.25 1.5 B2*49@0.32 0.5
    B1*67@1.15 1.5 F#2*48@0.38 0.5
}

track chords() {
    track.instrument = keys;
    track.effects = [keysRoom];
    E3*51@1.82 G#3*48@1.82 B3*45@1.82 2
    E3*51@1.82 G#3*46@1.82 C#4*42@1.82 2
    G#3*52@1.82 B3*46@1.82 F#4*36@1.82 2
    F#3*50@1.84 B3*45@1.84 E4*39@1.84
}

track verseLead() {
    track.instrument = natural;
    track.gain = 0.76;
    track.effects = [vocalRoom];
    E5@1.18 1.0 G#5@0.93 0.75 E5@1.2
}

track chorusLead() {
    track.instrument = natural;
    track.gain = 0.77;
    track.effects = [vocalRoom];
    G#5@1.07 0.92 A5@1.25 1.1 E5@1.48
    2.0
    verseLead();
}

track alternateLead() {
    track.instrument = natural;
    track.gain = 0.70;
    track.effects = [vocalRoom];
    C#5@0.95 0.83 E5@0.95 0.82 G#5@1.42
}

track upperLine() {
    track.instrument = upperVoice;
    track.gain = 0.25;
    track.effects = [vocalRoom];
    B4@1.90 1.72 C#5@1.70
}

track upperTurn() {
    track.instrument = upperVoice;
    track.gain = 0.21;
    track.effects = [vocalRoom];
    B4@1.56 1.38 A4@1.48
}

track lowerAnswer() {
    track.instrument = lowerVoice;
    track.gain = 0.33;
    track.effects = [vocalRoom];
    G#4@0.88 0.72 E4@1.35
}

track lowerCounter() {
    track.instrument = lowerVoice;
    track.gain = 0.24;
    track.effects = [vocalRoom];
    E4@1.22 1.04 G#4@1.22
}

track endingKeys() {
    track.instrument = keys;
    track.effects = [keysRoom];
    C#3*43@3.6 E3*40@3.6 G#3*38@3.6 B3*32@3.6
}
