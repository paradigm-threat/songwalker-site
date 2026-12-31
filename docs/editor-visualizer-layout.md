# Songwalker monitor dock

Workspace tabs sit in the top bar above transport. The [Instruments rack](instrument-rack.md) sits next to **Editor** and contains audition, presets, samples, and effects. The Editor view selector contains Piano Roll, Arrange, Tracker, and Event List. The gear in Code keeps instrument editing beside the source on wide screens and opens the form across the Editor on narrow screens. The Help tab groups getting started, keyboard and Tracker shortcuts, and resource links into expandable sections. The monitor dock sits above the audition keyboard. **Visualizer** and **Piano** open by default and can collapse independently. Each browser remembers those choices. On short windows the dock can scroll and transport can scroll with the workspace, so both docks remain reachable with room left for the editor.

- Wide layouts start with **Peak history** on the left and **Spectrum** on the right. Use the display icon in the **Visualizer** header to give either chart the full width.
- Drag the divider between the charts to adjust their widths. Drag the handle in the Visualizer header up or down to set chart height. The Piano header has its own height handle. Focus a divider and use the arrow keys, or use the sliders under **Settings → Visualizer size** and **Piano keyboard**. Enter on a divider restores its default. Sizes are saved in the current browser.
- Below 46 rem, the dock shows one full-width chart at a time. Tap the labeled tabs, use the Left and Right arrow keys on the tab bar, or swipe or drag horizontally across a chart. Vertical swipes still scroll the dock. Returning to a wide layout restores the desktop display choice.
- Peak history draws one 50 ms stereo true-peak measurement across two CSS pixels. Widening the window reveals older measurements on the left at the same time scale. The right edge is the newest reading. The worklet measures every sample in both channels before and after limiting. The brighter fill is the output. The lighter extension shows the portion removed by the limiter. The labeled dashed line marks the listening limiter's −2 dBTP ceiling. Peaks at or above 0 dBTP use a distinct color and a text warning. The graph holds when playback and audition tails go quiet, then resumes at the next column. Enable **Scroll through silence** in the header to keep the history moving while the dock is visible.
- The spectrum draws a log-frequency trace from native browser FFT bins. It uses fewer groups at narrow widths and more at wide widths, up to the resolution of the FFT. Both plots size their drawing buffers for the viewport and display density. Their captions sit inside the upper edge of each plot.
- Reduced-motion preferences hold the history during silence. Playback still drives the meters. **Reset peaks** starts a new comparison without interrupting audio. The footer shows input, output, held maximum, ceiling and clipping state without automatic announcements. During boosted playback, the footer also shows playback compressor gain reduction.
- Beat position, duration, tempo, MIDI audition and recording status stay in the footer. Playback position and volume remain in the transport.

Use the [song mastering tools](audio-monitoring.md) to check integrated loudness and true-peak headroom for export.

## Design references

- [Youlean's rolling loudness history and separate peak readout](https://cdn.youlean.co/wp-content/uploads/2021/02/Youlean-Loudness-Meter-2-MANUAL.pdf)
- [iZotope Insight's independent metering modules](https://izotope.com/products/insight)
- [Ableton's configurable spectrum, log frequency axis and display resolution](https://www.ableton.com/en/live-manual/11/live-audio-effect-reference/)
