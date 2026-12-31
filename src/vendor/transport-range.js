/* Shared Music and Songwalker transport range controls. */
(function (root) {
  "use strict";

  function wheelSteps(event) {
    if (!event.cancelable || event.ctrlKey || event.metaKey || event.shiftKey ||
        !Number.isFinite(event.deltaY) || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return 0;
    var unit = event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : 100;
    return Math.max(-3, Math.min(3, -event.deltaY / unit));
  }

  function advance(value, steps, amount, min, max) {
    return Math.max(min, Math.min(max, value + steps * amount));
  }

  function bind(input, options) {
    var timer;
    var remainder;
    var shown;

    function cancel() {
      clearTimeout(timer);
      timer = undefined;
      shown = undefined;
    }

    // Native pointer and keyboard input take over from any scheduled wheel seek.
    input.addEventListener("pointerdown", cancel);
    input.addEventListener("keydown", cancel);
    input.addEventListener("change", cancel);
    input.addEventListener("wheel", function (event) {
      if (input.disabled) return;
      var steps = wheelSteps(event);
      var current = input.valueAsNumber;
      var amount = typeof options.amount === "function" ? options.amount() : options.amount;
      if (!steps || !Number.isFinite(current) || !Number.isFinite(amount) || amount <= 0) return;
      event.preventDefault();

      var min = input.min === "" ? 0 : Number(input.min);
      var max = input.max === "" ? 100 : Number(input.max);
      // Keep the fraction that doesn't reach the range's native step yet.
      remainder = advance(shown === current ? remainder : current, steps, amount, min, max);
      input.valueAsNumber = remainder;
      shown = input.valueAsNumber;
      if (shown === current) return;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (options.delay) {
        clearTimeout(timer);
        timer = setTimeout(function () {
          timer = undefined;
          if (!input.disabled && input.isConnected) input.dispatchEvent(new Event("change", { bubbles: true }));
        }, options.delay);
      } else {
        input.dispatchEvent(new Event("change", { bubbles: true }));
        // Keep scroll fractions across our own change event.
        shown = input.valueAsNumber;
      }
    }, { passive: false });

    return { cancel: cancel, get pending() { return timer !== undefined; } };
  }

  root.ClevertreeTransportRange = Object.freeze({
    wheelSteps: wheelSteps, advance: advance, bind: bind,
    VOLUME_STEP_RATIO: 0.03, SEEK_SECONDS: 5, SEEK_DELAY_MS: 400
  });
})(globalThis);
