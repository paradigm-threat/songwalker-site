# Songwalker UI kit

A Songwalker track is a function. The song determines when functions run, through calls, callbacks, loops, conditions, and asynchronous waits. Arrange, Tracker, and Piano Roll project that program. The Tracker uses familiar tracker layout and key bindings while preserving the song's source and control flow.

Use the [track editor board](boards/track-editor.svg) and the [workspace states](workspace-states.md) as editable references. Align design variants with the semantic tokens in [tokens.json](tokens.json) and the implementation in [workspace.css](../../../src/workspace.css).

| Area | Layout and behavior |
| --- | --- |
| Workspace | Editor, Song Library, Saved Songs, Instruments and Effects, and Settings. Workspace tabs sit above the shared transport, which stays visible across tabs. Position and listening volume sit together. |
| Arrange | The song timeline shows when each track function is called. Expand a parent to see its child calls. Selecting a call focuses the view. Copy call copies its source. Make Unique duplicates and retargets the selected call path. |
| Tracker | Vertical beats and one column per instrument and callback pairing. Overlapping calls use adjacent numbered columns. A cell shows a note or compact chord with length when it differs from the next onset. Open cell details for the call’s starting beat, pitch, length, velocity, and source. Opening from Arrange retains the song position and highlights the relevant column. |
| Piano Roll and Event List | Piano Roll shows pitch and duration. Event List gives explicit beat, length and velocity values, including off-grid notes. Both use the same compiled song and source edit history. |
| Instruments and Effects | A dedicated tab shows the resolved instrument, its uses, sampler controls, and song-wide effects. Editing updates the shared instrument. Duplication is explicit. |
| Code | Resizable beside the visual panel on wide layouts. Narrow screens show the visual panel with a Code switch. Selecting a loop-produced note opens its shared source. |
| Record | Record sits next to Play and Stop. Capture hardware MIDI or mapped computer keys at the song position. Keep notes provisional during capture and merge them as one undoable edit on Stop. Show when an edit would affect shared calls. |

Use named, song-level instrument declarations in examples. Each playable track assigns its instrument at the start. Arrange shows call timing and Tracker shows the resolved instruments and their callbacks. If `verse()` and `fill()` share `pad`, their headers read `pad / verse()` and `pad / fill()`. When two calls to `verse()` overlap, their headers read `pad / verse() · 1` and `pad / verse() · 2`. Keep the beat labels visible when keyboard focus moves into columns off screen.

Use the same semantic HTML states for mouse, keyboard, touch, zoom, forced colors, and remote navigation. HTML is a complete editing mode. The current kit uses DOM views; an accelerated renderer must preserve the same positions, focus, commands, source edits, and playback.

The app’s Settings tab lists the implemented key bindings for the ModPlug/OpenMPT and Impulse Tracker profiles. Document browser adaptations and avoid promising module-format effect commands or keyboard behavior unsupported by the editor.
