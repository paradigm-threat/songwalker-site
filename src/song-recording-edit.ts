import { beatText, insertPhrase, midiPitch, pitchName, plottedNotes, tracksOf, type Edit, type Inspection, type Placement } from './song-edit.ts';

export type TimedNote = { beat: number; pitch: number; velocity: number; length: number; alias?: string };
export type RecordingTarget = { track: string; placement: number; instrument?: string; voice?: number };

export function recordedNoteStart(beat: number, takeStart: number, quantize: boolean): number {
    return quantize ? Math.max(takeStart, Math.round(beat * 4) / 4) : beat;
}

const recordingMarker = '    // Recorded notes';
const trackerMarker = '    // Tracker notes';

export function unshiftNotes(notes: readonly TimedNote[], shift: number): TimedNote[] {
    return notes.map(note => note.alias || shift === 0 ? note : { ...note, pitch: note.pitch - shift });
}

export function noteToken(note: TimedNote): string {
    return (note.alias ?? pitchName(note.pitch)) + '*' + beatText(note.velocity) + '@' + beatText(note.length);
}

function formatRecording(name: string, start: number, notes: readonly TimedNote[], trackerInstrument?: string) {
    const lines: string[] = [trackerInstrument === undefined ? recordingMarker : trackerMarker];
    if (trackerInstrument) lines.push('    track.instrument = ' + trackerInstrument + ';');
    let time = start;
    for (const note of [...notes].sort((a, b) => a.beat - b.beat)) {
        const wait = note.beat - time;
        if (!Number.isFinite(wait) || wait < -0.000001 || !Number.isFinite(note.length) || note.length <= 0) {
            throw Error('Recorded notes must have a valid time inside the selected track call.');
        }
        if (wait > 0.000001) lines.push('    ' + beatText(wait));
        lines.push('    ' + noteToken(note));
        time = note.beat;
    }
    return `track ${name}() {
${lines.join('\n')}
}`;
}

export function recordedTrackNames(song: Inspection, source: string, offset: (byte: number) => number) {
    return new Set(tracksOf(song).filter(track => {
        const definition = source.slice(offset(track.span_start), offset(track.span_end));
        return [recordingMarker, trackerMarker].some(marker =>
            definition.startsWith('track ' + track.name + '() {\n' + marker + '\n'));
    }).map(track => track.name));
}

export function recordNotes(source: string, song: Inspection, offset: (byte: number) => number,
    target: RecordingTarget, notes: readonly TimedNote[], tracker?: { instrument: string; wait?: number }): Edit[] {
    const call = song.placements[target.placement];
    const definitions = tracksOf(song);
    const definition = definitions.find(track => track.name === target.track);
    if (!call || !definition || call.track !== target.track || call.generated) {
        throw Error('Select a track call with editable source.');
    }
    if (!notes.length || notes.length > 2048) throw Error('Record between 1 and 2,048 notes in one pass.');

    const written = unshiftNotes(notes, call.pitch_shift ?? 0);
    const recorded = recordedTrackNames(song, source, offset);
    const priorIndex = tracker?.wait ? -1 : song.placements.findIndex(placement =>
        placement.parent === target.placement && placement.beat === call.beat &&
        (tracker ? placement.track.startsWith(definition.name + '_notes') : recorded.has(placement.track)));
    if (priorIndex !== -1) {
        const child = song.placements[priorIndex];
        const previous = definitions.find(track => track.name === child.track)!;
        const start = offset(previous.span_start), end = offset(previous.span_end);
        const original = unshiftNotes(
            plottedNotes(song).filter(note => note.origin.placement === priorIndex).map(note => ({
                beat: note.time, pitch: midiPitch(note.pitch), velocity: note.velocity, length: note.gate, alias: note.origin.alias,
            })),
            child.pitch_shift ?? 0,
        );
        // Preserve hand-written code and comments if the author changed the recording function.
        if (source.slice(start, end) === formatRecording(child.track, call.beat, original, tracker?.instrument)) {
            return [{ start, end, text: formatRecording(child.track, call.beat, [...original, ...written], tracker?.instrument) }];
        }
    }
    const brace = offset(definition.span_end) - 1;
    const firstTimed = definition.body.find(statement => !statement.Assignment && !statement.ConstDecl && !('Comment' in statement));
    const boundary = Object.values(firstTimed ?? {}).find(value => value && 'span_start' in value)?.span_start;
    const insertion = boundary === undefined ? brace : offset(boundary);
    if (insertion > brace || source[brace] !== '}') throw Error('Choose an editable track entry in Code.');

    const trackNames = new Set(definitions.map(track => track.name));
    const base = definition.name + (tracker ? '_notes' : '_recorded');
    let name = base;
    for (let index = 2; trackNames.has(name); index++) name = base + '_' + index;
    // Keep the original body clock and instrument separate from the child notes.
    const wait = tracker?.wait ?? 0;
    const padding = wait ? beatText(wait) + '\n    ' : '';
    return [
        { start: insertion, end: insertion, text: '\n    ' + name + '();\n    ' + padding },
        { start: source.length, end: source.length,
            text: '\n\n' + formatRecording(name, call.beat - wait, written, tracker?.instrument) + '\n' },
    ];
}

function occurrenceKey(placement: Placement, song: Inspection): string {
    return placement.parent === undefined ? placement.track :
        occurrenceKey(song.placements[placement.parent], song) + '/' + placement.track;
}

export function validateOverdub(before: Inspection, after: Inspection, target: RecordingTarget, take: readonly TimedNote[]) {
    const call = before.placements[target.placement];
    const lane = occurrenceKey(call, before);
    const added = new Map<string, number>();
    const key = (beat: number, pitch: string, gate: number, velocity: number) =>
        [beatText(beat), pitch, beatText(gate), beatText(velocity)].join(':');
    // A shared function applies the same relative edit at each of its calls.
    const copies = before.placements.filter(placement => placement.track === target.track);
    for (const placement of copies) {
        for (const event of take) {
            const shift = event.alias ? 0 : (placement.pitch_shift ?? 0) - (call.pitch_shift ?? 0);
            const id = key(placement.beat + event.beat - call.beat, pitchName(event.pitch + shift), event.length, event.velocity);
            added.set(id, (added.get(id) ?? 0) + 1);
        }
    }
    const original = new Map<string, number>();
    function originalKey(song: Inspection, index: number) {
        const event = song.score.events[index];
        const note = event.kind.Note!;
        const position = song.origins[index]?.placement;
        const path = position === undefined ? '' : occurrenceKey(song.placements[position], song);
        return JSON.stringify([path, key(event.time, note.pitch, note.gate, note.velocity), note.instrument]);
    }
    before.score.events.forEach((event, index) => {
        if (!event.kind.Note) return;
        const id = originalKey(before, index);
        original.set(id, (original.get(id) ?? 0) + 1);
    });
    after.score.events.forEach((event, index) => {
        const note = event.kind.Note;
        if (!note) return;
        const id = originalKey(after, index);
        const count = original.get(id) ?? 0;
        if (count) {
            if (count === 1) original.delete(id);
            else original.set(id, count - 1);
            return;
        }
        const position = after.origins[index]?.placement;
        const parent = position === undefined ? undefined : after.placements[position]?.parent;
        if (parent === undefined || after.placements[parent].track !== target.track ||
            (copies.length === 1 && occurrenceKey(after.placements[parent], after) !== lane)) {
            throw Error('This edit would change another part of the song.');
        }
        const instrument = after.instruments[after.origins[index]?.instrument ?? 0]?.key;
        if (target.instrument && target.instrument !== instrument) {
            throw Error('These recorded notes would play a different instrument. Select the instrument in Code.');
        }
        const extra = key(event.time, note.pitch, note.gate, note.velocity);
        const remaining = added.get(extra) ?? 0;
        if (!remaining) throw Error('The track call cannot place these notes at the recorded times.');
        if (remaining === 1) added.delete(extra);
        else added.set(extra, remaining - 1);
    });
    if (original.size || added.size) throw Error('The notes do not fit within the track call at these positions.');
}

export function detectedPhrase(source: string, score: Inspection,
    hits: ReadonlyArray<{ start: number; end: number; pitch: number; strength: number }>,
    bpm: number, quantize: boolean, preset?: string): Edit {
    const names = new Set(tracksOf(score).map(track => track.name));
    let index = 1;
    while (names.has('detectedNotes' + index)) index++;
    const track = insertPhrase(source, score, 'detectedNotes' + index);
    const notes = hits.map(hit => {
        const rawBeat = hit.start * bpm / 60;
        const rawEnd = hit.end * bpm / 60;
        const beat = quantize ? Math.round(rawBeat * 4) / 4 : rawBeat;
        const length = quantize ? Math.max(0.25, Math.round(rawEnd * 4) / 4 - beat) : rawEnd - rawBeat;
        return { beat, length, pitch: hit.pitch, velocity: Math.max(12, Math.round(Math.min(1, hit.strength) * 127)) };
    }).sort((left, right) => left.beat - right.beat || left.pitch - right.pitch);
    let previous = 0;
    const lines: string[] = [];
    for (const note of notes) {
        const elapsed = beatText(note.beat - previous);
        if (Number(elapsed) > 0) lines.push('    ' + elapsed);
        lines.push('    ' + noteToken(note));
        previous = note.beat;
    }
    const instrument = preset ? 'loadPreset(' + JSON.stringify(preset) + ')' : 'Oscillator()';
    track.text = track.text.replace('    track.instrument = Oscillator();\n',
        '    track.instrument = ' + instrument + ';\n' + lines.join('\n') + '\n');
    return track;
}
