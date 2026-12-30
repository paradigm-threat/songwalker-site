import {
    beatText, midiPitch, plottedNotes, quotedCue, sourceOffsets, tracksOf,
    type Duration, type Edit, type Inspection, type PlottedNote, type SourceTiming, type Statement,
} from './song-edit.ts';
import { noteToken, unshiftNotes, type TimedNote } from './song-recording-edit.ts';

const epsilon = 0.000001;
const sameBeat = (a: number, b: number) => Math.abs(a - b) < epsilon;

export type MidiDestination = {
    track?: string;
    placement?: number;
    beat: number;
    tempo: number;
    tuning: number;
    instrument?: number;
    shared: number;
    at: number;
    blocked?: string;
    wait?: { start: number; end: number; prefix: string; before: number; after: number };
};

export type MidiAdvance = { mode: 'stay' | 'length' | 'grid'; grid: number };

export function nextMidiBeat(beat: number, mode: MidiAdvance, length: number): number | undefined {
    if (mode.mode === 'stay') return;
    const next = Math.floor((beat + epsilon) / mode.grid) + 1;
    const end = mode.mode === 'length' ? Math.ceil((beat + length - epsilon) / mode.grid) : next;
    return Math.max(next, end) * mode.grid;
}

export type MidiEditTarget = MidiDestination & { version: number; fromCode: boolean };

function duration(value: Duration | undefined, length = 1): number {
    if (value?.Fraction) return value.Fraction[0] / value.Fraction[1];
    if (value?.Inverse) return 1 / value.Inverse;
    return value?.Beats ?? (value?.Dots ?? 0) * length;
}

function stateAt(timing: SourceTiming | undefined, reference: number) {
    return { tempo: timing?.tempo ?? reference, tuning: timing?.tuning ?? 440,
        instrument: timing?.instrument ?? undefined };
}

export function referenceTempo(song: Inspection) {
    return Number(song.score.events.find(event =>
        event.kind.SetProperty?.target === 'song.beatsPerMinute')?.kind.SetProperty?.value) || 120;
}

function statementSpan(item: Statement) {
    const s = item.Root ?? item;
    return s.TrackDef ?? s.TrackCall ?? s.NoteEvent ?? s.Chord ?? s.SpokenOrSung ?? s.Rest ??
        s.Assignment ?? s.ConstDecl ?? s.ForLoop;
}

function scope(source: string, song: Inspection, index?: number, name?: string) {
    const toChar = sourceOffsets(source);
    const track = tracksOf(song).find(track => track.name === name);
    const start = track ? toChar(track.body_start ?? track.span_start) : 0;
    const end = track ? toChar(track.span_end) - 1 : source.length;
    const entries = (track?.body ?? song.program.statements).flatMap(statement => {
        const span = statementSpan(statement);
        return span ? [{ statement: statement.Root ?? statement, span,
            start: toChar(span.span_start), end: toChar(span.span_end) }] : [];
    });
    const timing = track && index === undefined ? [] :
        (song.source_timing ?? []).filter(item => (item.placement ?? undefined) === index);
    const direct = new Map(timing.filter(item => !item.generated).map(item => [item.span_start, item]));
    const generated = timing.filter(item => item.generated);
    const reference = referenceTempo(song);
    let local = 0;
    let length = 1;
    let tempo = reference;
    let tuning = 440;
    let instrument: number | undefined;
    const boundaries = entries.map(entry => {
        const own = direct.get(entry.span.span_start);
        const children = entry.statement.ForLoop ? generated.filter(item => item.span_start >= entry.span.span_start
            && item.span_end <= entry.span.span_end) : [];
        const statement = entry.statement;
        const properties = statement.Assignment;
        const step = statement.Rest?.duration ?? statement.NoteEvent?.step_duration ?? statement.Chord?.step_duration ??
            statement.SpokenOrSung?.step_duration ?? statement.TrackCall?.step;
        const beat = own?.beat ?? local;
        const state = own ? stateAt(own, reference) : { tempo, tuning, instrument };
        ({ tempo, tuning, instrument } = state);
        local = own ? Math.max(own.end, ...children.map(child => child.end)) : local + duration(step, length) * reference / tempo;
        if (properties?.target.endsWith('.noteLength') && properties.value.Number) length = properties.value.Number;
        if (properties?.target.endsWith('.tuningPitch') && properties.value.Number) tuning = properties.value.Number;
        if (properties?.target.endsWith('.beatsPerMinute') && properties.value.Number) tempo = properties.value.Number;
        if (properties?.target.endsWith('.instrument') && properties.value.Identifier) {
            const found = song.instruments.findIndex(item => item.name === properties.value.Identifier);
            if (found !== -1) instrument = found;
        }
        return { ...entry, beat, until: local, state };
    });
    return { start, end, boundaries, local, trailing: { tempo, tuning, instrument }, reference,
        track: name, placement: index, shared: name ? song.placements.filter(item => item.track === name).length : 0 };
}

export function codeMidiDestination(source: string, song: Inspection, caret: number, focused?: number): MidiDestination {
    const toChar = sourceOffsets(source);
    const track = tracksOf(song).find(item => caret >= toChar(item.span_start) && caret < toChar(item.span_end));
    let index = focused;
    while (index !== undefined && song.placements[index]?.track !== track?.name) index = song.placements[index]?.parent ?? undefined;
    if (track && index === undefined) {
        const first = song.placements.findIndex(item => item.track === track.name);
        if (first >= 0) index = first;
    }
    const { boundaries, end, start, local, trailing, ...base } = scope(source, song, index, track?.name);
    const position = Math.max(start, caret);
    const boundary = boundaries.find(item => position < item.end);
    if (!boundary) return { ...base, ...trailing, beat: local, at: end };
    const inLoop = boundary.statement.ForLoop && position > boundary.start;
    const loopPosition = inLoop ? (song.source_timing ?? []).find(item => item.generated &&
        (item.placement ?? undefined) === index &&
        toChar(item.span_start) <= position && position < toChar(item.span_end)) : undefined;
    return { ...base, ...(loopPosition ? stateAt(loopPosition, boundary.state.tempo) : boundary.state),
        at: boundary.start, beat: loopPosition?.beat ?? boundary.beat,
        blocked: inLoop ? 'Move the caret outside the loop to edit a chord.' : undefined };
}

export function visualMidiDestination(source: string, song: Inspection, beat: number, index?: number,
    advance?: Pick<MidiEditTarget, 'fromCode' | 'track'>): MidiDestination {
    const call = index === undefined ? undefined : song.placements[index];
    const { boundaries, end, local, trailing, reference, ...base } = scope(source, song, index, call?.track ?? advance?.track);
    const ancestor = (cursor?: number): boolean => {
        if (cursor === undefined) return false;
        const item = song.placements[cursor];
        return item.generated || song.placements.filter(call => call.track === item.track).length > 1 ||
            ancestor(item.parent ?? undefined);
    };
    const blocked = !advance?.fromCode && ancestor(index) ? 'Use Make Unique before changing this shared occurrence with MIDI.' : undefined;
    const boundary = boundaries.find(item => item.beat > beat || sameBeat(item.beat, beat) || beat < item.until);
    if (!boundary) {
        const outside = !sameBeat(beat, local);
        const wait = outside && beat > local && (!call || advance || beat <= call.end_beat + epsilon)
            ? { start: end, end, prefix: '', before: (beat - local) * trailing.tempo / reference, after: 0 }
            : undefined;
        return { ...base, ...trailing, beat, at: end, wait,
            blocked: blocked ?? (outside && !wait ? 'Choose a beat within this track.' : undefined) };
    }
    const { state, statement } = boundary;
    if (sameBeat(beat, boundary.beat)) {
        const active = boundaries.filter(item => sameBeat(beat, item.beat));
        const note = active.find(item => item.statement.NoteEvent || item.statement.Chord);
        const at = note ?? active.at(-1) ?? boundary;
        return { ...base, ...at.state, beat, at: at.start, blocked };
    }
    // Divide the existing wait at the visual cursor while keeping its total duration.
    const current = source.slice(boundary.start, boundary.end);
    const hasStep = statement.NoteEvent?.step_duration ?? statement.Chord?.step_duration ??
        statement.SpokenOrSung?.step_duration ?? statement.TrackCall?.step;
    const suffix = hasStep && current.match(/(?:\s+(?:\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?|\/\s*\d+(?:\.\d+)?)|\.+)$/);
    const prefix = statement.Rest ? '' : suffix ? current.slice(0, suffix.index) : undefined;
    const ratio = state.tempo / reference;
    const wait = prefix !== undefined && beat > boundary.beat && beat < boundary.until
        ? { start: boundary.start, end: boundary.end, prefix,
            before: (beat - boundary.beat) * ratio, after: (boundary.until - beat) * ratio }
        : undefined;
    return { ...base, ...state, beat, at: boundary.start, wait,
        blocked: blocked ?? (wait ? undefined : 'Select a note or a beat in an editable wait.') };
}

function atDestination(note: PlottedNote, target: MidiDestination, song: Inspection) {
    return sameBeat(note.time, target.beat) && (note.origin.placement ?? undefined) === target.placement &&
        (target.placement !== undefined || target.track === undefined) &&
        (target.placement === undefined || song.placements[target.placement]?.track === target.track);
}

export function planMidiChord(source: string, song: Inspection, target: MidiDestination, notes: readonly TimedNote[]): Edit[] {
    if (target.blocked) throw Error(target.blocked);
    const toChar = sourceOffsets(source);
    const pitched = unshiftNotes(notes, target.placement === undefined ? 0 : song.placements[target.placement].pitch_shift ?? 0);
    if (pitched.some(note => note.pitch < 0 || note.pitch > 127)) throw Error('The transposed chord falls outside the MIDI note range.');
    const kit = target.placement === undefined || target.instrument === undefined ? undefined : song.instruments[target.instrument]?.hits;
    const tokens = pitched.map(note => noteToken({
        ...note, alias: Object.entries(kit ?? {}).find(([, hit]) => hit.midi === note.pitch)?.[0],
    })).join(';\n');
    // Uncalled definitions have source timing but cannot have emitted notes.
    if (target.track && target.placement === undefined) {
        const local = scope(source, song, undefined, target.track).boundaries.filter(item =>
            sameBeat(item.beat, target.beat) && (item.statement.NoteEvent || item.statement.Chord));
        if (local.length) return local.map((item, index) => {
            const step = (item.until - item.beat) * item.state.tempo / referenceTempo(song);
            const text = [index === 0 ? tokens : '', step >= epsilon ? beatText(step) : ''].filter(Boolean).join(';\n');
            return { start: item.start, end: source[item.end] === ';' && !text ? item.end + 1 : item.end, text };
        });
    }
    const occupied = plottedNotes(song).filter(note => atDestination(note, target, song));
    if (occupied.some(note => note.origin.generated || quotedCue(note))) {
        throw Error('Select a chord with editable note source.');
    }
    if (occupied.length) {
        const groups = new Map(occupied.map(note => [note.source_start, note]));
        return [...groups.values()].sort((a, b) => a.source_start - b.source_start).map((note, index) => {
            const start = toChar(note.source_start), end = toChar(note.source_end);
            const wait = (song.source_timing ?? []).find(item => item.span_start === note.source_start &&
                (item.placement ?? undefined) === target.placement);
            const step = wait ? (wait.end - wait.beat) * wait.tempo / referenceTempo(song) : note.origin.step ?? 0;
            const text = [index === 0 ? tokens : '', step >= epsilon ? beatText(step) : ''].filter(Boolean).join(';\n');
            return { start, end: source[end] === ';' && !text ? end + 1 : end, text };
        });
    }
    if (target.wait) {
        const { start, end, prefix, before, after } = target.wait;
        const text = [prefix, beatText(before), tokens, after >= epsilon ? beatText(after) : ''].filter(Boolean).join(';\n');
        return [{ start, end, text: start === end ? '\n' + text + ';\n' : text }];
    }
    return [{ start: target.at, end: target.at, text: '\n' + tokens + ';\n' }];
}

export function midiHoldLength(start: number, end: number, tempo: number, grid: number) {
    const length = (end - start) * tempo / 60_000;
    return grid > 0 ? Math.max(grid, Math.round(length / grid) * grid) : Math.max(epsilon, Number(beatText(length)));
}

export function validateMidiChord(before: Inspection, after: Inspection, target: MidiDestination, chord: readonly TimedNote[]) {
    if (target.track && target.placement === undefined) return;
    const key = (note: PlottedNote) =>
        [beatText(note.time), midiPitch(note.pitch), beatText(note.gate), note.origin.placement ?? undefined].join(':');
    const previous = plottedNotes(before);
    const remaining = new Map<string, number>();
    for (const note of plottedNotes(after)) remaining.set(key(note), (remaining.get(key(note)) ?? 0) + 1);
    const editedSpans = new Set(previous.filter(note => atDestination(note, target, before)).map(note => note.source_start));
    const consume = (id: string) => {
        const count = remaining.get(id) ?? 0;
        if (!count) return false;
        remaining.set(id, count - 1);
        return true;
    };
    for (const note of previous) {
        if (editedSpans.has(note.source_start) && (target.track ? note.track === target.track :
            note.origin.placement == null)) continue;
        if (!consume(key(note))) throw Error('The chord edit would shift or remove another note.');
    }
    const expectedRatio = referenceTempo(before) / target.tempo;
    for (const note of chord) {
        const id = [beatText(target.beat), note.pitch, beatText(note.length * expectedRatio), target.placement].join(':');
        if (!consume(id)) throw Error('The chord did not land at the selected beat and length.');
    }
}
