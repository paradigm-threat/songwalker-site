# Songwalker on macOS

The browser editor is the reference for Songwalker’s workspace. Desktop Mac installs use the combined SongWalker studio in `clevertree/clevertree-components` `apps/music-tauri`, with Player and Studio in one window.

The separate macOS Tauri preview (`desktop/`, Songwalker Preview, `net.songwalker.desktop.preview`) and the egui alternate studio are retired. They are not SongWalker editions to install. The notes below are historical host differences from those retired pilots. The VST3/CLAP plugin remains a DAW plugin; see [vsti.html](../../../vsti.html).

## Window and editor layout

```text
macOS menu bar   Songwalker   File   Edit   View   Window   Help

╭───────────────────────────────────────────────────────────────────╮
│ ● ● ●            Editor  Instruments  Songs  Audio QA  …  Help     │
├───────────────────────────────────────────────────────────────────┤
│ Shared transport, position and volume                             │
│                                                                   │
│ Shared notation or rack               │ Code when shown           │
│                                                                   │
│ Shared visualizer and audition piano                              │
╰───────────────────────────────────────────────────────────────────╯
```

Use the same macOS window treatment as Clevertree Music. Keep the native close, minimize, and zoom buttons on the left. Align the shared tabs to their right on wide windows and give the tabs a full row beneath the title bar when they would crowd the window controls. Keep the tab order, selection, and focus when the row moves. The native title bar owns window dragging, with the controls and tabs left clickable. The browser keeps its site header and **Full window** action. macOS uses the operating system’s full-screen command. [Apple window guidance](https://developer.apple.com/design/human-interface-guidelines/windows.md)

Reuse the [editor tokens](tokens.json), [transport icons](../../../public/editor-icons.svg), [workspace states](workspace-states.md), and [preset rack](preset-rack.md). A narrow Mac window follows the same one-pane layout as a narrow browser window and preserves the song, selection, zoom, and draft. In embedded Music, the Music window owns the title bar and menus, and Songwalker renders the shared editor content.

## Browser and Mac differences

| Surface | Browser | Retired macOS Tauri preview | Verify on Mac |
| --- | --- | --- | --- |
| Window and workspace tabs | Site header and shared tabs | Native window controls and shared tabs | Resize across the shared layout breakpoint. Confirm the controls stay clear of the tabs and the active tab remains visible and focused. |
| Menus and shortcuts | Commands and Settings tabs, with browser shortcuts | Native Songwalker, File, Edit, View, Window, and Help menus. Open uses Command+O, Save uses Command+S, and Settings uses Command+Comma. | Menus and in-editor controls dispatch the same commands. Undo applies once to the focused editor. Settings opens the existing Settings tab. |
| Song files and archives | Browser file picker, downloads, and saved songs | Native open and save panels for `.sw` and `.swa`. The same editor shows file status and unsaved changes. | Cancel a picker and check that focus and draft return. Save an edited archive and reopen it in the browser with the same source, assets, and preset settings. |
| MIDI and nested MIDI Learn | Web MIDI when the browser and its permissions allow it | Shared MIDI selector and Learn controls backed by CoreMIDI. Settings lists inputs, and transport indicates the connected input. | Connect the SINCO SMK25, map a knob to a nested preset parameter, and unplug and reconnect. The connection state updates and held notes release. |
| Playback output and monitoring | Web Audio output, with device selection where supported | The same audio output selector, powered by the native output list and CoreAudio. The shared visualizer and piano remain in the editor. | Choose an output and keep playing while editing. Compare input latency with egui and monitor for dropouts. If an output disappears, show the actual output in use or that audio stopped. |
| Preset rack and song editing | Shared editor views, graph controls, and undo history | The same controls, panels, and document state | Compare a dense project in both hosts. Confirm the same note positions, preset parameter targets, and edits from both keyboard and pointer. |

Native menus should use the system ordering and familiar action names. Keep keyboard shortcuts discoverable in the menu and the shared Commands tab. When the browser withholds MIDI access or lacks output selection, use the visible browser status and keep the on-screen piano available. [Apple menu bar guidance](https://developer.apple.com/design/human-interface-guidelines/the-menu-bar.md)

## Retired egui alternate interface

The egui studio is retired and is not a Mac SongWalker edition. Historical notes: the egui layout could use fewer visible buttons and more menus or disclosures. The combined Tauri studio is the current desktop host.

| Control group | Required in both Mac renderers | Compare with the same fixture |
| --- | --- | --- |
| Editor and transport | Code, Arrange, Tracker, Piano Roll, Event List, undo and redo, playback, seek, looping, and MIDI recording | Edit a note and audition a track call. Compare playback position, source changes, and undo results. |
| Instruments and devices | Preset graph, instruments and effects, sample mapping, audition piano, nested MIDI Learn, input and output selection, and listening gain | Map an SMK25 knob to a nested control. Compare held-note response, preset settings, and device reconnect. |
| Visualizers and audio QA | Peak history, spectrum, display mode, collapse and resize, peak reset, scroll through silence, and the same audio QA results | Feed both views from the same native metering stream. Compare level readings, peak reset, and continuity through silence. |
| Song files and workspace | Open and save, .sw and .swa, songs and presets, settings, keyboard commands, and accessible status | Save an archive in each renderer and reopen it in the other. Check source, samples, mappings, and saved parameter values. |

Track a missing command, visualizer, setting, or editing behavior as a parity issue against the browser and the combined desktop studio. Do not treat the retired egui studio as a current Mac renderer.

## Keyboard and VoiceOver checks

- Tab enters the workspace tab strip at the active tab and exits to its associated content. Left and Right move between tabs. Enter or Space activates a focused tab when selection is manual. The selected state remains available to VoiceOver. [ARIA tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)
- Keep a visible focus indicator at all window widths. Check that menu actions and closing a native file panel return focus to the last relevant control. Confirm the editor shortcuts respect the current Code, Tracker, or text field focus.
- MIDI connection, output changes, save success, and errors use a readable status and an announcement on state changes. Keep meter and MIDI event updates silent for VoiceOver. Keyboard access to note editing, rack reordering, and the resizable panes stays available in both hosts.

## How to track a difference

When changing a shared workspace component, update its existing kit page and check it in the browser and the combined desktop studio. Do not package or document the retired Tauri preview or egui studio as a Mac install.
