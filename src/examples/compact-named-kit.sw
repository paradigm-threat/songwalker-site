// The drums use named hits. Both melodic instruments share the two-octave layout.
song.catalog = {
    title: "Compact Named Kit",
    artist: "SongWalker",
    description: "A short arrangement for a compact keyboard with named percussion.",
    tags: ["composite", "drums", "compact keyboard"]
}
const band = Composite([
    { instrument: Oscillator({ type: "triangle", mixer: .17, release: .13 }), low: C3, high: B3 },
    { instrument: Oscillator({ type: "sine", mixer: .18, release: .2 }), low: C4, high: C5 },
    { instrument: Oscillator({ type: "sine", mixer: .28, decay: .08, sustain: 0 }), aliases: ["kick"] },
    { instrument: Oscillator({ type: "square", highpass: 1100, mixer: .085, decay: .02, sustain: 0 }), aliases: ["tick"] }
])
band.noteNames = { kick: "C3", tick: "C5" }
song.instrument = band
song.beatsPerMinute = 114

kick@.22 C3@.6 E4@.4 1/2
tick@.12 G4@.35 1/2
D3@.6 A4@.4 1/2
tick@.12 G4@.35 1/2
kick@.22 E3@.6 C5@.4 1/2
tick@.12 A4@.35 1/2
F3@.6 G4@.4 1/2
tick@.12 E4@.35 1/2
kick@.22 C3@1 C4@1 1
