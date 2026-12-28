song.timing = "explicit";
// Composite Demo — One instrument layers a sampler and an oscillator.
library("Evening", "./songwalker-samples/index.json", "bedf707cc39ac7672c10bfa4bd922fe31e96d01267f60a32615b01b9dd2f7007");
const layered = loadPreset("Evening/Soft Choir");
const sine = Oscillator({type: 'sine', attack: 0.12, release: 0.4, gain: 0.12});

track.beatsPerMinute = 90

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
