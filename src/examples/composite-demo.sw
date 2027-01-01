song.masterGainDb = 12.21;
song.peakCeilingDbtp = -1;

// Composite Demo — One instrument layers a sampler and an oscillator.
library("Evening", "./songwalker-samples/index.json", "@CHOIR_INDEX_SHA256@");
const layered = loadPreset("Evening/Soft Choir");
const sine = Oscillator({type: 'sine', attack: 0.12, release: 0.4, gain: 0.12});

const halo = Reverb({roomSize: 0.55, damping: 0.73, mix: 0.23});
song.beatsPerMinute = 45

main()
counter()

track main() {
    track.instrument = layered
    track.noteLength = 1/2

    // Layered sampled choir and oscillator
    C4
    1/1
    E4
    1/2  G4
    1/2
    A4
    1/1
    G4
    1/2  E4
    1/2

    track.effects = [halo];
    C4 E4 G4
    1/2
    F4 A4 C5
    1/2
    G4 B4 D5
    1/1
    C4 E4 G4
    1/2
}

track counter() {
    track.instrument = sine
    track.noteLength = 1/4

    // Oscillator countermelody
    1/2
    G5
    1/4  E5
    1/4  C5
    1/4  D5
    1/4  E5
    1/2
    1/2
    A5
    1/4  G5
    1/4  E5
    1/4  D5
    1/4  C5
    1/2
}
