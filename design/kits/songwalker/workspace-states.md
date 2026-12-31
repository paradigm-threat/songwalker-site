# Songwalker workspace states

See the [desktop and mobile boards](boards/track-editor.svg) for the layout.

## Simple

The Editor shows one Play/Pause/Resume button, Stop, and Record. Position and listening volume stay together. The Playback menu contains Play from here and playback-dependent actions. Player contains Examples, My Songs, the queue, and file tools. Instruments has its own workspace.

Wide screens show the visual editor and Code with a draggable, keyboard-adjustable divider. Phones open the visual editor by default. Show Code swaps panes and Show visual editor returns. The editor keeps the selection, scroll positions, and draft during the swap.

Tracker scrolls continuously. The sticky Beat column shows `9`, `9¼`, `9½`, `9¾`, and `10`. Unusual off-grid positions show a decimal. Cell labels expose the precise beat. Use `D2` and `F#2` for note names and keep named drum hits. The playback row, Code cursor, and selection remain distinct.

## Selection

Select a note or track call, then open Selection. Show only the available actions for that selection. Tracker cell details identifies the instrument and call, and allows choosing one note from a chord. A track call offers audition, play, loop, and Make Unique. Exact note edits use numeric fields. Escape closes Selection and returns focus to the disclosure. On phones, the panel uses the full editor width below the grid.

Tracker columns identify the instrument and callback. Overlapping calls to the same function use separate columns. Entering notes replaces the cell and overlapping key presses enter a chord. Live recording overdubs instead. Changes to a shared function appear in its calls. Make Unique explicitly duplicates the selected call path.

## Advanced

Advanced is off on a new device. Its switch remembers the last choice locally. It reveals track selection and creation, Redo, Tracker step entry and resolution, and Code folding. The current score, playhead, cursor, undo history, and draft stay in place when it changes. Beat jumps, the visible range, and Follow playback always remain below the Tracker grid.

## Recording and feedback

| State | What the editor shows |
| --- | --- |
| Idle | Record is available. Settings offers input selection and count-in. |
| Counting in | Show the count and a cancel action. |
| Recording | Show Finish recording, the target track, and provisional notes. |
| Stopped | Commit valid notes together. One Undo removes the take. |
| Shared or unresolved destination | Offer to apply to the shared function, choose another destination, or discard. |
| Manual browsing during playback | Show Return to playhead beneath Tracker. The audio continues. |
| Load in progress or invalid source | Keep playback status and source feedback available when switching tabs. |
| Unsaved archive | Keep the archive change status visible until the current revision is saved. |

## Keyboard, touch, and remote

Keep a visible focus indicator and meaningful control names. Keyboard navigation reaches each workspace tab, slider, and disclosure. Escape restores focus after closing Selection. On touch screens, use full-width panels and give transport and disclosure controls room to tap. The visual editor remains usable in HTML with a TV remote or when a hardware MIDI device is unavailable.

## Selected instrument

The instrument picker drives both the inspector and MIDI preview. The inspector groups native controls by template, and labels editable shared sounds with the number of tracks using them. Pending changes audition immediately. Apply commits one source edit, Cancel discards the draft, and Duplicate for this track is a separate action available from a focused track. Computed values go to Code and pinned sample mappings go through Sample tools. At narrow widths, controls reflow vertically and the selected instrument remains reachable beside the preview list. See the [instrument editor contract](../../../docs/instrument-hooks.md).

## Visualizer

Visualizer is a dedicated editor view. Playback and Commands can also open a compact, collapsible strip that stays visible while editing. Both show the audible output and share a pause state. The strip uses spectrum bars and a short source label. The dedicated view has labeled SPC voice meters when the decoder supplies them. Reduce Motion starts the visualizer paused, and switching to a different editor view preserves the compact strip.

## Player and Editor

Player is a top-level tab beside Editor. Wide layouts put the song browser beside the upcoming queue. On phones the current song and its Edit action come first, then the browser and queue. Search filters both Examples and My Songs without changing playback. Play starts the selected result and queues the results below it in the current list. Add to queue leaves the current song in place. Tabs share one transport, listening volume, output device, and playhead.

Songwalker and SNESology set `data-default-workspace="editor"` on the Studio root. An embed without it starts in Player. The most recently selected workspace and notation view are restored on returning visits. Editing a song or switching tabs leaves the browser filter and in-session queue intact.

When a song ends, the next item starts if the current revision can be reopened. My Songs lists per-song autosaves, including embedded assets from archives. With unsaved edits, show Save and continue, Discard and continue, and Stay here. Focus starts on Stay here and Escape leaves the next item pending. A failed save keeps the song and its edits open. Pause, Stop, and the end of a track audition leave the queue in place.

## Piano Roll and keyboard

A fresh workspace starts in Piano Roll. A returning workspace restores its saved notation view. In the piano dock, a dot marks notes under the playback cursor and a bar marks held MIDI input. A key can receive both sources, and clearing one source keeps the other active.

## Playback output

Output sits immediately after Record in the transport, across workspace tabs. Record and Output wrap together on narrow screens. Switching devices uses the shared playback and audition output, and the status bar reports routing results. Listening processing remains in Settings.
