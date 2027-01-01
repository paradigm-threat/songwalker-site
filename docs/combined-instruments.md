# Combined instruments and song metadata

Use separate tracks for ordinary arrangements. A composite is useful when one
stream of notes should drive a whole keyboard setup. Declare it at song level
and use it anywhere that accepts an instrument.

```songwalker
song.catalog = { title: "Small Split", artist: "SongWalker", tags: ["synth"] }
const shape = Composite([
    { instrument: Oscillator({ type: "triangle" }), low: C2, high: B3 },
    { instrument: Oscillator({ type: "sine", precursorMs: 24 }), low: C4, high: C6 },
    { instrument: Oscillator({ type: "sine", sustain: 0, decay: .08 }), aliases: ["kick"] }
])
shape.noteNames = { kick: "C2" }
song.instrument = shape

kick C2 G4 1
song.title = "Small Split — return"
D2 A4 1
```

A route takes an inclusive pitched range or a list of written aliases. Routes
with overlapping ranges all receive the note. Use `gain` to set their relative
levels. A child can be a previously declared instrument, an inline oscillator,
a sampler preset through `loadPreset()`, or another composite. Raw MIDI keys
take pitched routes. The example keeps `kick` separate from `C2`, even though
both use MIDI key 36.

Saved composite presets use `mode: "routed"` with one `routes` entry per child.
Routes use `low` and `high` MIDI keys, `aliases`, and optional `gain`.
Load the preset through `loadPreset("Library/Preset")` and use
`instrument.noteNames` to declare aliases in the score, as with a sampler kit.

An oscillator can ask for a brief noise precursor with `precursorMs` and
`precursorGain`. The score renderer prepares this before the note, leaving the
note onset intact. Playback and export use the same plan. Precursors are
shortened near the beginning of the score. The usual render horizon is one
second. An individual track can set `track.lookaheadSeconds` between zero
and five seconds. Live MIDI has no future onset; the anticipation is a
scheduled-score feature.

Leading comments can describe the piece. Follow them with a literal
`song.catalog` object for stable title, artist, description, and tags.
`song.title`, `song.artist`, and `song.description` can change at the score's
current position. The display follows playback and restores at a seek.
The catalog and queue identity continue to describe the set as one item.

Run `songwalker_cli metadata song.sw` or `songwalker_cli metadata song.swa`
to inspect the catalog without resolving presets or executing the score.
The archive reader fetches only the file header, manifest and compressed
entry source from the local file. The browser SDK exposes
`inspectSongMetadata()` and `SongPlayer.displayMetadata`.

Try **Three-Way Split**, **Compact Named Kit**, **Overlap Study**, and
**Split Arrangement** in Studio's example library.
