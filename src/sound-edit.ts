import {
    sourceOffsets, tracksOf, type Assignment, type Call, type Declaration, type Edit,
    type Expression, type Inspection, type Instrument, type PlottedNote, type Span, type Statement,
} from './song-edit.ts';

type Range = { start: number; end: number };
type ExpressionSite = { expression: Expression; range: Range; placement?: number };
export type SoundBinding = {
    resolved?: ExpressionSite;
    local: Range;
    insertAssignment?: boolean;
    name?: string;
    preset?: string;
    config: Instrument;
};
type Token = Range & { text: string };

const tokenPattern = /\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_][\w-]*|\d+(?:\.\d+)?|[^\s]/g;
const openers = new Set(['(', '[', '{']);
const closers = new Set([')', ']', '}']);

function tokens(source: string, range: Range): Token[] {
    return Array.from(source.slice(range.start, range.end).matchAll(tokenPattern))
        .filter(match => !match[0].startsWith('//'))
        .map(match => ({ text: match[0], start: range.start + match.index,
            end: range.start + match.index + match[0].length }));
}

function bounds(pieces: Token[]): Range | undefined {
    return pieces.length ? { start: pieces[0].start, end: pieces[pieces.length - 1].end } : undefined;
}

/** The compiler owns expression meaning. These source tokens only locate its editable text. */
function delimited(all: Token[], opening: number): { entries: Token[][]; close: Token } | undefined {
    if (opening < 0) return undefined;
    const entries: Token[][] = [];
    let depth = 0;
    let start = opening + 1;
    for (let i = start; i < all.length; i++) {
        const text = all[i].text;
        if (depth === 0 && (text === ',' || closers.has(text))) {
            if (i > start) entries.push(all.slice(start, i));
            if (closers.has(text)) return { entries, close: all[i] };
            start = i + 1;
        } else if (openers.has(text)) depth++;
        else if (closers.has(text)) depth--;
    }
    return undefined;
}

function assignmentValue(source: string, range: Range): Range | undefined {
    const pieces = tokens(source, range);
    const equals = pieces.findIndex(token => token.text === '=');
    return equals < 0 ? undefined : bounds(pieces.slice(equals + 1));
}

export const instrumentFields = [
    { key: 'type', label: 'Waveform', value: 'triangle' },
    { key: 'mixer', label: 'Gain', value: 1, min: 0, max: 1 },
    { key: 'attack', label: 'Attack (s)', value: 0.01, min: 0, max: 120 },
    { key: 'decay', label: 'Decay (s)', value: 0.1, min: 0, max: 120 },
    { key: 'sustain', label: 'Sustain', value: 0.7, min: 0, max: 1 },
    { key: 'release', label: 'Release (s)', value: 0.3, min: 0, max: 120 },
    { key: 'detune', label: 'Detune (cents)', value: 0, min: -1200, max: 1200 },
] as const;

export const effectFields = [
    { key: 'song.chorusMix', label: 'Chorus mix', min: 0, max: 1, value: 0 },
    { key: 'song.delayMix', label: 'Delay mix', min: 0, max: 1, value: 0 },
    { key: 'song.roomMix', label: 'Room mix', min: 0, max: 1, value: 0 },
    { key: 'song.compressorThreshold', label: 'Compressor threshold (dBFS)', min: -60, max: 0, value: -24 },
] as const;

export type InstrumentKey = typeof instrumentFields[number]['key'];
export type EffectKey = typeof effectFields[number]['key'];

function walk(statements: Statement[], visit: (statement: Statement) => void) {
    for (const statement of statements) {
        visit(statement);
        if (statement.TrackDef) walk(statement.TrackDef.body, visit);
        if (statement.ForLoop) walk(statement.ForLoop.body, visit);
    }
}

export class SoundSource {
    private readonly source: string;
    private readonly song: Inspection;
    private readonly offset: (byte: number) => number;
    private readonly declarations = new Map<string, Declaration>();
    private readonly calls = new Map<number, Call>();
    private readonly tracks;
    private readonly assignments = new Map<string, Assignment[]>();
    private readonly effects = new Map<string, Assignment[]>();
    private readonly inherited = new Map<number, { value: Assignment; placement?: number } | null>();
    private readonly usageBySource = new Map<number, string[]>();

    constructor(source: string, song: Inspection, notes: PlottedNote[]) {
        this.source = source;
        this.song = song;
        this.offset = sourceOffsets(source);
        this.tracks = new Map(tracksOf(song).map(track => [track.name, track]));
        for (const statement of song.program.statements) {
            if (statement.ConstDecl) this.declarations.set(statement.ConstDecl.name, statement.ConstDecl);
            if (statement.Assignment) {
                const { target } = statement.Assignment;
                const assignments = this.effects.get(target) ?? [];
                assignments.push(statement.Assignment);
                this.effects.set(target, assignments);
            }
        }
        walk(song.program.statements, statement => {
            if (statement.TrackCall) this.calls.set(statement.TrackCall.span_start, statement.TrackCall);
        });
        for (const track of this.tracks.values()) {
            const settings: Assignment[] = [];
            walk(track.body, statement => {
                if (statement.Assignment?.target === 'track.instrument') settings.push(statement.Assignment);
            });
            this.assignments.set(track.name, settings);
        }
        const references = new Map<number, Set<string>>();
        const visited = new Set<string>();
        for (const note of notes) {
            const assignment = this.assignmentFor(note.track, note.source_start);
            const key = note.track + '/' + note.origin.placement + '/' + assignment?.span_start;
            if (visited.has(key)) continue;
            visited.add(key);
            const binding = this.binding(note, assignment);
            if (!binding?.resolved) continue;
            const start = binding.resolved.range.start;
            if (!references.has(start)) references.set(start, new Set());
            references.get(start)!.add(note.track);
        }
        for (const [start, tracks] of references) this.usageBySource.set(start, [...tracks]);
    }

    private range(span: Span): Range {
        return { start: this.offset(span.span_start), end: this.offset(span.span_end) };
    }

    private assignmentFor(track: string, before: number) {
        let latest: Assignment | undefined;
        for (const assignment of this.assignments.get(track) ?? []) {
            if (assignment.span_end > before) break;
            latest = assignment;
        }
        return latest;
    }

    private inheritedAssignment(index: number): { value: Assignment; placement?: number } | undefined {
        const cached = this.inherited.get(index);
        if (cached !== undefined) return cached ?? undefined;
        const child = this.song.placements[index];
        const parent = child?.parent;
        let inherited: { value: Assignment; placement?: number } | undefined;
        if (parent !== undefined) {
            const ancestor = this.song.placements[parent];
            const value = this.assignmentFor(ancestor.track, child.source_start);
            inherited = value ? { value, placement: parent } : this.inheritedAssignment(parent);
        } else if (child) {
            const assignment = this.effects.get('track.instrument')?.filter(value => value.span_end <= child.source_start).at(-1);
            if (assignment) inherited = { value: assignment };
        }
        this.inherited.set(index, inherited ?? null);
        return inherited;
    }

    binding(note: PlottedNote, assignment = this.assignmentFor(note.track, note.source_start)): SoundBinding | undefined {
        let sitePlacement = note.origin.placement;
        let insertion: Range | undefined;
        if (!assignment) {
            const track = this.tracks.get(note.track);
            if (!track) return undefined;
            const body = tokens(this.source, this.range(track)).find(piece => piece.text === '{');
            if (!body) return undefined;
            insertion = { start: body.end, end: body.end };
            const inherited = sitePlacement === undefined ? undefined : this.inheritedAssignment(sitePlacement);
            assignment = inherited?.value;
            sitePlacement = inherited?.placement;
            if (!assignment) return { local: insertion, insertAssignment: true, config: note.instrument };
        }
        const range = assignmentValue(this.source, this.range(assignment));
        if (!range) return undefined;
        let resolved: ExpressionSite = { expression: assignment.value, range, placement: sitePlacement };
        let local = range;
        let name: string | undefined;
        let first = true;
        const seen = new Set<string>();
        while (resolved.expression.Identifier !== undefined) {
            const id: string = resolved.expression.Identifier;
            const placement = resolved.placement === undefined ? undefined : this.song.placements[resolved.placement];
            const argument = placement ? this.tracks.get(placement.track)?.params.indexOf(id) ?? -1 : -1;
            if (argument >= 0 && placement) {
                const call = this.calls.get(placement.source_start);
                if (!call?.args[argument]) return undefined;
                const parts = tokens(this.source, this.range(call));
                const group = delimited(parts, parts.findIndex(part => part.text === '('));
                const actual = bounds(group?.entries[argument] ?? []);
                if (!actual) return undefined;
                if (first) local = actual;
                resolved = { expression: call.args[argument], range: actual, placement: placement.parent };
            } else {
                const definition = this.declarations.get(id);
                if (!definition || seen.has(id)) return undefined;
                seen.add(id);
                name = id;
                const value = assignmentValue(this.source, this.range(definition));
                if (!value) return undefined;
                resolved = { expression: definition.value, range: value };
            }
            first = false;
        }
        return { resolved, local: insertion ?? local, insertAssignment: Boolean(insertion), name,
            preset: note.instrument.preset_ref, config: note.instrument };
    }

    usedBy(binding: SoundBinding): string[] {
        return binding.resolved ? this.usageBySource.get(binding.resolved.range.start) ?? [] : [];
    }

    changeInstrument(binding: SoundBinding, key: InstrumentKey, value: string | number): Edit[] {
        if (binding.preset) throw Error('Choose or replace the preset before editing oscillator values.');
        const serialized = JSON.stringify(value);
        if (!binding.resolved) {
            return [this.rebind(binding, `Oscillator({${key}: ${serialized}})`)];
        }
        const { expression, range } = binding.resolved;
        if (expression.StringLit !== undefined) {
            if (key === 'type') return [{ ...range, text: serialized }];
            return [{ ...range, text: `Oscillator({type: ${JSON.stringify(binding.config.waveform)}, ${key}: ${serialized}})` }];
        }
        const call = expression.FunctionCall;
        if (!call || !['Oscillator', 'loadPreset'].includes(call.function)) throw Error('This sound needs a source edit.');
        const pieces = tokens(this.source, range);
        const opening = pieces.findIndex(piece => piece.text === '{');
        if (opening < 0) {
            const args = delimited(pieces, pieces.findIndex(piece => piece.text === '('));
            if (!args) throw Error('Could not find the oscillator parameters.');
            return [{ start: args.close.start, end: args.close.start,
                text: (args.entries.length ? ', ' : '') + `{${key}: ${serialized}}` }];
        }
        const object = delimited(pieces, opening);
        if (!object) throw Error('Could not find the oscillator configuration.');
        const entry = object.entries.find(entry => {
            const name = entry[0].text.replace(/^['"]|['"]$/g, '');
            return name === key || (key === 'mixer' && name === 'gain');
        });
        if (entry) {
            const valueRange = bounds(entry.slice(entry.findIndex(piece => piece.text === ':') + 1));
            if (!valueRange) throw Error('This field needs a source edit.');
            return [{ ...valueRange, text: serialized }];
        }
        const last = object.entries.at(-1)?.at(-1);
        if (!last) return [{ start: object.close.start, end: object.close.start, text: `${key}: ${serialized}` }];
        const multiline = this.source.slice(last.end, object.close.start).includes('\n');
        return [{ start: last.end, end: last.end, text: `,${multiline ? '\n    ' : ' '}${key}: ${serialized}` }];
    }

    replacePreset(binding: SoundBinding, reference: string): Edit[] {
        if (!reference.trim()) throw Error('Choose a sample or preset name.');
        const text = `loadPreset(${JSON.stringify(reference.trim())})`;
        return [binding.resolved ? { ...binding.resolved.range, text } : this.rebind(binding, text)];
    }

    private rebind(binding: SoundBinding, name: string): Edit {
        const text = binding.insertAssignment ? `\n    track.instrument = ${name};\n    ` : name;
        return { ...binding.local, text };
    }

    duplicate(binding: SoundBinding): Edit[] {
        const base = (binding.name ?? 'instrument') + '_copy';
        let name = base;
        let i = 2;
        while (this.declarations.has(name) || this.tracks.has(name)) name = base + i++;
        // Insert immediately before the earliest source expression that may need the copy.
        // A declaration derived from a named patch still has access to its preceding constants.
        const declaration = binding.name && this.declarations.get(binding.name);
        const at = declaration ? this.range(declaration).start : 0;
        let text = binding.resolved && this.source.slice(binding.resolved.range.start, binding.resolved.range.end);
        if (!declaration || text === undefined) {
            const { waveform, preset_ref, attack, decay, sustain, release, detune, mixer } = binding.config;
            text = preset_ref ? `loadPreset(${JSON.stringify(preset_ref)})`
                : `Oscillator(${JSON.stringify({ type: waveform, attack, decay, sustain, release, detune, mixer })})`;
        }
        return [{ start: at, end: at, text: `const ${name} = ${text};\n` },
            this.rebind(binding, name)];
    }

    effectsValue(key: EffectKey): number | undefined {
        const literal = this.song.score.events.find(event => event.kind.SetProperty?.target === key)?.kind.SetProperty?.value;
        return literal === undefined ? undefined : Number(literal);
    }

    changeEffect(key: EffectKey, value: number | undefined): Edit[] {
        const assignments = this.effects.get(key) ?? [];
        if (value === undefined) {
            return assignments.map(assignment => {
                const range = this.range(assignment);
                const terminator = /^[ \t]*;/.exec(this.source.slice(range.end))?.[0] ?? '';
                return { start: range.start, end: range.end + terminator.length, text: '' };
            });
        }
        if (assignments.length) {
            return assignments.map(assignment => {
                const range = assignmentValue(this.source, this.range(assignment));
                if (!range) throw Error('Could not find the effect value.');
                return { ...range, text: String(value) };
            });
        }
        return [{ start: 0, end: 0, text: `${key} = ${value};\n` }];
    }
}
