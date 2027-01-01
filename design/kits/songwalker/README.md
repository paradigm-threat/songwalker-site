# SongWalker Studio UI kit

A Songwalker track is a function. The song determines when functions run, through calls, callbacks, loops, conditions, and asynchronous waits. Arrange, Tracker, and Piano Roll project that program. The Tracker uses familiar tracker layout and key bindings while preserving the song's source and control flow.

Use the [track editor board](boards/track-editor.svg) and the [workspace states](workspace-states.md) as editable references. Reuse the [transport icons](../../../public/editor-icons.svg). Align design variants with the semantic tokens in [tokens.json](tokens.json) and the implementation in [workspace.css](../../../src/workspace.css).

| Area | Layout and behavior |
| --- | --- |
| Workspace | Player and Editor share one workspace and audio session. Player contains Queue, Library, and an Edit button in Now Playing. Editor contains Piano Roll, Arrange, Tracker, and Event List. Instruments, Audio QA, Settings, Commands, Chat, and Help use the same tabs. The Visualizer dock is available in Player and Editor. |
| Arrange | The song timeline shows when each track function is called. Expand a parent to see its child calls. Selecting a call focuses the view. Copy call copies its source. Make Unique duplicates and retargets the selected call path. |
| Tracker | Vertical beats and one column per instrument and callback pairing. Overlapping calls use adjacent numbered columns. A cell shows a note or compact chord with length when it differs from the next onset. Open cell details for the call’s starting beat, pitch, length, velocity, and source. Opening from Arrange retains the song position and highlights the relevant column. |
| Piano Roll and Event List | Piano Roll shows pitch and duration. Event List gives explicit beat, length and velocity values, including off-grid notes. Both use the same compiled song and source edit history. |
| Instruments and Effects | The Instruments view shows the selected sound, where it is used, and a template editor. Preview draft edits over MIDI, then Apply to update the shared instrument or duplicate it for the focused track. The [sampler workspace](boards/sampler-workspace.md) keeps the key map, recording, and zone draft together inside Instruments. Effects has Song, Master, and Track controls. |
| Code | Resizable beside the visual panel on wide layouts. Narrow screens show the visual panel with a Code switch. Selecting a loop-produced note opens its shared source. |
| Record | Record sits next to Play and Stop. Capture hardware MIDI or mapped computer keys at the song position. Keep notes provisional during capture and merge them as one undoable edit on Stop. Show when an edit would affect shared calls. |

Use named, song-level instrument declarations in examples. Each playable track assigns its instrument at the start. Arrange shows call timing and Tracker shows the resolved instruments and their callbacks. If `verse()` and `fill()` share `pad`, their headers read `pad / verse()` and `pad / fill()`. When two calls to `verse()` overlap, their headers read `pad / verse() · 1` and `pad / verse() · 2`. Keep the beat labels visible when keyboard focus moves into columns off screen.

Tracker scrolls through one continuous beat range. Keep the instrument headers and beat labels in view. Place the range label, eight-beat jumps, and Follow playback below the scrollable grid. Show step-entry controls there when Advanced is on. The editor keeps the edit cursor and selection at their song positions when rows scroll away. Manual scrolling during playback pauses following. **Return to playhead** resumes it while the song continues at its current position.

### Inline configuration

Fold long oscillator, kit alias, library, and preset configurations when a song opens. Keep the full-source disclosure and the visual Edit action separate. A one-line call keeps its source visible and still has Edit. Name the controls by target, such as **Source for roundedBass oscillator** and **Edit roundedBass oscillator**. Tab reaches the controls. Enter and Space activate them, and **Ctrl+Shift+Enter** or **Command+Shift+Enter** opens the configuration at the Code caret.

Open oscillator and kit settings in Sounds. Open pinned libraries and preset choices in Studio’s Song files pane. The wide layout retains the same Code editor beside the form and keeps the triggering line visible. The narrow layout gives the form the pane. Apply validates the draft and writes one undoable source edit. Cancel or Escape returns to that Code line. Resizing preserves the draft and the selected declaration.

The oscillator form identifies fields that need to be edited as source. Kits show current aliases and available voices by stable ID and trigger. Require confirmation when a replacement changes a mapping. Library changes use the verified pin and mirror workflow. In an archive, allow renaming an ordinary alias while preserving its source index, mirrors, pin and assets. Reserve ProjectSamples for the sample importer.

Use the same semantic HTML states for mouse, keyboard, touch, zoom, forced colors, and remote navigation. HTML is a complete editing mode. The current kit uses DOM views; an accelerated renderer must preserve the same positions, focus, commands, source edits, and playback.

A named percussion kit starts as one Tracker column per callback placement group. Its header expands or collapses the voices. Keep the beat cursor in place. The collapsed column lists hit names and edits the group. An expanded voice edits only its hit at the focused beat.

The app’s Settings tab lists the implemented key bindings for the ModPlug/OpenMPT and Impulse Tracker profiles. Document browser adaptations and avoid promising module-format effect commands or keyboard behavior unsupported by the editor.
