import { beatText, sourceOffsets, tracksOf, type Call, type Edit, type Inspection } from './song-edit.ts';

type Clip = { id: number; call: Call; beat: number; text: string };
export type Phrase = { id: string; name: string; text: string };
export type ArrangementEdit = { edits: Edit[]; phrase: Phrase; beat: number; validate: (after: Inspection) => void };
const near = (a: number, b: number) => Math.abs(a - b) < 0.00002;
const waitName = /^arrange_wait(?:_\d+)?$/;

export function isArrangementWait(song: Inspection, name: string) {
    return waitName.test(name) && tracksOf(song).some(track =>
        track.name === name && !track.params.length && !track.body.length);
}

function callText(source: string, offset: (byte: number) => number, call: Call) {
    const start = offset(call.span_start);
    const text = source.slice(start, offset(call.span_end));
    const end = call.transpose_end === undefined ? text.lastIndexOf(')') + 1 : offset(call.transpose_end) - start;
    if (end <= 0) throw Error('The phrase call has changed.');
    return text.slice(0, end);
}

function callGroups(source: string, song: Inspection) {
    const offset = sourceOffsets(source);
    const roots = new Map(song.placements.flatMap((placement, id) =>
        placement.parent === undefined && !placement.generated ? [[placement.source_start, id] as const] : []));
    const groups: Clip[][] = [];
    let group: Clip[] | undefined;
    for (const statement of song.program.statements) {
        const call = statement.TrackCall;
        const id = call && roots.get(call.span_start);
        if (!call || id === undefined) {
            if (!('Comment' in statement)) group = undefined;
            continue;
        }
        if (!group) {
            group = [];
            groups.push(group);
        }
        group.push({ id, call, beat: song.placements[id].beat, text: callText(source, offset, call) });
    }
    return groups;
}

export function arrangementPhrases(source: string, song: Inspection): Phrase[] {
    const phrases = new Map<string, Phrase>();
    for (const clip of callGroups(source, song).flat()) {
        if (!isArrangementWait(song, clip.call.name)) {
            phrases.set(clip.text, { id: clip.text, name: clip.call.name, text: clip.text });
        }
    }
    for (const track of tracksOf(song)) {
        if (track.params.some(param => !track.defaults?.some(([name]) => name === param)) ||
            isArrangementWait(song, track.name)) continue;
        const text = track.name + '()';
        if (![...phrases.values()].some(phrase => phrase.name === track.name)) {
            phrases.set(text, { id: text, name: track.name, text });
        }
    }
    return [...phrases.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function families(song: Inspection, root?: number) {
    const family = new Set<number>();
    for (const [id, item] of song.placements.entries()) {
        if (id === root || item.parent !== undefined && family.has(item.parent)) family.add(id);
    }
    return family;
}

function scheduleEvents(song: Inspection, root?: number, sectionOnly = false) {
    const family = families(song, root);
    const originBeat = sectionOnly && root !== undefined ? song.placements[root].beat : 0;
    const routes = new Map(song.score.events.flatMap(event =>
        event.kind.EffectRoute ? [[event.kind.EffectRoute.id, event.kind.EffectRoute.effects] as const] : []));
    return song.score.events.flatMap((event, index) => {
        const owner = song.origins[index]?.placement;
        const note = event.kind.Note;
        const local = owner !== undefined && family.has(owner);
        if (sectionOnly ? !local : local && !event.kind.SongWrite) return [];
        const time = beatText(event.time - originBeat);
        if (note) {
            const { source_start: _start, source_end: _end, instrument, state, ...tones } = note;
            const { voice_id: _voice, chip_id: _chip, ...config } = instrument as typeof instrument & { voice_id?: number; chip_id?: number };
            const { effect_route: route, ...settings } = state ?? {};
            return [JSON.stringify([time, event.track_name, { ...tones, gate: beatText(tones.gate) }, config, settings, routes.get(route ?? -1)])];
        }
        if (event.kind.SongWrite || event.kind.SetProperty) return [JSON.stringify([time, event.kind])];
        return [];
    });
}

export function planArrangementEdit(source: string, song: Inspection, subject: number | Phrase, requestedBeat: number): ArrangementEdit {
    const beat = Number(beatText(requestedBeat));
    if (!Number.isFinite(beat) || beat < 0) throw Error('Choose a position at or after beat 1.');
    const groups = callGroups(source, song);
    const move = typeof subject === 'number' ? groups.flat().find(clip => clip.id === subject) : undefined;
    if (typeof subject === 'number' && (!move || isArrangementWait(song, move.call.name))) {
        throw Error('Select a directly editable phrase on the main timeline.');
    }
    const phrase = move ? { id: move.text, name: move.call.name, text: move.text } : subject as Phrase;
    if (!move && !arrangementPhrases(source, song).some(item => item.id === phrase.id)) throw Error('Choose an existing phrase.');
    if (move && near(move.beat, beat)) return { edits: [], phrase, beat, validate() {} };

    const group = move ? groups.find(items => items.includes(move)) :
        [...groups].reverse().find(items => items[0].beat <= beat) ?? groups[0];
    const begin = group?.[0].beat ?? song.cursor_beat;
    const following = group && groups[groups.indexOf(group) + 1];
    const last = group?.at(-1)?.call.span_end ?? -1;
    // A root property or declaration after this run may affect already sounding notes.
    const bound = following?.[0].beat ?? (song.program.statements.some(statement =>
        (statement.Assignment?.span_start ?? statement.ConstDecl?.span_start ?? -1) > last) && group
        ? song.cursor_beat : Infinity);
    if (beat < begin - 0.00002 || beat > bound + 0.00002) {
        throw Error('That position crosses a separate scheduling block. Move this call in Code to place it there.');
    }

    const names = tracksOf(song).map(track => track.name);
    let wait = names.find(name => isArrangementWait(song, name));
    const used = new Set(names);
    let helper = '';
    if (!wait) {
        wait = 'arrange_wait';
        for (let i = 2; used.has(wait); i++) wait = 'arrange_wait_' + i;
        helper = '\ntrack ' + wait + '() {}\n';
    }
    const offset = sourceOffsets(source);
    const ordered = (group ?? []).filter(clip => clip !== move && !isArrangementWait(song, clip.call.name))
        .map(clip => ({ name: clip.call.name, text: clip.text, beat: clip.beat, id: clip.id }));
    ordered.push({ name: phrase.name, text: phrase.text, beat, id: -1 });
    ordered.sort((a, b) => a.beat - b.beat || (a.id < 0 ? Infinity : a.id) - (b.id < 0 ? Infinity : b.id));

    const baseline = Number(song.score.events.find(event => event.kind.SetProperty?.target === 'song.beatsPerMinute')
        ?.kind.SetProperty?.value ?? 120);
    const tempos = song.score.events.flatMap(event => event.kind.SongWrite?.property === 'song.beatsPerMinute'
        ? [{ beat: event.time, bpm: event.kind.SongWrite.value }] : []).reverse();
    const tempoAt = (position: number) => tempos.find(event => event.beat <= position)?.bpm ?? baseline;
    const waitBetween = (start: number, end: number) => {
        const step = beatText(Math.max(0, end - start) * tempoAt(start) / baseline);
        return step === '0' ? '' : ' ' + step;
    };
    const end = Number.isFinite(bound) ? bound : Math.max(song.cursor_beat, ordered.at(-1)!.beat);
    const prefix = waitBetween(begin, ordered[0].beat);
    const lines = ordered.map((item, index) => item.text + waitBetween(item.beat, ordered[index + 1]?.beat ?? end));
    if (prefix) lines.unshift(wait + '()' + prefix);
    const edits: Edit[] = [];
    const separator = ';\n';
    if (group) {
        // Put new calls into the existing statement slots so comments and formatting between them survive.
        group.forEach((clip, index) => {
            const start = offset(clip.call.span_start);
            let end = offset(clip.call.span_end);
            const text = index === group.length - 1 ? lines.slice(index).join(separator) : lines[index] ?? '';
            if (!text) end += /^[ \t]*;/.exec(source.slice(end))?.[0].length ?? 0;
            edits.push({ start, end, text });
        });
    } else {
        edits.push({ start: source.length, end: source.length, text: '\n' + lines.join(separator) + ';\n' });
    }
    if (prefix && helper) {
        const lastEdit = edits.at(-1);
        if (lastEdit?.end === source.length) lastEdit.text += '\n' + helper;
        else edits.push({ start: source.length, end: source.length, text: helper });
    }

    const others = song.placements.filter((item, id) =>
        item.parent === undefined && id !== move?.id && !isArrangementWait(song, item.track));
    return { edits, phrase, beat, validate(after) {
        const roots = after.placements.flatMap((item, id) =>
            item.parent === undefined && !isArrangementWait(after, item.track) ? [{ item, id }] : []);
        const placed = roots.filter(({ item }) => item.track === phrase.name && near(item.beat, beat));
        for (const added of placed) {
            if (move && !near(added.item.end_beat - added.item.beat,
                song.placements[move.id].end_beat - move.beat)) continue;
            const remaining = roots.filter(root => root.id !== added.id);
            if (remaining.length !== others.length || remaining.some(({ item }, index) =>
                item.track !== others[index].track || !near(item.beat, others[index].beat) ||
                !near(item.end_beat, others[index].end_beat))) continue;
            const beforeEvents = scheduleEvents(song, move?.id);
            const afterEvents = scheduleEvents(after, added.id);
            if (beforeEvents.length !== afterEvents.length || beforeEvents.some((item, index) => item !== afterEvents[index])) continue;
            if (move) {
                const from = scheduleEvents(song, move.id, true);
                const to = scheduleEvents(after, added.id, true);
                if (from.length !== to.length || from.some((item, index) => item !== to[index])) continue;
                const inner = (score: Inspection, root: number) => [...families(score, root)].map(id => {
                    const clip = score.placements[id];
                    const start = score.placements[root].beat;
                    return [clip.track, beatText(clip.beat - start), beatText(clip.end_beat - start)];
                });
                if (JSON.stringify(inner(song, move.id)) !== JSON.stringify(inner(after, added.id))) continue;
            }
            return;
        }
        throw Error('That edit would change other calls or scheduled settings. Adjust the position or edit the call in Code.');
    } };
}
