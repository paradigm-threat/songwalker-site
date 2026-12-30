/* Shared spectrum bars for the Music and Songwalker web surfaces.
 * Hosts supply normalized bands. Native hosts consume the same frame with native views. */
(function (global) {
  "use strict";

  function drawBars(canvas, bands, color, mirrored = false) {
    const context = canvas.getContext("2d");
    if (!context) return;
    const { width, height } = canvas;
    context.clearRect(0, 0, width, height);
    const count = Math.max(12, Math.min(48, bands?.length || 12));
    const spacing = width / count;
    context.fillStyle = color;
    for (let i = 0; i < count; ++i) {
      let peak = 0;
      if (bands?.length) {
        const start = Math.floor(i * bands.length / count);
        const end = Math.max(start + 1, Math.floor((i + 1) * bands.length / count));
        for (let j = start; j < end; ++j) peak = Math.max(peak, bands[j] || 0);
      }
      const size = Math.max(2, Math.min(1, peak) * height);
      context.fillRect(i * spacing, (height - size) * (mirrored ? 0.5 : 1), Math.max(1, spacing - 2), size);
    }
  }

  function frameIsFresh(frame, now = Date.now()) {
    return frame?.version === 1 && Number.isFinite(frame.updated_ms) &&
      frame.updated_ms <= now && now - frame.updated_ms < 500;
  }

  global.ClevertreeVisualizerSignal = Object.freeze({ drawBars, frameIsFresh });
})(globalThis);
