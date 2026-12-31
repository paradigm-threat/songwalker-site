# Songwalker editor redesign

The homepage opens on a playable example. Editor, Songs, Sounds, and Settings share one transport. Songs contains examples, saved songs, and file tools. Sounds exposes instruments and effects. The Editor has a resizable Song and Code split. Narrow windows open the visual workspace and offer a Code switch. Simple shows the transport and core editing actions. Enable **Show advanced editor controls** in Settings to reveal the extra tools in the Editor. Songwalker remembers the setting. Open Selection for details about a note or track call.

## Function-based editing

A Songwalker track is a function. The song schedules calls, callbacks, loops, conditions, and waits. Arrange shows where functions run. Tracker and Piano Roll show the resulting notes and use the same compiled document for editing and audio. The Tracker grid borrows old-school tracker controls while the song code keeps its function semantics.

Selecting a track call in Arrange and opening Tracker shows the whole song at that position with the track highlighted. Copy call copies its code for reuse. Make Unique duplicates the selected call path and retargets that occurrence. An edit to a shared definition applies to its calls. A note produced by a loop opens the shared source note in Code. Focus, audition and looping alter inspection or playback through the same engine. They do not rewrite the song.

## Recording and keyboard editing

Record next to Play and Stop accepts connected MIDI devices and the computer note keys from the selected Tracker profile. Choose an editable track and set the song position. In Tracker, the selected column and playback position choose the exact call for the take. Provisional notes appear in the visual editor. Stop merges the recording as one undoable edit without erasing notes. Listen volume applies after the renderer and leaves saved source and exports intact.

The editor writes note data into a parallel function that owns the recording's timing and inherits the target instrument. Its notes appear under the parent track. Repeated calls are shared by design. Where the source is ambiguous or the function is shared, retain the pending recording for an explicit shared edit, a selected unique destination, or discard. A Take is not an audio file.

ModPlug/OpenMPT is the default Tracker keyboard profile. Impulse Tracker is selectable in Settings. Use arrows to navigate, Shift to extend a selection, and Tab to move by column when step entry is active. Escape exits step entry. The Settings tab lists implemented shortcuts and adapted bindings. In Piano Roll, arrows move a focused note in pitch or time, Shift with vertical arrows changes octave, Delete removes it, and F2 opens the source. Numeric fields provide exact edits.

HTML remains the editable rendering path. Tracker scrolls through a continuous timeline and renders only the visible rows and a small buffer. Its footer keeps the visible beat range, eight-beat jumps, and playback follow in reach. Advanced shows step-entry options below the footer. The compact Beat column shows fractions such as 9¼ and keeps exact timing. Note cells use names such as D2 and F#2. It uses the same playback clock as Piano Roll. Manual scrolling pauses Tracker follow, and Return to playhead resumes it without seeking or moving the edit cursor. Use an accelerated surface only if profiling shows a device-level bottleneck and parity can be verified.

## Build and test

Install with Node 22 or newer and read access to the Songwalker SDK on GitLab. The lockfile pins the SDK source commit that provides the shared editor and audio document.

```sh
npm ci
npm run build
npm run test:source
npm run test:browser
```

For local SDK development, build Songwalker Core with the version of `wasm-bindgen` recorded in Core's Cargo lockfile and rebuild the SDK with those bindings. Set `SONGWALKER_JS_DIST` to that checkout's `dist` directory for a local build or test override.

The browser smoke test checks streamed audio, source updates and undo, the Tracker, Make Unique, TV directional focus, and narrow-screen Code switching. The source tests check chord edits with Unicode text, isolated repeats, shared-source navigation and recording validation, note timing, and placement changes.

## webOS

The hosted SongWalker IPK opens the deployed Player and Studio website with TV navigation enabled. The launcher keeps the production app ID `net.clevertree.app.songwalker`. For Developer Mode smoke tests, use the separate preview ID with a trusted HTTPS preview, or a LAN development URL for the navigation smoke. The standalone Components IPK is the locally packaged Player build with the DLNA and Live Audio adapter. [LG hosted web apps](https://webostv.developer.lge.com/develop/getting-started/web-app-types)

```sh
npm run build:webos -- https://songwalker.net/ /path/to/output
npm run build:webos -- http://LAN_ADDRESS:4173/ /path/to/output --preview
```

Select Play with the Magic Remote, open Studio, and switch between the **Player** tab and the editor while playback continues. Back closes the top dialog or disclosure first, then moves to the Player tab, returns to Player only, and lets webOS handle leaving the app. Verify the focus indicator, Settings focus restoration, and directional navigation with both five-way and pointer input. The browser regression uses the webOS history path and a local tone. A physical Developer Mode run is required to settle compatibility for the target firmware and to verify the actual remote and audio output. [LG Back behavior](https://webostv.developer.lge.com/develop/guides/back-button)

## Relay release

The production domain is a static Relay site on the catalog's `park` branch. Build this source with its matching Songwalker SDK. Publish the generated site at the root of a release based on the current park tip. Preserve the existing Relay routing hooks and keep the previous hashed assets available during the fleet rollout. The hooks serve the static HTML. The browser runs the editor and audio as native web code.

Verify the public homepage and a hashed asset on Relay after the park reference advances, then mirror the same release to GitLab.

## Note drag preview

The visual editor holds a Rust/WASM move plan tied to the current source revision. The plan resolves source ranges, legal timing, and shared-phrase rules once. Pointer moves update a ghost per animation frame. Only a changed legal pitch or beat produces a new patch and a read-only excerpt in the Code panel. On narrow screens the ghost shows the same snap while the Code panel is hidden.

Dropping uses the final position and commits the displayed edit as a single Monaco transaction. Escape, lost pointer capture, a source edit, or leaving the browser window cancels the preview. The preview leaves autosave, Undo, and audio on the current committed revision. The labeled Beat and Pitch inputs use the same Rust helper for moving a note without dragging.

On the dense browser fixture with 360 placed phrases (1,440 notes), keep the note and source feedback within the next couple of frames. Measure pointer-to-preview and drop-to-commit separately. The existing synchronous compile on drop is adequate on the checked Mac fixture. Profile slower devices before moving validation to a worker.

The source suite exercises UTF-16 offsets, both snap boundaries, repeated phrases, chords, generated notes, and subsequent drags through a rest. The Chrome smoke test exercises mouse, keyboard, touch cancellation, single-step Undo and Redo, and sample playback while dragging.

## Arrangement and sound editing

Declare each instrument once as a song-level const. At the start of each playable track, assign that constant to the track's instrument before any notes or waits. Call those tracks without instrument arguments by default. Use instrument parameters when a phrase genuinely needs to play with different sounds.

First Groove uses a parent section that calls percussion, bassline, and melody on the same beat. Each child sets its own instrument from the song-level declarations. The next section starts eight beats later. The demo includes a small, original Workshop Kit with pinned assets. The older Evening Choir demo is still selectable.

Arrange groups the compiler’s placement tree into collapsible track lanes. A clip is one invocation of a track definition. Open notes shows the events for that invocation in the Piano Roll. Tracker keeps the song position and groups notes by their resolved instrument and track function. Go to track call reveals the precise source line. Make Unique on a nested clip clones its parent call path, with its instruments still shared.

The Instrument and effects inspector applies normal source edits through the editor’s existing Undo transaction. A named instrument edit updates its declaration, and its references keep sharing the sound. Duplicate for this track creates another declaration and updates the assignment in that track. All calls of the track use the new sound. A reusable track that takes an instrument argument instead can be rebound at the call. Use Make Unique first to isolate a single nested placement. Preset graphs can be inspected without editing their pinned source.

In Tracker, a track that switches instruments has one column for each resolved pairing. Repeated calls that run at separate times share a column. Calls that overlap have adjacent columns, even over rows with no notes. The cell label shows the call’s starting beat. The beat labels stay visible during horizontal scroll.

Entering a note or chord replaces the contents of the selected cell. Empty cells use the call assigned to their column and beat. Inserting into an unused named instrument creates a callback at the start of the song. Editing shared source still updates every call of that function. Select the call in Tracker and use Make Unique to isolate an edit.

Moving the Code caret onto a note shows its beat and pitch in Piano Roll or its row and lane in Tracker. The dashed source marker is independent of audio playback. When a function repeats, the editor keeps the selected invocation in view when its source matches. Go to source moves focus explicitly.

Code opens with long configurations and single-line instrument objects folded by default, with both braces visible. The inline source action reveals the original formatting. The separate Edit action opens the matching oscillator, kit, library or preset in its workspace tab. Wide windows keep Code beside the form, and narrow windows return to the triggering line when the form closes. Apply commits the draft in one Undo step. Folding itself changes only the editor view. See the [Songwalker design kit](../design/kits/songwalker/README.md) for layouts and shortcuts.

Open **First Groove** to compare a compact bass configuration, a multiline lead, and a foldable drum kit map. **Synth Waves** and **Rock Beat** show compact oscillators beside additive instruments with individual settings on separate lines. **Jazz Café**, **Funk Slap**, **Latin Groove**, and **Modern Groove** show how named drum hits appear in a foldable kit map.

**Code → Outline** jumps to song setup, the first scheduled call, or a track function. Arrange distinguishes **Go to call** from **Go to track function**. The first action shows the scheduled use and the second shows the shared function body.

**Slow Echo** demonstrates per-call tempo and tuning, a held dry note, an appended echo, and an effect array cleared for later notes. Sounds shows the selected note's route and edits the initial chain of named effects in one Undo step. Use Code for timed changes and mixed-tempo timing edits. Editor and player releases use the same SDK build for all bundled songs.

### Explicit note timing and drum kits

Separate simultaneous notes with spaces or newlines. Advance with a duration after a note or call, or write a standalone wait. Use bracket groups for shared settings, such as `[C4 E4 G4]@1`.

Each Tracker column for a kit starts collapsed and names the hits in each beat cell. Use its header button to expand the voices. A collapsed cell edits its group of hits. An expanded cell edits only one voice. Overlapping calls keep their separate columns.

Use Kit aliases in Instruments and Effects to import or edit the names that the song uses. A kit defines stable voice IDs and the song stores the aliases and resolved pitches. On a kit upgrade, review changes before applying and select a replacement when the new kit no longer offers the matching voice. Upgrade a linked kit from the plain song source. An archive keeps its existing pinned kit and samples.

### Shared Songwalker and SNESology releases

For production, set `SONGWALKER_EXAMPLE_CATALOG` to the checked-out, corrected GitLab `songwalker-library` catalog before running `npm run build`. Set `VITE_SITE_VARIANT=snesology` for the SNESology build. The release bundles each example and all of its verified playback assets in a content-addressed `songs/<slug>-<hash>.swa`. The editor requests the exact filename for its build, so a changed song gets a new URL and still works offline after download. The stable `songs/<slug>.swa` URL remains available for direct links. Keep the existing catalog paths available for previously published projects. Both builds use the SDK revision pinned in the lockfile. SNESology keeps its original draft storage key, preset
catalog, keyboard page, branding assets and chat channel. The SNESology Relay
release overlays the built editor, its hashed assets, example songs and their
sample directories, and the editor service worker on the existing park tree.

Run `npm run test:source` and `SONGWALKER_TEST_PACKAGED_CATALOG=1 npm run test:browser` against the production bundle
before publishing. For SNESology set `VITE_SITE_VARIANT=snesology` for the browser
test as well, so it checks the site's draft key and canonical URL. The browser test
also reports cold editor timing and measures preview and commit for a dense
1,440-note song.

## Compressed Songwalker archives

Use **Open .sw or .swa** to open a Songwalker archive. Play uses the archive's own pinned assets. **Export .swa** saves the current entry source along with the archive's included files and asset references. Opening an archive preserves the editor's saved plain-text draft. Save the archive to keep edits before leaving.

First Groove and Evening Choir are published as `.swa` examples on Songwalker and SNESology. An archive with included tracks can show their notes and play them. Visual edits that would rewrite source in an included file are disabled, and Code edits the entry file. The CLI can build an archive with separate source files, embedded samples, and pinned links.

The complete archive is under 5 MB, including the source and sample data. Publish compact songs with all assets embedded. For larger songs, the packer can move an asset with a supplied HTTPS link out of the archive. The player compiles the source in memory and checks sample integrity before playback.

See the [archive byte format](https://gitlab.com/clevertree/songwalker-core/-/blob/c36bc7efbb976ced952e677fa7ee8baaa2d6b919/docs/song-archive.md).

### Add samples to First Groove

A fresh browser opens First Groove as an archive. New Song opens the plain starter, and Examples can reopen First Groove. In Arrange, select the
percussion clip and open its instrument panel to see the Workshop sampler.
The lead and bass use oscillators.

- **Import sample as instrument** creates a project instrument from a local audio file. Preview it or use it on the selected track. New instruments use a single sample pitched from C4.
- A sampler with space for another note accepts a dropped audio file or a project instrument dragged from the sample controls. **Choose file for selected sampler** and **Add selected sample** work without dragging. Confirm the displayed note before applying the mapping. Occupied notes stay assigned to their existing samples.
- **Download .swa** writes the complete project. **Save to My Songs** stores those same source and asset bytes in browser storage. Existing plain-source projects can still be opened. A saved archive with all assets embedded plays without network access once the editor has loaded.

Browser-decoded audio is stored as mono PCM WAV for playback across Songwalker
readers. Imported samples stay in the current project until it is saved or
downloaded. GitLab builds still publish the original demonstration kit.

### Rehearse a track call

Select a clip in Arrange to focus its lane. **Audition track** starts at that
lane's first call and continues on the song timeline. **Play call** plays the
selected call once. **Loop call** repeats the selected call from entry to end.
Choose **Play song** or **Audition track** during a loop to switch what you hear.
Open the arrow beside **Play** for **Play from beginning**, **Play from here**, and **Play full mix** when a track is being auditioned. **Play from here** starts at the current position.

In **Settings**, **Track audition** offers **Selected track only**
and **Quieter backing**. In **Instruments and Effects**, muting a shared instrument
silences every track using it. These controls affect monitoring. Saved songs
and exports use the song's original instrument assignments and mix.

A committed edit updates the song in memory. While stopped, choose **Play
from here** or **Loop call** to hear the edit in context. A playing loop
updates to the latest valid song revision.


## Arrange timeline and shortcuts

Open **Arrange** from the Editor’s **View** picker. Choose a phrase or section, type a starting beat, and use **Place phrase**. You can also drag the Place button onto the timeline. Drag an existing clip or choose **Move selected here** to relocate it. Ruler labels count bars in groups of four beats. Position and loop fields use one-based beats.

A new placement shares its source definition. Use **Make Unique** before editing one occurrence separately. A section moves with its children. Arrange validates source and playback positions before applying an edit in one Undo step. Nested or generated calls remain available for inspection. If a scheduled state change makes a move unsafe, Arrange explains why and leaves the source intact.

Click the ruler or use **Set playhead** to choose where the full mix starts. **Rewind** returns to beat 1. In **Loop range**, set A and B using the fields or the playhead buttons. With the loop on, playback wraps from B to A and starts at A if the cursor is outside the range. **Loop Call** remains available for repeating one selected call.

Open the **Commands** workspace tab or press **Option+Shift+K** on macOS or **Alt+Shift+K** elsewhere. Settings shows the active bindings alongside the Tracker profile. For example, use Option/Alt+Shift+A to open Arrange, Option/Alt+Shift+G to focus Position, and Option/Alt+Shift+L to toggle the loop. Space starts or pauses playback outside text, note-entry, and native activation controls.
