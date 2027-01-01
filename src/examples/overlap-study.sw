// Around middle C, both oscillators sound. Their levels are part of the preset.
song.catalog = {
    title: "Overlap Study",
    artist: "SongWalker",
    description: "Two pitched routes blend in their shared middle range.",
    tags: ["composite", "overlap", "synth"]
}
song.instrument = Composite([
    { instrument: Oscillator({ type: "triangle", mixer: .18, attack: .025, release: .25 }), low: C2, high: E4 },
    { instrument: Oscillator({ type: "sine", mixer: .16, attack: .05, release: .4 }), low: C4, high: G6, gain: .7 }
])
song.beatsPerMinute = 84
song.noteLength = .75
F3 1
C4 1
E4 1
G4 1
E4 1
C4@1.5 2
