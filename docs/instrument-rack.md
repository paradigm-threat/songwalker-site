# Instrument rack and preset audition

Open **Instruments** to see the named instruments in the song in source order. Click an instrument row to select it for MIDI and piano audition. Its name button also toggles the settings panel. The active instrument keeps its highlighted row and **Audition** label when you collapse its settings. Use the **Gain** slider for quick changes. One slider gesture creates one Undo step. Oscillator and voice fields commit when a valid edited field changes. Sample mappings and drum aliases use Apply so related fields can be checked together.

Drag the handle or use **Move up** and **Move down** to reorder declarations. The rack moves attached comments and adjacent drum maps with their instruments. If the new order breaks a dependency or changes the compiled score, Songwalker keeps the prior order and explains the failure. The controls stay on the same instrument after a move.

## Muting the song

The rack writes a silent binding around the original definition.

```songwalker
const pad = Muted(Oscillator({type: "triangle", gain: 0.2}));
```

Playback and WAV export retain the notes and timing and skip audio preparation for the muted binding. Aliases of the same binding are also silent. A separate audible binding can still use the same preset. When you select the muted instrument in the rack, the keyboard and MIDI audition the edited definition through the listening output. Unmuting removes the wrapper.

## Preset browser

**Browse presets** searches Songwalker and SNESology by default. A library filter limits the results. Equally relevant results from the current site appear first. The results include presets from loaded indexes and searchable collection names. Open a large collection to view and search its individual presets. An unavailable catalog can be retried while the other catalog stays usable.

Select a preset to prepare it for the piano and MIDI. **Add to song** writes the chosen preset as a new declaration. Built-in synths write an editable oscillator definition. The packaged factory bank uses a verified library reference. Older remote catalogs use a linked HTTPS descriptor, so a song can resolve the same preset from either site. Linked presets need the catalog host and a current player build.

Build both site variants using the same Core and SDK revisions. Set `SONGWALKER_JS_DIST` to the matching SDK build when testing before the published dependency pin has been updated. Set **VITE_SONGWALKER_CATALOG_URL** to a published Songwalker index when it is available. The built-in Songwalker synths are always available as a fallback. Set **VITE_SNESOLOGY_CATALOG_URL** to override the SNESology index. These are metadata URLs ending in `index.json`.

## Solo and direct preview

Solo adds or edits one song-level declaration such as `song.solo = [bass, keys];`.
The compiler keeps executing the song and preserves its clock, variable writes,
and effect state. It substitutes silent instrument bindings for the excluded
parts and skips their sample preparation. Remove the declaration or set it to
`[]` to clear Solo. Existing `Muted(...)` settings still apply.

A disabled part sends no audio to a sidechain or effect return. To compare a
compressor with and without its kick key, mute the kick in Code or use Solo
on the bass, then restore the full mix. The rack's preview button and MIDI
audition still play the selected instrument directly.
