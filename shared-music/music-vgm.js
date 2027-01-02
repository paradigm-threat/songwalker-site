/* Game-music dumps and archives: expand to a playlist and play chip formats.
 * Desktop playback stays on the native engine. The browser decodes with ct_vgm WASM. */
(function (root) {
  "use strict";

  var CHIP = /\.(spc|nsf|nsfe|gbs|vgm|vgz|gym|hes|kss|sap|ay|sid|mod)(?:$|[?#])/i;
  var ARCHIVE = /\.(rsn|zip|7z|rar)(?:$|[?#])/i;
  var SUBTUNES = /\.(nsf|nsfe|gbs|sap|kss|ay|hes|sid)(?:$|[?#])/i;
  var FEED = /\.(rss|xml)(?:$|[?#])/i;
  var ACCEPT = ".spc,.nsf,.nsfe,.gbs,.vgm,.vgz,.gym,.hes,.kss,.sap,.ay,.sid,.mod,.rsn,.zip,.7z,.rar,.m3u,.m3u8,audio/*";
  var HELPER = "http://127.0.0.1:5042";
  var wasm = null;
  var loading = null;
  var compiledWasm;
  var browserArchive;
  var archiveRuntime;
  var MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
  var scriptUrl = root.document ? document.currentScript?.src : root.location.href;
  var plans = new Map();
  var CHIP_RATE_KEY = "ct-music.chipSampleRate";

  function chipSampleRate() {
    var stored = 44100;
    try { stored = Number(root.localStorage && localStorage.getItem(CHIP_RATE_KEY)); } catch (e) {}
    return stored === 32000 || stored === 48000 || stored === 44100 ? stored : 44100;
  }

  function helperBase() {
    return (root.CLEVOS_SOULSEEK_HELPER || HELPER).replace(/\/$/, "");
  }

  function isChipUrl(url) {
    return CHIP.test(String(url || ""));
  }

  function isArchiveUrl(url) {
    return ARCHIVE.test(String(url || ""));
  }

  function isPlaylistUrl(url) {
    return /\.(m3u8?|pls)(?:$|[?#])/i.test(String(url || ""));
  }

  function hasTrackFragment(url) {
    return /[#&]track=\d+/.test(String(url || ""));
  }

  function canExpand(track) {
    var url = track && (track.url || track.id) || "";
    return !track?.container_resolved && !hasTrackFragment(url) &&
      (ARCHIVE.test(url) || SUBTUNES.test(url) || FEED.test(url) || isPlaylistUrl(url) || track?.audio_feed === true || track?.playlist_container === true);
  }

  function mediaRow(url, title, durationMs) {
    return { id: url, url: url, title: title || url, duration_ms: durationMs || 0 };
  }

  function audioUrl(base, raw) {
    if (!raw) return "";
    try {
      var url = new URL(raw, base);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : "";
    } catch (_) { return ""; }
  }

  function feedDuration(value) {
    var text = String(value || "").trim();
    if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(text)) return 0;
    var seconds = text.split(":").reduce(function (sum, part) { return sum * 60 + Number(part); }, 0);
    return Number.isSafeInteger(Math.round(seconds * 1000)) ? Math.round(seconds * 1000) : 0;
  }

  function feedRows(text, source) {
    if (/<!DOCTYPE/i.test(text)) throw new Error("The audio feed contains an unsupported document type.");
    var xml = new DOMParser().parseFromString(text, "application/xml");
    if (xml.querySelector("parsererror") || xml.documentElement.localName !== "rss") {
      throw new Error("The link is not an RSS audio feed.");
    }
    var channel = Array.from(xml.documentElement.children).find(function (node) { return node.localName === "channel"; });
    function value(node, name) {
      return Array.from(node.children).find(function (child) { return child.localName === name; })?.textContent.trim() || "";
    }
    return Array.from(channel?.children || []).filter(function (node) {
      return node.localName === "item";
    }).flatMap(function (item) {
      var enclosure = Array.from(item.children).find(function (node) {
        if (node.localName !== "enclosure") return false;
        var type = node.getAttribute("type") || "";
        var url = node.getAttribute("url") || "";
        return /^audio\//i.test(type) || ((!type || type === "application/octet-stream") &&
          /\.(mp3|m4a|aac|flac|wav|ogg|opus)(?:$|[?#])/i.test(url));
      });
      var url = audioUrl(source, enclosure?.getAttribute("url"));
      if (!url) return [];
      var row = mediaRow(url, value(item, "title"), feedDuration(value(item, "duration")));
      row.album = value(channel, "title");
      row.container_resolved = true;
      row.recorded_audio = true;
      return [row];
    });
  }

  function playlistRows(text, source, track) {
    if (/^\s*</.test(text)) return feedRows(text, source);
    if (/^#EXT-X-/m.test(text)) return [Object.assign({}, track, { container_resolved: true })];
    var pls = /^\s*\[playlist\]/im.test(text);
    var rows = [];
    var info;
    var entries = new Map();
    text.split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (pls) {
        var match = /^(File|Title|Length)(\d+)\s*=\s*(.*)$/i.exec(line);
        if (!match) return;
        var index = Number(match[2]);
        if (!entries.has(index)) entries.set(index, {});
        entries.get(index)[match[1].toLowerCase()] = match[3];
      } else if (line.startsWith("#EXTINF:")) {
        var end = line.indexOf(",");
        if (end !== -1) info = { title: line.slice(end + 1).trim(), duration: feedDuration(line.slice(8, end)) };
      } else if (line && !line.startsWith("#")) {
        var url = audioUrl(source, line);
        if (url) rows.push(mediaRow(url, info?.title, info?.duration));
        info = null;
      }
    });
    if (pls) Array.from(entries.keys()).sort(function (a, b) { return a - b; }).forEach(function (index) {
      var entry = entries.get(index);
      var url = audioUrl(source, entry.file);
      if (url) rows.push(mediaRow(url, entry.title, feedDuration(entry.length)));
    });
    return rows;
  }

  async function inspectChipTracks(decoder, bytes, label, budget, rate, selected) {
    var pointer = decoder.vgm_alloc(bytes.length);
    var rows = [];
    try {
      new Uint8Array(decoder.memory.buffer, pointer, bytes.length).set(bytes);
      var count = decoder.vgm_track_count(pointer, bytes.length);
      if (count > budget) throw new Error("The source has too many tracks.");
      var limit = selected == null ? count : Math.min(count, selected + 1);
      for (var i = selected || 0; i < limit; i++) {
        if (decoder.vgm_set_sample_rate) decoder.vgm_set_sample_rate(rate || chipSampleRate());
        if (!decoder.vgm_open(pointer, bytes.length, i)) continue;
        var start = decoder.vgm_title();
        var memory = new Uint8Array(decoder.memory.buffer, start, 512);
        var title = new TextDecoder().decode(memory.subarray(0, memory.indexOf(0))).trim();
        rows.push({
          index: i,
          title: title || label + (count > 1 ? " " + (i + 1) : ""),
          duration: decoder.vgm_duration_ms(),
          fadeStart: decoder.vgm_fade_start_ms?.()
        });
        decoder.vgm_close();
        if (i + 1 < limit) await new Promise(function (resolve) { setTimeout(resolve, 0); });
      }
      return rows;
    } finally {
      decoder.vgm_close();
      decoder.vgm_dealloc(pointer, bytes.length);
    }
  }

  function chipInspector() {
    var worker = new Worker(scriptUrl || new URL("/assets/components/music/music-vgm.js", root.location.href));
    return {
      inspect: function (bytes, label, budget, selected) {
        return compileWasm().then(function (module) {
          return new Promise(function (resolve, reject) {
            worker.onmessage = function (event) {
              if (event.data.error) reject(new Error(event.data.error));
              else resolve(event.data.rows);
            };
            worker.onerror = function () { reject(new Error("Could not read game music")); };
            worker.postMessage({ module: module, bytes: bytes, label: label, budget: budget,
              selected: selected, rate: chipSampleRate() });
          });
        });
      },
      close: function () { worker.terminate(); }
    };
  }

  function planKey(url, index) {
    return bareUrl(url) + "#" + index + "@" + chipSampleRate();
  }

  function rememberPlan(url, index, plan) {
    if (plans.size >= 2048) plans.clear();
    plans.set(planKey(url, index), plan);
  }

  async function songPlan(url, index, bytes, subtune) {
    var known = plans.get(planKey(url, index));
    if (known) return known;
    var inspector = chipInspector();
    try {
      var rows = await inspector.inspect(bytes, "", 512, subtune);
      if (!rows.length) throw new Error("Could not decode game music");
      rememberPlan(url, index, rows[0]);
      return rows[0];
    } finally {
      inspector.close();
    }
  }

  async function expandSubtunes(track) {
    var url = track.url || track.id;
    var path = filePathFromUrl(url);
    if (root.__TAURI__?.core) return expandNativePath(path || url);
    var bytes = new Uint8Array(await fetchLimited(await fetchWithMirror(url), MAX_ARCHIVE_BYTES));
    var inspector = chipInspector();
    var tracks = await inspector.inspect(bytes, track.title || "Subtune", 512).finally(inspector.close);
    return tracks.map(function (item) {
      rememberPlan(url, item.index, item);
      return Object.assign({}, track, mediaRow(bareUrl(url) + "#track=" + item.index, item.title, item.duration));
    });
  }

  function browserArchiveRows(url) {
    var source = bareUrl(url);
    if (browserArchive?.source === source) return browserArchive.load;
    var request = { source: source, load: readBrowserArchive(source) };
    browserArchive = request;
    request.load.catch(function () {
      if (browserArchive === request) browserArchive = null;
    });
    return request.load;
  }

  async function readBrowserArchive(url) {
    var runtime = new URL("archive/libarchive.mjs", scriptUrl || new URL("music-vgm.js", root.location.href));
    archiveRuntime ??= import(runtime.href);
    var { Archive } = await archiveRuntime;
    var input = await fetchLimited(await fetchWithMirror(url), MAX_ARCHIVE_BYTES);
    var worker = new Worker(new URL("worker-bundle.js", runtime), { type: "module" });
    var timer;
    try {
      // Archive.open acquires the worker synchronously before its first wait.
      Archive.init({ getWorker: function () { return worker; } });
      var archive = await Promise.race([
        Archive.open(new File([input], "music-archive")),
        new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error("The archive could not be read.")); }, 15000); })
      ]);
      // Use the pinned worker reader's flat entry list. File names must not become object keys.
      var files = await archive.client.listFiles();
      if (files.length > 512) throw new Error("The archive has too many files.");
      files = files.filter(function (file) { return file.type === "FILE" && isChipUrl(file.fileName); });
      files.sort(function (a, b) { return a.path < b.path ? -1 : a.path === b.path ? 0 : 1; });
      if (files.reduce(function (size, file) { return size + Math.max(0, file.size); }, 0) > MAX_ARCHIVE_BYTES) {
        throw new Error("The expanded archive is too large.");
      }
      var inspector = chipInspector();
      var result = [];
      var total = 0;
      for (var file of files) {
        var contents = await archive.extractSingleFile(file.path);
        total += contents.size;
        if (total > MAX_ARCHIVE_BYTES) throw new Error("The expanded archive is too large.");
        var bytes = new Uint8Array(await contents.arrayBuffer());
        var label = file.fileName.replace(/\.[^.]+$/, "");
        var tracks = await inspector.inspect(bytes, label, 512 - result.length);
        tracks.forEach(function (item) {
          rememberPlan(url, result.length + 1, item);
          var child = mediaRow(url + "#track=" + (result.length + 1), item.title, item.duration);
          result.push({ track: child, bytes: bytes, subtune: item.index });
        });
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
      }
      if (!result.length) throw new Error("The archive contains no playable game music.");
      return result;
    } finally {
      clearTimeout(timer);
      inspector.close();
      worker.terminate();
    }
  }

  async function fetchLimited(response, maxBytes) {
    if (!response.body) {
      var bytes = await response.arrayBuffer();
      if (bytes.byteLength > maxBytes) throw new Error("The file is too large.");
      return bytes;
    }
    var reader = response.body.getReader();
    var chunks = [];
    var length = 0;
    try {
      while (true) {
        var chunk = await reader.read();
        if (chunk.done) break;
        length += chunk.value.byteLength;
        if (length > maxBytes) throw new Error("The file is too large.");
        chunks.push(chunk.value);
      }
    } finally {
      await reader.cancel().catch(function () {});
    }
    var result = new Uint8Array(length);
    var offset = 0;
    for (var chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return result.buffer;
  }

  async function expandContainer(track, parsePlaylist) {
    var url = track.url || track.id;
    if (ARCHIVE.test(url)) return expandArchiveUrl(url);
    if (SUBTUNES.test(url)) return expandSubtunes(track);
    var path = filePathFromUrl(url);
    if (path && root.__TAURI__?.core) return expandNativePath(path);
    var text;
    var base = url;
    try {
      // Playlists rarely need the local helper, and the browser can hold a request to it behind a
      // permission prompt, so ask for the list itself first.
      var response = isPlaylistUrl(url)
        ? await fetchOk(bareUrl(url)).catch(function () { return fetchWithMirror(url); })
        : await fetchWithMirror(url);
      text = new TextDecoder().decode(await fetchLimited(response, 2_000_000));
      if (response.url && !response.url.startsWith(helperBase() + "/mirror?")) base = response.url;
    } catch (error) {
      if (!root.__TAURI__?.core) throw error;
      text = await root.__TAURI__.core.invoke("ct_music_read_playlist", { url: url });
    }
    if (FEED.test(url) || track.audio_feed || /^\s*</.test(text)) return feedRows(text, base);
    if (/^#EXT-X-/m.test(text) || /^\s*\[playlist\]/im.test(text) || !parsePlaylist) {
      return playlistRows(text, base, track);
    }
    return parsePlaylist(base, text, track);
  }

  async function isAudioFeed(url, signal) {
    if (/\/(feed|rss)\/?(?:[?#]|$)|[?&]feed=rss2?(?:[&#]|$)/i.test(url)) return true;
    if (/\.(mp3|m4a|aac|flac|wav|ogg|opus|mp4|webm)(?:[?#]|$)/i.test(url)) return false;
    try {
      var response = await fetch(url, { method: "HEAD", credentials: "omit", referrerPolicy: "no-referrer", signal: signal });
      return response.ok && /^(application\/(rss\+xml|xml)|text\/xml)(;|$)/i.test(response.headers.get("content-type") || "");
    } catch (_) {
      return false;
    }
  }

  function resolveAgainst(base, line) {
    try { return new URL(line, base).href; } catch (e) { return line; }
  }

  function bareUrl(url) {
    return String(url || "").split("#")[0];
  }

  function proxiedUrl(url) {
    var bare = bareUrl(url);
    try {
      var parsed = new URL(bare, root.location && root.location.href);
      var helper = new URL(helperBase());
      if (parsed.origin === helper.origin) return bare;
      if (/^https?:$/i.test(parsed.protocol) && root.location && parsed.origin !== root.location.origin) {
        return helperBase() + "/mirror?url=" + encodeURIComponent(bare);
      }
    } catch (e) {}
    return bare;
  }

  function archiveIndex(url) {
    var n = trackIndex(url);
    return n > 0 ? n - 1 : 0;
  }

  function fetchOk(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("Could not read game music");
      return res;
    });
  }

  /** The link itself, then the other hosts that hold the same file. */
  function mirrorUrls(url) {
    var bare = bareUrl(url);
    var Core = root.ClevertreeMusicCore;
    if (!Core) return Promise.resolve([bare]);
    return Core.ready().then(function () {
      return Core.call("mirrors.playback", { track: { url: bare } });
    }).catch(function () { return [bare]; });
  }

  /* The local helper tries every catalog mirror itself. Without it, ask the link and then each mirror directly. */
  function fetchWithMirror(url) {
    var proxied = proxiedUrl(url);
    var bare = bareUrl(url);
    return fetchOk(proxied).catch(function () {
      return mirrorUrls(url).then(function (urls) {
        return urls.filter(function (u) { return u !== proxied || proxied !== bare; }).reduce(function (last, u) {
          return last.catch(function () { return fetchOk(u); });
        }, Promise.reject(new Error("Could not read game music")));
      });
    });
  }

  function fetchBytes(url) {
    return fetchWithMirror(url).then(function (res) { return res.arrayBuffer(); });
  }

  function playChipBytes(buf, url, index, subtune, opts) {
    var bytes = new Uint8Array(buf);
    return Promise.all([loadWasm(), songPlan(url, index, bytes, subtune)]).then(function (ready) {
      return new ChipPlayback(ready[0], bytes, subtune, opts, ready[1]);
    });
  }

  function wasmUrl() {
    var scripts = document.getElementsByTagName("script");
    for (var i = 0; i < scripts.length; i++) {
      if (/music-vgm\.js(?:$|\?)/.test(scripts[i].src)) {
        return scripts[i].src.replace(/music-vgm\.js.*$/, "wasm/ct_vgm.wasm");
      }
    }
    return "/assets/components/music/wasm/ct_vgm.wasm";
  }

  function wasiImports(getDecoder) {
    var fds = {
      fd_write: function () { return 0; },
      fd_close: function () { return 0; },
      fd_seek: function () { return 0; },
      fd_read: function () { return 0; },
      fd_fdstat_get: function () { return 0; },
      fd_prestat_get: function () { return 8; },
      fd_prestat_dir_name: function () { return 8; },
      environ_sizes_get: function (countPtr, sizePtr) {
        var mem = getDecoder()?.memory;
        if (!mem) return 0;
        new DataView(mem.buffer).setUint32(countPtr, 0, true);
        new DataView(mem.buffer).setUint32(sizePtr, 0, true);
        return 0;
      },
      environ_get: function () { return 0; },
      clock_time_get: function () { return 0; },
      random_get: function (ptr, len) {
        var mem = wasm && wasm.memory;
        if (!mem) return 0;
        var bytes = new Uint8Array(mem.buffer, ptr, len);
        if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(bytes);
        return 0;
      },
      proc_exit: function () {},
      args_sizes_get: function (argc, argv) {
        var mem = wasm && wasm.memory;
        if (!mem) return 0;
        new DataView(mem.buffer).setUint32(argc, 0, true);
        new DataView(mem.buffer).setUint32(argv, 0, true);
        return 0;
      },
      args_get: function () { return 0; },
    };
    return { wasi_snapshot_preview1: fds };
  }

  function compileWasm() {
    if (!compiledWasm) compiledWasm = fetch(wasmUrl()).then(function (res) {
      if (!res.ok) throw new Error("Game music decoder is missing");
      return res.arrayBuffer();
    }).then(WebAssembly.compile).catch(function (error) {
      compiledWasm = null;
      throw error;
    });
    return compiledWasm;
  }

  function startWasm(module) {
    var instance;
    return WebAssembly.instantiate(module, wasiImports(function () { return instance; })).then(function (result) {
      instance = result.exports;
      if (typeof instance._initialize === "function") instance._initialize();
      return instance;
    });
  }

  function loadWasm(isolated) {
    function decoder() {
      return compileWasm().then(startWasm);
    }
    if (isolated) return decoder();
    if (wasm) return Promise.resolve(wasm);
    if (!loading) loading = decoder().then(function (instance) {
      wasm = instance;
      return wasm;
    }).catch(function (error) {
      loading = null;
      throw error;
    });
    return loading;
  }



  function trackIndex(url) {
    var m = /[#&]track=(\d+)/.exec(String(url || ""));
    return m ? Number(m[1]) : 0;
  }

  function helperFileUrl(rec) {
    var ext = String((rec && rec.ext) || "").toLowerCase();
    if (!/^\.(spc|nsf|nsfe|gbs|vgm|vgz|gym|hes|kss|sap|ay|sid)$/.test(ext)) ext = ".spc";
    return helperBase() + "/file/" + encodeURIComponent(rec.id) + "/audio" + ext;
  }

  function expandHelperFile(file) {
    return file.arrayBuffer().then(function (buf) {
      return fetch(helperBase() + "/expand?name=" + encodeURIComponent(file.name || "import.spc"), {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: buf,
      }).then(function (res) {
        return res.json().then(function (body) {
          if (!res.ok) throw new Error((body && body.error) || "Could not open that game music file");
          return (body.tracks || []).map(function (track) {
            var url = String(track.url || "");
            if (url.charAt(0) === "/") url = helperBase() + url;
            return Object.assign({}, track, { id: track.id || url, url: url, availability: "local-only" });
          });
        });
      });
    });
  }

  function filePathFromUrl(url) {
    try {
      var parsed = new URL(String(url || ""), root.location && root.location.href);
      if (parsed.protocol !== "file:") return "";
      return decodeURIComponent(parsed.pathname);
    } catch (e) {
      return "";
    }
  }

  function expandNativePath(path) {
    return root.__TAURI__.core.invoke("ct_vgm_expand", { paths: [path] });
  }

  function expandArchiveUrl(url) {
    var path = filePathFromUrl(url);
    if (root.__TAURI__?.core) return expandNativePath(path || url);
    return browserArchiveRows(url).then(function (rows) { return rows.map(function (row) { return row.track; }); });
  }

  function expandPlaylistText(text, base) {
    var lines = String(text || "").split(/\r?\n/);
    var jobs = [];
    lines.forEach(function (line) {
      line = line.trim();
      if (!line || line.charAt(0) === "#") return;
      var url = resolveAgainst(base, line);
      if (isChipUrl(url)) jobs.push(expandChipUrl(url));
      else jobs.push(Promise.resolve([{ id: url, title: decodeURIComponent((line.split("/").pop() || url).split("?")[0]), url: url }]));
    });
    return jobs.reduce(function (chain, job) {
      return chain.then(function (tracks) {
        return job.then(function (rows) { return tracks.concat(rows); });
      });
    }, Promise.resolve([]));
  }

  function playQueue(player, tracks) {
    if (!player || !tracks || !tracks.length) return;
    if (typeof player._replaceSourceQueue === "function") player._replaceSourceQueue(tracks);
    else {
      player._queue = tracks;
      player._index = 0;
    }
    if (typeof player._playIndex === "function") player._playIndex(0);
  }

  function bindPlayer(player) {
    if (!player) return;
    if (!player._vgmBound) {
      player._vgmBound = true;
      var input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.accept = ACCEPT;
      input.hidden = true;
      input.setAttribute("data-role", "vgm-open");
      player.appendChild(input);
      input.onchange = function () {
        var files = Array.prototype.slice.call(input.files || []);
        input.value = "";
        openFiles(player, files);
      };
      player._openVgm = function () { input.click(); };
    }

    var more = player.querySelector('[data-ct="more-pop"]');
    if (more && !more.querySelector('[data-ct="open-vgm"]')) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "ct-music-more-row";
      button.setAttribute("data-ct", "open-vgm");
      button.textContent = "Open game music";
      button.onclick = function () {
        if (player._closeMore) player._closeMore();
        player._openVgm();
      };
      var saved = more.querySelector('[data-ct="open-saved"]');
      if (saved) saved.after(button);
      else more.appendChild(button);
    }

  }

  function archiveQueueTrack(url, title) {
    return { id: url, title: title || url, artist: "", album: "", url: url, availability: "local-only" };
  }

  function rememberArchive(file) {
    return file.arrayBuffer().then(function (buf) {
      return fetch(helperBase() + "/import?name=" + encodeURIComponent(file.name || "pack.rsn"), {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: buf,
      }).then(function (res) {
        return res.json().then(function (body) {
          if (!res.ok) throw new Error((body && body.error) || "Could not keep that game music archive");
          var ext = String(body.ext || "").toLowerCase();
          if (!/^\.(rsn|zip|7z|rar)$/.test(ext)) ext = ".rsn";
          var url = helperBase() + "/file/" + encodeURIComponent(body.id) + "/audio" + ext;
          return [archiveQueueTrack(url, file.name || body.title || "Game music")];
        });
      });
    });
  }

  function openFiles(player, files) {
    var native = root.__TAURI__ && root.__TAURI__.core && root.ClevertreeMusicNative;
    if (native && files.length && files[0].path) {
      var tracks = files.map(function (file) {
        var path = String(file.path || "");
        var url = "file://" + path.split("/").map(encodeURIComponent).join("/");
        if (isArchiveUrl(file.name) || isArchiveUrl(path)) return archiveQueueTrack(url, file.name || path.split("/").pop());
        return null;
      });
      if (tracks.every(Boolean)) {
        playQueue(player, tracks);
        return Promise.resolve(tracks);
      }
      return root.__TAURI__.core.invoke("ct_vgm_queue", { paths: files.map(function (f) { return f.path; }) })
        .then(function (queued) { playQueue(player, queued); });
    }
    var jobs = files.map(function (file) {
      if (isPlaylistUrl(file.name)) {
        return file.text().then(function (text) {
          return expandPlaylistText(text, root.location && root.location.href);
        });
      }
      if (isArchiveUrl(file.name)) return rememberArchive(file);
      return expandHelperFile(file);
    });
    return Promise.all(jobs).then(function (groups) {
      var tracks = [];
      groups.forEach(function (group) { tracks = tracks.concat(group); });
      playQueue(player, tracks);
      return tracks;
    });
  }

  function installNativeOpen() {
    var T = root.__TAURI__;
    if (!T || !T.core || !T.event) return;
    root.ClevertreeMusicVgmPick = function () {
      return T.core.invoke("ct_vgm_pick").then(function (tracks) {
        var player = document.querySelector("ct-music");
        playQueue(player, Array.isArray(tracks) ? tracks : (tracks && tracks.tracks) || []);
        return tracks;
      });
    };
    T.event.listen("music://vgm-playlist", function (event) {
      var payload = event.payload || {};
      var player = document.querySelector("ct-music");
      if (payload.error) {
        if (player && player._setNow) player._setNow(payload.error, "error");
        return;
      }
      playQueue(player, payload.tracks || []);
    });
  }

  function wrapController() {
    var mc = root.ClevertreeMediaController;
    if (!mc || mc.native || mc._vgmWrapped) return;
    mc._vgmWrapped = true;
    var innerPlay = mc.play.bind(mc);
    var innerPause = mc.pause && mc.pause.bind(mc);
    var innerResume = mc.resume && mc.resume.bind(mc);
    var innerSeek = mc.seek && mc.seek.bind(mc);
    var innerGetElement = mc.getElement && mc.getElement.bind(mc);
    var innerGetPosition = mc.getPositionMs && mc.getPositionMs.bind(mc);
    var innerGetState = mc.getState && mc.getState.bind(mc);
    var innerIsActiveFor = mc.isActiveFor && mc.isActiveFor.bind(mc);
    var active = null;
    var chipUrl = "";
    var chipOwner = null;
    var playRequest = 0;

    function stopChip() {
      if (!active) return;
      active.stop();
      active = null;
    }

    mc.play = function (url, opts) {
      const source = opts?.source?.kind === "chip" ? opts.source.source : url;
      if (!isChipUrl(source) && !isArchiveUrl(source)) {
        playRequest++;
        stopChip();
        chipUrl = "";
        chipOwner = null;
        return innerPlay(url, opts);
      }
      opts = opts || {};
      stopChip();
      if (typeof mc.stop === "function") mc.stop();
      var request = ++playRequest;
      chipUrl = String(url || "");
      chipOwner = opts.owner || null;
      var pending = isArchiveUrl(source) ? browserArchiveRows(url).then(function (rows) {
        var member = rows[archiveIndex(source)];
        if (!member) throw new Error("This archive track is unavailable.");
        return playChipBytes(member.bytes, url, archiveIndex(source) + 1, member.subtune, opts);
      }) : fetchBytes(url).then(function (buf) { return playChipBytes(buf, url, trackIndex(source), trackIndex(source), opts); });
      return pending.then(function (player) {
        if (request !== playRequest) return { superseded: true };
        active = player;
        return player.start();
      });
    };

    mc.getChipVisualizer = function () {
      return active?.visualizerSource();
    };

    if (innerGetElement) {
      mc.getElement = function () {
        if (active && active.shim) return active.shim;
        return innerGetElement();
      };
    }
    if (innerGetPosition) {
      mc.getPositionMs = function () {
        if (active && active.shim) return Math.round((active.shim.currentTime || 0) * 1000);
        return innerGetPosition();
      };
    }
    if (innerGetState) {
      mc.getState = function () {
        var state = innerGetState() || {};
        if (!active) return state;
        return Object.assign({}, state, {
          active: true,
          playing: !active.stopped && !active.paused,
          audible: !active.stopped && !active.paused && active.ctx?.state === "running",
          kind: "audio",
          chipSource: true,
          owner: chipOwner,
          url: chipUrl,
          durationMs: Math.round((active.duration || 0) * 1000),
          seekable: active.duration > 0 && typeof active.mod.vgm_seek === "function",
          positionMs: active.shim ? Math.round((active.shim.currentTime || 0) * 1000) : 0,
        });
      };
    }
    if (innerSeek) {
      mc.seek = function (ms) {
        if (active) {
          active.seek((Number(ms) || 0) / 1000);
          return;
        }
        return innerSeek(ms);
      };
    }
    if (innerIsActiveFor) {
      mc.isActiveFor = function (owner, url) {
        if (active) {
          if (owner && chipOwner && owner !== chipOwner) return false;
          if (url && chipUrl && url !== chipUrl) return false;
          return true;
        }
        return innerIsActiveFor(owner, url);
      };
    }

    var innerStop = mc.stop && mc.stop.bind(mc);
    if (innerStop) {
      mc.stop = function () {
        playRequest++;
        stopChip();
        chipUrl = "";
        chipOwner = null;
        return innerStop();
      };
    }
    var innerSetVolume = mc.setVolume && mc.setVolume.bind(mc);
    if (innerSetVolume) {
      mc.setVolume = function (volume) {
        active?.setVolume(volume);
        return innerSetVolume(volume);
      };
    }
    var innerPreload = mc.preload && mc.preload.bind(mc);
    if (innerPreload) {
      mc.preload = function (url, opts) {
        if (isChipUrl(url) || isArchiveUrl(url)) return false;
        return innerPreload(url, opts);
      };
    }
    if (innerPause) {
      mc.pause = function () {
        if (active) {
          active.pause();
          return;
        }
        return innerPause();
      };
    }
    if (innerResume) {
      mc.resume = function () {
        if (active) return active.resume();
        return innerResume();
      };
    }
  }

  function ChipPlayback(mod, bytes, track, opts, plan) {
    this.mod = mod;
    this.plan = plan;
    this.bytes = bytes;
    this.track = track;
    this.opts = opts;
    this.ctx = null;
    this.node = null;
    this.stopped = false;
    this.paused = false;
    this.startedAt = 0;
    this.offset = 0;
    this.duration = 0;
    this.srcRate = 44100;
    this.srcCursor = 0;
    this.srcLeft = [];
    this.srcRight = [];
    this.srcEnded = false;
  }

  ChipPlayback.prototype.pull = function (frames) {
    var played = this.mod.vgm_play(frames);
    var pcmPtr = this.mod.vgm_pcm_ptr();
    var pcm = pcmPtr ? new Float32Array(this.mod.memory.buffer, pcmPtr, played * 2) : null;
    for (var i = 0; i < played; i++) {
      this.srcLeft.push(pcm ? pcm[i * 2] : 0);
      this.srcRight.push(pcm ? pcm[i * 2 + 1] : 0);
    }
    if (played < frames) this.srcEnded = true;
    return played;
  };

  ChipPlayback.prototype.start = function () {
    var self = this;
    var mem = this.mod.memory;
    var rate = chipSampleRate();
    if (this.mod.vgm_set_sample_rate) this.mod.vgm_set_sample_rate(rate);
    var ptr = this.mod.vgm_alloc(this.bytes.length);
    new Uint8Array(mem.buffer, ptr, this.bytes.length).set(this.bytes);
    var opened = this.mod.vgm_open_prepared && Number.isInteger(this.plan?.fadeStart) ?
      this.mod.vgm_open_prepared(ptr, this.bytes.length, this.track, this.plan.duration, this.plan.fadeStart) :
      this.mod.vgm_open(ptr, this.bytes.length, this.track);
    if (!opened) {
      this.mod.vgm_dealloc(ptr, this.bytes.length);
      return Promise.reject(new Error("Could not decode game music"));
    }
    this.alloc = ptr;
    this.duration = this.mod.vgm_duration_ms() / 1000;
    this.srcRate = this.mod.vgm_sample_rate ? this.mod.vgm_sample_rate() : rate;
    var Ctx = root.AudioContext || root.webkitAudioContext;
    try {
      this.ctx = new Ctx({ sampleRate: this.srcRate });
    } catch (e) {
      this.ctx = new Ctx();
    }
    this.node = this.ctx.createScriptProcessor(2048, 0, 2);
    this.node.onaudioprocess = function (event) {
      var left = event.outputBuffer.getChannelData(0);
      var right = event.outputBuffer.getChannelData(1);
      if (self.stopped || self.paused) {
        left.fill(0);
        right.fill(0);
        return;
      }
      var outRate = self.ctx.sampleRate || self.srcRate;
      if (outRate === self.srcRate) {
        var frames = self.mod.vgm_play(left.length);
        var pcmPtr = self.mod.vgm_pcm_ptr();
        var pcm = pcmPtr ? new Float32Array(self.mod.memory.buffer, pcmPtr, frames * 2) : null;
        for (var i = 0; i < left.length; i++) {
          left[i] = pcm && frames > i ? pcm[i * 2] : 0;
          right[i] = pcm && frames > i ? pcm[i * 2 + 1] : 0;
        }
        if (frames < left.length) {
          self.stop();
          if (typeof self.opts.onended === "function") self.opts.onended();
        }
        return;
      }
      var step = self.srcRate / outRate;
      var needed = Math.ceil(self.srcCursor + step * left.length) + 2;
      while (self.srcLeft.length < needed && !self.srcEnded) self.pull(1024);
      for (var o = 0; o < left.length; o++) {
        var pos = self.srcCursor;
        var index = Math.floor(pos);
        var frac = pos - index;
        var aL = self.srcLeft[index] || 0;
        var bL = self.srcLeft[index + 1] != null ? self.srcLeft[index + 1] : aL;
        var aR = self.srcRight[index] || 0;
        var bR = self.srcRight[index + 1] != null ? self.srcRight[index + 1] : aR;
        left[o] = aL + (bL - aL) * frac;
        right[o] = aR + (bR - aR) * frac;
        self.srcCursor += step;
      }
      var drop = Math.floor(self.srcCursor);
      if (drop > 0) {
        self.srcLeft.splice(0, drop);
        self.srcRight.splice(0, drop);
        self.srcCursor -= drop;
      }
      if (self.srcEnded && self.srcLeft.length < 2) {
        self.stop();
        if (typeof self.opts.onended === "function") self.opts.onended();
      }
    };
    this.gain = this.ctx.createGain();
    this.setVolume(this.opts?.volume ?? 1);
    this.visualizer = { analyser: this.ctx.createAnalyser(), voices: null };
    this.voiceLevels = new Float32Array(8);
    this.node.connect(this.gain).connect(this.visualizer.analyser).connect(this.ctx.destination);
    this.startedAt = this.ctx.currentTime;
    this.shim = {
      get currentTime() { return self.offset + (self.ctx && !self.paused ? self.ctx.currentTime - self.startedAt : 0); },
      set currentTime(value) { self.seek(Number(value) || 0); },
      get duration() { return self.duration; },
      get paused() { return self.stopped || self.paused; },
      pause: function () { self.pause(); },
      play: function () { return self.resume(); },
    };
    return Promise.resolve(root.ClevertreeMusicOutput?.add(this.ctx)).then(function () {
      if (self.stopped) return { ok: false, superseded: true };
      return self.ctx.resume().then(function () { return { ok: true }; });
    });
  };

  ChipPlayback.prototype.visualizerSource = function () {
    if (this.stopped || this.paused || this.ctx?.state !== "running") return null;
    const pointer = this.mod.vgm_spc_voices?.() || 0;
    this.visualizer.voices = null;
    if (pointer) {
      const registers = new Uint8Array(this.mod.memory.buffer, pointer, 8);
      for (let voice = 0; voice < 8; voice++) this.voiceLevels[voice] = registers[voice] / 127;
      this.visualizer.voices = this.voiceLevels;
    }
    return this.visualizer;
  };

  ChipPlayback.prototype.seek = function (seconds) {
    if (!this.mod || !this.mod.vgm_seek) return;
    this.mod.vgm_seek(Math.round(seconds * 1000));
    this.offset = seconds;
    this.srcCursor = 0;
    this.srcLeft = [];
    this.srcRight = [];
    this.srcEnded = false;
    this.startedAt = this.ctx ? this.ctx.currentTime : 0;
  };

  ChipPlayback.prototype.setVolume = function (volume) {
    if (this.gain) this.gain.gain.value = Math.max(0, Math.min(1, Number(volume) || 0));
  };

  ChipPlayback.prototype.pause = function () {
    this.offset = this.shim ? this.shim.currentTime : this.offset;
    this.paused = true;
    if (this.ctx) try { this.ctx.suspend(); } catch (e) {}
  };

  ChipPlayback.prototype.resume = function () {
    var self = this;
    this.paused = false;
    this.startedAt = this.ctx ? this.ctx.currentTime : 0;
    return this.ctx ? this.ctx.resume().then(function () { return { ok: true }; }) : Promise.resolve({ ok: true });
  };

  ChipPlayback.prototype.stop = function () {
    if (this.stopped) return;
    this.stopped = true;
    if (this.node) try { this.node.disconnect(); } catch (e) {}
    this.visualizer?.analyser.disconnect();
    root.ClevertreeMusicOutput?.remove(this.ctx);
    if (this.ctx && this.ctx.state !== "closed") try { this.ctx.close(); } catch (e) {}
    if (this.mod && this.mod.vgm_close) this.mod.vgm_close();
    if (this.alloc && this.mod.vgm_dealloc) this.mod.vgm_dealloc(this.alloc, this.bytes.length);
    this.alloc = 0;
  };

  function installDrop() {
    if (root.__TAURI__ || document._vgmDrop) return;
    document._vgmDrop = true;
    document.addEventListener("dragover", function (event) {
      if (event.dataTransfer && Array.prototype.indexOf.call(event.dataTransfer.types || [], "Files") >= 0) {
        event.preventDefault();
      }
    });
    document.addEventListener("drop", function (event) {
      var files = Array.prototype.slice.call((event.dataTransfer && event.dataTransfer.files) || []);
      var picked = files.filter(function (file) {
        return isChipUrl(file.name) || isArchiveUrl(file.name) || isPlaylistUrl(file.name);
      });
      if (!picked.length) return;
      event.preventDefault();
      openFiles(document.querySelector("ct-music"), picked);
    });
  }

  function boot() {
    document.querySelectorAll("ct-music").forEach(bindPlayer);
    wrapController();
    installNativeOpen();
    installDrop();
    var local = document.querySelector('[data-role="local-import"]');
    if (local) local.setAttribute("accept", ACCEPT);
  }

  if (!root.document) {
    var decoder;
    root.onmessage = function (event) {
      var ask = event.data;
      decoder ??= startWasm(ask.module);
      decoder.then(function (ready) {
        return inspectChipTracks(ready, ask.bytes, ask.label, ask.budget, ask.rate, ask.selected);
      }).then(function (rows) {
        root.postMessage({ rows: rows });
      }, function (error) {
        root.postMessage({ error: error.message || "Could not read game music" });
      });
    };
    return;
  }


  /** Length the chip decoder would play, or 0 when that length is not known. */
  function resolveChipDuration(track) {
    var url = track && (track.url || track.id);
    if (!isChipUrl(url) || isArchiveUrl(url)) return Promise.resolve(0);
    var index = trackIndex(url);
    var cached = plans.get(planKey(url, index));
    if (cached && Number(cached.duration) > 0) return Promise.resolve(Number(cached.duration));
    return fetchBytes(bareUrl(url)).then(function (buf) {
      return songPlan(url, index, new Uint8Array(buf), index);
    }).then(function (plan) {
      var ms = Number(plan && plan.duration);
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }).catch(function () { return 0; });
  }

  root.ClevertreeMusicVgm = {
    accept: ACCEPT,
    isChipUrl: isChipUrl,
    isArchiveUrl: isArchiveUrl,
    expandArchiveUrl: expandArchiveUrl,
    canExpand: canExpand,
    expandContainer: expandContainer,
    isAudioFeed: isAudioFeed,
    openFiles: openFiles,
    helperFileUrl: helperFileUrl,
    bindPlayer: bindPlayer,
    loadWasm: loadWasm,
    resolveDuration: resolveChipDuration,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
  setTimeout(boot, 0);
  setTimeout(boot, 500);
})(typeof window !== "undefined" ? window : globalThis);
