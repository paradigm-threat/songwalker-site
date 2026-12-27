# Songwalker UI kit

The editable [track editor board](boards/track-editor.svg) shows the desktop arrangement and a narrow instrument inspector. Import it as an SVG into Figma and use its named groups for the screen and state frames. The board is a design reference. The editor's shared components and CSS implement the interactions.

| Area | Layout | Behavior |
| --- | --- | --- |
| Arrange | Left-hand track labels and a shared horizontal beat axis | Expand an arrangement group to see its children. Repeated calls have separate clips. Selecting a clip updates the inspector. Open notes shows the selected leaf's events, and Go to track call reveals the call in Code. |
| Piano Roll and Tracker | Notes scoped to the selected track and placed clip | Preserve the pitch and timing fields and one-step Undo. A drag previews the source patch and commits on release. Make Unique clones the selected placement and its nested call chain where necessary. |
| Instrument | Contextual disclosure in the visual pane | Show the resolved source binding and where it is used. Parameter changes update the shared source. Duplicate for this track creates a separate binding on purpose. Preset graphs are read-only here. |
| Song Effects | Separate fieldset within the inspector | Chorus, Delay, Room, Compressor. Mix values are 0–1. Compression is optional and uses a threshold in dBFS. These controls apply to the whole song. |
| Code | The source pane on desktop and a separately selected view on narrow screens | Fold configuration with Monaco and reveal it on navigation. Saved text, copy, playback, and the Undo stack retain the original source. |

## Tokens and responsive layout

See [token references](tokens.json). These map to the editor's actual semantic CSS variables and widget rules in [workspace.css](../../../src/workspace.css). Use the same aliases in design boards and avoid a second hard-coded runtime theme.

Keep track and clip labels readable in narrow, zoomed, and high-contrast views. The timeline is a named region with its own horizontal scroll. The document should reflow around it. Use visible focus rings and preserve the target of focus when a group collapses or a control updates the source.

## State checklist

- Track groups include expanded and collapsed states. The child list is removed from the Tab sequence while collapsed.
- Clip controls expose their selected state, track, starting beat, and length. Test the Open notes and Go to track call actions with keyboard and touch.
- Sound settings distinguish no selection, a shared sound, an explicit copy, and a read-only preset graph. Announce source edit errors without moving focus.
- Preset graphs cover loading, success, and failed lookup. A failed lookup should leave the current source intact.
- Configuration folding must preserve selection, undo history, and exported text. Test a source jump into folded code.
