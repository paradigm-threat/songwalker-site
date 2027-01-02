/**
 * Queue rules for playlists that stay one item until they play. Shared by web and desktop.
 *
 * The queue is a plain array of rows. When playback reaches a playlist (or a chip archive), its
 * songs take the place of its row and are remembered here as one section. When playback leaves,
 * `collapse` puts the single row back. Saving always writes the closed form plus the user's edits.
 *
 * Sections nest: an archive inside a playlist is a section whose own row belongs to the playlist.
 * Ordering and packing run in ct-music-core ("queue.pack", "queue.unpack", "queue.shuffle_rows").
 */
(function (root) {
  "use strict";
  if (root.ClevertreeMusicQueue) return;

  var ADDED = -1;
  /** row -> { sec, pos }: the section a row belongs to and its place in the original playlist. */
  var member = new WeakMap();
  /** Shuffle place of loose songs, which have no original playlist to derive one from. */
  var ranks = new WeakMap();
  /** row -> the row it was queued to follow. */
  var follows = new WeakMap();

  function core(op, input) {
    return root.ClevertreeMusicCore.call(op, input);
  }

  function isPlaylist(row) {
    return !!(row && (row.kind === "playlist" || row.content_kind === "playlist"));
  }

  function keyOf(row) {
    if (isPlaylist(row)) {
      return "p:" + (row.playlist_src || row.saved_id ||
        (row.playlist_path ? JSON.stringify(row.playlist_path) : row.title || ""));
    }
    // A VGMix song keeps its archive link as its id whichever host plays it.
    if (/^https:\/\/vgmixarchive\.com\/play\//.test(row.id)) return row.id;
    return String(row.url || row.youtube_id || row.id || "");
  }

  /** Changes when the songs of a playlist, or their order, change. */
  function signature(keys) {
    var h = 2166136261;
    for (var i = 0; i < keys.length; i++) {
      for (var j = 0; j < keys[i].length; j++) h = Math.imul(h ^ keys[i].charCodeAt(j), 16777619);
      h = Math.imul(h ^ 10, 16777619);
    }
    return (h >>> 0).toString(16);
  }

  /** Sections around a row, innermost first. */
  function chain(row) {
    var out = [];
    for (var m = row && member.get(row); m; m = member.get(m.sec.pointer)) out.push(m.sec);
    return out;
  }

  function join(row, sec, pos) {
    member.set(row, { sec: sec, pos: pos });
  }

  function touch(row) {
    chain(row).forEach(function (sec) { sec.dirty = true; });
  }

  /** The queue as nested units: `{ head, at }` for a row, `{ head, sec, units }` for an open section. */
  function tree(queue) {
    var top = [];
    var stack = [];
    queue.forEach(function (row, at) {
      var m = member.get(row);
      var sec = m ? m.sec : null;
      if (sec !== (stack.length ? stack[stack.length - 1].sec : null)) {
        var path = chain(row).reverse();
        var same = 0;
        while (same < stack.length && same < path.length && stack[same].sec === path[same]) same++;
        stack.length = same;
        path.slice(same).forEach(function (next) {
          var unit = { head: next.pointer, sec: next, units: [], at: at };
          (stack.length ? stack[stack.length - 1].units : top).push(unit);
          stack.push(unit);
        });
      }
      (stack.length ? stack[stack.length - 1].units : top).push({ head: row, at: at });
    });
    return top;
  }

  function saveEdits(unit) {
    var sec = unit.sec;
    if (sec.partial) return;
    if (isPlaylist(sec.pointer)) sec.pointer.song_count = unit.units.length;
    if (!sec.dirty) return;
    sec.dirty = false;
    var order = [];
    var added = [];
    var inner = [];
    var kept = new Set();
    var above = "";
    unit.units.forEach(function (child) {
      var pos = member.get(child.head).pos;
      order.push(pos);
      if (pos === ADDED) added.push({ row: child.head, after: above });
      else {
        kept.add(pos);
        if (child.head.queue_edits) inner.push([keyOf(child.head), child.head.queue_edits]);
      }
      above = keyOf(child.head);
    });
    var runs = core("queue.pack", { n: sec.n, order: order });
    if (!runs && !inner.length) {
      delete sec.pointer.queue_edits;
      return;
    }
    var edits = { n: sec.n, sig: sec.sig, runs: runs || [[0, sec.n]] };
    if (added.length) edits.added = added;
    if (kept.size < sec.n) edits.removed = sec.keys.filter(function (_, pos) { return !kept.has(pos); });
    if (inner.length) edits.inner = inner;
    sec.pointer.queue_edits = edits;
  }

  /** Closes every section that is not in `keep`. */
  function fold(queue, index, keep) {
    var out = [];
    var at = 0;
    (function walk(units) {
      units.forEach(function (unit) {
        var start = out.length;
        if (!unit.sec) {
          if (unit.at === index) at = start;
          out.push(unit.head);
          return;
        }
        walk(unit.units);
        if (keep.indexOf(unit.sec) >= 0) return;
        saveEdits(unit);
        if (at >= start && index >= unit.at) at = start;
        out.length = start;
        out.push(unit.head);
      });
    })(tree(queue));
    return { queue: out, index: at };
  }

  /** Leaves only the sections around the current row open. */
  function collapse(queue, index) {
    var keep = chain(queue[index]);
    var open = queue.some(function (row) {
      var m = member.get(row);
      return m && keep.indexOf(m.sec) < 0;
    });
    return open ? fold(queue, index, keep) : { queue: queue, index: index };
  }

  /** The songs `pointer` opens to, with the user's edits applied. Nothing is in the queue yet. */
  function prepare(pointer, rows) {
    if (pointer.random && rows.length > 1) {
      if (pointer.random_seed == null) pointer.random_seed = (Math.random() * 4294967296) >>> 0;
      rows = core("shuffle.order", { n: rows.length, seed: pointer.random_seed }).map(function (i) { return rows[i]; });
    }
    var keys = rows.map(keyOf);
    var sec = { pointer: pointer, n: rows.length, keys: keys, sig: signature(keys), first: null, dirty: false, partial: false };
    var edits = pointer.queue_edits;
    var out = rows;
    rows.forEach(function (row, pos) { join(row, sec, pos); });
    if (!edits) return { sec: sec, rows: out };
    var added = (edits.added || []).map(function (item) {
      var row = Object.assign({}, item.row);
      join(row, sec, ADDED);
      return { row: row, after: item.after };
    });
    if (edits.n === sec.n && edits.sig === sec.sig) {
      var next = 0;
      out = core("queue.unpack", { n: sec.n, runs: edits.runs }).map(function (pos) {
        return pos === ADDED ? added[next++]?.row : rows[pos];
      }).filter(Boolean);
    } else {
      // The playlist changed since the edits were made: keep what still applies, by song.
      var gone = new Set(edits.removed || []);
      out = rows.filter(function (_, pos) { return !gone.has(keys[pos]); });
      added.forEach(function (item) {
        var above = out.findIndex(function (row) { return keyOf(row) === item.after; });
        out.splice(item.after && above < 0 ? out.length : above + 1, 0, item.row);
      });
      sec.dirty = true;
    }
    (edits.inner || []).forEach(function (item) {
      var row = rows[keys.indexOf(item[0])];
      if (row) row.queue_edits = item[1];
    });
    return { sec: sec, rows: out };
  }

  /** Puts prepared songs in place of the row at `at`. */
  function open(queue, at, prepared) {
    return queue.slice(0, at).concat(prepared.rows, queue.slice(at + 1));
  }

  /** Completes a section that was restored with only its current song, from its prepared songs. */
  function fill(queue, index, sec, next) {
    var start = queue.findIndex(function (row) { return chain(row).indexOf(sec) >= 0; });
    if (start < 0) return null;
    var end = start;
    while (end < queue.length && chain(queue[end]).indexOf(sec) >= 0) end++;
    var held = tree(queue.slice(start, end));
    while (held[0].sec !== sec) held = held[0].units;
    held = held[0].units;
    var out = next.rows;
    var head = held[0].head;
    var pos = member.get(head).pos;
    var key = keyOf(head);
    // Prefer the same place in the list: a playlist can hold one song twice.
    var at = out.findIndex(function (row) { return keyOf(row) === key && member.get(row).pos === pos; });
    if (at < 0) at = out.findIndex(function (row) { return keyOf(row) === key; });
    var found = at >= 0;
    if (!found) at = Math.min(sec.at | 0, out.length);
    join(head, next.sec, found ? member.get(out[at]).pos : ADDED);
    held.slice(1).forEach(function (unit) { join(unit.head, next.sec, ADDED); });
    if (!found || held.length > 1) next.sec.dirty = true;
    next.sec.first = sec.first;
    var middle = queue.slice(start, end);
    out = out.slice(0, at).concat(middle, out.slice(found ? at + 1 : at));
    return { queue: queue.slice(0, start).concat(out, queue.slice(end)), index: index < start ? index : index < end ? index + at : index - (end - start) + out.length };
  }

  /** The section around `row` that still has only its current song, outermost first. */
  function partial(row) {
    return chain(row).reverse().find(function (sec) { return sec.partial; }) || null;
  }

  /** Decides which section the row now at `at` belongs to. Between two songs of a section, it joins. */
  function settle(queue, at) {
    var row = queue[at];
    var before = chain(queue[at - 1]);
    var after = chain(queue[at + 1]);
    var shared = before.find(function (sec) { return after.indexOf(sec) >= 0; }) || null;
    var own = member.get(row)?.sec;
    if (own && (before.indexOf(own) >= 0 || after.indexOf(own) >= 0) &&
        (!shared || shared === own || chain(own.pointer).indexOf(shared) >= 0)) {
      // Still inside its own section.
    } else if (shared) join(row, shared, ADDED);
    else member.delete(row);
    touch(row);
  }

  function move(queue, index, from, to) {
    var row = queue[from];
    touch(row);
    var out = queue.slice();
    out.splice(from, 1);
    out.splice(to, 0, row);
    settle(out, to);
    if (index === from) index = to;
    else if (from < index && to >= index) index--;
    else if (from > index && to <= index) index++;
    return { queue: out, index: index };
  }

  function clamp(index, length) {
    return Math.max(0, Math.min(index, length - 1));
  }

  function remove(queue, index, at) {
    var row = queue[at];
    var out = queue.slice();
    var sec = member.get(row)?.sec;
    if (sec && sec.partial) {
      // The rest of its list has not loaded, so only the open song can go: close the list instead.
      out.splice(at, 1, sec.pointer);
      return { queue: out, index: index };
    }
    touch(row);
    member.delete(row);
    out.splice(at, 1);
    return { queue: out, index: clamp(at < index ? index - 1 : index, out.length) };
  }

  function removeSection(queue, index, sec) {
    touch(sec.pointer);
    var before = 0;
    var out = queue.filter(function (row, at) {
      var inside = chain(row).indexOf(sec) >= 0;
      if (inside && at < index) before++;
      return !inside;
    });
    return { queue: out, index: clamp(index - before, out.length) };
  }

  function playNext(queue, index, row) {
    var current = queue[index];
    var out = queue.slice();
    out.splice(current ? index + 1 : 0, 0, row);
    var sec = member.get(current)?.sec;
    if (sec) {
      join(row, sec, ADDED);
      touch(row);
    }
    if (current) follows.set(row, current);
    return { queue: out, index: index };
  }

  /* Shuffle. Each playlist is shuffled on its own, and so is each run of loose songs, so playback
   * finishes one playlist before the next. */

  /** Starts a new shuffle, with the row at `index` (if any) as the first one played. */
  function restart(queue, index) {
    ranks = new WeakMap();
    follows = new WeakMap();
    queue.forEach(function (row) {
      var m = member.get(row);
      if (m) m.sec.first = null;
    });
    if (!queue[index]) return;
    var head = queue[index];
    for (var m = member.get(head); m; m = member.get(head)) {
      // An added song follows the one above it, so start from that one.
      for (var at = index; m && m.pos === ADDED && at > 0;) {
        var up = member.get(queue[--at]);
        if (!up || up.sec !== m.sec) break;
        if (up.pos !== ADDED) m = up;
      }
      m.sec.first = m.pos === ADDED ? null : m.pos;
      head = m.sec.pointer;
    }
    ranks.set(head, -1);
  }

  function sectionOrder(unit, seed) {
    var units = unit.units;
    if (!seed || unit.sec.partial) return units;
    var input = {
      n: unit.sec.n, seed: seed.value,
      rows: units.map(function (child) { return member.get(child.head).pos; }),
    };
    if (unit.sec.first != null) input.first = unit.sec.first;
    return core("queue.shuffle_rows", input).map(function (i) { return units[i]; });
  }

  function looseOrder(units, current) {
    var placed = units.filter(function (unit) { return ranks.has(unit.head); });
    var rank = function (unit) { return ranks.get(unit.head); };
    var sort = function () { placed.sort(function (a, b) { return rank(a) - rank(b); }); };
    var playing = placed.find(function (unit) { return unit.head === current; });
    var from = playing ? Math.max(0, rank(playing)) : 0;
    var late = [];
    units.forEach(function (unit) {
      if (ranks.has(unit.head)) return;
      if (follows.has(unit.head)) late.push(unit);
      else {
        // A song added while playing lands among those still to come.
        ranks.set(unit.head, from + (0.001 + Math.random() * 0.999) * Math.max(0, 1 - from));
        placed.push(unit);
      }
    });
    sort();
    late.forEach(function (unit) {
      var above = placed.findIndex(function (other) { return other.head === follows.get(unit.head); });
      var low = above < 0 ? from : rank(placed[above]);
      var high = placed[above + 1] ? rank(placed[above + 1]) : 1;
      ranks.set(unit.head, (low + high) / 2);
      placed.splice(above + 1, 0, unit);
    });
    return placed;
  }

  /** Seeded order of song ids. The current song stays first when it is still in the pool. */
  function fairOrder(keys, seedValue, current) {
    var list = (keys || []).slice();
    var out = list;
    if (list.length > 1 && root.ClevertreeMusicCore && typeof root.ClevertreeMusicCore.call === "function") {
      var order = core("shuffle.order", { n: list.length, seed: seedValue >>> 0 });
      out = order.map(function (i) { return list[i]; });
    }
    if (current != null && current !== "") {
      var at = out.indexOf(current);
      if (at > 0) {
        out.splice(at, 1);
        out.unshift(current);
      }
    }
    return out;
  }

  /** Queue positions in shuffled play order. */
  function order(queue, index, seedValue) {
    var seed = { value: seedValue >>> 0 };
    var out = [];
    var loose = [];
    var top = tree(queue);
    var current = queue[index];
    var around = chain(current);
    if (around.length) current = around[around.length - 1].pointer;
    function play(unit) {
      if (!unit.sec) out.push(unit.at);
      else sectionOrder(unit, seed).forEach(play);
    }
    function flush() {
      if (loose.length) looseOrder(loose, current).forEach(play);
      loose = [];
    }
    top.forEach(function (unit) {
      if (!isPlaylist(unit.head)) return loose.push(unit);
      flush();
      play(unit);
    });
    flush();
    return out;
  }

  /** Moves the row at `index` to the end of its group, so a new round does not repeat it. */
  function playLast(queue, index, order) {
    var m = member.get(queue[index]);
    var next = member.get(queue[order[1]]);
    if (!m) ranks.set(queue[index], 2);
    else if (next && next.sec === m.sec && next.pos !== ADDED) m.sec.first = next.pos;
  }

  /* Saving */

  /** The saved form: closed items, and the way down to the current song so it shows at once. */
  function pack(queue, index, shuffled) {
    var closed = fold(queue, index, []);
    var path = [];
    var row = queue[index];
    for (var m = row && member.get(row); m; row = m.sec.pointer, m = member.get(row)) {
      var place = { at: m.sec.at | 0, count: m.sec.count | 0 };
      if (!m.sec.partial) place = position(queue, index, m.sec);
      var step = { row: row, pos: m.pos, n: m.sec.n, at: place.at, count: place.count };
      if (m.sec.first != null) step.first = m.sec.first;
      path.unshift(step);
    }
    var out = { v: 2, index: closed.index, items: closed.queue, path: path };
    if (shuffled) {
      out.ranks = closed.queue.map(function (item) {
        return ranks.has(item) ? Number(ranks.get(item).toPrecision(9)) : null;
      });
    }
    return out;
  }

  /** Where the row at `index` is among the songs of `sec`. */
  function position(queue, index, sec) {
    if (sec.partial) return { at: sec.at | 0, count: sec.count | 0 };
    var at = -1;
    var count = 0;
    var last = null;
    for (var i = 0; i < queue.length; i++) {
      var head = queue[i];
      var m = member.get(head);
      while (m && m.sec !== sec) {
        head = m.sec.pointer;
        m = member.get(head);
      }
      if (!m) {
        if (count) break;
        continue;
      }
      if (head !== last) count++;
      last = head;
      if (i === index) at = count - 1;
    }
    return { at: at, count: count };
  }

  function unpack(saved) {
    var items = saved.items.slice();
    var index = clamp(saved.index | 0, items.length);
    (saved.ranks || []).forEach(function (rank, i) {
      if (typeof rank === "number" && items[i]) ranks.set(items[i], rank);
    });
    var pointer = items[index];
    (saved.path || []).forEach(function (step) {
      if (!step || !step.row) return;
      var sec = {
        pointer: pointer, n: step.n | 0, keys: [], sig: "", first: step.first == null ? null : step.first,
        dirty: false, partial: true, at: step.at | 0, count: step.count | 0,
      };
      join(step.row, sec, step.pos);
      pointer = step.row;
    });
    if (items.length) items[index] = pointer;
    return { queue: items, index: index };
  }

  root.ClevertreeMusicQueue = {
    isPlaylist: isPlaylist,
    keyOf: keyOf,
    chain: chain,
    collapse: collapse,
    prepare: prepare,
    open: open,
    fill: fill,
    partial: partial,
    move: move,
    remove: remove,
    removeSection: removeSection,
    playNext: playNext,
    restart: restart,
    order: order,
    fairOrder: fairOrder,
    playLast: playLast,
    position: position,
    pack: pack,
    unpack: unpack,
    /** Closed items and loose songs: what the user queued. */
    items: function (queue) { return tree(queue).map(function (unit) { return unit.head; }); },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = root.ClevertreeMusicQueue;
})(typeof window !== "undefined" ? window : globalThis);
