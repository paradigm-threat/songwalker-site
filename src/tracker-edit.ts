import {
    beatText, midiPitch, pitchName, plottedNotes, sourceOffsets, tracksOf,
    type Call, type Duration, type Edit, type Inspection, type PlottedNote, type Statement, type Track,
} from './song-edit.ts';
import { recordNotes, type TimedNote } from './song-recording-edit.ts';

export type TrackerInstrument = Inspection['instruments'][number];

export function instrumentKey(song: Inspection, note: PlottedNote): string {
    return song.instruments[note.origin.instrument ?? 0]?.key ?? 'default';
}

export function trackerInstruments(song: Inspection, notes: readonly PlottedNote[]): TrackerInstrument[] {
    const used = new Set(notes.map(note => instrumentKey(song, note)));
    const columns = song.instruments.filter(item => used.has(item.key) || item.key !== 'default');
    return columns.length ? columns : [{ key: 'default', name: 'Default instrument' }];
}

/** Gates matching the next distinct onset can be implied, including across page boundaries. */
export function impliedTrackerGates(notes: readonly PlottedNote[], lookup: (note: PlottedNote) => string): Set<number> {
    const nextByInstrument = new Map<string, { onset: number; next?: number }>();
    const implied = new Set<number>();
    for (let i = notes.length - 1; i >= 0; i--) {
        const note = notes[i], key = lookup(note);
        let position = nextByInstrument.get(key);
        if (!position || beatText(position.onset) !== beatText(note.time)) {
            position = { onset: note.time, next: position?.onset };
            nextByInstrument.set(key, position);
        }
        if (position.next !== undefined && beatText(note.time + note.gate) === beatText(position.next)) {
            implied.add(note.index);
        }
    }
    return implied;
}

function durationText(duration?: Duration): string {
    if (!duration) return '';
    if (duration.Beats !== undefined) return beatText(duration.Beats);
    if (duration.Fraction) return duration.Fraction.join('/');
    if (duration.Inverse !== undefined) return '1/' + duration.Inverse;
    return '.'.repeat(duration.Dots ?? 1);
}

function explicitBeats(duration?: Duration): number {
    if (duration?.Dots) throw Error('Use an explicit beat count on this call to extend it from Tracker.');
    return duration?.Beats ?? (duration?.Fraction ? duration.Fraction[0] / duration.Fraction[1]
        : duration?.Inverse ? 1 / duration.Inverse : 0);
}

function afterSemicolon(source: string, end: number) {
    return end + (/^[ \t]*;/.exec(source.slice(end))?.[0].length ?? 0);
}

function noteSource(notes: readonly TimedNote[], step = '0'): string {
    const pitches = notes.map(note =>
        pitchName(note.pitch) + '*' + beatText(note.velocity) + '@' + beatText(note.length));
    return (pitches.length === 1 ? pitches[0] : '[' + pitches.join(', ') + ']') + (step ? ' ' + step : '');
}

function sourceSteps(statements: readonly Statement[], steps = new Map<number, Duration | undefined>()) {
    for (const statement of statements) {
        const note = statement.NoteEvent ?? statement.Chord;
        if (note) steps.set(note.span_start, note.step_duration ?? undefined);
        if (statement.ForLoop) sourceSteps(statement.ForLoop.body, steps);
        if (statement.TrackDef) sourceSteps(statement.TrackDef.body, steps);
    }
    return steps;
}

function lookupCalls(statements: readonly Statement[], calls = new Map<number, Call>()) {
    for (const statement of statements) {
        if (statement.TrackCall) calls.set(statement.TrackCall.span_start, statement.TrackCall);
        if (statement.TrackDef) lookupCalls(statement.TrackDef.body, calls);
        if (statement.ForLoop) lookupCalls(statement.ForLoop.body, calls);
    }
    return calls;
}

function editCall(source: string, offset: (byte: number) => number, call: Call,
    updates: { step?: number; gate?: number }): Edit {
    const start = offset(call.span_start), end = offset(call.span_end);
    const original = source.slice(start, end);
    const close = original.lastIndexOf(')'), open = original.indexOf('(');
    if (close < open || open < 0) throw Error('The track call changed.');
    let signature = original.slice(0, open);
    if (updates.gate !== undefined) signature = signature.replace(/@.*$/, '') + '@' + beatText(updates.gate);
    const step = updates.step === undefined ? original.slice(close + 1) : ' ' + beatText(updates.step);
    return { start, end, text: signature + original.slice(open, close + 1) + step };
}

/** Flat paths can be edited in their function directly. Calls and switched bindings use the isolated child. */
function insertAtTrackBoundary(source: string, song: Inspection, offset: (byte: number) => number, definition: Track,
    placementId: number, lane: readonly PlottedNote[], entries: readonly TimedNote[]): Edit | undefined {
    const beat = entries[0].beat;
    if (entries.some(note => note.beat !== beat)) return;
    const placement = song.placements[placementId];
    const timed = definition.body.filter(item => item.NoteEvent || item.Chord || item.Rest || item.TrackCall || item.ForLoop);
    const openingRest = timed[0]?.Rest;
    const afterRest = timed[1]?.NoteEvent ?? timed[1]?.Chord;
    const next = afterRest && lane.find(item => item.origin.placement === placementId && item.source_start === afterRest.span_start);
    if (openingRest && next && placement.beat <= beat && beat < next.time && !definition.body.some(item =>
        item.Assignment && item.Assignment.span_start > openingRest.span_start && item.Assignment.span_start < next.source_start)) {
        const wait = (beats: number) => beats > 0 ? '    ' + beatText(beats) + '\n' : '';
        return { start: offset(openingRest.span_start), end: afterSemicolon(source, offset(openingRest.span_end)),
            text: '\n' + wait(beat - placement.beat) + '    ' + noteSource(entries) + '\n' + wait(next.time - beat) };
    }
    const lastTimed = timed.at(-1);
    const last = lastTimed?.NoteEvent ?? lastTimed?.Chord;
    const prior = last && lane.find(item => item.origin.placement === placementId && item.source_start === last.span_start);
    if (prior?.origin.step === undefined || definition.body.some(item =>
        item.Assignment && item.Assignment.span_start > prior.source_start)) return;
    const cursor = prior.time + prior.origin.step;
    if (beat < cursor) return;
    const end = offset(definition.span_end) - 1;
    return { start: end, end,
        text: '\n    ' + (beat > cursor ? beatText(beat - cursor) + '\n    ' : '') + noteSource(entries) + '\n' };
}

/** Promote an unused inline sound without creating a second copy of the instrument. */
function nameInlineInstrument(source: string, song: Inspection, offset: (byte: number) => number, column: TrackerInstrument) {
    const scope = /^inline:([^:]+):0$/.exec(column.key)?.[1];
    const track = scope && tracksOf(song).find(item => item.name === scope);
    const assignments = track ? track.body.flatMap(statement =>
        statement.Assignment?.target === 'track.instrument' && !statement.Assignment.value.Identifier
            ? [statement.Assignment] : []) : [];
    if (!track || assignments.length !== 1 || song.instruments.some(item =>
        item.key !== column.key && item.key.startsWith('inline:' + track.name + ':'))) {
        throw Error('Give this inline instrument a song-level name in Code before entering its first note.');
    }
    const assignment = assignments[0];
    const start = offset(assignment.span_start), end = offset(assignment.span_end);
    const statement = source.slice(start, end);
    const expression = statement.slice(statement.indexOf('=') + 1).trim();
    const used = new Set(song.program.statements.flatMap(item => [item.ConstDecl?.name, item.TrackDef?.name]));
    const base = track.name + '_instrument';
    let name = base;
    for (let suffix = 2; used.has(name); suffix++) name = base + '_' + suffix;
    return { name, declaration: 'const ' + name + ' = ' + expression + ';\n',
        change: { start, end, text: 'track.instrument = ' + name } };
}

function prependSongTrack(source: string, song: Inspection, offset: (byte: number) => number,
    column: TrackerInstrument, notes: readonly TimedNote[], declaration = ''): Edit[] {
    const names = new Set(song.program.statements.flatMap(item => [
        item.TrackDef?.name, item.ConstDecl?.name,
    ]));
    const prefix = column.key.startsWith('const:') ? column.name + '_part' : 'instrument_part';
    let name = prefix;
    for (let suffix = 2; names.has(name); suffix++) name = prefix + '_' + suffix;
    const first = song.program.statements.find(item => item.TrackCall && item.TrackCall.name !== 'library')?.TrackCall;
    const start = first ? offset(first.span_start) : source.length;
    const binding = column.key.startsWith('const:') ? '    track.instrument = ' + column.name + ';\n' : '';
    const lines: string[] = [];
    let cursor = 0;
    const byBeat = new Map<number, TimedNote[]>();
    for (const note of notes) {
        const at = byBeat.get(note.beat) ?? [];
        at.push(note);
        byBeat.set(note.beat, at);
    }
    for (const [beat, chord] of byBeat) {
        if (beat > cursor) lines.push('    ' + beatText(beat - cursor));
        lines.push('    ' + noteSource(chord));
        cursor = beat;
    }
    if (start === source.length) {
        return [{ start, end: start, text: '\n' + declaration + name + '();\n\ntrack ' + name + '() {\n' + binding + lines.join('\n') + '\n}\n' }];
    }
    return [
        { start, end: start, text: declaration + name + '();\n' },
        { start: source.length, end: source.length,
            text: '\n\ntrack ' + name + '() {\n' + binding + lines.join('\n') + '\n}\n' },
    ];
}

type TrackerEdit = {
    edits: Edit[];
    authored: Array<{ start: number; end: number }>;
    removed: Set<number>;
    entered: TimedNote[];
    column: string;
};

/**
 * Use note origins as edit addresses. Mutations of a shared range automatically apply to every call.
 * For a new event inside a complex track, reuse the editor's zero-step child recording mechanism.
 */
export function planTrackerEdit(source: string, song: Inspection, column: TrackerInstrument,
    entries: readonly TimedNote[], deleted: readonly PlottedNote[] = []): TrackerEdit {
    const offset = sourceOffsets(source), notes = plottedNotes(song);
    const lane = notes.filter(note => instrumentKey(song, note) === column.key);
    let destinationKey = column.key;
    const steps = sourceSteps(song.program.statements);
    const calls = lookupCalls(song.program.statements);
    const replacements = new Map<number, { note: PlottedNote; chord: TimedNote[] }>();
    const incoming = new Map<string, TimedNote[]>();
    for (const entry of [...entries].sort((a, b) => a.beat - b.beat)) {
        if (!Number.isFinite(entry.beat) || entry.beat < 0 || entry.length <= 0) throw Error('Enter a valid beat and note length.');
        const time = beatText(entry.beat);
        const list = incoming.get(time) ?? [];
        list.push(entry);
        incoming.set(time, list);
    }
    const deleting = new Set(deleted.map(note => note.index));
    for (const note of deleted) {
        if (note.origin.chord_member !== undefined
            && notes.some(sibling => sibling.source_start === note.source_start && sibling.time === note.time && !deleting.has(sibling.index))) {
            throw Error('Use the note details to remove one member of a chord.');
        }
        replacements.set(note.source_start, { note, chord: [] });
    }

    const empty: TimedNote[] = [];
    for (const [time, chord] of incoming) {
        const occupied = lane.filter(note => beatText(note.time) === time);
        if (!occupied.length) { empty.push(...chord); continue; }
        for (const note of occupied) {
            const previous = replacements.get(note.source_start);
            if (previous?.chord.length) throw Error('This paste targets the same shared note twice. Use Make Unique for separate edits.');
            replacements.set(note.source_start, { note, chord: [] });
        }
        const destination = occupied.at(-1)!;
        replacements.set(destination.source_start, { note: destination, chord });
    }

    const edits: Edit[] = [...replacements.values()].map(({ note, chord }) => {
        if (!steps.has(note.source_start)) throw Error('This note has no editable source location.');
        const step = durationText(steps.get(note.source_start));
        const end = offset(note.source_end);
        return { start: offset(note.source_start), end: chord.length ? end : afterSemicolon(source, end),
            text: chord.length ? noteSource(chord, step) : '\n    ' + (step || '.') + '\n    ' };
    });

    if (empty.length) {
        const first = empty[0].beat;
        const owner = lane.filter(note => note.time < first).at(-1) ?? lane[0];
        let ownerIndex = owner?.origin.placement;
        if (ownerIndex === undefined) {
            if (owner) throw Error('This sound is played from source the Tracker cannot extend. Open the note in Code.');
            if (column.key.startsWith('inline:')) {
                const named = nameInlineInstrument(source, song, offset, column);
                destinationKey = 'const:' + named.name;
                edits.push(named.change, ...prependSongTrack(source, song, offset,
                    { name: named.name, key: destinationKey }, empty, named.declaration));
            } else {
                edits.push(...prependSongTrack(source, song, offset, column, empty));
            }
        } else {
            // Repeated entry extends the same owner rather than nesting Tracker helpers on every edit.
            let placement = song.placements[ownerIndex];
            let definition = tracksOf(song).find(track => track.name === placement.track)!;
            if (placement.parent !== undefined && source.slice(offset(definition.span_start), offset(definition.span_end)).includes('\n    // Tracker notes\n')) {
                ownerIndex = placement.parent;
                placement = song.placements[ownerIndex];
                definition = tracksOf(song).find(track => track.name === placement.track)!;
            }
            const later = song.placements.findIndex(item =>
                item.track === placement.track && item.beat > placement.beat && item.beat <= first && first < item.end_beat);
            if (later >= 0) { ownerIndex = later; placement = song.placements[later]; }
            if (placement.generated) throw Error('This onset comes from a generated track call. Open its track in Code to extend it.');
            const callChanges = new Map<Call, { step?: number; gate?: number }>();
            let leadIn = 0;
            if (first < placement.beat) {
                leadIn = placement.beat - first;
                const roots = song.placements.filter(item => item.parent === undefined);
                const track = placement.track;
                if (roots[0]?.track === track || song.placements.some(item =>
                    item.track === track && (item.parent !== undefined || item.generated))) {
                    throw Error('Extending this shared track earlier would shift a nested call or move a call before song start.');
                }
                for (let root = 0; root < roots.length; root++) {
                    const item = roots[root], next = roots[root + 1];
                    const shift = item.track === track ? leadIn : 0;
                    const nextShift = next?.track === track ? leadIn : 0;
                    if (!shift && !nextShift) continue;
                    const call = calls.get(item.source_start);
                    const step = (next?.beat ?? song.cursor_beat) - item.beat + shift - nextShift;
                    if (!call || step < 0) throw Error('Extending this track earlier would shift another call. Adjust its wait in Code.');
                    const gate = shift && call.play_duration ? explicitBeats(call.play_duration) + shift : undefined;
                    callChanges.set(call, { step, gate });
                }
            }
            const end = Math.max(...empty.map(note => note.beat + note.length));
            for (let index: number | undefined = ownerIndex; index !== undefined;) {
                const item: Inspection['placements'][number] = song.placements[index];
                const call = calls.get(item.source_start);
                if (call?.play_duration && end > item.beat + explicitBeats(call.play_duration) + 0.000001) {
                    const gate = end - item.beat;
                    const moved = index === ownerIndex && leadIn > 0;
                    callChanges.set(call, { ...callChanges.get(call), gate: gate + (moved ? leadIn : 0) });
                }
                index = item.parent;
            }
            edits.push(...[...callChanges].map(([call, change]) => editCall(source, offset, call, change)));
            const direct = leadIn === 0 && insertAtTrackBoundary(source, song, offset, definition, ownerIndex, lane, empty);
            if (direct) edits.push(direct);
            else {
                const binding = column.key.startsWith('const:') ? column.name : '';
                edits.push(...recordNotes(source, song, offset, { track: placement.track, placement: ownerIndex },
                    empty, { instrument: binding, wait: leadIn }));
            }
        }
    }

    // Monaco applies one nonoverlapping transaction. Combine a prefix insertion with a replacement at that boundary.
    const combined = new Map<number, Edit>();
    for (const edit of edits) {
        const prior = combined.get(edit.start);
        if (!prior) { combined.set(edit.start, edit); continue; }
        if (prior.end === edit.start) combined.set(edit.start, { ...edit, text: prior.text + edit.text });
        else if (edit.end === edit.start) combined.set(edit.start, { ...prior, text: edit.text + prior.text });
        else throw Error('Edit the overlapping source statements in Code.');
    }
    const ordered = [...combined.values()].sort((a, b) => a.start - b.start);
    const encoder = new TextEncoder();
    const authored: TrackerEdit['authored'] = [];
    let preceding = 0, byte = 0;
    for (const edit of ordered) {
        byte += encoder.encode(source.slice(preceding, edit.start)).length;
        const end = byte + encoder.encode(edit.text).length;
        authored.push({ start: byte, end });
        byte = end;
        preceding = edit.end;
    }
    return { edits: ordered, authored, removed: new Set(replacements.keys()), entered: [...entries], column: destinationKey };
}

export function validateTrackerEdit(before: Inspection, after: Inspection, plan: TrackerEdit) {
    const beforeNotes = plottedNotes(before), afterNotes = plottedNotes(after);
    const key = (song: Inspection, note: PlottedNote) => [
        beatText(note.time), midiPitch(note.pitch), beatText(note.gate), beatText(note.velocity), instrumentKey(song, note), note.track,
    ].join('|');
    const expected = new Map<string, number>();
    for (const note of beforeNotes) {
        if (plan.removed.has(note.source_start)) continue;
        const hash = key(before, note);
        expected.set(hash, (expected.get(hash) ?? 0) + 1);
    }
    for (const note of afterNotes) {
        const hash = key(after, note), count = expected.get(hash) ?? 0;
        if (count) {
            if (count === 1) expected.delete(hash);
            else expected.set(hash, count - 1);
        } else if (!plan.authored.some(span => span.start <= note.source_start && note.source_start < span.end)) {
            throw Error('Extending this call would expose another note. Review the call gate in Code.');
        }
    }
    if (expected.size) throw Error('This edit would move or change another note. Review the track timing in Code.');
    const wanted = new Map<string, number[]>();
    for (const note of plan.entered) {
        const at = beatText(note.beat), pitches = wanted.get(at) ?? [];
        pitches.push(note.pitch);
        wanted.set(at, pitches);
    }
    for (const [at, pitches] of wanted) {
        const actual = afterNotes.filter(note => beatText(note.time) === at && instrumentKey(after, note) === plan.column)
            .map(note => midiPitch(note.pitch)).sort((a, b) => a - b);
        pitches.sort((a, b) => a - b);
        if (actual.length !== pitches.length || actual.some((pitch, index) => pitch !== pitches[index])) {
            throw Error('The new notes do not fit this instrument at the selected beat. Check the track call and instrument in Code.');
        }
    }
}
