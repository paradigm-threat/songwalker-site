# Songwalker editor redesign

The homepage opens on a playable example. Desktop has a visual workspace beside Code. On a phone or in a narrow browser window, the visual workspace opens first and the view switcher can reveal Code. Piano Roll and Tracker edit the same notes. Arrange displays placed phrases and supports swapping adjacent top-level placements.

## Source and playback

The visual workspace reads the compiled Songwalker document in Rust and WebAssembly. Play streams from that same compiled revision, including the exact note positions, gates, and instruments already shown in Piano Roll and Tracker. Each event maps back to its source location, chord member, and placement. Visual operations validate the resulting source before writing into Monaco. Undo and redo use the same history as text edits. Invalid source keeps the previous visual projection visible and blocks writes from that stale projection.

Make Unique copies the definition for a selected top-level placement. Make Editable Copy takes an explicit beat range from compiled notes, trims notes crossing the capture edges, and places the copy after the original notes. Runtime callback capture and arbitrary repositioning through advanced computed passages remain future engine work.

## Build and test

Install with Node 22 or newer and read access to the Songwalker SDK on GitLab. The lockfile pins the SDK source commit that provides the shared editor and audio document.

```sh
npm ci
npm run build
npm run test:source
npm run test:browser
```

For local SDK development, build Songwalker Core with the version of `wasm-bindgen` recorded in Core's Cargo lockfile and rebuild the SDK with those bindings. Set `SONGWALKER_JS_DIST` to that checkout's `dist` directory for a local build or test override.

The browser smoke test checks streamed audio, source updates and undo, the Tracker, Make Unique, TV directional focus, and narrow-screen Code switching. The source tests check chord edits with Unicode text, isolated repeats, generated passage capture, note timing, and placement changes.

## webOS

Package a hosted app pointing at the deployed website. The URL uses the same editor with TV navigation enabled. For Developer Mode smoke tests, use an isolated preview app and pass a LAN development URL. [LG hosted web apps](https://webostv.developer.lge.com/develop/getting-started/web-app-types)

```sh
npm run build:webos -- https://songwalker.net/ /path/to/output
npm run build:webos -- http://LAN_ADDRESS:4173/ /path/to/output --preview
```

## Relay release

The production domain is a static Relay site on the catalog's `park` branch. Build this source with its matching Songwalker SDK. Publish the generated site at the root of a release based on the current park tip. Preserve the existing Relay routing hooks and keep the previous hashed assets available during the fleet rollout. The hooks serve the static HTML. The browser runs the editor and audio as native web code.

Verify the public homepage and a hashed asset on Relay after the park reference advances, then mirror the same release to GitLab.

## Note drag preview

The visual editor holds a Rust/WASM move plan tied to the current source revision. The plan resolves source ranges, legal timing, and shared-phrase rules once. Pointer moves update a ghost per animation frame. Only a changed legal pitch or beat produces a new patch and a read-only excerpt in the Code panel. On narrow screens the ghost shows the same snap while the Code panel is hidden.

Dropping uses the final position and commits the displayed edit as a single Monaco transaction. Escape, lost pointer capture, a source edit, or leaving the browser window cancels the preview. The preview leaves autosave, Undo, and audio on the current committed revision. The labeled Beat and Pitch inputs use the same Rust helper for moving a note without dragging.

On the dense browser fixture with 360 placed phrases (1,440 notes), keep the note and source feedback within the next couple of frames. Measure pointer-to-preview and drop-to-commit separately. The existing synchronous compile on drop is adequate on the checked Mac fixture. Profile slower devices before moving validation to a worker.

The source suite exercises UTF-16 offsets, both snap boundaries, repeated phrases, chords, generated notes, and subsequent drags through a rest. The Chrome smoke test exercises mouse, keyboard, touch cancellation, single-step Undo and Redo, and sample playback while dragging.

## Arrangement and sound editing

First Groove uses a parent section that calls percussion, bassline, and melody on the same beat. The next section starts eight beats later. The demo includes a small, original Workshop Kit with pinned assets. The older Evening Choir demo is still selectable.

Arrange groups the compiler’s placement tree into collapsible track lanes. A clip is one invocation of a track definition. Open notes shows only the events for that invocation in the Piano Roll, and the same scope carries to Tracker. Go to track call reveals the precise source line. Make Unique on a nested clip clones its parent call path, with its instruments still shared.

The Instrument and effects inspector applies normal source edits through the editor’s existing Undo transaction. A named instrument edit updates its declaration, and its references keep sharing the sound. Duplicate for this track creates another declaration and changes the selected call-site binding. If that call sits in a repeated definition, all invocations of that call site use the new binding. To isolate a single nested placement, use Make Unique before duplicating the sound. Preset graphs can be inspected without editing their pinned source.

The Code pane can fold multiline oscillator options and the contiguous Song Effects section. Folding changes the editor view and has no effect on the text, score, or export. See the [versioned kit](../design/kits/songwalker/README.md) for the arrangement, inspector, and responsive layouts.

### Shared Songwalker and SNESology releases

Build the Songwalker site with `npm run build`. Build the SNESology editor with
`VITE_SITE_VARIANT=snesology npm run build`. Both builds use the SDK revision
pinned in the lockfile. SNESology keeps its original draft storage key, preset
catalog, keyboard page, branding assets and chat channel. The SNESology Relay
release overlays the built editor, its hashed assets, example songs and their
sample directories, and the editor service worker on the existing park tree.

Run `npm run test:source` and `npm run test:browser` against the production bundle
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

A fresh browser opens First Groove as an archive. In Arrange, select the
percussion clip and open its instrument panel to see the Workshop sampler.
The lead and bass use oscillators.

- **Import sample as instrument** creates a project instrument from a local audio file. Preview it or use it on the selected track. New instruments use a single sample pitched from C4.
- A sampler with space for another note accepts a dropped audio file or a project instrument dragged from the sample controls. **Choose file for selected sampler** and **Add selected sample** work without dragging. Confirm the displayed note before applying the mapping. Occupied notes stay assigned to their existing samples.
- **Download .swa** writes the complete project. **Save to My Songs** stores those same source and asset bytes in browser storage. Existing plain-source projects can still be opened. A saved archive with all assets embedded plays without network access once the editor has loaded.

Browser-decoded audio is stored as mono PCM WAV for playback across Songwalker
readers. Imported samples stay in the current project until it is saved or
downloaded. GitLab builds still publish the original demonstration kit.

### Convert older songs

Choose **Tools and settings → Convert legacy song** to select a `.sw` or `.swa`.
The editor also offers conversion when an opened song uses the old `rest`
spelling. Choose **Open converted copy** to load it in the editor or
**Download converted copy** to keep a separate file. If the song was in
**My Songs**, use **Save to My Songs** to keep the converted version there.
Conversion runs in the browser, including for an archive with linked assets.

The current syntax is a standalone duration such as `0.5`, `1/4`, or `.`.
After a note, chord, or call, start a new line or add a semicolon before the
rest duration. For example, `A4@0.25 1; 1/4 C5` leaves a quarter-beat rest
after A4's one-beat step.

### Rehearse a track call

Select a clip in Arrange to focus its lane. **Audition track** starts at that
lane's first call and continues on the song timeline. **Play call** plays the
selected call once. **Loop call** repeats the selected call from entry to end.
Choose **Play song** or **Audition track** during a loop to switch what you hear.
Use **Play from here** to start at the position slider.

Under **Tools and settings**, **Track audition** offers **Selected track only**
and **Quieter backing**. Under **Mute instruments**, muting a shared instrument
silences every track using it. These controls affect monitoring. Saved songs
and exports use the song's original instrument assignments and mix.

A committed edit updates the song in memory. While stopped, choose **Play
from here** or **Loop call** to hear the edit in context. A playing loop
updates to the latest valid song revision.
