
## Audio QA

The Audio QA workspace tab checks compiled notation against optional
pitch-class rules, analyzes the first 90 seconds of a Songwalker render or
export, and measures a local PCM WAV. It runs the shared Rust analyzer in a
worker. Selecting a finding plays from its timestamp. A score finding can
also open its authored note in Code when the source span belongs to the open
file. The report shows the analyzed time and inconclusive pitch windows.

The editor installs its QA-enabled Songwalker SDK from the GitLab revision
in `package-lock.json`. Run `npm ci` before building the editor, then run
`SONGWALKER_QUALITY_ONLY=1 npm run test:browser`.

The build generates the shared arranger and playback WASM from the pinned
SongWalker Core source. The build host needs GitLab SSH read access, or can set
`SONGWALKER_CORE_CHECKOUT` to a local Core checkout containing that revision.
The generated SDK cache lives in `.songwalker-build`.


## Shared Music player

One SongWalker workspace contains Player, Editor, Instruments, Audio QA, Settings,
Commands, and Help. The shared Music player owns the listening queue. Use the
pencil in Now Playing to open Editor. Find SongWalker Examples in the Player
Library or Editor's Song files. Expand the Visualizer in Player or Editor to see
the in-page spectrum and SongWalker peak history.

At widths up to 760 CSS pixels, a single Menu opens the workspace destinations
and secondary editor controls. Use Enter or Space to open it, Up and Down to move
through the destinations, and Escape to close it.

For a site build, check out ClevOS Home at the revision in `scripts/music-ui.rev`.
Run `bash scripts/stage-shared-player.sh /path/to/clevos-home`, then
`npm run build:instrument-hooks -- /path/to/relay-runtime` and `npm run build:site`.
The site build checks
the Music revision and required assets. The generated assets belong in deployment
artifacts. For the shared playback regression, run
`SONGWALKER_LIBRARY_ONLY=1 npm run test:browser` against that build.

### Hosted site and webOS release

The site build writes `dist/editor-release.json` with the Git source revision,
shared Music revision, and checksums of the app runtime. Keep the compiled site
and webOS IPK as release artifacts. The webOS package opens the hosted website
with `tv=1`. A new GitLab source merge only reaches that package after the
hosted site is updated.

From the source checkout used to build the artifact, check the local build and
then compare the hosted build with it after the Relay park publication.

```sh
revision="$(git rev-parse HEAD)"
npm run verify:release -- dist "$revision"
npm run verify:release -- 'https://songwalker.net/?tv=1' "$revision" dist
npm run build:webos -- 'https://songwalker.net/' .songwalker-build/webos --expect-revision "$revision"
```

For the public build, set `SONGWALKER_EXAMPLE_CATALOG` to the materialized
local release catalog. Include the Modern Essentials bank in that directory
or provide it through `SONGWALKER_MODERN_CATALOG`. These inputs preserve the
complete example library when the default queue is seeded. The verification
compares the homepage entry, example list, and app runtime with the built
artifact without requesting audio assets. With `--expect-revision`, packaging stops before creating an IPK if the hosted TV entry, source revision, or runtime does not match the release manifest. For a Developer
Mode preview of a LAN-hosted build, add `--preview` after the output path. That
uses the separate SongWalker Preview app ID.
## Format SongWalker source

Open **Commands → Format SongWalker source** to format the current draft in one
undo step. **Settings → Editor → Source format style** remembers the selected
style. Inline waits puts a wait after the preceding note when the compiler can
preserve playback. It spells positive fractional gates such as `@0.64` as
`@.64` without rounding. Separate waits puts a note’s step on a new line.
Both styles preserve comments, references, and symbolic waits such as `.` and
`..`. Use a current SongWalker version to open files with leading-dot decimals.

The CLI uses the same formatter for `.sw` and `.swa`. Run
`songwalker_cli format song.sw` to preview, add `--check` to check without saving,
or use `--write` to apply. Use `--style expanded` for separate waits. Archive
formatting verifies the assembled score after reopening the project and keeps
the packed audio assets and external references.

## Detect Notes and Phrase Sampler

Open **Detect Notes** in the Editor and select up to 30 seconds from a local
recording. Use single notes for an isolated voice, bass, or lead, or chords
for an isolated polyphonic instrument. Compare the source with the detected
notes and add the result as an editable track. Timing quantization is optional.

Single-note analysis can also create an editable **Phrase Sampler**. Open it
from **Instruments → New sampler → Phrase** or after analyzing a passage.
Try the audition keys or connected MIDI, then choose **Add Phrase Sampler**
to keep the source and analysis in the song archive. Choose **Render to
Audio** when you want an ordinary audio sample of a specific note sequence.
See [Sampler playback modes](docs/sample-libraries.md#sampler-playback-modes)
for the playback rules and settings.

The web build uses Rust 1.91 or newer, its `wasm32-unknown-unknown` target,
and `wasm-pack`. The model is loaded only when analysis runs. The AudioWorklet
uses a separate WASM build without the transcription model. Chord detection
uses the [Basic Pitch Rust port](https://docs.rs/basic-pitch-rs/latest/basic_pitch/)
and Spotify’s Apache-2.0 Basic Pitch model.

Check the implementation with `npm run test:note-engine`, `npm run test:source`,
`npm run build`, and `SONGWALKER_NOTE_DETECTION_ONLY=1 npm run test:browser`.


## Website and Studio

The desktop Songwalker Preview app (`desktop/`, `net.songwalker.desktop.preview`) is retired. Desktop installs use the combined SongWalker studio in `clevertree/clevertree-components` `apps/music-tauri`. The VST3/CLAP plugin download page remains [vsti.html](vsti.html).

The shared Player and Editor open in one viewport-height Studio. The project
article and site links follow the workspace. Use an `example` link to open
Editor or `tab=chat` to open the enabled Chat tab directly.

The Studio Chat tab connects to the site's public room when the tab and
workspace are visible. The Community setting hides Chat across visits on this
device. Use `!question` for a public assistant request, or **Check this song
privately** for a local Audio QA review. Its optional plain-text summary is
prepared for inspection and can be copied into a message by the visitor.

Set `VITE_SITE_VARIANT=snesology` to build the SNESology version. Keep the
SNESology site's existing `logos/` assets when publishing that variant.
Run `SONGWALKER_SITE_SHELL_ONLY=1 npm run test:browser` against each variant
to check the website navigation, narrow layout, and Chat lifecycle.
