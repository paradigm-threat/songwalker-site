# Songwalker piano roll and instrument mapping

A single horizontal keyboard at the bottom of the DAW lets players audition the current instrument, see where samples are mapped, and watch notes light up when playing a MIDI controller. It stays in place as they switch views.

## Agreed scope

- Keep the same keyboard mounted across the Songwalker workspace, including Instruments, Samples, Arrange, Tracker, Piano Roll, and Code. Use the current audition instrument. In Samples, follow the instrument and zone being edited.
- Let people play notes by clicking or touching the piano keys. Mark mapped keys when the current instrument has samples. Use **Edit mapping** in the Piano header to open the Samples editor.
- Keep familiar white and black keys. Show mapping information on the keys or in an aligned strip when the mapping is too dense.

## Pitch convention

- Middle C is C4, or MIDI note 60. A4 is MIDI note 69. The song or track tuning sets the frequency of A4.
- Map pitched samples by their sounding root. If a sample plays C3 and belongs in a C4 zone, set its root to C3 and map the zone to include C4. The sampler then raises it 12 semitones when C4 is played. Use cents for a measured fine-tuning correction.
- Keep intended ranges. A bass can have a narrower range, and a drum hit can use any assigned trigger key at fixed pitch. Compare instrument presets by the pitch they actually play for the same key.
- The controller octave offset changes incoming MIDI note numbers. Use the sample mapping to correct a preset so it stays in tune for every song and player. See [MIDI setup and recording](midi-automation.md).

## Audition keyboard

```text
  Editor or workspace tab
  ─────────────────────────────────────────────────────
  Piano                      ───             Edit mapping
  Keyboard    C3      D3      E3      F3      G3      A3
```

- Give the keyboard its own bottom row in the workspace so it stays put without covering controls. The default key size is 40 CSS pixels wide for white keys and about 27 for black keys. The default height is 72 pixels. Drag the handle in the Piano header to resize the keyboard vertically, or focus it and use Up and Down. Enter restores the default height. In **Settings → Piano keyboard**, adjust either dimension or reset both. Changing the height keeps the key widths and mapping alignment. Wider windows show more notes. Press a key to audition it, or drag across the keyboard to play each crossed key. Moving back onto a key plays it again. Use horizontal scrolling below the keys to browse without playing. Fetch or prepare the current sound once through the existing audition path.
- Use a thin mark on the keys to show coverage, and show the aligned range strip while editing in Samples. Highlight the selected range. Leave unmapped keys visible. When velocity layers share keys, show a layer count and details on selection instead of stacking labels on the keyboard.
- In Samples, drag the middle of the selected range to move it. Drag either visible edge of a wide range to resize it. Use the ±1 controls or the arrow keys on the range to move it by semitones. Use the Samples form for exact values. The keyboard auditions the draft mapping. **Apply** saves the draft after checking for overlaps. Moving a pitched range preserves the sample root.
- Play the pitch printed on a clicked key. The existing MIDI octave control shifts external input, and highlights show the pitch that actually sounds. For example, C4 played on the controller at +1 lights C5. Moving the keyboard viewport never transposes the instrument or writes notes.
- Keep key presses and releases in the existing audition engine so they share volume, output, and voice handling with the MIDI controller. On-screen audition stays independent of take capture in the first release.

## Rendering

The dock uses native HTML keys in a horizontally scrolling keyboard. The draft mapping strip scrolls with the notes. It reads sample zones from the song archive or the SDK preset descriptor. The Rust sampler still selects and plays the sample.

The song piano roll has a separate performance phase. Profile dense songs and compare Canvas 2D with the existing HTML renderer during playback and drag. Keep the keyboard-operable HTML view and preserve the source note and track call for edits.
