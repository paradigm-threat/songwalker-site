# Songwalker workspace states

## Desktop editor

```text
Play Pause Stop Record   Position ━━━●━━   Volume ━━●━
Editor │ Song Library │ Saved Songs │ Instruments and Effects │ Settings
Song  [Arrange / Tracker / Piano Roll / Event List]  ↔  Code
                Bass                             Lead
Row / Beat      Note Inst  Vel Gate               Note Inst  Vel Gate
00 / 1          C-3  bass   90 0.5                ···  ···   ··· ···
01 / 1.25       ···  ···   ··· ···                G-4  lead   96 0.5
```

Mark the selected track independently from the playback row, focused field, and rectangle of selected fields. Keep headers pinned in the Tracker scroll region. Use an exact beat label for a note between grid rows. Allow keyboard editing without moving playback.

## Narrow editor and TV

```text
Play  Pause  Stop  Record       Position     Volume
[Editor] [Song Library] [Saved Songs] [Instruments →]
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
