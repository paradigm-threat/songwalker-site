// A trackless bass, lead and percussion split.
// Both kick and C2 resolve to the same key. The written name selects the drum.
song.catalog = {
    title: "Three-Way Split",
    artist: "SongWalker",
    description: "A trackless bass, lead, and percussion split with short instrument anticipation.",
    tags: ["composite", "tracks at root", "synth"]
}
const bass = Oscillator({ type: "triangle", attack: .008, release: .12, mixer: .22 })
const lead = Oscillator({ type: "sine", attack: .012, release: .18, mixer: .16, precursorMs: 32, precursorGain: .08 })
const kickVoice = Oscillator({ type: "sine", attack: .002, decay: .09, sustain: 0, release: .05, mixer: .35,
    pitchEnvelope: { attack: 0, decay: .06, sustain: 0, release: .04, depth: 900 } })
const combined = Composite([
    { instrument: bass, low: C1, high: B3 },
    { instrument: lead, low: C4, high: C7 },
    { instrument: kickVoice, aliases: ["kick"] }
])
combined.noteNames = { kick: "C2" }
song.instrument = combined
song.beatsPerMinute = 106
song.noteLength = .5

kick@.3 C2@.75 1/2
G4 1/2
C3@.75 D5@.75 1
kick@.3 F2@.75 A4 1/2
C5 1/2
F3@.75 G4@.75 1

song.title = "Three-Way Split — return"
song.description = "The same instrument graph takes the progression down to D."
kick@.3 D2@.75 F4 1/2
A4 1/2
D3@.75 C5@.75 1
kick@.3 C2@1.5 G4@1.5 2
