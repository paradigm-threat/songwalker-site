// Composite Demo — One instrument layers a sampler and an oscillator.
library("Evening", "./songwalker-samples/index.json", "bedf707cc39ac7672c10bfa4bd922fe31e96d01267f60a32615b01b9dd2f7007");
const layered = loadPreset("Evening/Soft Choir");
const sine = Oscillator({type: 'sine', attack: 0.12, release: 0.4, mixer: 0.12});

track.beatsPerMinute = 90

main(layered) 0
counter(sine)

track main(inst) {
    track.instrument = inst
    track.duration = 1/2

    // Layered sampled choir and oscillator
    C4 /1
    E4 /2  G4 /2
    A4 /1
    G4 /2  E4 /2

    [C4, E4, G4] /2
    [F4, A4, C5] /2
    [G4, B4, D5] /1
    [C4, E4, G4] /2
}

track counter(inst) {
    track.instrument = inst
    track.duration = 1/4

    // Oscillator countermelody
    rest /2
    G5 /4  E5 /4  C5 /4  D5 /4  E5 /2
    rest /2
    A5 /4  G5 /4  E5 /4  D5 /4  C5 /2
}
