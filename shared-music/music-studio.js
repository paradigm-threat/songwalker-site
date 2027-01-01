(function (root) {
  "use strict";

  const prefix = "song.media = ";
  const storedPrefix = "songwalker.local-media.v1:";
  const codeFor = project => prefix + JSON.stringify(project, null, 2) + ";";
  function describe(track, video = false) {
    const source = track?.url;
    if (!source) return null;
    const vgm = root.ClevertreeMusicVgm;
    const chip = vgm?.isChipUrl(source) || vgm?.isArchiveUrl(source);
    const kind = video ? "video" : chip ? "chip" : "audio";
    return { source, kind };
  }

  function getTimeline(controller, element, state) {
    const durationMs = Math.round(Number(state?.durationMs || Number(element?.duration) * 1000));
    if (!(state?.seekable ?? Boolean(element?.seekable?.length)) ||
        !Number.isSafeInteger(durationMs) || durationMs <= 0) return null;
    return {
      durationMs,
      positionMs: Math.round(Number(state?.positionMs ?? Number(element?.currentTime) * 1000)),
      paused: element?.paused ?? !state?.playing,
      ended: Boolean(element?.ended),
      seeking: Boolean(element?.seeking),
      pause: () => controller.pause(),
      seek: ms => controller.seek(ms),
    };
  }

  function localKey(track, descriptor) {
    const id = track.id && track.id !== track.url ? (track.ref || track.id) : track.url;
    // Use the actual selected subsong or archive member as well as the library ID.
    const fragment = descriptor.kind === "chip" ? new URLSearchParams(descriptor.source.split("#")[1]).get("track") : null;
    return storedPrefix + (fragment === null ? id : JSON.stringify([id, fragment]));
  }

  const fullProject = (descriptor, durationMs) => ({
    version: 1, ...descriptor, durationMs, ranges: [[0, durationMs]], fadeOutMs: 0,
  });

  function readCode(text, expected, video) {
    const code = text.trim();
    if (!code.startsWith(prefix) || !code.endsWith(";")) return null;
    try {
      const value = JSON.parse(code.slice(prefix.length, -1));
      if (value.version !== 1 || value.source !== expected.source ||
          value.durationMs !== expected.durationMs || (value.kind != null && value.kind !== expected.kind) ||
          !Number.isSafeInteger(value.fadeOutMs) ||
          value.fadeOutMs < 0 || (video && value.fadeOutMs !== 0) ||
          !Array.isArray(value.ranges) || value.ranges.length === 0 || value.ranges.length > 1000) return null;
      let previous = -1;
      for (const range of value.ranges) {
        if (!Array.isArray(range) || range.length !== 2) return null;
        const [start, end] = range;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
            start <= previous || start >= end || end > expected.durationMs) return null;
        previous = end;
      }
      const length = value.ranges.reduce((total, [start, end]) => total + end - start, 0);
      if (value.fadeOutMs > length) return null;
      return { ...expected, ranges: value.ranges, fadeOutMs: value.fadeOutMs };
    } catch {
      return null;
    }
  }

  function retain(project, start, end, cut) {
    if (start < 0 || start >= end || end > project.durationMs) return null;
    const ranges = project.ranges.flatMap(([a, b]) => {
      if (!cut) return Math.max(a, start) < Math.min(b, end) ? [[Math.max(a, start), Math.min(b, end)]] : [];
      if (end <= a || start >= b) return [[a, b]];
      return [
        ...(a < start ? [[a, start]] : []),
        ...(end < b ? [[end, b]] : []),
      ];
    });
    const length = ranges.reduce((total, [a, b]) => total + b - a, 0);
    return length ? { ...project, ranges, fadeOutMs: Math.min(project.fadeOutMs, length) } : null;
  }

  function mount(player, panel) {
    if (!panel.querySelector("fieldset")) panel.innerHTML = `<details>
        <summary>Studio</summary>
        <pre data-studio-transition aria-label="Generated audio crossfade code" hidden></pre>
        <p data-studio-source-status>Play seekable audio or video to inspect the source.</p>
        <fieldset disabled>
          <legend>Media timeline</legend>
          <button type="button" data-studio-edit="start">Trim start at playhead</button>
          <button type="button" data-studio-edit="end">Trim end at playhead</button>
          <button type="button" data-studio-edit="mark">Set cut start</button>
          <button type="button" data-studio-edit="cut">Cut to playhead</button>
          <button type="button" data-studio-edit="fade">Toggle 5-second fade-out</button>
          <label for="songwalker-media-code">Playback code</label>
          <textarea id="songwalker-media-code" rows="6" spellcheck="false" aria-describedby="songwalker-studio-feedback"></textarea>
          <button type="button" data-studio="save">Save local version</button>
          <p id="songwalker-studio-feedback" role="status"></p>
        </fieldset>
        <label><input type="checkbox" data-studio="auto"> Autosave local edits</label>
        </details>
        <dialog aria-labelledby="songwalker-save-title">
          <form method="dialog">
            <h2 id="songwalker-save-title">Save local edits?</h2>
            <p role="status"></p>
            <button value="save">Save locally</button>
            <button value="discard">Discard changes</button>
            <button value="cancel" autofocus>Cancel</button>
          </form>
        </dialog>`;
    const fieldset = panel.querySelector("fieldset");
    const code = panel.querySelector("textarea");
    const status = panel.querySelector("p[role=status]");
    const sourceStatus = panel.querySelector("[data-studio-source-status]");
    const transitionCode = panel.querySelector("[data-studio-transition]");
    const auto = panel.querySelector('[data-studio="auto"]');
    const dialog = panel.querySelector("dialog");
    const save = dialog.querySelector('[value="save"]');
    const error = dialog.querySelector("p[role=status]");
    let media = null;
    let key = "";
    let original = null;
    let project = null;
    let baseline = "";
    let invalid = false;
    let videoSource = false;
    let clipGain = 1;
    let cutStart = null;
    let pending = null;
    let timer = null;

    try { auto.checked = localStorage.getItem(storedPrefix + "autosave") === "true"; } catch { /* optional setting */ }
    auto.onchange = () => {
      try { localStorage.setItem(storedPrefix + "autosave", String(auto.checked)); } catch { /* optional setting */ }
      queueSave();
    };
    function dirty() { return Boolean(project && (invalid || codeFor(project) !== baseline)); }
    function queueSave() {
      clearTimeout(timer);
      if (auto.checked && !invalid && dirty()) timer = setTimeout(store, 400);
    }
    function store() {
      if (!project || invalid) return false;
      try {
        localStorage.setItem(key, codeFor(project));
        baseline = codeFor(project);
        status.textContent = "Local version saved";
        return true;
      } catch {
        status.textContent = "Could not save the local version";
        return false;
      }
    }
    function setCode(value) {

      const candidate = readCode(value, original, videoSource);
      invalid = !candidate;
      code.setAttribute("aria-invalid", String(invalid));
      status.textContent = invalid ? "Check the source, duration, and retained ranges." : "Playlist advance off";
      if (candidate) project = candidate;
      queueSave();
    }
    code.oninput = () => setCode(code.value);
    panel.querySelector('[data-studio="save"]').onclick = store;
    for (const button of panel.querySelectorAll("button[data-studio-edit]")) {
      button.onclick = () => {
        if (!media || !project || !Number.isFinite(media.positionMs)) return;
        const time = Math.max(0, Math.min(media.positionMs, project.durationMs));
        const action = button.dataset.studioEdit;
        if (action === "fade") {
          if (videoSource) return;
          const length = project.ranges.reduce((total, [start, end]) => total + end - start, 0);
          code.value = codeFor({ ...project, fadeOutMs: project.fadeOutMs ? 0 : Math.min(5000, length) });
          setCode(code.value);
          return;
        }
        if (action === "mark") {
          cutStart = time;
          status.textContent = "Cut start marked";
          return;
        }
        const edited = action === "start" ? retain(project, time, project.durationMs, false)
          : action === "end" ? retain(project, 0, time, false)
          : cutStart === null ? null : retain(project, cutStart, time, true);
        if (!edited) {
          status.textContent = "Choose a valid range that leaves part of the item playable.";
          return;
        }
        code.value = codeFor(edited);
        cutStart = null;
        setCode(code.value);
      };
    }
    dialog.querySelector("form").addEventListener("submit", event => {
      if (event.submitter?.value === "save" && !store()) {
        event.preventDefault();
        error.textContent = "Could not save the local version.";
      }
    });
    dialog.addEventListener("close", () => {
      const action = pending;
      pending = null;
      if (dialog.returnValue === "discard" && project) {
        project = readCode(baseline, original, videoSource) || original;
        invalid = false;
        code.value = baseline;
        code.setAttribute("aria-invalid", "false");
        clearTimeout(timer);
      }
      if (action && (dialog.returnValue === "save" || dialog.returnValue === "discard")) action();
    });

    return {
      dirty,
      get gain() { return clipGain; },
      transition(outgoing, incoming, durationMs) {
        if (!outgoing?.url || !incoming?.url || durationMs <= 0) {
          this.clearTransition();
          return null;
        }
        const commands = { fadeOutMs: durationMs, fadeInMs: durationMs };
        const text = [
          "song.outgoing = " + JSON.stringify({ source: outgoing.url, fadeOutMs: commands.fadeOutMs }) + ";",
          "song.incoming = " + JSON.stringify({ source: incoming.url, fadeInMs: commands.fadeInMs }) + ";",
        ].join("\n");
        if (transitionCode.textContent !== text) transitionCode.textContent = text;
        transitionCode.hidden = false;
        return commands;
      },
      clearTransition() {
        if (!transitionCode.hidden) {
          transitionCode.hidden = true;
          transitionCode.textContent = "";
        }
      },
      guard(action) {
        if (!dirty()) return false;
        pending = action;
        if (!dialog.open) {
          dialog.returnValue = "";
          save.disabled = invalid;
          error.textContent = invalid ? "Fix the playback code or discard your changes." : "";
          dialog.showModal();
        }
        return true;
      },
      tick(track, timeline, following, isVideo = false) {
        const descriptor = describe(track, isVideo);
        const songWalkerSource = /^(?:songwalker:)|\.swa?(?:[?#]|$)/i.test(track?.url || "");
        if (!descriptor || following || !timeline || songWalkerSource || timeline.ended && !dirty()) {
          fieldset.disabled = true;
          clipGain = 1;
          if (!dirty()) {
            media = null;
            original = project = null;
            code.value = baseline = "";
            invalid = false;
          }
          const message = songWalkerSource ? "Open this SongWalker project in the DAW to edit its score."
            : following ? "Live receiver playback has no local timeline to edit."
            : "Play seekable audio or video to inspect the source.";
          if (sourceStatus.textContent !== message) sourceStatus.textContent = message;
          return false;
        }
        if (sourceStatus.textContent) sourceStatus.textContent = "";
        media = timeline;
        const { durationMs } = timeline;
        const nextKey = localKey(track, descriptor);
        if (key !== nextKey || original?.source !== descriptor.source || original?.durationMs !== durationMs) {
          clearTimeout(timer);
          videoSource = isVideo;
          panel.querySelector('[data-studio-edit="fade"]').hidden = videoSource;
          cutStart = null;
          key = nextKey;
          original = fullProject(descriptor, durationMs);
          project = original;
          try {
            const saved = localStorage.getItem(key);
            if (saved?.startsWith(prefix) && saved.endsWith(";")) {
              const old = JSON.parse(saved.slice(prefix.length, -1));
              project = readCode(codeFor({ ...old, source: track.url, fadeOutMs: videoSource ? 0 : old.fadeOutMs }), original, videoSource) || original;
            }
          } catch { /* An unavailable or outdated local version leaves the original playable. */ }
          code.value = baseline = codeFor(project);
          invalid = false;
          code.setAttribute("aria-invalid", "false");
          status.textContent = "";
        }
        fieldset.disabled = false;
        const time = timeline.positionMs;
        if (!Number.isFinite(time)) return false;
        const range = project.ranges.find(([, end]) => time < end);
        let remaining = 0;
        if (project.fadeOutMs) {
          for (const [a, b] of project.ranges) remaining += Math.max(0, b - Math.max(a, time));
        }
        clipGain = project.fadeOutMs ? Math.min(1, remaining / project.fadeOutMs) : 1;
        if (timeline.paused || timeline.seeking) return Boolean(project.fadeOutMs);
        if (!range) {
          if (project.ranges.at(-1)[1] < durationMs) {
            timeline.pause();
            player._next({ fromEnd: true });
            return true;
          }
          return false;
        }
        if (time < range[0]) timeline.seek(range[0]);
        // Edited timelines own their handoff and skip the existing whole-track crossfade.
        return Boolean(project.fadeOutMs || project.ranges.length !== 1 || range[0] !== 0 || range[1] !== durationMs);
      },
    };
  }

  root.ClevertreeMusicStudio = { describe, getTimeline, mount };
})(globalThis);
