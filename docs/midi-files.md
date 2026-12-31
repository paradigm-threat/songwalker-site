# MIDI file interchange

In **Songs**, choose **Open song or MIDI** and select a `.mid` or `.midi`.
Songwalker creates an editable track function for each source track and
MIDI channel with notes. Use Code, Piano Roll, or Tracker to edit the
same source. **Songs → File tools → Export MIDI** downloads a Type 1 file.

## Timing and fidelity

Import accepts Standard MIDI File Type 0 and Type 1 with ticks per
quarter note. Songwalker preserves elapsed playback time using a 120 BPM
reference grid. This includes notes spanning tempo changes, their
velocity, and trailing time through the MIDI track end. Export uses the
original tick division and tempo and meter changes, including odd meter.
Imported track names, key signatures, program changes, controllers,
aftertouch and pitch bends are carried in the MIDI metadata comment and
written back to MIDI. Keep the comment and the imported function names
to retain the original channel routing and conductor map.

Playback uses basic Songwalker synths. The original program selections,
sustain and bends stay available to the destination MIDI player.
Unmatched note starts or ends, SMPTE timing, and independent Type 2
sequences are reported as errors. Input is limited to 4 MiB, 128 tracks,
50,000 events and 256 KiB of generated editable source. Events outside
the supported set are counted in the import notice. MIDI files remain in
the browser during conversion.

When exporting a Songwalker composition, MIDI contains the finite
executed notes. Keep `.sw` or `.swa` for track functions, instruments,
tuning and effects. Export a WAV for the exact authored audio.
State-driven programs need a finite performance for MIDI export.

## Phases

The first phase shares an import and export implementation between Core,
the native CLI, and the browser worker. The regression fixture crosses a
tempo change with a held note, edits it in Tracker, and preserves its tick
position and channel events on export.

The next timing phase adds a tempo and meter ruler to the editor and
projects incoming controllers onto Rust playback automation. Test
supported automation at seek and loop boundaries before exposing it in
the shared player.

Browser and native archive playback use the same Rust sampler to select
the first matching preset zone by key and velocity. Presets can declare
inclusive MIDI limits with `velocityRange: { "low": 1, "high": 63 }`.
Omit the range for a layer that accepts all velocities. Place a fallback
zone after the narrower zones for that key. The next sampler phase covers
velocity layer editing, stereo sample preparation, round robin, drum choke
groups and click-free loops. Measure decoded memory and time to first audio
before changing the browser playback scheduler.

The tracker phase starts with a documented XM subset, a Rust inspector,
and compatibility fixtures using OpenMPT as the playback reference.
Add constrained XM export once the row, tick, sample and loop rules can
be verified in both directions. MOD and IT, DAWproject, and SFZ can use
the same conversion and diagnostics interfaces as their dependencies land.
