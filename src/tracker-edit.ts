import {
    applyEdits, beatText, midiPitch, pitchName, plottedNotes, sourceOffsets, tracksOf,
    type Call, type Duration, type Edit, type Inspection, type PlottedNote, type Statement, type Track,
} from './song-edit.ts';
import { noteToken, recordedTrackNames, recordNotes, unshiftNotes, type TimedNote } from './song-recording-edit.ts';
import { trackCalls } from './track-playback.ts';
import { instrumentKey, trackerAlias, trackerCallAt, trackerCallKey, trackerVoiceMatches, type TrackerColumn } from './tracker-columns.ts';

type Instrument = TrackerColumn['instrument'];

function sourceCallKeys(song: Inspection) {
    return trackCalls(song.placements).map(trackerCallKey);
}

function recordingParents(song: Inspection, source: string) {
    const recorded = recordedTrackNames(song, source, sourceOffsets(source));
    return song.placements.map(placement => recorded.has(placement.track) ? placement.parent : undefined);
}

/** Gates matching the next distinct onset can be implied, including across page boundaries. */
export function impliedTrackerGates(notes: readonly PlottedNote[], lookup: (note: PlottedNote) => string): Set<number> {
    const nextByColumn = new Map<string, { onset: number; next?: number }>();
    const implied = new Set<number>();
    for (let i = notes.length - 1; i >= 0; i--) {
        const note = notes[i], key = lookup(note);
        let position = nextByColumn.get(key);
        if (!position || beatText(position.onset) !== beatText(note.time)) {
            position = { onset: note.time, next: position?.onset };
            nextByColumn.set(key, position);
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

function noteSource(notes: readonly TimedNote[], explicit: boolean, step = explicit ? '' : '0'): string {
    const pitches = notes.map(noteToken);
    if (explicit) return pitches.join(' ') + (step && step !== '0' ? '\n    ' + step : '');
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
    const prefixEnd = call.transpose_end === undefined ? close + 1 : offset(call.transpose_end) - start;
    const step = updates.step === undefined ? original.slice(prefixEnd) : ' ' + beatText(updates.step);
    return { start, end, text: signature + original.slice(open, prefixEnd) + step };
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
            text: '\n' + wait(beat - placement.beat) + '    ' + noteSource(entries, Boolean(song.explicit_timing)) + '\n' + wait(next.time - beat) };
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
        text: '\n    ' + (beat > cursor ? beatText(beat - cursor) + '\n    ' : '') + noteSource(entries, Boolean(song.explicit_timing)) + '\n' };
}

/** Promote an unused inline sound without creating a second copy of the instrument. */
function nameInlineInstrument(source: string, song: Inspection, offset: (byte: number) => number, instrument: Instrument) {
    const scope = /^inline:([^:]+):0$/.exec(instrument.key)?.[1];
    const track = scope && tracksOf(song).find(item => item.name === scope);
    const assignments = track ? track.body.flatMap(statement =>
        statement.Assignment?.target === 'track.instrument' && !statement.Assignment.value.Identifier
            ? [statement.Assignment] : []) : [];
    if (!track || assignments.length !== 1 || song.instruments.some(item =>
        item.key !== instrument.key && item.key.startsWith('inline:' + track.name + ':'))) {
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
    instrument: Instrument, notes: readonly TimedNote[], declaration = ''): { name: string; edits: Edit[] } {
    const names = new Set(song.program.statements.flatMap(item => [
        item.TrackDef?.name, item.ConstDecl?.name,
    ]));
    const prefix = instrument.key.startsWith('const:') ? instrument.name + '_part' : 'instrument_part';
    let name = prefix;
    for (let suffix = 2; names.has(name); suffix++) name = prefix + '_' + suffix;
    const first = song.program.statements.find(item => item.TrackCall && item.TrackCall.name !== 'library')?.TrackCall;
    const start = first ? offset(first.span_start) : source.length;
    const binding = instrument.key.startsWith('const:') ? '    track.instrument = ' + instrument.name + ';\n' : '';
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
        lines.push('    ' + noteSource(chord, Boolean(song.explicit_timing)));
        cursor = beat;
    }
    if (start === source.length) {
        return { name, edits: [{ start, end: start, text: '\n' + declaration + name + '();\n\ntrack ' + name + '() {\n' + binding + lines.join('\n') + '\n}\n' }] };
    }
    return { name, edits: [
        { start, end: start, text: declaration + name + '();\n' },
        { start: source.length, end: source.length,
            text: '\n\ntrack ' + name + '() {\n' + binding + lines.join('\n') + '\n}\n' },
    ] };
}

type TrackerEdit = {
    edits: Edit[];
    authored: Array<{ start: number; end: number }>;
    removed: Set<number>;
    removedMembers: Map<number, Set<number>>;
    voice?: TrackerColumn;
    entered: TimedNote[];
    instrument: string;
    destinations: Map<string, string>;
    editedSource: string;
};

/**
 * Use note origins as edit addresses. Mutations of a shared range automatically apply to every call.
 * For a new event inside a complex track, reuse the editor's zero-step child recording mechanism.
 */
export function planTrackerEdit(source: string, song: Inspection, column: TrackerColumn | undefined,
    entries: readonly TimedNote[], deleted: readonly PlottedNote[] = []): TrackerEdit {
    const offset = sourceOffsets(source), notes = plottedNotes(song);
    const owners = recordingParents(song, source);
    const callKeys = sourceCallKeys(song);
    const inColumn = new Set(column?.calls.map(call => call.index));
    const ownerOf = (note: PlottedNote) => {
        const index = note.origin.placement;
        return index === undefined ? undefined : owners[index] ?? index;
    };
    const lane = notes.filter(note => {
        if (!column || instrumentKey(song, note) !== column.instrument.key || !trackerVoiceMatches(column, midiPitch(note.pitch))) return false;
        const owner = ownerOf(note);
        return owner === undefined ? column.track === '' : inColumn.has(owner);
    });
    let destinationKey = column?.instrument.key ?? '';
    const destinations = new Map<string, string>();
    const steps = sourceSteps(song.program.statements);
    const calls = lookupCalls(song.program.statements);
    const replacements = new Map<number, { note: PlottedNote; chord: TimedNote[]; members: Set<number> }>();
    function replace(note: PlottedNote) {
        const group = replacements.get(note.source_start) ?? { note, chord: [], members: new Set<number>() };
        if (note.origin.chord_member !== undefined) group.members.add(note.origin.chord_member);
        replacements.set(note.source_start, group);
        return group;
    }
    const incoming = new Map<string, TimedNote[]>();
    for (const entry of [...entries].sort((a, b) => a.beat - b.beat)) {
        if (column && !trackerVoiceMatches(column, entry.pitch)) throw Error('This note belongs in a different drum voice.');
        if (!Number.isFinite(entry.beat) || entry.beat < 0 || entry.length <= 0) throw Error('Enter a valid beat and note length.');
        const time = beatText(entry.beat);
        const list = incoming.get(time) ?? [];
        list.push(column ? { ...entry, alias: trackerAlias(column, entry.pitch, entry.alias) } : entry);
        incoming.set(time, list);
    }
    for (const note of deleted) replace(note);

    const empty: TimedNote[] = [];
    for (const [time, chord] of incoming) {
        if (!column) throw Error('Select a Tracker column.');
        const call = trackerCallAt(column, chord[0].beat);
        const occupied = lane.filter(note => beatText(note.time) === time && ownerOf(note) === call?.index);
        if (!occupied.length) { empty.push(...chord); continue; }
        for (const note of occupied) {
            const previous = replacements.get(note.source_start);
            if (previous?.chord.length) throw Error('This paste targets the same shared note twice. Use Make Unique for separate edits.');
            replace(note);
        }
        const destination = occupied.at(-1)!;
        destinations.set(time, call ? callKeys[call.index] : '');
        replace(destination).chord = chord;
    }

    const explicit = Boolean(song.explicit_timing);
    const removed = new Set<number>();
    const removedMembers = new Map<number, Set<number>>();
    const edits: Edit[] = [...replacements.values()].map(({ note, chord, members }) => {
        if (!steps.has(note.source_start)) throw Error('This note has no editable source location.');
        const step = durationText(steps.get(note.source_start));
        const written = unshiftNotes(chord, note.origin.track_shift ?? 0);
        const start = offset(note.source_start), end = offset(note.source_end);
        if (members.size) {
            const siblings = notes.filter(sibling => sibling.source_start === note.source_start &&
                sibling.origin.placement === note.origin.placement && sibling.time === note.time);
            const keep = siblings.filter(sibling => !members.has(sibling.origin.chord_member!));
            if (keep.length) {
                if (members.has(0) && note.origin.pitch_target !== undefined) {
                    throw Error('Edit this chord’s reference note in Code to preserve its ^pitch target.');
                }
                if (chord.length && !explicit) throw Error('Convert the song to edit one Tracker voice in a chord.');
                const spans = siblings.map(sibling => sibling.origin.member_span?.map(offset));
                if (spans.some(span => !span)) throw Error('Use Code to edit this chord.');
                const slices = keep.map(sibling => {
                    const [first, last] = sibling.origin.member_span!.map(offset);
                    return source.slice(first,last);
                });
                const tail = source.slice(spans.at(-1)![1],end);
                const effective = slices.join(explicit ? ' ' : ', ');
                const prefix = chord.length ? noteSource(written, true) + ' ' : '';
                removedMembers.set(note.source_start, members);
                return { start, end, text: prefix + '[' + effective + tail };
            }
        }
        removed.add(note.source_start);
        return { start, end: chord.length ? end : afterSemicolon(source, end),
            text: chord.length ? noteSource(written, explicit, step) :
                (!explicit || (step && step !== '0')) ? '\n    ' + (step || '.') + '\n    ' : ' ' };
    });

    if (empty.length && column) {
        const first = empty[0].beat;
        const owner = trackerCallAt(column, first, true);
        if (!owner) {
            if (column.track === '') throw Error('Move these song-level notes into a track in Code before adding to this column.');
            const instrument = column.instrument;
            let created;
            if (instrument.key.startsWith('inline:')) {
                const named = nameInlineInstrument(source, song, offset, instrument);
                destinationKey = 'const:' + named.name;
                edits.push(named.change);
                created = prependSongTrack(source, song, offset, { name: named.name, key: destinationKey }, empty, named.declaration);
            } else {
                created = prependSongTrack(source, song, offset, instrument, empty);
            }
            edits.push(...created.edits);
            for (const note of empty) destinations.set(beatText(note.beat), trackerCallKey({ lane: created.name, occurrence: 0 }));
        } else {
            const ownerIndex = owner.index;
            const placement = song.placements[ownerIndex];
            const definition = tracksOf(song).find(track => track.name === placement.track)!;
            if (placement.generated) throw Error('This onset comes from a generated track call. Open its track in Code to extend it.');
            const relative = new Map<string, TimedNote[]>();
            for (const [time, chord] of incoming) {
                if (destinations.has(time)) continue;
                const target = trackerCallAt(column, chord[0].beat, true)!;
                if (target.index !== ownerIndex && (!trackerCallAt(column, chord[0].beat) ||
                    chord.some(note => note.beat + note.length > target.end) || song.placements[target.index].generated)) {
                    throw Error('Paste within a single editable track call to extend it.');
                }
                const shift = song.placements[target.index].beat - placement.beat;
                const at = beatText(chord[0].beat - shift);
                if (relative.has(at)) throw Error('This paste targets the same shared row twice. Use Make Unique for separate edits.');
                const pitchShift = (song.placements[target.index].pitch_shift ?? 0) - (placement.pitch_shift ?? 0);
                relative.set(at, unshiftNotes(chord, pitchShift).map(note => ({ ...note, beat: note.beat - shift })));
                destinations.set(time, callKeys[target.index]);
            }
            const entries = [...relative.values()].flat().sort((a, b) => a.beat - b.beat);
            const callChanges = new Map<Call, { step?: number; gate?: number }>();
            let leadIn = 0;
            if (entries[0].beat < placement.beat) {
                leadIn = placement.beat - entries[0].beat;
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
            const end = Math.max(...entries.map(note => note.beat + note.length));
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
            const direct = leadIn === 0 && insertAtTrackBoundary(source, song, offset, definition, ownerIndex, lane,
                unshiftNotes(entries, placement.pitch_shift ?? 0));
            if (direct) edits.push(direct);
            else {
                const binding = column.instrument.key.startsWith('const:') ? column.instrument.name : '';
                edits.push(...recordNotes(source, song, offset, { track: placement.track, placement: ownerIndex },
                    entries, { instrument: binding, wait: leadIn }));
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
    return { edits: ordered, authored, removed, removedMembers, voice: column, entered: [...entries],
        instrument: destinationKey, destinations, editedSource: applyEdits(source, ordered) };
}

export function validateTrackerEdit(before: Inspection, after: Inspection, plan: TrackerEdit) {
    const beforeNotes = plottedNotes(before), afterNotes = plottedNotes(after);
    const beforeCalls = sourceCallKeys(before), afterCalls = sourceCallKeys(after);
    const afterOwners = recordingParents(after, plan.editedSource);
    const key = (song: Inspection, calls: string[], note: PlottedNote) => JSON.stringify([
        beatText(note.time), midiPitch(note.pitch), beatText(note.gate), beatText(note.velocity),
        instrumentKey(song, note), note.origin.placement === undefined ? '' : calls[note.origin.placement],
    ]);
    const expected = new Map<string, number>();
    for (const note of beforeNotes) {
        if (plan.removed.has(note.source_start) || (note.origin.chord_member !== undefined &&
            plan.removedMembers.get(note.source_start)?.has(note.origin.chord_member))) continue;
        const hash = key(before, beforeCalls, note);
        expected.set(hash, (expected.get(hash) ?? 0) + 1);
    }
    for (const note of afterNotes) {
        const hash = key(after, afterCalls, note), count = expected.get(hash) ?? 0;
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
        const actual = afterNotes.filter(note => {
            if (beatText(note.time) !== at || instrumentKey(after, note) !== plan.instrument ||
                (plan.voice && !trackerVoiceMatches(plan.voice, midiPitch(note.pitch)))) return false;
            const index = note.origin.placement;
            const call = index === undefined ? '' : afterCalls[afterOwners[index] ?? index];
            return call === plan.destinations.get(at);
        }).map(note => midiPitch(note.pitch)).sort((a, b) => a - b);
        pitches.sort((a, b) => a - b);
        if (actual.length !== pitches.length || actual.some((pitch, index) => pitch !== pitches[index])) {
            throw Error('The new notes do not fit this instrument at the selected beat. Check the track call and instrument in Code.');
        }
    }
}
