import type { KitAlias, SampleLibrary } from 'songwalker-js';
import {
    instrumentSource, pitchSpan, plottedNotes, sourceOffsets, tracksOf, type Assignment, type Call, type Declaration, type Edit,
    type Expression, type Inspection, type Instrument, type PlottedNote, type Span, type Statement, type VoiceConfig,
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
export type SoundConfiguration = Range & {
    kind: 'oscillator' | 'voice' | 'chip' | 'kit' | 'preset' | 'library';
    label: string;
    binding?: SoundBinding;
    library?: SampleLibrary;
    expression?: Expression;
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
function delimited(all: Token[], opening: number): { entries: Token[][]; close: Token; commas: Token[] } | undefined {
    if (opening < 0) return undefined;
    const entries: Token[][] = [];
    const commas: Token[] = [];
    let depth = 0;
    let start = opening + 1;
    for (let i = start; i < all.length; i++) {
        const text = all[i].text;
        if (depth === 0 && (text === ',' || closers.has(text))) {
            if (i > start) entries.push(all.slice(start, i));
            if (closers.has(text)) return { entries, close: all[i], commas };
            commas.push(all[i]);
            start = i + 1;
        } else if (openers.has(text)) depth++;
        else if (closers.has(text)) depth--;
    }
    return undefined;
}

export function configurationFoldDelimiters(source: string, site: SoundConfiguration, lineEnd: number) {
    const parts = tokens(source, site);
    const index = parts.findIndex(token => token.text === (site.kind === 'kit' ? '{' : '('));
    const outer = delimited(parts, index);
    if (!outer) return { opening: '', closing: '' };

    const pairs = [{ open: parts[index], close: outer.close }];
    if (site.kind === 'oscillator' || site.kind === 'voice' || site.kind === 'chip' || site.kind === 'preset') {
        const object = outer.entries.find(entry => entry[0].text === '{');
        const fields = object && delimited(object, 0);
        if (object && fields) pairs.push({ open: object[0], close: fields.close });
    }
    const hidden = pairs.filter(pair => pair.close.start >= lineEnd);
    return {
        opening: hidden.filter(pair => pair.open.start >= lineEnd).map(pair => pair.open.text).join(''),
        closing: hidden.reverse().map(pair => pair.close.text).join(''),
    };
}

/** Keep the real braces in Code and fold only the contents of a single-line instrument object. */
export function inlineInstrumentFold(source: string, site: SoundConfiguration): Range | undefined {
    if (site.kind !== 'oscillator' && site.kind !== 'voice' && site.kind !== 'chip' && site.kind !== 'preset') return undefined;
    const parts = tokens(source, site);
    const call = delimited(parts, parts.findIndex(token => token.text === '('));
    const object = call?.entries.find(entry => entry[0].text === '{');
    const fields = object && delimited(object, 0);
    if (!object || !fields?.entries.length) return undefined;
    return { start: object[0].end, end: fields.close.start };
}

function propertyName(entry: Token[]) {
    return entry[0].text.replace(/^['"]|['"]$/g, '');
}

function literalEdit(entry: Token[], text: string): Edit {
    const range = bounds(entry);
    if (entry.length !== 1 || !range) throw Error('Edit this expression in Code.');
    return { ...range, text };
}

function addToList(source: string, list: NonNullable<ReturnType<typeof delimited>>, additions: string[]): Edit | undefined {
    if (!additions.length) return undefined;
    const last = list.entries.at(-1)?.at(-1);
    if (!last) return { start: list.close.start, end: list.close.start, text: additions.join(', ') };
    // Insert before the trailing delimiter or comment, keeping the author's closing layout.
    const multiline = source.slice(last.end, list.close.start).includes('\n');
    const separator = multiline ? ',\n    ' : ', ';
    return { start: last.end, end: last.end, text: separator + additions.join(separator) };
}

function removeFromList(list: NonNullable<ReturnType<typeof delimited>>, removed: Set<number>): Edit[] {
    const edits = [...removed].map(index => ({ ...bounds(list.entries[index])!, text: '' }));
    const keep = [...list.entries.keys()].filter(index => !removed.has(index)).at(-1) ?? -1;
    for (const [index, comma] of list.commas.entries()) {
        if (removed.has(index) || (index === keep && index < list.entries.length - 1)) {
            edits.push({ start: comma.start, end: comma.end, text: '' });
        }
    }
    return edits;
}

function assignmentValue(source: string, range: Range): Range | undefined {
    const pieces = tokens(source, range);
    const equals = pieces.findIndex(token => token.text === '=');
    return equals < 0 ? undefined : bounds(pieces.slice(equals + 1));
}

function inspectInstrument(source: string, expression: Expression, range: Range): ExpressionSite {
    const wrapper = expression.FunctionCall;
    if (wrapper?.function === 'Muted' && wrapper.args.length === 1) {
        const pieces = tokens(source, range);
        const call = delimited(pieces, pieces.findIndex(token => token.text === '('));
        const inner = bounds(call?.entries[0] ?? []);
        if (inner) return { expression: wrapper.args[0], range: inner };
    }
    return { expression, range };
}

export const instrumentFields = [
    { key: 'type', label: 'Waveform', value: 'triangle' },
    { key: 'mixer', label: 'Gain', value: 1, min: 0, max: 1 },
    { key: 'attack', label: 'Attack (s)', value: 0.01, min: 0, max: 120 },
    { key: 'decay', label: 'Decay (s)', value: 0.1, min: 0, max: 120 },
    { key: 'sustain', label: 'Sustain', value: 0.7, min: 0, max: 1 },
    { key: 'release', label: 'Release (s)', value: 0.3, min: 0, max: 120 },
    { key: 'detune', label: 'Detune (cents)', value: 0, min: -1200, max: 1200 },
    { key: 'cutoff', label: 'Tracker cutoff', value: 127, min: 0, max: 127, advanced: true },
    { key: 'resonance', label: 'Filter resonance', value: 0, min: 0, max: 127, advanced: true },
    { key: 'lowpass', label: 'Low-pass cutoff (Hz)', value: 20_000, min: 20, max: 20_000, advanced: true },
    { key: 'highpass', label: 'High-pass cutoff (Hz)', value: 20, min: 20, max: 20_000, advanced: true },
    { key: 'tremoloRate', label: 'Tremolo rate (Hz)', value: 1, min: 0.01, max: 20, advanced: true, config: 'tremolo_rate' },
    { key: 'tremoloDepth', label: 'Tremolo amount', value: 0, min: 0, max: 1, advanced: true, config: 'tremolo_depth' },
    { key: 'brightness', label: 'Harmonic brightness', value: 1, min: 0, max: 1, advanced: true },
    { key: 'partials', label: 'Partial gains', value: '' },
] as const;

export const effectFields = [
    { key: 'song.chorusMix', label: 'Chorus mix', min: 0, max: 1, value: 0 },
    { key: 'song.delayMix', label: 'Delay mix', min: 0, max: 1, value: 0 },
    { key: 'song.delayBeats', label: 'Delay length (beats)', min: 0.03125, max: 4, value: 0.5 },
    { key: 'song.delayFeedback', label: 'Delay feedback', min: 0, max: 0.85, value: 0.25 },
    { key: 'song.roomMix', label: 'Room mix', min: 0, max: 1, value: 0 },
    { key: 'song.masterThreshold', label: 'Master threshold (dBFS)', min: -60, max: 0, value: -18 },
    { key: 'song.masterRatio', label: 'Master ratio', min: 1, max: 20, value: 2 },
    { key: 'song.masterKnee', label: 'Master knee (dB)', min: 0, max: 24, value: 6 },
    { key: 'song.masterAttack', label: 'Master attack (seconds)', min: 0.0001, max: 1, value: 0.02 },
    { key: 'song.masterRelease', label: 'Master release (seconds)', min: 0.001, max: 5, value: 0.15 },
    { key: 'song.masterMakeup', label: 'Master compressor makeup (dB)', min: -24, max: 24, value: 0 },
    { key: 'song.peakCeilingDbtp', label: 'Peak ceiling (dBTP)', min: -12, max: -0.1, value: -1 },
    { key: 'song.masterGainDb', label: 'Saved loudness gain (dB)', min: -36, max: 24, value: 0 },
    { key: 'song.compressorThreshold', label: 'Legacy compressor threshold (dBFS)', min: -60, max: 0, value: -24 },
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
    private readonly configBySource = new Map<number, Instrument>();
    private configurationSites?: SoundConfiguration[];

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
            this.configBySource.set(start, binding.config);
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
            const assignment = this.effects.get('song.instrument')?.filter(value => value.span_end <= child.source_start).at(-1);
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
        const definition = inspectInstrument(this.source, resolved.expression, resolved.range);
        const config = note.instrument.waveform === 'silence'
            ? this.song.instruments[note.origin.instrument ?? -1]?.config ?? note.instrument
            : note.instrument;
        return { resolved: { ...resolved, ...definition }, local: insertion ?? local, insertAssignment: Boolean(insertion), name,
            preset: config.preset_ref, config };
    }

    usedBy(binding: SoundBinding): string[] {
        return binding.resolved ? this.usageBySource.get(binding.resolved.range.start) ?? [] : [];
    }

    voiceEdits(site: SoundConfiguration, values: Partial<VoiceConfig>): Edit[] {
        if (site.kind !== 'voice') throw Error('Select a Voice declaration.');
        const { formant_scale, ...fields } = values;
        return this.configurationEdits(site, formant_scale === undefined ? fields : { ...fields, formantScale: formant_scale });
    }

    chipEdits(site: SoundConfiguration, values: {
        file?: string; mode?: string; track?: number; mute?: string[]; sample?: string; overlap?: string; release?: string;
    }): Edit[] {
        if (site.kind !== 'chip') throw Error('Select a Chip declaration.');
        return this.configurationEdits(site, values);
    }

    literalConfigurationFields(site: SoundConfiguration, keys: string[]): ReadonlySet<string> {
        const args = site.expression?.FunctionCall?.args ?? [];
        if (args.some(arg => !arg.ObjectLit)) return new Set();
        const object = new Map(args[0]?.ObjectLit ?? []);
        return new Set(keys.filter(key => {
            const name = key === 'formant_scale' ? 'formantScale' : key;
            const field = object.get(name);
            return !field || field.StringLit !== undefined || field.Number !== undefined ||
                field.Array?.every(item => item.StringLit !== undefined);
        }));
    }

    private configurationEdits(site: SoundConfiguration, values: Record<string, string | number | string[]>): Edit[] {
        const range = site.binding?.resolved?.range;
        if (!range) throw Error('Select an instrument declaration.');
        const parts = tokens(this.source, range);
        const call = delimited(parts, parts.findIndex(token => token.text === '('));
        if (!call) throw Error('The instrument declaration changed.');
        const object = call.entries[0];
        const fields = object?.[0].text === '{' ? delimited(object, 0) : undefined;
        if (object && !fields) throw Error('Edit the computed configuration in Code.');
        const expressions = new Map(site.expression?.FunctionCall?.args[0]?.ObjectLit ?? []);
        const edits: Edit[] = [];
        const additions: string[] = [];
        for (const [name, value] of Object.entries(values)) {
            const field = fields?.entries.find(entry => propertyName(entry) === name);
            if (!field) {
                const property = name === 'track' ? '"track"' : name;
                additions.push(`${property}: ${JSON.stringify(value)}`);
                continue;
            }
            const expression = expressions.get(name);
            const editable = typeof value === 'string' ? expression?.StringLit !== undefined :
                typeof value === 'number' ? expression?.Number !== undefined :
                    expression?.Array?.every(item => item.StringLit !== undefined);
            if (!editable) throw Error(`Edit the computed ${name} in Code.`);
            const current = bounds(field.slice(2))!;
            edits.push({ ...current, text: JSON.stringify(value) });
        }
        const insert = fields ? addToList(this.source, fields, additions) :
            additions.length ? { start: call.close.start, end: call.close.start, text: `{${additions.join(', ')}}` } : undefined;
        return insert ? [...edits, insert] : edits;
    }

    configurations(): SoundConfiguration[] {
        if (this.configurationSites) return this.configurationSites;
        const result: SoundConfiguration[] = [];
        const makeBinding = (statement: Declaration | Assignment, name?: string): SoundBinding | undefined => {
            const outer = assignmentValue(this.source, this.range(statement));
            if (!outer) return;
            const resolved = inspectInstrument(this.source, statement.value, outer);
            const { expression, range } = resolved;
            const call = expression.FunctionCall;
            if (!call || !['Oscillator', 'Voice', 'Chip', 'loadPreset'].includes(call.function)) return;
            const fields = new Map(call.args.find(arg => arg.ObjectLit)?.ObjectLit ?? []);
            const waveform = fields.get('type')?.StringLit ?? 'triangle';
            const preset = call.function === 'loadPreset' && call.args[0]?.StringLit !== 'Oscillator'
                ? call.args[0]?.StringLit : undefined;
            return { name, local: outer, resolved, preset,
                config: this.configBySource.get(range.start) ?? (name
                    ? this.song.instruments.find(item => item.key === 'const:' + name)?.config : undefined) ?? {
                    waveform, mixer: (fields.get('mixer') ?? fields.get('gain'))?.Number,
                    attack: fields.get('attack')?.Number, decay: fields.get('decay')?.Number,
                    sustain: fields.get('sustain')?.Number, release: fields.get('release')?.Number,
                    detune: fields.get('detune')?.Number,
                    voice: call.function === 'Voice' ? {
                        preset: (fields.get('preset')?.StringLit ?? 'soft') as VoiceConfig['preset'],
                        overlap: (fields.get('overlap')?.StringLit ?? 'polyphonic') as VoiceConfig['overlap'],
                        release: (fields.get('release')?.StringLit ?? 'natural') as VoiceConfig['release'],
                        gain: fields.get('gain')?.Number ?? 0.7,
                        formant_scale: fields.get('formantScale')?.Number ?? 1,
                        breath: fields.get('breath')?.Number ?? 1,
                    } : undefined,
                } };
        };
        walk(this.song.program.statements, statement => {
            const declaration = statement.ConstDecl;
            const assignment = statement.Assignment;
            const value = declaration ?? (assignment?.target === 'track.instrument' ? assignment : undefined);
            if (value) {
                const binding = makeBinding(value, declaration?.name);
                if (!binding) return;
                const { expression, range } = binding.resolved!;
                const call = expression.FunctionCall!;
                const kind = call.function === 'Voice' ? 'voice' : call.function === 'Chip' ? 'chip' :
                    call.function === 'Oscillator' || call.args[0]?.StringLit === 'Oscillator' ? 'oscillator' : 'preset';
                result.push({ ...(range.start === binding.local.start ? this.range(value) : range), kind, binding, expression,
                    label: `${declaration?.name ?? 'track instrument'} ${kind}` });
            } else if (assignment?.value.ObjectLit && assignment.target.endsWith('.noteNames')) {
                const name = assignment.target.slice(0, -'.noteNames'.length);
                const owner = this.declarations.get(name);
                const binding = owner && makeBinding(owner, name);
                if (binding) result.push({ ...this.range(assignment), kind: 'kit', label: `${name} kit aliases`, binding });
            } else if (statement.TrackCall?.name === 'library') {
                const call = statement.TrackCall;
                const library = this.song.libraries?.find(item => item.alias === call.args[0]?.StringLit);
                if (library) result.push({ ...this.range(call), kind: 'library', label: `${library.alias} library`, library });
            }
        });
        this.configurationSites = result;
        return result;
    }

    setRackSolo(name: string, solo: boolean): Edit[] {
        if (!this.declarations.has(name)) throw Error('This instrument has no editable declaration.');
        const next = new Set(this.song.instruments.filter(instrument => instrument.soloed).map(instrument => instrument.name));
        if (solo) next.add(name);
        else next.delete(name);
        const statement = this.song.program.statements.find(statement =>
            statement.Assignment?.target === 'song.solo')?.Assignment;
        const text = next.size ? 'song.solo = [' + [...next].join(', ') + '];' : '';
        if (!statement) return text ? [{ start: 0, end: 0, text: text + '\n' }] : [];
        const { start, end } = this.range(statement);
        const stop = this.source[end] === ';' ? end + 1 : end;
        const eol = !text ? this.source.slice(stop).match(/^\r?\n/)?.[0].length ?? 0 : 0;
        return [{ start, end: stop + eol, text }];
    }

    setRackMute(name: string, muted: boolean): Edit[] {
        const declaration = this.declarations.get(name);
        const value = declaration && assignmentValue(this.source, this.range(declaration));
        if (!declaration || !value) throw Error('This instrument has no editable declaration.');
        const wrapped = declaration.value.FunctionCall?.function === 'Muted';
        if (wrapped === muted) return [];
        if (!muted) {
            const pieces = tokens(this.source, value);
            const opening = pieces.findIndex(token => token.text === '(');
            const call = delimited(pieces, opening);
            if (!call) throw Error('Could not locate the muted definition.');
            return [
                { start: pieces[0].start, end: pieces[opening].end, text: '' },
                { start: call.close.start, end: call.close.end, text: '' },
            ];
        }
        return [{ ...value, text: 'Muted(' + this.source.slice(value.start, value.end) + ')' }];
    }

    moveRackInstrument(name: string, destination: string, side: 'before' | 'after'): Edit[] {
        if (name === destination) return [];
        const block = (key: string) => {
            const declaration = this.declarations.get(key);
            if (!declaration) throw Error('This instrument has no movable declaration.');
            const { start, end } = this.range(declaration);
            let stop = this.afterStatement(end);
            const map = this.effects.get(key + '.noteNames')?.[0];
            if (map) {
                const range = this.range(map);
                if (this.source.slice(stop, range.start).trim()) {
                    throw Error('Move ' + key + ' together with its note map in Code.');
                }
                stop = this.afterStatement(range.end);
            }
            const leading = this.source.lastIndexOf('\n', start - 1) + 1;
            const prefix = this.source.slice(leading, start);
            if (prefix.trim()) return { start, end: stop };
            let from = leading;
            while (from > 0) {
                const prior = this.source.lastIndexOf('\n', from - 2) + 1;
                if (!this.source.slice(prior, from - 1).trimStart().startsWith('//')) break;
                from = prior;
            }
            const lineEnd = this.source.indexOf('\n', stop);
            const next = lineEnd < 0 ? this.source.length : lineEnd;
            const tail = this.source.slice(stop, next).trimStart();
            return { start: from, end: !tail || tail.startsWith('//') ? next : stop };
        };
        const moving = block(name);
        const target = block(destination);
        const at = side === 'before' ? target.start : target.end;
        if (at >= moving.start && at <= moving.end) return [];
        const moved = this.source.slice(moving.start, moving.end);
        const separator = this.source[moving.end] === '\n' ? 1 : 0;
        const remove = moving.end + separator;
        return [
            { start: moving.start, end: remove, text: separator ? '' : ' ' },
            { start: at, end: at, text: side === 'before' ? moved + '\n' : '\n' + moved },
        ];
    }

    oscillatorFields(binding: SoundBinding): ReadonlySet<InstrumentKey> {
        const call = binding.resolved?.expression.FunctionCall;
        const args = call?.function === 'loadPreset' ? call.args.slice(1) : call?.args ?? [];
        const object = args.find(arg => arg.ObjectLit);
        if (args.some(arg => !arg.ObjectLit)) return new Set();
        const fields = new Map(object?.ObjectLit ?? []);
        return new Set(instrumentFields.filter(({key}) => {
            const declarations = object?.ObjectLit?.filter(([name]) => name === key || (key === 'mixer' && name === 'gain'));
            if ((declarations?.length ?? 0) > 1) return false;
            const value = fields.get(key) ?? (key === 'mixer' ? fields.get('gain') : undefined);
            if (!value) return true;
            if (key === 'partials') return value.Array?.every(partial => partial.Number !== undefined) === true;
            return key === 'type' ? value.StringLit !== undefined : value.Number !== undefined;
        }).map(field => field.key));
    }

    configureOscillator(binding: SoundBinding, values: ReadonlyMap<InstrumentKey, string | number | number[]>): Edit[] {
        const editable = this.oscillatorFields(binding);
        const merged = new Map<string, Edit>();
        for (const [key, value] of values) {
            if (!editable.has(key)) throw Error('This field is computed. Edit it in Code.');
            for (const edit of this.changeInstrument(binding, key, value)) {
                const id = `${edit.start}:${edit.end}`;
                const earlier = merged.get(id);
                if (!earlier) merged.set(id, edit);
                else if (edit.start === edit.end && edit.text.includes('{') && earlier.text.endsWith('}')) {
                    earlier.text = earlier.text.slice(0, -1) + ', ' + edit.text.slice(edit.text.indexOf('{') + 1);
                } else if (edit.start === edit.end) {
                    earlier.text += edit.text.startsWith(',') ? edit.text : ', ' + edit.text;
                } else throw Error('These fields overlap. Edit them in Code.');
            }
        }
        return [...merged.values()];
    }

    changePresetReference(site: SoundConfiguration, next: string): Edit[] {
        if (site.expression?.FunctionCall?.args[0]?.StringLit === undefined || !site.binding?.resolved) {
            throw Error('Edit the preset expression in Code.');
        }
        const parts = tokens(this.source, site.binding.resolved.range);
        const list = delimited(parts, parts.findIndex(token => token.text === '('));
        return [literalEdit(list?.entries[0] ?? [], JSON.stringify(next))];
    }

    changeLibrary(site: SoundConfiguration, next: SampleLibrary): Edit[] {
        const current = site.library;
        if (!current) throw Error('Choose a library declaration.');
        const parts = tokens(this.source, site);
        const list = delimited(parts, parts.findIndex(token => token.text === '('));
        if (!list) throw Error('Open this library in Code.');
        const previous = [current.alias, current.index, current.sha256, ...(current.mirrors ?? [])];
        const values = [next.alias, next.index, next.sha256, ...(next.mirrors ?? [])];
        const edits = values.slice(0, list.entries.length).flatMap((value, index) =>
            value === previous[index] ? [] : [literalEdit(list.entries[index], JSON.stringify(value))]);
        const addition = addToList(this.source, list, values.slice(list.entries.length).map(value => JSON.stringify(value)));
        if (addition) edits.push(addition);
        if (values.length < list.entries.length) {
            edits.push(...removeFromList(list, new Set(list.entries.map((_, index) => index).slice(values.length))));
        }
        if (next.alias !== current.alias) edits.push(...this.libraryReferences(current.alias).map(({range, name}) => ({
            ...range, text: JSON.stringify(next.alias + name.slice(current.alias.length)),
        })));
        return edits;
    }

    libraryReferences(alias: string): Array<{ range: Range; name: string }> {
        // The lexer keeps comments and quoted strings separate, so prose and lookalike calls are untouched.
        const pieces = tokens(this.source, { start: 0, end: this.source.length });
        return pieces.flatMap((token, index) => {
            if (token.text !== 'loadPreset' || pieces[index - 1]?.text === '.' || pieces[index + 1]?.text !== '(') return [];
            const literal = pieces[index + 2];
            if (!literal || !/^["']/.test(literal.text) || ![')', ','].includes(pieces[index + 3]?.text)) return [];
            const name = literal.text.slice(1, -1);
            return name.startsWith(alias + '/') ? [{ range: { start: literal.start, end: literal.end }, name }] : [];
        });
    }

    changeInstrument(binding: SoundBinding, key: InstrumentKey, value: string | number | number[]): Edit[] {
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
            text = instrumentSource(binding.config);
        }
        const aliases = this.kitAliases(binding);
        const noteMap = Object.keys(aliases).length ? name + '.noteNames = ' + this.noteMapValue(aliases) + ';\n' : '';
        return [{ start: at, end: at, text: 'const ' + name + ' = ' + text + ';\n' + noteMap },
            this.rebind(binding, name)];
    }

    private afterStatement(end: number): number {
        return end + (/^[ \t]*;/.exec(this.source.slice(end))?.[0].length ?? 0);
    }

    kitAliases(binding: SoundBinding): Record<string, KitAlias> {
        return this.song.instruments.find(item => item.key === 'const:' + binding.name)?.hits ?? {};
    }

    private noteMapValue(aliases: Record<string, KitAlias>): string {
        const records = Object.fromEntries(Object.entries(aliases).map(([name, hit]) =>
            [name, hit.voice_id ? { voiceId: hit.voice_id, note: hit.note } : hit.note]));
        return JSON.stringify(records, null, 4);
    }

    changeKitAliases(binding: SoundBinding, aliases: Record<string, KitAlias>, rename: ReadonlyMap<string, string> = new Map()): Edit[] {
        const name = binding.name;
        const declaration = name && this.declarations.get(name);
        if (!declaration) throw Error('Use a named kit.');
        const target = name + '.noteNames';
        const previous = this.effects.get(target)?.[0];
        const text = this.noteMapValue(aliases);
        const edits: Edit[] = [];
        if (previous) {
            const range = assignmentValue(this.source, this.range(previous));
            if (!range) throw Error('Open the note map in Code.');
            const pieces = tokens(this.source, range);
            const object = previous.value.ObjectLit && delimited(pieces, 0);
            if (!object) throw Error('Edit the computed note map in Code.');
            const removed = new Set<number>();
            const remaining = new Map(Object.entries(aliases));
            const original = this.kitAliases(binding);
            for (const [index, entry] of object.entries.entries()) {
                const before = propertyName(entry);
                const after = rename.get(before) ?? before;
                const hit = remaining.get(after);
                if (!hit) { removed.add(index); continue; }
                remaining.delete(after);
                if (before !== after) edits.push(literalEdit([entry[0]], JSON.stringify(after)));
                if (hit.note === original[before]?.note && hit.voice_id === original[before]?.voice_id) continue;
                const old = entry.slice(entry.findIndex(token => token.text === ':') + 1);
                const fields = old[0]?.text === '{' && delimited(old, 0);
                if (fields && hit.voice_id) {
                    const values = new Map([['voiceId', hit.voice_id], ['note', hit.note]]);
                    for (const field of fields.entries) {
                        const key = propertyName(field);
                        const value = values.get(key);
                        if (value !== undefined) {
                            edits.push(literalEdit(field.slice(2), JSON.stringify(value)));
                            values.delete(key);
                        }
                    }
                    const additional = addToList(this.source, fields, [...values].map(([key, value]) => `${key}: ${JSON.stringify(value)}`));
                    if (additional) edits.push(additional);
                } else {
                    if (fields) throw Error('To remove a stable voice from an existing alias, edit that alias in Code.');
                    const replacement = hit.voice_id ? { voiceId: hit.voice_id, note: hit.note } : hit.note;
                    edits.push(literalEdit(old, JSON.stringify(replacement)));
                }
            }
            const additions = [...remaining].map(([key, hit]) => JSON.stringify(key) + ': ' +
                JSON.stringify(hit.voice_id ? { voiceId: hit.voice_id, note: hit.note } : hit.note));
            edits.push(...removeFromList(object, removed));
            if (additions.length) {
                const kept = object.entries.filter((_, index) => !removed.has(index));
                const additional = addToList(this.source, { ...object, entries: kept }, additions);
                if (additional) edits.push(additional);
            }
        } else {
            const at = this.afterStatement(this.range(declaration).end);
            edits.push({ start: at, end: at, text: '\n' + target + ' = ' + text + ';' });
        }
        if (!rename.size) return edits;
        const locations = new Map<number, Edit>();
        const notes = plottedNotes(this.song);
        const instrument = this.song.instruments.findIndex(item => item.key === 'const:' + name);
        const shared = new Set(notes.filter(note => note.origin.alias && note.origin.instrument !== instrument)
            .map(note => note.origin.member_span?.[0] ?? note.source_start));
        for (const note of notes) {
            const alias = note.origin.alias && rename.get(note.origin.alias);
            if (!alias || note.origin.instrument !== instrument) continue;
            if (shared.has(note.origin.member_span?.[0] ?? note.source_start)) {
                throw Error('This hit is shared by more than one instrument. Make the calling track unique before renaming it.');
            }
            const [start, end] = pitchSpan(this.source, this.offset, note);
            locations.set(start, { start, end, text: alias });
        }
        return [...edits, ...locations.values()];
    }

    upgradeKit(binding: SoundBinding, library: SampleLibrary, presetName: string, aliases: Record<string, KitAlias>): Edit[] {
        if (!binding.name || !this.declarations.has(binding.name) || !binding.resolved) throw Error('Use a named kit.');
        const definition = 'library(' + [library.alias, library.index, library.sha256].map(value => JSON.stringify(value)).join(', ') + ');';
        return [
            { start: 0, end: 0, text: definition + '\n' },
            ...this.replacePreset(binding, library.alias + '/' + presetName),
            ...this.changeKitAliases(binding, aliases),
        ];
    }

    effectsValue(key: EffectKey): number | undefined {
        const entry = this.song.score.events.find(event => event.time === 0
            && (event.kind.SongWrite?.property === key || event.kind.SetProperty?.target === key));
        return entry?.kind.SetProperty ? Number(entry.kind.SetProperty.value) : entry?.kind.SongWrite?.value;
    }

    addPinnedPreset(binding: SoundBinding, library: SampleLibrary, preset: string): Edit[] {
        if (Object.keys(this.kitAliases(binding)).length) throw Error('Preserve the kit’s named hits through its upgrade tool.');
        const current = this.song.libraries?.find(entry => entry.alias === library.alias);
        if (current && (current.sha256 !== library.sha256 || current.index !== library.index)) {
            throw Error('This song already pins a different revision of the library.');
        }
        const edits = this.replacePreset(binding, library.alias + '/' + preset);
        if (!current) {
            const at = 0;
            const args = [library.alias, library.index, library.sha256].map(value => JSON.stringify(value));
            edits.push({ start: at, end: at, text: (at ? '\n' : '') + `library(${args.join(', ')});\n` });
        }
        return edits;
    }

    applyMix(values: Partial<Record<EffectKey, number>>): Edit[] {
        const edits: Edit[] = [];
        for (const { key } of effectFields) {
            const value = values[key];
            if (value === undefined) continue;
            for (const edit of this.changeEffect(key, value)) {
                const same = edits.find(existing => edit.start === edit.end
                    && edit.start === existing.start && existing.start === existing.end);
                if (same) same.text += edit.text;
                else edits.push(edit);
            }
        }
        return edits;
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
        const at = 0;
        return [{ start: at, end: at, text: (at ? '\n' : '') + key + ' = ' + value + ';\n' }];
    }
}
