# Sample libraries

A song can declare a library by alias, index URL, and SHA-256 digest. Optional mirror URLs point to the same index bytes. Call `loadPreset` with the alias and the exact preset name. Use slash-separated index names to select a preset from a sub-index.

```js
library("Voices", "https://samples.example/choir/v1/index.json", "<index SHA-256>",
        "https://mirror.example/choir/v1/index.json");
const choir = loadPreset("Voices/Soft Choir");

chorus();

track chorus() {
    track.instrument = choir;
    A3@1 1
}
```

Keep the existing Songwalker v1 index format. Add an `integrity` object to the root index with a SHA-256 digest for each referenced sub-index, preset descriptor, and external asset. Keys are URL paths relative to the root index directory. Resolve preset paths relative to their own index and sample paths relative to the preset descriptor. Mirrored files use the same paths relative to each mirror index. Archives are verified before expansion. A published index or sample URL may move between mirrors if the bytes stay identical.

Publish immutable HTTPS addresses and use a new version directory when changing any pinned bytes. The browser validates the index and every requested asset before decoding. Hosts serving cross-origin assets must allow browser requests from the player origin. Relative index URLs are resolved from the release base URL. Published releases should record that base or use absolute URLs if the package will be played in another application.

The legacy configured catalog still supports references such as `loadPreset("FluidR3_GM/Acoustic Grand Piano")`. Pick licensed instruments and record their source and redistribution terms before creating public mirrors. This repository generates its own choir instrument note for the homepage. It ships no extracted soundfont files.

Catalog presets used by the examples require full SHA-256 digests for external samples. Verify those digests against the sampled files and test playback with the original samples before publishing an updated catalog. A display short form of a digest cannot be used in a preset descriptor.

## Named drum hits

A sampler preset can publish a kitVoices list with an id, MIDI note, and optional label and suggested alias for each hit. Keep the ID stable across kit revisions. Publish changed keys or samples as a new pinned revision. Give distinct voices distinct keys.

The song stores its own alias and resolved pitch in the instrument note map. A stable voice ID ties the mapping to the kit descriptor when present. A pitch-only mapping such as k: "C2" remains available for existing presets. Descriptive labels can change without invalidating aliases. The player checks voice IDs and triggers against the selected pinned kit before it prepares the samples.

## Playback

The editor uses the same compiled score for the note view, playback, and published packages. Play and WAV export share instrument preparation. Preparation loads only the referenced instruments, decodes their zones, and maps loop points into decoded frames. Keep loops on aligned waveform boundaries and leave enough sample data after the loop for the intended release. Upload original source, the compiled score, and the indexed sample library as separate artifacts.

Ready with a substitution means the named instrument is playing with a fallback. The default is a quiet triangle tone at the intended pitch. In **Tools and settings**, choose a soft sine tone or require original samples instead. A preset can override the default with its own `fallback` object (`waveform`, `gain`, `attack`, and `release`). This decision stays fixed until the next Play. The player names substituted instruments in the status bar.

An instrument graph can layer or split oscillators and sample zones, with nested layers and splits. Use `song.chorusMix`, `song.delayMix`, and `song.roomMix` at beat zero for chorus, echo, and reverb. The mix values run from 0 to 1. Add `song.compressorThreshold` in dBFS for optional compression and use `song.endMode = 'tail'` to let the mix decay. The engine applies these effects in that order and restores their state when seeking. Catalog effect descriptors stay separate from playable instruments.

Define named effects with `Delay({...})` and `Reverb({...})`, then assign their order with `track.effects = [echo, room]`. Each call inherits its own track state. Reassigning, appending to, or clearing the array affects subsequent notes in that call. Notes already sounding keep their chain through release. The renderer applies track effects before song-wide processing.

Chiptune March uses the original SNESology Retro Kit. The build generates four one-shot WAV samples and embeds them, the preset, and its pinned index in the archive. The hits are licensed under MIT and use stable IDs for kick, snare, closed hi-hat, and low tom.

## Synchronized playback

The JavaScript SDK exposes `SongDocument.package_bytes()`, `SongPresetPreparation.preparePackage()`, and `SongPlayer.playPackage()`. Prepare the package before starting audio. Share the compiled package identity, release base URL, host substitution map, and synchronized playback position. A renderer can advance to the host’s current position when it starts. It reconstructs sustained sample voices and effect state using the same Rust cursor. Hosts carrying PCM can render the same package and send the resulting audio to Live Audio receivers.

These SDK interfaces do not install a new station or extend the existing LANcast wire protocol. Relay, Android TV, and webOS receiver rollout requires an integration that distributes the package and the host’s resolved fallbacks. The station integration should prewarm each next package before handoff and use the host’s clock to compute the join position.

## Homepage assets and local checks

Every built-in example opens as one compressed `.swa` containing source and the indexes, presets, and samples used by the score. Choose **Songs → Examples**, then use **Download .swa** to open a copy offline. The editor prepares instruments from the archive after it opens. Play reuses that preparation until the song needs different instruments. A missing or corrupt member is reported as an error.

First Groove uses the original Workshop kick, snare, and closed hi-hat. The Rhythm Kit adds a ride cymbal and is used by Rock Beat, Jazz Café, Funk Slap, Latin Groove, and Modern Groove. Synth Waves uses the Electro Kit with its own sub kick, clap, and closed and open hi-hats. At 82 BPM, Synth Waves calls one chord function with `^C4`, `^F4`, and `^G4`. Its lead and chord tracks each have their own delay and room reverb, while the drums and bass stay dry. Additive Keys also uses both effects, and Piano Ballad is an example of room reverb on its own. Each song maps its own hit names to stable kit voice IDs. Evening Choir uses a phase-aligned sample loop and a layered synth at 432 Hz.

### Choosing music for examples

Prefer a recognizable public-domain tune for new and refreshed musical examples
when it demonstrates the feature clearly. Cite the arranger or edition, year,
and score link in the `.sw` source. Use a clearly identified public-domain score
published at least 95 years ago and render it with Songwalker. Use an original
piece when the feature needs a musical structure the available tunes do not
provide. Check that a demo plays every sample or articulation it advertises,
and keep the required assets and their credits in the offline archive.

Build the full library with `SONGWALKER_EXAMPLE_CATALOG` pointing to an authorized Songwalker Library checkout with sample files materialized. Set `SONGWALKER_MODERN_CATALOG` if that bank lives in a different checkout. A development build without the catalogs offers the self-contained examples it can build. During joint Core and SDK development, `SONGWALKER_JS_DIST` can point at the SDK’s local `dist` directory. Release builds use the locked GitLab SDK.

Run `SONGWALKER_TEST_PACKAGED_CATALOG=1 npm run test:browser` against the full bundle. This blocks separate preset and sample requests, checks the one-download flow, then disconnects the browser before Play. Set `VITE_SITE_VARIANT=snesology` for both the SNESology build and test.

## Modern Essentials

The original Modern Essentials bank lives in the Songwalker Library GitLab repository. Point `SONGWALKER_MODERN_CATALOG` at that checkout if it is separate from the catalog used for the legacy demo samples. The build checks per-file digests and author and license fields, emits the native preset bank under its index digest, and includes Modern Groove, Additive Keys and Tidal Sleep as playable archives.

In Sounds, filter the bank by family, preview at a quieter level, and apply the selected sound to the current track. Preview uses its own playback instance and leaves the song transport running. The chosen preset is pinned in Code. When editing an existing archive, the bank is added to the archive together with the source edit so it can reopen offline. Mix recipes update song-wide effects in one Undo step.

For an editable native additive oscillator, give `Oscillator` the type `'additive'` and one to sixteen consecutive partial gains between 0 and 1. The first gain is the fundamental. Use a zero to leave out a harmonic. Brightness progressively attenuates higher partials. Songwalker normalizes the partial gains for headroom, fades high partials before Nyquist, and processes the same oscillator in live playback, seek, and export.

`lowpass` and `highpass` are optional oscillator cutoffs in Hz. `tremoloRate` and `tremoloDepth` shape amplitude with a slow oscillator. Add `song.delayBeats` and `song.delayFeedback` at beat zero to adjust the song delay. Its beat length uses the song tempo, with a two-second maximum. Older songs keep their existing delay timing.

Use `vibratoDepth` for peak pitch movement in cents (0 to 100). Use `filterMotion` for peak low-pass cutoff movement in octaves (0 to 2) and set `lowpass` to the cutoff in Hz. Both use `tremoloRate` as their modulation rate. You can set these properties directly in Code.

## Sample workspace

Open **Sounds → Samples** to import, audition, and map samples. A new import opens
a draft. For a stable pitch, the Rust analysis worker suggests the measured root
and cents. An existing sample shows how far the estimate is from its stored
tuning. It offers **Use detected pitch** for nearby estimates and asks you to
check larger differences by ear before entering a new tuning. Select
**Keep original sample pitch** for a hit that should play at its recorded
frequency regardless of the song tuning. This choice is separate from one-shot
playback. Use **First MIDI note** and **Last MIDI note** to set an inclusive
range. Named drum hits use one key. The form shows the note names beside their
MIDI values.

A desktop viewport has space for waveform and range fields together. At narrow
widths the group stacks in reading order. All actions are available from
labeled controls with a keyboard or remote. Pitch results and shared keys are
announced in text. Applying commits one archive and source edit, which Undo can
restore together. The underlying sample bytes stay intact. For a linked sampler, use
**Copy linked sampler into song** to make a project-owned copy with its audio
embedded. Songwalker keeps
the preview quiet until a user presses Preview.

```text
Sounds  →  Samples  →  Import or select a sample
                         │
                         ├── Pitch estimate and waveform
                         ├── Root, cents, first key, last key
                         └── Preview, Cancel, Apply
```

The source editor is also built as a separate Songwalker component. Use
`npm run build:source-panel` and pass the resulting `dist-source-panel`
to the Clevertree Music desktop installer. With a local Core and SDK build,
use `SONGWALKER_JS_DIST` for both editor builds.

See the [sample tuning audit](sample-tuning-audit.md) for measured results and review targets.

## Sampler playback modes

In the Instrument rack, **New sampler** offers **Classic** and **Phrase**. Classic uses regular sample zones, pitch mapping, and kit presets. Phrase takes one analyzed recording up to 30 seconds. Use **Add Phrase Sampler** to store the source, pitch contour, and settings in the song archive. It adds an editable trigger track after the current arrangement. **Render to Audio** turns a preview sequence into an ordinary sample.

Phrase starts with one voice and a 25 ms pitch slide. Releasing the last note pauses the source. Harmony notes join the current source position and share its clock, so changing pitch leaves the playback speed unchanged. The Phrase settings include restart on each note, looping, polyphony, attack, release, pitch correction, expression, tuning, unpitched sound level, playback speed, and velocity response. Slide can also follow known note overlap in the arrangement. To revisit settings, choose the preset in **Instruments → Samples** and select **Edit Phrase settings**.

Each authored track call gets its own playback state. A child call inherits the parent sampler's position when both use the same binding. Root notes keep playing across the call boundary, and the child plays when it receives its own notes. Repeated or parallel calls can advance independently. They share the source audio and analysis data.

Phrase requires the matching SDK and an authored Songwalker source. The existing compiled score package omits track-call placement metadata. Use the source archive for editable playback and export WAV when a receiver needs portable audio.

### Instrument bends

Use **Detect Notes → Instrument bends** for an isolated recording that plays
one note at a time. A measured slide between stable notes becomes two overlapping
notes in a mono Phrase sampler. The overlap is the duration of the glide. The
sampler follows the recording's source position at arrangement note starts, so
rests won't shift the recording against the notes. Keyboard and MIDI audition
retain the usual pause-and-resume behavior.

A bend without a stable destination preserves the recorded pitch contour. Its
time range appears in **Bends to review**, with a button that plays that part of
the original. These ranges are also saved with the sampler. Instrument imports
retain source timing. Single-note and chord detection still offer quantization.

For new Phrase samplers, **Auto-tune** defaults to **Half steps (100 cents)**.
Every played note sets the target pitch. **Quarter steps (50 cents)** adds a
per-instrument offset of 50 cents up or down for notes between MIDI keys. **Off**
plays the recording at its original pitch. Older Phrase presets retain their
previous correction and expression settings until you change Auto-tune.

Waveform analysis is optional. Use **Analyze sampler waveform** to detect notes
and attach an analysis file next to the embedded sample. The archive links the
file through the sampler preset. Opening a song reads attached analysis without
running the detector. Missing or stale analysis leaves the waveform playable.

Use **Insert notes from analysis** from the Code editor menu or Commands to
review and add editable notes. The confidence score estimates how suitable the
clip is for note transcription. Low-confidence audio uses one full-length
trigger instead. The trigger's MIDI note is the original pitch of that mapping.

**Natural** starts with softer correction, a slower retune, and retained
vibrato. **Hard Tune** starts with fast correction. Compare **Play original**
with **Preview sequence**, then adjust the controls or note pitches. Enable
**Analyze newly embedded samples automatically** to attach analysis during an
eligible import. It never inserts detected notes.

**Phrase Sampler Harmony** starts with Linda Johnson's original spoken waveform.
**Phrase Sampler Instrument** starts with an original instrumental waveform
that already contains notes, bends, and rests. In each example the first section
plays the sample at its original speed and pitch. After a short pause, the
same source plays as corrected notes and overlapping harmony using Phrase mode.
Both examples finish with a 50-cent offset to demonstrate quarter-step tuning.
[Recording and transcript](../src/examples/audio/README.md)

**Silver Moon (Vocal Tuning)** uses an original SongWalker Voice performance tuned
about 43 cents sharp. Hear the same take dry, with Natural correction, and with
Hard Tune before the final stepped variation. The archive carries the dry sample
and one verified analysis file shared by both corrected presets.

**Feel the Rhythm (Human Vocal Tuning)** uses a dry, CC0 Producer Space one-shot.
Hear the original at 0:00, Natural at 0:02.5, and Hard Tune at 0:05.
[Recording and clearance](../src/examples/audio/README.md#human-vocal-tuning-comparison)

**One Voice, Two New Melodies** uses a sustained human vowel. The original
holds one note. Natural retunes it to E5, A5, F♯5, E5 at 0:04.5, and Hard Tune
plays C♯5, G♯5, D♯5, B5 at 0:09. Both passes preserve the source timing.
[Recording and clearance](../src/examples/audio/README.md#sustained-vocal-and-two-new-melodies)

The arrangement enters at 0:14 in **One Voice, Two New Melodies**. It brings
the lead together with two CC0 companion voices, a four-chord keyboard part,
bass and the Workshop drum kit. **Silver Moon** and **Feel the Rhythm** also
end with short band arrangements after their isolated vocal comparisons.
[Ensemble recording credits](../src/examples/audio/README.md#ensemble-voices)
