import type { KitAlias, KitBinding, SampleLibrary } from 'songwalker-js';

export type Span = { span_start: number; span_end: number };
export type Track = Span & { name: string; params: string[]; body_start?: number; defaults?: Array<[string, Expression]>; body: Statement[] };
export type Expression = {
    Identifier?: string; StringLit?: string; Number?: number;
    FunctionCall?: { function: string; args: Expression[] };
    ObjectLit?: Array<[string, Expression]>;
    Array?: Expression[];
};
export type Duration = { Beats?: number; Inverse?: number; Fraction?: [number, number]; Dots?: number };
export type Call = Span & {
    name: string; args: Expression[]; step?: Duration; play_duration?: Duration; transpose_end?: number;
};
export type Declaration = Span & { name: string; value: Expression };
export type Statement = {
    Root?: Statement;
    SpokenOrSung?: Span & { step_duration?: Duration };
    TrackDef?: Track;
    TrackCall?: Call;
    NoteEvent?: Span & { step_duration?: Duration };
    Chord?: Span & { step_duration?: Duration };
    Rest?: Span & { duration: Duration };
    Assignment?: Assignment;
    ConstDecl?: Declaration;
    ForLoop?: Span & { body: Statement[] };
};
export type Assignment = Span & { target: string; value: Expression };
export type VoiceConfig = {
    preset: 'soft' | 'bright' | 'robot';
    overlap: 'polyphonic' | 'hold' | 'retrigger';
    release: 'natural' | 'gate';
    gain: number;
    formant_scale: number;
    breath: number;
};
export type ChipConfig = {
    file: string;
    mode?: string;
    track?: number;
    mute?: string[];
    sample?: string;
    overlap?: string;
    release?: string;
    enhance?: Record<string, unknown>;
};
type ModulationEnvelope = { attack: number; decay: number; sustain: number; release: number; depth: number };
export type Instrument = {
    chip?: ChipConfig;
    voice?: VoiceConfig;
    voice_cue?: { text: string; pitched: boolean; call: number };
    waveform: string;
    preset_ref?: string;
    partials?: number[]; brightness?: number; lowpass?: number; highpass?: number;
    cutoff?: number; resonance?: number; glide?: number; mod_wheel_cutoff?: number; unison_detune?: number;
    cutoff_envelope?: ModulationEnvelope;
    pitch_envelope?: ModulationEnvelope;
    tremolo_rate?: number; tremolo_depth?: number;
    vibrato_depth?: number; filter_motion?: number;
    attack?: number; decay?: number; sustain?: number; release?: number; detune?: number; mixer?: number;
};
export type Note = {
    pitch: string; gate: number; velocity: number; source_start: number; source_end: number; instrument: Instrument;
    state?: { tuning_pitch: number; beats_per_minute: number; gain: number; effect_route?: number; send?: string };
};
export type EffectNode = {
    Compressor?: unknown;
    Sidechain?: { bus: string };
    Delay?: { seconds: number; feedback: number; mix: number };
    Reverb?: { room_size: number; damping: number; mix: number };
};
export type Origin = {
    placement?: number; instrument?: number; chord_member?: number; member_span?: [number, number];
    alias?: string; choir_vowel?: string; step?: number; generated: boolean;
    written_pitch?: string; pitch_shift?: number; track_shift?: number; pitch_target?: string;
};
export type Placement = {
    track: string; source_start: number; source_end: number; beat: number; end_beat: number;
    parent?: number; generated: boolean; pitch_shift?: number;
};
export type SourceTiming = Span & {
    placement?: number; beat: number; end: number; tempo: number; tuning: number; instrument?: number; generated: boolean;
};
export type Inspection = {
    source_timing?: SourceTiming[];
    program: { statements: Statement[] };
    kit_bindings?: KitBinding[];
    score: { events: Array<{ time: number; kind: { Note?: Note; SetProperty?: { target: string; value: string };
        EffectRoute?: { id: number; effects: EffectNode[] }; SongWrite?: { property: string; value: number } }; track_name?: string }>; total_beats: number };
    cursor_beat: number;
    required_presets: string[];
    libraries?: SampleLibrary[];
    origins: Origin[];
    placements: Placement[];
    instruments: Array<{ key: string; name: string; config?: Instrument; muted?: boolean; soloed?: boolean; hits?: Record<string, KitAlias> }>;
};
export type PlottedNote = Note & {
    index: number; time: number; track: string; origin: Origin;
};
export function tuningForSamplePreview(
    song: Inspection, notes: readonly PlottedNote[], selected?: PlottedNote, placement?: number,
): number {
    if (selected?.state) return selected.state.tuning_pitch;
    if (placement !== undefined) {
        for (const note of notes) {
            if (!note.state) continue;
            let call = note.origin.placement;
            while (call !== undefined) {
                if (call === placement) return note.state.tuning_pitch;
                call = song.placements[call]?.parent;
            }
        }
    }
    return Number(song.score.events.find(event =>
        event.kind.SetProperty?.target === 'song.tuningPitch')?.kind.SetProperty?.value ?? 440);
}

export type Edit = { start: number; end: number; text: string };
export const DEFAULT_SONG = `const melodyTone = Oscillator({ type: "triangle" });
song.beatsPerMinute = 100;

melody();

track melody() {
    track.instrument = melodyTone;
    track.noteLength = 1/2;
}
`;

const encoder = new TextEncoder();
const pitchPattern = /^[A-Ga-g][#b♯♭]?[+-]?\d+/;
const durationPattern = /^(?:\/\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?|\.+)/;
export const pitchNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const beatText = (beats: number) => String(Math.round(beats * 1_000_000) / 1_000_000);

// Display labels only. Keep literal decimals in source, edit fields, and scheduling.
const beatFractions: Readonly<Record<string, string>> = {
    '1/2': '½', '1/3': '⅓', '2/3': '⅔', '1/4': '¼', '3/4': '¾',
    '1/6': '⅙', '5/6': '⅚', '1/8': '⅛', '3/8': '⅜', '5/8': '⅝', '7/8': '⅞',
};

export function displayBeat(beat: number): string {
    if (Number.isInteger(beat)) return String(beat);
    const whole = Math.floor(beat);
    const microbeats = Math.round((beat - whole) * 1_000_000);
    for (const denominator of [2, 3, 4, 6, 8, 12, 16]) {
        const numerator = Math.round((beat - whole) * denominator);
        if (numerator <= 0 || numerator >= denominator || Math.round(numerator / denominator * 1_000_000) !== microbeats) continue;
        const fraction = beatFractions[numerator + '/' + denominator] ?? `${numerator}⁄${denominator}`;
        return whole === 0 ? fraction : whole + (fraction.includes('⁄') ? ' ' : '') + fraction;
    }
    return beatText(beat);
}

export function quotedCue(note: PlottedNote) {
    const vowel = note.origin.choir_vowel;
    return note.instrument.voice_cue ?? (vowel ? { text: vowel, pitched: true } : undefined);
}

export function displayNoteName(note: PlottedNote): string {
    const cue = quotedCue(note);
    return cue ? `${cue.text}${cue.pitched ? ' · ' + note.pitch : ''}` : note.origin.alias ?? note.pitch;
}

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
    const [memberStart, memberEnd] = note.origin.member_span ?? [note.source_start, note.source_end];
    const start = offset(memberStart), end = offset(memberEnd);
    if (quotedCue(note)) return [start, end];
    let from = start;
    if (!note.origin.member_span && note.origin.chord_member !== undefined) {
        from++;
        for (let member = 0; member < note.origin.chord_member; member++) {
            const comma = source.indexOf(',', from);
            if (comma < from || comma >= end) throw Error('The chord changed.');
            from = comma + 1;
        }
    }
    while (from < end && /\s/.test(source[from])) from++;
    if (note.origin.alias && source.slice(from,from + note.origin.alias.length) === note.origin.alias) {
        return [from, from + note.origin.alias.length];
    }
    const literal = pitchPattern.exec(source.slice(from, end))?.[0];
    if (!literal || midiPitch(literal) !== midiPitch(note.origin.written_pitch ?? note.pitch)) throw Error('The note changed.');
    return [from, from + literal.length];
}

export type CodeLocation = { beat: number; placement?: number; notes: number[] };

export function codeLocationAt(source: string, offset: (byte: number) => number, song: Inspection,
    notes: PlottedNote[], character: number, preferred?: number, selected?: number): CodeLocation | undefined {
    const contains = (start: number, end: number) => offset(start) <= character && character < offset(end);
    // A child of the selected invocation takes precedence over an earlier call to the same function.
    const inPreferredCall = (index: number | undefined) => {
        if (preferred === undefined) return false;
        while (index !== undefined) {
            if (index === preferred) return true;
            index = song.placements[index].parent;
        }
        return false;
    };
    const matching = notes.filter(note => contains(note.source_start, note.source_end));
    if (matching.length) {
        const members = matching.filter(note => {
            if (note.origin.chord_member === undefined) return false;
            try {
                const [start, end] = pitchSpan(source, offset, note);
                return start <= character && character < end;
            } catch {
                return false;
            }
        });
        const candidates = members.length ? members : matching;
        const note = candidates.find(item => item.index === selected && inPreferredCall(item.origin.placement))
            ?? candidates.find(item => inPreferredCall(item.origin.placement)) ?? candidates[0];
        return { beat: note.time, placement: note.origin.placement, notes: candidates
            .filter(item => item.origin.placement === note.origin.placement && item.time === note.time)
            .map(item => item.index) };
    }
    const call = song.placements.findIndex((item, index) => inPreferredCall(index) && contains(item.source_start, item.source_end));
    const index = call < 0 ? song.placements.findIndex(item => contains(item.source_start, item.source_end)) : call;
    if (index >= 0) return { beat: song.placements[index].beat, placement: index, notes: [] };
}

export function noteEdit(source: string, offset: (byte: number) => number, note: PlottedNote,
    change: { pitch?: number; gate?: number; velocity?: number }): Edit {
    if (note.origin.generated) throw Error('Use Go to source to edit the shared note in Code.');
    const [start, pitchEnd] = pitchSpan(source, offset, note);
    const changed = change.pitch !== undefined && change.pitch !== midiPitch(note.pitch);
    if (changed && note.origin.pitch_target !== undefined && !note.origin.chord_member) {
        throw Error('Edit the ^pitch target in Code to change this pitch.');
    }
    const pitch = changed ? pitchName(change.pitch! - (note.origin.pitch_shift ?? 0)) : source.slice(start, pitchEnd);
    if (change.gate === undefined && change.velocity === undefined) return { start, end: pitchEnd, text: pitch };

    const tail = source.slice(pitchEnd, offset(note.origin.member_span?.[1] ?? note.source_end));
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
function uniqueName(model: Inspection, prefix: string): string {
    const existing = new Set(tracksOf(model).map(t => t.name));
    if (!existing.has(prefix)) return prefix;
    let suffix = 2;
    while (existing.has(prefix + '_' + suffix)) suffix++;
    return prefix + '_' + suffix;
}

export function makeUnique(source: string, model: Inspection, offset: (byte: number) => number, placement: Placement): Edit[] {
    const chain: Placement[] = [];
    for (let clip: Placement | undefined = placement; clip; clip = clip.parent === undefined ? undefined : model.placements[clip.parent]) {
        if (clip.generated) throw Error('Edit this repeated track call in Code.');
        chain.unshift(clip);
    }
    const used = new Set(tracksOf(model).map(track => track.name));
    const names = chain.map(clip => {
        const base = clip.track + '_copy';
        let name = base;
        let n = 2;
        while (used.has(name)) name = base + '_' + n++;
        used.add(name);
        return name;
    });
    const copies = chain.map((clip, index) => {
        const definition = tracksOf(model).find(track => track.name === clip.track);
        if (!definition) throw Error('The track definition changed.');
        const start = offset(definition.span_start);
        const end = offset(definition.span_end);
        const original = source.slice(start, end);
        const declaration = /^track\s+/.exec(original)?.[0];
        if (!declaration) throw Error('The track definition changed.');
        const edits: Edit[] = [{ start: declaration.length, end: declaration.length + clip.track.length, text: names[index] }];
        const child = chain[index + 1];
        if (child) {
            const call = offset(child.source_start) - start;
            if (call < 0 || call + child.track.length > original.length) throw Error('The nested track call changed.');
            edits.push({ start: call, end: call + child.track.length, text: names[index + 1] });
        }
        return applyEdits(original, edits);
    });
    const first = chain[0];
    const start = offset(first.source_start);
    return [
        { start, end: start + first.track.length, text: names[0] },
        { start: source.length, end: source.length, text: '\n\n' + copies.join('\n\n') + '\n' },
    ];
}

export function instrumentSource(instrument: Instrument): string {
    if (instrument.preset_ref) return 'loadPreset(' + JSON.stringify(instrument.preset_ref) + ')';
    const properties = ['type: ' + JSON.stringify(instrument.waveform)];
    if (instrument.partials) properties.push('partials: ' + JSON.stringify(instrument.partials));
    for (const [name, envelope] of Object.entries({
        cutoffEnvelope: instrument.cutoff_envelope, pitchEnvelope: instrument.pitch_envelope,
    })) {
        if (envelope) properties.push(name + ': { ' + Object.entries(envelope)
            .map(([field, value]) => field + ': ' + value).join(', ') + ' }');
    }
    for (const [field, value] of Object.entries({
        brightness: instrument.brightness, lowpass: instrument.lowpass, highpass: instrument.highpass,
        cutoff: instrument.cutoff, resonance: instrument.resonance,
        glide: instrument.glide, modWheelCutoff: instrument.mod_wheel_cutoff, unisonDetune: instrument.unison_detune,
        tremoloRate: instrument.tremolo_rate, tremoloDepth: instrument.tremolo_depth,
        vibratoDepth: instrument.vibrato_depth, filterMotion: instrument.filter_motion,
    })) if (value != null) properties.push(field + ': ' + beatText(value));
    for (const key of ['attack', 'decay', 'sustain', 'release', 'detune', 'mixer'] as const) {
        const value = instrument[key];
        if (value != null) properties.push(key + ': ' + value);
    }
    return 'Oscillator({ ' + properties.join(', ') + ' })';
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

function simpleNote(source: string, offset: (byte: number) => number, note: PlottedNote) {
    if (note.origin.generated || note.origin.chord_member !== undefined || note.origin.step === undefined) {
        throw Error('Move or delete this passage in Code, or make an editable copy first.');
    }
    const start = offset(note.source_start), end = offset(note.source_end);
    const head = noteEdit(source, offset, note, { gate: note.gate }).text;
    return { start, end, head, step: note.origin.step };
}

export function removeNote(source: string, offset: (byte: number) => number, note: PlottedNote): Edit {
    if (note.origin.generated) throw Error('Use Go to source to edit the shared note in Code.');
    if (note.origin.chord_member !== undefined) {
        if (note.origin.chord_member === 0 && note.origin.pitch_target !== undefined) {
            throw Error('Edit this chord’s reference note in Code to preserve its ^pitch target.');
        }
        if (note.origin.member_span) {
            const [start, end] = note.origin.member_span.map(offset);
            const after = /^\s*,\s*/.exec(source.slice(end,offset(note.source_end)));
            if (after) return { start, end: end + after[0].length, text: '' };
            const before = /,\s*$/.exec(source.slice(offset(note.source_start),start));
            return { start: before ? start - before[0].length : start, end, text: '' };
        }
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
    return { start: statement.start, end: statement.end, text: statement.step ? '\n    ' + beatText(statement.step) + '\n    ' : ' ' };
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
        const prefixEnd = call.transpose_end === undefined ? close + 1 : offset(call.transpose_end) - start;
        return { start, end: start + prefixEnd, text: text.slice(0, prefixEnd) };
    };
    const first = parts(here), second = parts(other);
    return [{ start: first.start, end: first.end, text: second.text }, { start: second.start, end: second.end, text: first.text }];
}
