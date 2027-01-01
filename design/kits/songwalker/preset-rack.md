# Preset rack

A preset entry owns the complete device configuration. One entry can represent an oscillator, a sample set, or a nested graph. The compact rack stays alongside the focused preset editor on wide screens. At narrow widths the preset selector can sit above the full editor.

## Panel hierarchy

| Configuration | UI |
| --- | --- |
| Preset | Name, audition status, key controls, and a graph editor |
| Layer | Child devices in the mix order, with a level for each child |
| Split | Child devices in MIDI order, with the inclusive range on each child |
| Chain | Source first, followed by effects in signal order |
| Device | A disclosure named for the device, followed by its control groups |
| Parameter | A labeled control with its value, unit, bounds, default, and automation capability |

Key controls reference node IDs and parameter IDs, so the same control can appear at the top and inside a node without storing a second value. Use the same device panel for a top-level instrument and a nested layer.

## Device panels

| Type | Shared controls and specialized view |
| --- | --- |
| Oscillator | Waveform, gain, tuning, envelope, filter, and modulation. Add partial levels for additive synthesis. |
| Sampler | Key and velocity ranges, sample selection, root note, tuning, and loop positions. Reuse the piano range view and sample waveform. |
| Drum kit | Reuse the sampler panel, with stable hit names and a playable key for each hit. |
| Voice and choir | Voice style, envelope, formant and breath controls, overlap, release, and sample zones where applicable. |
| Chip | Source file, subsong or sample, available voice controls, and boundary behavior. |
| Effects | Reuse numeric, switch, and enum controls. Use effect-specific labels and units for delay, reverb, compressor, chorus, EQ, and filter. Show when a host cannot render or edit a configured device. |
| Composite | Reuse the graph node layout recursively for layers, splits, and chains. |

## Common components

- Share preset selection, disclosures, unit-aware inputs, meters, piano and MIDI audition, envelopes, and automation indicators across device types.
- Give Add, Remove, and Move explicit labels. Use buttons or a menu for each operation so the flow works without dragging. Keep focus on the edited device, or move it to the nearest remaining device after removal.
- Use the [semantic tokens](tokens.json) for focus, selection, and contrast. Pair the selection color with the visible Audition label.
- Show asset preparation and save status beside the graph. Announce errors and preserve the current draft and active audition when validation fails.
- Use one graph projection for mouse, keyboard, touch, and remote navigation. Adapt the layout to the platform. Preserve control names, edit semantics, and saved values.

## Fixture

Use Plucked Hybrid to compare the oscillator and sampler at the top level and inside a layer. Use a nested split wrapped in an effects chain to verify signal order, Undo, and stable parameter targets. Include loaded, missing sample, invalid move, and compact viewport states in the editor verification.

## Reference layouts

On desktop, keep the preset list beside the graph. At phone widths, stack the list and editor, and leave the selected device visible when entering a value or expanding a node. TV renders the same hierarchy in a single focus order. Use explicit Up, Down, Add, and Remove controls for all input methods.

```text
Wide
┌─ Presets ────────┬─ Plucked Hybrid ──────────────────────────────┐
│ Warm Pad         │ Key controls    Sample level    Attack      │
│ Plucked Hybrid   │ ▾ Layer                                     │
│ Retro Saw Blade  │   ▸ Oscillator   ▸ Sampled attack             │
│                  │ Preview preset draft   Apply preset changes  │
└──────────────────┴──────────────────────────────────────────────┘

Narrow
┌─ Presets ───────────────────┐
│ Plucked Hybrid     Audition │
├─ Plucked Hybrid ────────────┤
│ Key controls                │
│ ▾ Layer                     │
│   ▸ Oscillator              │
│   ▸ Sampled attack          │
│ Preview    Apply            │
└─────────────────────────────┘
```

The graph controls belong to the preset. Instrument Solo, track effects, and playback transport belong to the song. The existing source-based Voice, Chip, and kit panels cover features specific to those types. Use those panels as the reference when integrating their device layouts into a preset graph.

## Control contract and fixtures

The shared Rust projection returns each device with an ID, a type, a label, children in processing order, and typed fields with current values. An optional `rack.version = 1` section in the preset JSON names its key controls as `{ nodeId, parameter }` pairs. Authors can leave it out to use the generated device controls. A layer mix parameter uses the child device ID so reordering cannot move the value or its key control to another device.

- **Plucked Hybrid** exercises key-control synchronization, mix order, sample range controls, and embedded samples. Its descriptor is generated in [the audition bank](../../../scripts/homepage-choir.mjs).
- **Retro Saw Blade** exercises oscillator controls, modulation values, and a preset with explicit key controls.
- **Preset graph regression** wraps Plucked Hybrid in a Delay/Reverb chain, reorders the processors, previews the draft, and reopens the exported archive. Run it with `SONGWALKER_PRESET_GRAPH_ONLY=1` in the [browser test suite](../../../tests/stream-smoke.mjs).

## Host status

The shared validator and the web graph editor support nested oscillator/sampler devices and serial delay/reverb within a voice. The full browser editor can learn MIDI for nested oscillator gain and configured low-pass cutoff. Select a MIDI input, choose Learn MIDI beside the parameter, move a control, and apply the preset changes. The saved assignment targets the device ID, so it follows the device when reordered. While auditioning, the controller updates held voices and applies to new notes in that preset. Stop or leave the preset to clear the live values.

The web and desktop Music editors load the same source and preset rack bundle on demand. Web Music uses Web MIDI when the browser exposes it. Desktop Music uses the native MIDI input bridge, including on macOS WebKit. Opening and closing the panel preserves Music playback and releases the editor’s held notes and MIDI connection.

The webOS Music app opens the hosted editor in a focused dialog. The TV frame uses the Songwalker remote navigation and returns Back to Music. It can open the selected HTTPS Songwalker project or choose a file where the TV browser supports file picking. Real LG hardware verification remains pending.

Native controls in Android and Apple mobile hosts remain open, along with recorded nested automation and shared stereo processing for a polyphonic preset. The retired VSTI standalone studio is not a host to install. The Voice, Chip, and kit editors remain available alongside the graph editor.
