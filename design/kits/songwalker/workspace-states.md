# Songwalker workspace states

## Desktop editor

```text
Editor │ Song Library │ Saved Songs │ Instruments and Effects │ Settings
Play Pause Stop Record   Position ━━━●━━   Volume ━━●━
Song  [Arrange / Tracker / Piano Roll / Event List]  ↔  Code
Row / Beat      Workshop Kit        roundedBass        glassLead
00 / 1          C-2 + F#2           D-2(0.8)           ···
02 / 1.5        ···                 ···                F-4(0.64)
```

Tracker columns identify instruments, so two track functions using the same sound appear together. Compact chord cells expose individual notes on demand. Lengths in parentheses are in beats. Leave a length implicit only when the note ends at the next onset of that instrument. The playback row, Code cursor, and selection remain distinct.

Entering notes replaces the entire cell. Overlapping key presses make one chord and advance the step after release. Live recording still overdubs. A new instrument part starts at the beginning of the song and waits for its first note. When editing a shared function, changes appear at every call until the author chooses Make Unique.

## Narrow editor and TV

```text
[Editor] [Song Library] [Saved Songs] [Instruments →]
Play  Pause  Stop  Record       Position     Volume
Song · Tracker                 [Show Code]
(track headers and rows scroll inside the view)
```

The visual pane opens first. The tab row scrolls when it overflows and reveals a newly focused tab. Editor controls and transport remain reachable by directional navigation. A phone or TV can use the HTML grid even without hardware MIDI.

## Recording and shared edits

| State | Transport and note view |
| --- | --- |
| Idle | Record is available. Settings offers input selection and count-in. |
| Counting in | Show the count and offer cancel. |
| Recording | Show the target track and provisional notes. |
| Stopped | Commit valid notes together. Undo removes the recording without undoing the rest of the song. |
| Shared or unresolved destination | Retain pending notes. Offer an explicit shared rewrite, another selected destination, or discard. |

## Source and function identity

Show the same function at each of its call positions. Copy call and Make Unique have different effects. Copy call lets the user place another invocation in Code. Make Unique forks the selected call path. Selecting a note repeated by a source loop goes to the shared source. Changing views or using audition and loop does not rewrite the song.
