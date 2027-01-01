song.masterGainDb = 7.75;
song.peakCeilingDbtp = -1;

song.beatsPerMinute = 96;
song.tuningPitch = 440;
song.endMode = "tail";

const bell = Oscillator({type: "sine", gain: 0.14, attack: 0.03, release: 0.35});
const low = Oscillator({type: "triangle", gain: 0.10, attack: 0.04, release: 0.4});
const echo = Delay({beats: 1/4, feedback: 0.26, mix: 0.26});
const room = Reverb({mix: 0.18});

// Start the slower melody, then wait two beats at the song tempo.
melody() 2
anchor()

track melody() {
    track.instrument = bell;
    track.beatsPerMinute = 64;
    track.tuningPitch = 432;

    // This first note stays dry while the next note plays through both effects.
    A4@2
    1
    track.effects = [echo];
    track.effects.push(room);
    C5@2
    1
    track.effects = [];
    G4@1
    1
    // Short bell notes leave space to hear the longer repeats.
    track.effects = [Delay({beats: 0.75, feedback: 0.34, mix: 0.24})];
    E4*73@0.2 1.5 A4*68@0.25 1.5
}

track anchor() {
    track.instrument = low;
    A3@1
    1
    E4@1
    1
    A3@1
    1
}
