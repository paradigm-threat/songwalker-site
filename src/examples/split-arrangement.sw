// The opening idea from Three-Way Split arranged as separate tracks.
song.catalog = {
    title: "Split Arrangement",
    artist: "SongWalker",
    description: "The same musical roles as the trackless split, written as three independent tracks.",
    tags: ["arrangement", "composite comparison"]
}
const bass = Oscillator({ type: "triangle", attack: .008, release: .12, mixer: .22 })
const lead = Oscillator({ type: "sine", attack: .012, release: .18, mixer: .16, precursorMs: 32, precursorGain: .08 })
const kickVoice = Oscillator({ type: "sine", attack: .002, decay: .09, sustain: 0, release: .05, mixer: .35 })
song.beatsPerMinute = 106
song.noteLength = .5

bottom()
top()
drums() 4

track bottom() {
    track.instrument = bass
    C2@.75 1
    C3@.75 1
    F2@.75 1
    F3@.75 1
}
track top() {
    track.instrument = lead
    1/2
    G4 1/2
    D5@.75 1
    A4 1/2
    C5 1/2
    G4@.75 1
}
track drums() {
    track.instrument = kickVoice
    C2@.3 2
    C2@.3 2
}
