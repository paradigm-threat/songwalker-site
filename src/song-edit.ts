export type Span = { span_start: number; span_end: number };
export type Track = Span & { name: string; body: Statement[] };
export type Call = Span & { name: string };
export type Statement = {
    TrackDef?: Track;
    TrackCall?: Call;
    NoteEvent?: Span;
    Chord?: Span;
    Rest?: Span;
    Assignment?: Assignment;
    ForLoop?: Span & { body: Statement[] };
};
export type Assignment = Span & { target: string };
export type Instrument = {
    waveform: string;
    preset_ref?: string;
    attack?: number; decay?: number; sustain?: number; release?: number; detune?: number; mixer?: number;
};
export type Note = {
    pitch: string; gate: number; velocity: number; source_start: number; source_end: number; instrument: Instrument;
};
export type Origin = { placement?: number; chord_member?: number; step?: number; generated: boolean };
export type Placement = {
    track: string; source_start: number; source_end: number; beat: number; end_beat: number;
    parent?: number; generated: boolean;
};
export type Inspection = {
    program: { statements: Statement[] };
    score: { events: Array<{ time: number; kind: { Note?: Note }; track_name?: string }>; total_beats: number };
    cursor_beat: number;
    required_presets: string[];
    origins: Origin[];
    placements: Placement[];
};
export type PlottedNote = Note & {
    index: number; time: number; track: string; origin: Origin;
};
export type Edit = { start: number; end: number; text: string };
export const DEFAULT_SONG = `track.beatsPerMinute = 100;

melody();

track melody() {
    track.instrument = Oscillator({ type: "triangle" });
    track.noteLength = 1/2;
}
`;

const encoder = new TextEncoder();
const pitchPattern = /^[A-Ga-g][#b♯♭]?[+-]?\d+/;
const durationPattern = /^(?:\/\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?|\.+)/;
export const pitchNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const beatText = (beats: number) => String(Math.round(beats * 1_000_000) / 1_000_000);

export function midiPitch(value: string): number {
    const match = /^([A-Ga-g])([#b♯♭]?)([+-]?\d+)$/.exec(value);
    if (!match) return NaN;
    const natural = [9, 11, 0, 2, 4, 5, 7][match[1].toUpperCase().charCodeAt(0) - 65];
    const accidental = /[#♯]/.test(match[2]) ? 1 : /[b♭]/.test(match[2]) ? -1 : 0;
    return (Number(match[3]) + 1) * 12 + natural + accidental;
}

export function pitchName(midi: number): string {
    if (!Number.isInteger(midi) || midi < 0 || midi > 127) throw Error('Choose a pitch between C-1 and G9.');
    return pitchNames[midi % 12] + (Math.floor(midi / 12) - 1);
}

export function sourceOffsets(source: string): (byte: number) => number {
    const positions = new Map<number, number>([[0, 0]]);
    let utf16 = 0, bytes = 0;
    for (const character of source) {
        const point = character.codePointAt(0)!;
        bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
        utf16 += character.length;
        positions.set(bytes, utf16);
    }
    return (byte) => {
        const position = positions.get(byte);
        if (position === undefined) throw Error('This source location has changed.');
        return position;
    };
}

export function applyEdits(source: string, edits: Edit[]): string {
    let result = source;
    let boundary = source.length;
    for (const edit of [...edits].sort((a, b) => b.start - a.start || b.end - a.end)) {
        if (edit.start < 0 || edit.end < edit.start || edit.end > boundary) throw Error('Edits overlap or are out of date.');
        result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
        boundary = edit.start;
    }
    return result;
}

export function plottedNotes(inspection: Inspection): PlottedNote[] {
    return inspection.score.events.flatMap((event, index) => {
        const note = event.kind.Note;
        return note ? [{ ...note, index, time: event.time, track: event.track_name ?? '', origin: inspection.origins[index] }] : [];
    });
}

export function rootPlacement(inspection: Inspection, index: number | undefined): number | undefined {
    while (index !== undefined && inspection.placements[index].parent !== undefined) index = inspection.placements[index].parent;
    return index;
}

export function pitchSpan(source: string, offset: (byte: number) => number, note: PlottedNote): [number, number] {
    const start = offset(note.source_start), end = offset(note.source_end);
    let from = start;
    if (note.origin.chord_member !== undefined) {
        from++;
        for (let member = 0; member < note.origin.chord_member; member++) {
            const comma = source.indexOf(',', from);
            if (comma < from || comma >= end) throw Error('The chord changed.');
            from = comma + 1;
        }
    }
    while (from < end && /\s/.test(source[from])) from++;
    const literal = pitchPattern.exec(source.slice(from, end))?.[0];
    if (!literal || midiPitch(literal) !== midiPitch(note.pitch)) throw Error('The note changed.');
    return [from, from + literal.length];
}

export function noteEdit(source: string, offset: (byte: number) => number, note: PlottedNote,
    change: { pitch?: number; gate?: number; velocity?: number }): Edit {
    if (note.origin.generated) throw Error('Make an editable copy of these generated notes first.');
    const [start, pitchEnd] = pitchSpan(source, offset, note);
    const pitch = change.pitch === undefined ? source.slice(start, pitchEnd) : pitchName(change.pitch);
    if (change.gate === undefined && change.velocity === undefined) return { start, end: pitchEnd, text: pitch };

    const tail = source.slice(pitchEnd, offset(note.source_end));
    const velocity = /^\s*\*\s*\d+(?:\.\d+)?/.exec(tail)?.[0] ?? '';
    const gateStart = velocity.length;
    const marker = /^\s*@\s*/.exec(tail.slice(gateStart))?.[0] ?? '';
    const gate = marker ? durationPattern.exec(tail.slice(gateStart + marker.length))?.[0] : '';
    const text = pitch +
        (change.velocity === undefined ? velocity : '*' + beatText(Math.max(0, Math.min(127, change.velocity)))) +
        (change.gate === undefined ? marker + gate : '@' + beatText(Math.max(0.01, change.gate)));
    return { start, end: pitchEnd + gateStart + marker.length + (gate?.length ?? 0), text };
}

export const tracksOf = (model: Inspection) => model.program.statements.flatMap(s => s.TrackDef ? [s.TrackDef] : []);
const nameIn = (text: string, name: string, replacement: string) => {
    const at = text.indexOf(name);
    if (at < 0) throw Error('The phrase name changed.');
    return text.slice(0, at) + replacement + text.slice(at + name.length);
};

function uniqueName(model: Inspection, prefix: string): string {
    const existing = new Set(tracksOf(model).map(t => t.name));
    if (!existing.has(prefix)) return prefix;
    let suffix = 2;
    while (existing.has(prefix + '_' + suffix)) suffix++;
    return prefix + '_' + suffix;
}

export function makeUnique(source: string, model: Inspection, offset: (byte: number) => number, placement: Placement): Edit[] {
    if (placement.generated || placement.parent !== undefined) throw Error('Choose a placed phrase in Arrange.');
    const definition = tracksOf(model).find(track => track.name === placement.track);
    if (!definition) throw Error('The phrase definition changed.');
    const name = uniqueName(model, definition.name + '_copy');
    const track = source.slice(offset(definition.span_start), offset(definition.span_end));
    const start = offset(placement.source_start), end = offset(placement.source_end);
    const declaration = /^track\s+/.exec(track)?.[0];
    if (!declaration) throw Error('The phrase definition changed.');
    return [
        { start, end, text: nameIn(source.slice(start, end), definition.name, name) },
        { start: source.length, end: source.length, text: '\n\n' + declaration +
            nameIn(track.slice(declaration.length), definition.name, name) + '\n' },
    ];
}

export function instrumentSource(instrument: Instrument): string {
    if (instrument.preset_ref) return 'loadPreset(' + JSON.stringify(instrument.preset_ref) + ')';
    const properties = ['type: ' + JSON.stringify(instrument.waveform)];
    for (const key of ['attack', 'decay', 'sustain', 'release', 'detune', 'mixer'] as const) {
        const value = instrument[key];
        if (value != null) properties.push(key + ': ' + value);
    }
    return 'Oscillator({ ' + properties.join(', ') + ' })';
}

export function capturePhrase(source: string, model: Inspection, notes: PlottedNote[], start: number, end: number):
    { edit: Edit; name: string } {
    if (!(start >= 0 && end > start)) throw Error('Choose a valid beat range.');
    const excerpt = notes.filter(note => note.time < end && note.time + note.gate > start)
        .sort((a, b) => a.time - b.time);
    if (!excerpt.length) throw Error('There are no sounding notes in this range.');
    if (excerpt.length > 1024) throw Error('Choose a range with 1024 notes or fewer.');
    let cursor = start, instrument = '';
    const lines: string[] = [];
    for (const note of excerpt) {
        const time = Math.max(start, note.time);
        if (time > cursor + 0.000001) lines.push(beatText(time - cursor));
        const sound = instrumentSource(note.instrument);
        if (sound !== instrument) lines.push('track.instrument = ' + sound + ';');
        instrument = sound;
        const gate = Math.min(end, note.time + note.gate) - time;
        lines.push(note.pitch + '*' + beatText(note.velocity) + '@' + beatText(gate) + ' 0');
        cursor = time;
    }
    if (end > cursor) lines.push(beatText(end - cursor));
    const name = uniqueName(model, 'captured_phrase');
    const text = placeAfterSong(model, name) + '\ntrack ' + name + '() {\n    ' + lines.join('\n    ') + '\n}\n';
    return { edit: { start: source.length, end: source.length, text }, name };
}

export function insertPhrase(source: string, model: Inspection, name: string): Edit {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || tracksOf(model).some(t => t.name === name)) {
        throw Error('Use a unique phrase name with letters, digits, or underscores.');
    }
    return { start: source.length, end: source.length,
        text: placeAfterSong(model, name) + '\ntrack ' + name + '() {\n    track.instrument = Oscillator();\n}\n' };
}

export function noteBoundary(source: string, character: number): number {
    return encoder.encode(source.slice(0, character)).length;
}

function placeAfterSong(model: Inspection, name: string): string {
    const end = plottedNotes(model).reduce((last, note) => Math.max(last, note.time + note.gate), model.score.total_beats);
    const delay = end - model.cursor_beat;
    if (!(delay > 0)) return '\n\n' + name + '();\n';
    const advance = uniqueName(model, 'advance');
    return '\n\n' + advance + '() ' + beatText(delay) + ';\n' + name + '();\ntrack ' + advance + '() {}\n';
}

export function addNote(offset: (byte: number) => number, track: Track, pitch: number): Edit {
    const end = offset(track.span_end) - 1;
    return { start: end, end, text: '\n    ' + pitchName(pitch) + '@0.5 0.5\n' };
}

export function setInstrument(source: string, offset: (byte: number) => number, track: Track, sound: string): Edit {
    const start = source.indexOf('{', offset(track.span_start)) + 1;
    if (start <= 0 || start >= offset(track.span_end)) throw Error('The phrase definition changed.');
    const text = 'track.instrument = Oscillator({ type: ' + JSON.stringify(sound) + ' });';
    const settings = track.body.flatMap(statement => statement.Assignment ? [statement.Assignment] : []);
    const declaration = settings.find(setting => setting.target === 'track.instrument');
    if (declaration) {
        return { start: offset(declaration.span_start), end: offset(declaration.span_end), text: text.slice(0, -1) };
    }
    return { start, end: start, text: '\n    ' + text + '\n' };
}

function simpleNote(source: string, offset: (byte: number) => number, note: PlottedNote) {
    if (note.origin.generated || note.origin.chord_member !== undefined || note.origin.step === undefined) {
        throw Error('Move or delete this passage in Code, or make an editable copy first.');
    }
    const start = offset(note.source_start), end = offset(note.source_end);
    const head = noteEdit(source, offset, note, { gate: note.gate }).text;
    return { start, end, head, step: note.origin.step };
}

export function removeNote(source: string, offset: (byte: number) => number, note: PlottedNote): Edit {
    if (note.origin.generated) throw Error('Make an editable copy of these generated notes first.');
    if (note.origin.chord_member !== undefined) {
        const [start, end] = pitchSpan(source, offset, note);
        const chordStart = offset(note.source_start), chordEnd = offset(note.source_end);
        const next = /^[^,\]]*([,\]])/.exec(source.slice(end, chordEnd));
        if (!next) throw Error('The chord changed.');
        if (next[1] === ',') return { start, end: end + next[0].length, text: '' };
        const previous = source.lastIndexOf(',', start);
        if (previous >= chordStart) return { start: previous, end: end + next[0].length - 1, text: '' };
        throw Error('Remove this one-note chord in Code.');
    }
    const statement = simpleNote(source, offset, note);
    return { start: statement.start, end: statement.end, text: '\n    ' + beatText(statement.step) + '\n    ' };
}

export function moveNote(source: string, offset: (byte: number) => number, note: PlottedNote,
    notes: PlottedNote[], delta: number, pitch?: number): Edit[] {
    if (!delta) return pitch === undefined ? [] : [noteEdit(source, offset, note, { pitch })];
    const current = simpleNote(source, offset, note);
    if (notes.some(other => other.source_start === note.source_start &&
        (other.origin.step !== note.origin.step || other.gate !== note.gate))) {
        throw Error('This phrase inherits different timing in its placements. Make this placement unique first.');
    }
    const change = noteEdit(source, offset, note, { pitch, gate: note.gate }).text;
    if (delta > 0) {
        if (delta > current.step) throw Error('Move within the space before the next step.');
        return [{ start: current.start, end: current.end,
            text: '\n    ' + beatText(delta) + '\n    ' + change + ' ' + beatText(current.step - delta) }];
    }
    const before = notes.filter(value => value.origin.placement === note.origin.placement &&
        value.source_end <= note.source_start && value.time < note.time)
        .sort((a, b) => b.source_end - a.source_end)[0];
    if (!before) throw Error('This is already the first note in its phrase.');
    const previous = simpleNote(source, offset, before);
    if (!/^\s*;?\s*$/.test(source.slice(previous.end, current.start)) || previous.step + delta < 0) {
        throw Error('Move within the step after the previous note.');
    }
    return [
        { start: previous.start, end: previous.end, text: previous.head + ' ' + beatText(previous.step + delta) },
        { start: current.start, end: current.end, text: change + ' ' + beatText(current.step - delta) },
    ];
}

export function movePlacement(source: string, model: Inspection, offset: (byte: number) => number,
    placement: Placement, direction: -1 | 1): Edit[] {
    if (placement.parent !== undefined || placement.generated) throw Error('Choose a placed phrase in Arrange.');
    const statements = model.program.statements.filter(s => s.TrackCall || !('Comment' in s));
    const index = statements.findIndex(statement => statement.TrackCall?.span_start === placement.source_start);
    const here = statements[index]?.TrackCall, other = statements[index + direction]?.TrackCall;
    if (!here || !other) throw Error('There is no adjacent phrase placement in that direction.');
    const parts = (call: Call) => {
        const start = offset(call.span_start), end = offset(call.span_end);
        const text = source.slice(start, end);
        const close = text.lastIndexOf(')');
        if (close < 0) throw Error('The phrase call changed.');
        return { start, end: start + close + 1, text: text.slice(0, close + 1) };
    };
    const first = parts(here), second = parts(other);
    return [{ start: first.start, end: first.end, text: second.text }, { start: second.start, end: second.end, text: first.text }];
}
