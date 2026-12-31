# Mac MIDI and automation

Use a browser with Web MIDI on the Mac. Choose **Connect MIDI** beside the recording controls and allow access in your browser. Use **Select MIDI device** in Commands or choose a device under **Settings → MIDI**. Songwalker remembers your input on this browser and reconnects on reload when the current site still has permission. If the browser asks whether to remember the permission, choose its persistent option. Temporary grants expire and require another click. The SMK25 candidate is **SINCO SMK25-Master**. The controller preset determines which port, pad, or knob messages actually arrive.

- **Audition** follows the last instrument you select in Code, the note editors, Arrange, or Instruments. It starts with the first playable item in the instrument list. If the list has no playable instruments, Songwalker supplies an audition-only sine wave. It plays notes without editing the song. Built-in oscillators and prepared sample or composite presets sound until you release them. Voice and chip instruments use short previews.
- **MIDI Edit** is beside Record and in Commands. Press **Option+Shift+D** on macOS or **Alt+Shift+D** elsewhere while focus is outside the Code editor and form fields. Place the caret or select a beat first. Overlapping key presses form a chord. Releasing the last key adds or replaces that chord in one Undo step, at the same beat. Under Settings → MIDI, **After MIDI Edit** defaults to **Stay at beat**. **Advance by note length** moves to the first grid line at or after the longest note ends. **Advance to next grid line** moves one grid position regardless of note length. **Advance grid** controls both options and is saved separately from **Quantize Length**. The status beside the transport shows the target and number of calls. The top-level Code caret writes directly into the song. Inside a track definition, Code edits affect all calls. In visual views, use **Make Unique** before editing a shared call.
- **Quantize Length** sets the rhythm grid for MIDI Edit note lengths. **Off** preserves each key’s physical hold time. Sustain affects audition while MIDI Edit uses the key release. Recording’s **Quantize** control applies to recorded note starts.
- **Step Entry** puts a chord at the Tracker cursor when you release the keys and advances once.
- **Replace** advances through the selected positions in one Tracker column. Each chord replaces that position and retains its timing. Use **Make Unique** before MIDI edits that would change a shared phrase.
- **Record** uses the existing transport, count-in and Sustain behavior. Use **Quantize** beside Record to switch between original note-start timing and the nearest sixteenth note for newly recorded MIDI or computer-key notes. To record mapped controls with a take, enable **Record automation with the take**.

Use **MIDI octave** beside **Connect MIDI** and **MIDI Edit** to move incoming controller notes up or down by 12 semitones per step. The default **0** uses the register sent by your controller, including two-octave keyboards. Songwalker remembers the chosen offset. It applies to MIDI audition, MIDI Edit, Tracker input, and recorded MIDI notes. A held note keeps the pitch it started with until release. Note starts outside MIDI 0–127 are skipped. Computer keys, the preview button, and MIDI Learn bindings keep their original note assignments. See [pitch conventions and the piano roll plan](piano-roll.md).

Use **MIDI Learn** to bind pressure or a control to a parameter. A mapped pad can control automation only or play its note as well. Volume, Expression, Pitch Bend, Cutoff and Resonance have standard bindings. For Pitch Bend, choose the semitone range before recording. Pitch Bend affects held oscillator and pitched sample voices. Cutoff and Resonance work on sounding built-in voices.

## Curves and note envelopes

Record writes a curve to the selected occurrence. Open **Automation curves** in the song panel to view and edit its points, or expand the folded `track.automation` assignment in Code. Values are relative to the assignment in song beats. Volume and Expression range from 0 to 1, Pitch Bend uses semitones, and Cutoff and Resonance range from 0 to 127.

```
const lead = Oscillator({
    type: "saw",
    cutoff: 48,
    resonance: 28,
    cutoffEnvelope: { attack: 0.05, decay: 0.15, sustain: 0.2, release: 0.3, depth: 0.5 }
});

phrase() 4;
track phrase() {
    track.instrument = lead;
    track.automation = {
        cutoff: [[0, 48], [2, 76], [4, 48]],
        pitchBend: [[0, 0], [1, 0], [1.25, 2], [2, 0]]
    };
    A4@3 4
}
```

Each note starts its own cutoff envelope. The current channel value is multiplied by `1 + envelope` before conversion through the classic logarithmic cutoff sweep. The signed envelope returns to neutral on release. Set an initial cutoff from Songwalker code with `track.cutoff`; it can take a numeric constant or a Songwalker value. The arrangement curve can continue to change that cutoff while notes are held.

## Build from source

Check out matching Core, JS SDK, and web revisions from GitLab. Install Rust with the `wasm32-unknown-unknown` target, wasm-pack, and Node. From the SDK checkout run `npm ci --ignore-scripts` and `npm run build:with-core -- ../core`. The command generates the local runtime and builds the SDK.

From the web checkout, install npm dependencies and set `SONGWALKER_JS_DIST` to the absolute path of that SDK's `dist` directory when running the dev server or build. MIDI Edit needs the Core revision with source timing and root notes. Build the web app against that locally generated SDK. Keep the generated WASM out of source commits.

Run the source tests with the same SDK. After building the web app, run the focused MIDI Edit browser check with `SONGWALKER_MIDI_EDIT_ONLY=1 npm run test:browser`.


### Preview instruments while recording

In the Editor, choose **Instruments** from the left panel’s **View** picker. The **Preview instrument** list shows named instruments from the song, including unused definitions, and available factory presets. Click a name or use the arrow keys to select it. The list stays available while you edit another instrument’s settings. Select a sound and play the MIDI controller, or use **Play preview note**. **Go to instrument code** opens the selected definition. **Samples** and **Effects** are in the same view.

Opening Instruments during a take routes MIDI to preview and keeps the take running. Switch back to a song view to resume capture at the current position. Captured notes appear in Code immediately and get their final length on release. Manual song edits pause until Stop. One Undo removes the entire take. Shared phrases still require **Make Unique** or explicit confirmation before editing every occurrence.


The bottom **MIDI** line shows the selected input, the most recent note or controller message, and the event count. Events from another connected port are marked **unselected**. Timing clock and active sensing count as traffic while leaving the last note or controller message visible.

For standard `.mid` and `.midi` files, see [MIDI file interchange](midi-files.md).

Open **Synth Audition Bank** from the song library to compare Warm Pad,
Resonant Keys, Plucked Hybrid, and Soft Choir Hybrid. The archive embeds
the short tuned samples for the hybrid patches. In **Instruments**,
switch patches with the **Preview instrument** list and play the
connected keyboard, or use **Play preview note**. A held MIDI note
and the sustain pedal apply to all layers of a hybrid. The comparison
score uses the same chords on each patch at A4 = 432 Hz.
