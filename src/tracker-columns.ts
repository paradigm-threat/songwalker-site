import { beatText, midiPitch, type Inspection, type PlottedNote } from './song-edit.ts';
import { trackCalls, type TrackCall } from './track-playback.ts';

type Instrument = Inspection['instruments'][number];
type CallRange = { index: number; key: string; start: number; end: number };

export type TrackerColumn = {
    key: string;
    label: string;
    instrument: Instrument;
    track?: string;
    calls: CallRange[];
    kitGroup?: string;
    kitToggle?: "expand" | "collapse";
    voice?: number | null;
};

export function trackerCallKey(call: Pick<TrackCall, 'lane' | 'occurrence'>): string {
    return JSON.stringify([call.lane, call.occurrence]);
}

export function instrumentKey(song: Inspection, note: PlottedNote): string {
    return song.instruments[note.origin.instrument ?? 0]?.key ?? 'default';
}

export function trackerColumns(song: Inspection, notes: readonly PlottedNote[], recordingOwners: readonly (number | undefined)[] = [],
    expanded: ReadonlySet<string> = new Set()) {
    const groups = new Map<string, Map<string, Set<number>>>();
    function add(instrument: string, track: string, index?: number) {
        const tracks = groups.get(instrument) ?? new Map<string, Set<number>>();
        const placements = tracks.get(track) ?? new Set<number>();
        if (index !== undefined) placements.add(index);
        tracks.set(track, placements);
        groups.set(instrument, tracks);
    }
    const owner = (note: PlottedNote) => {
        const index = note.origin.placement;
        return index === undefined ? undefined : recordingOwners[index] ?? index;
    };
    const placedNotes = new Set<number>();
    for (const note of notes) {
        const index = owner(note);
        if (index !== undefined) placedNotes.add(index);
        add(instrumentKey(song, note), index === undefined ? '' : song.placements[index].track, index);
    }

    // A fixed named binding also gives a called track a column before it has any notes.
    const instruments = new Set(song.instruments.map(instrument => instrument.key));
    const bindings = new Map<string, string>();
    const trackOrder = new Map<string, number>();
    for (const [index, statement] of song.program.statements.entries()) {
        if (statement.TrackDef) trackOrder.set(statement.TrackDef.name, index);
        if (!statement.ConstDecl) continue;
        const { name, value } = statement.ConstDecl;
        const key = value.Identifier ? bindings.get(value.Identifier) : 'const:' + name;
        if (key && instruments.has(key)) bindings.set(name, key);
    }
    const fixedBindings = new Map<string, string>();
    for (const { TrackDef: track } of song.program.statements) {
        if (!track) continue;
        let name: string | undefined;
        for (const statement of track.body) {
            if (!statement.Assignment && !statement.ConstDecl && !('Comment' in statement)) break;
            if (statement.Assignment?.target === 'track.instrument') name = statement.Assignment.value.Identifier;
        }
        const key = name && !track.params.includes(name) ? bindings.get(name) : undefined;
        if (key) fixedBindings.set(track.name, key);
    }
    for (const [index, call] of song.placements.entries()) {
        if (recordingOwners[index] !== undefined || placedNotes.has(index)) continue;
        const key = fixedBindings.get(call.track);
        if (key) add(key, call.track, index);
    }

    const ranges = trackCalls(song.placements);
    const columns: TrackerColumn[] = [];
    const byAddress = new Map<string, string>();
    const byKit = new Map<string, Map<number | null, string>>();
    const address = (instrument: string, index?: number) => JSON.stringify([instrument, index]);
    function addColumns(instrument: Instrument, track: string | undefined, slots: CallRange[][]) {
        slots.forEach((calls, slot) => {
            const key = JSON.stringify([instrument.key, track, slot]);
            const owner = track === undefined ? '' : ' / ' + (track ? track + '()' : 'Song');
            const label = instrument.name + owner + (slots.length > 1 ? ' · ' + (slot + 1) : '');
            const hits = Object.entries(instrument.hits ?? {});
            const base = { key, label, instrument, track, calls };
            if (!hits.length || !expanded.has(key)) {
                columns.push(hits.length ? { ...base, kitGroup: key, kitToggle: 'expand' } : base);
            } else {
                const voices = new Map<number | null, string>();
                for (const [alias, hit] of hits) if (!voices.has(hit.midi)) voices.set(hit.midi, alias);
                // Order by trigger so renaming a voice does not move its column.
                const ordered = [...voices].sort(([a], [b]) => a! - b!);
                const keys = new Map<number | null, string>();
                for (const [voice, alias] of [...ordered, [null, 'Other notes'] as const]) {
                    const child = key + '/' + (voice ?? 'other');
                    columns.push({ ...base, key: child, label: label + ' / ' + alias,
                        kitGroup: key, kitToggle: keys.size ? undefined : 'collapse', voice });
                    keys.set(voice, child);
                }
                byKit.set(key, keys);
            }
            for (const call of calls) byAddress.set(address(instrument.key, call.index), key);
            if (track === '') byAddress.set(address(instrument.key), key);
        });
    }
    for (const instrument of song.instruments) {
        const tracks = groups.get(instrument.key);
        if (!tracks) {
            if (instrument.key !== 'default') addColumns(instrument, undefined, [[]]);
            continue;
        }
        const byDefinition = [...tracks].sort(([a], [b]) =>
            (trackOrder.get(a) ?? -1) - (trackOrder.get(b) ?? -1));
        for (const [track, indexes] of byDefinition) {
            const sorted = [...indexes].map(index => ({
                index, key: trackerCallKey(ranges[index]), start: Number(beatText(ranges[index].start)),
                end: Number(beatText(ranges[index].end)),
            }))
                .sort((a, b) => a.start - b.start || a.index - b.index);
            const slots: CallRange[][] = [];
            for (const call of sorted) {
                let slot = slots.find(items => {
                    const previous = items.at(-1)!;
                    return previous.end <= call.start && previous.start < call.start;
                });
                if (!slot) slots.push(slot = []);
                slot.push(call);
            }
            addColumns(instrument, track, slots.length ? slots : [[]]);
        }
    }
    if (!columns.length) addColumns({ key: 'default', name: 'Default instrument' }, undefined, [[]]);
    function columnFor(instrument: string, placement: number | undefined, midi?: number) {
        const base = byAddress.get(address(instrument, placement));
        if (!base) return undefined;
        const voices = byKit.get(base);
        if (!voices) return base;
        if (midi === undefined) return voices.values().next().value;
        return voices.get(midi) ?? voices.get(null);
    }
    return {
        columns,
        lookup: (note: PlottedNote) => columnFor(instrumentKey(song, note), owner(note), midiPitch(note.pitch)) ?? '',
        columnFor,
    };
}

export function trackerCallAt(column: TrackerColumn, beat: number, extend = false): CallRange | undefined {
    // Use an onset-inclusive range with an exclusive end. An empty call owns its start row.
    const at = Number(beatText(beat));
    let preceding: CallRange | undefined;
    for (const call of column.calls) {
        if (call.start > at) break;
        if (at < call.end || at === call.start) return call;
        preceding = call;
    }
    return extend ? preceding ?? column.calls[0] : undefined;
}

export function trackerCellContext(column: TrackerColumn, beat: number): string {
    const call = trackerCallAt(column, beat, true);
    return column.label + (call ? ', call starts at beat ' + beatText(call.start + 1) : '');
}

export function trackerVoiceMatches(column: TrackerColumn, midi: number): boolean {
    if (column.voice === undefined) return true;
    if (column.voice !== null) return column.voice === midi;
    return !Object.values(column.instrument.hits ?? {}).some(hit => hit.midi === midi);
}

export function trackerAlias(column: TrackerColumn, midi: number, preferred?: string): string | undefined {
    const hits = column.instrument.hits;
    if (preferred && hits?.[preferred]?.midi === midi) return preferred;
    return Object.entries(hits ?? {}).find(([, hit]) => hit.midi === midi)?.[0];
}
