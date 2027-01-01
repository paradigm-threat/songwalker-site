# Sampler workspace

Use the existing Instruments tab and Samples section. Open the same editor from the Rack, the Piano dock’s **Edit mapping** action, and Code for an embedded sampler. Keep a single draft until Apply or Cancel.

```text
Back to rack    Sampler ▾    Import as instrument
Drop key [52] E3    Map to key
C3            E3             C4              C5
┌────────┐   ┌──────────┐   ┌──────────────────┐
│ Keys   │   │ Air      │   │ Bright           │
└────────┘   └──────────┘   └──────────────────┘
Sampler name                           Apply    Cancel
Zone ▾   Fill gap   Replace   Remove zone   Play original   Play mapped
Waveform
First note  Last note  Root note  Recorded offset  Fixed pitch
Analyze pitch
▸ Velocity and loop   ▸ Phrase settings
```

On phones, keep the key map above the selected zone. The key ruler scrolls within the map. Keep the rest of the page within the viewport. A bar can be dragged by its body or trimmed at its edges. Brightness, title, accessible range and corner handles identify selection together. A marker shows the recorded root when it falls inside the playing range.

- Select a drop key or drop a recording on the ruler to map it to one note. Fill gap or edit the endpoints to widen it.
- The scoped Replace action changes one zone. The separate shared replacement displays the names of the affected zones. Removing a zone keeps its recording by default. The opt-in in Settings → Editor lets Apply remove unused imported WAV files with their zones. The draft describes the result beside Apply. Undo restores the zones and their recordings.
- An occupied range reports its overlap beside Apply. A kit hit shows its name and one key. Velocity intervals distinguish layers that share pitches.
- Put classic loop controls and retained Phrase playback controls in disclosures. Keep pitch analysis and audition available in the main zone editor.
- Keep the Player and Editor tabs in the same workspace. Full window changes the website presentation and retains the active tab. The site button remains visible at phone widths.
- In Effects, present Song effects, Master loudness and Track effects as small groups. Put the master compressor controls under Advanced master controls.
