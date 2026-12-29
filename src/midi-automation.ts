import { applyEdits, beatText, makeUnique, sourceOffsets, tracksOf, type Inspection } from './song-edit.ts';

export const parameters = {
    volume: 'Volume',
    expression: 'Expression',
    pitchBend: 'Pitch Bend',
    cutoff: 'Cutoff',
    resonance: 'Resonance',
};
export type Parameter = keyof typeof parameters;
export type Point = [number, number];
export type Curves = Partial<Record<Parameter, Point[]>>;
export type Signal = { channel: number; kind: 'cc' | 'bend' | 'pressure' | 'poly'; number: number; value: number };

export function midiSignal(data: Uint8Array): Signal | undefined {
    const [status, number, value] = data;
    const channel = status & 15;
    switch (status & 240) {
        case 176:
            if (data.length >= 3 && number < 120 && number !== 64) return { channel, kind: 'cc', number, value: value / 127 };
            break;
        case 224:
            if (data.length >= 3) {
                const raw = number + 128 * value - 8192;
                return { channel, kind: 'bend', number: 0, value: raw / (raw > 0 ? 8191 : 8192) };
            }
            break;
        case 208:
            if (data.length >= 2) return { channel, kind: 'pressure', number: 0, value: number / 127 };
            break;
        case 160:
            if (data.length >= 3) return { channel, kind: 'poly', number, value: value / 127 };
    }
}

export function standardParameter(signal: Signal): Parameter | undefined {
    if (signal.kind === 'bend') return 'pitchBend';
    if (signal.kind !== 'cc') return;
    switch (signal.number) {
        case 7: return 'volume';
        case 11: return 'expression';
        case 74: return 'cutoff';
        case 71: return 'resonance';
    }
}

export function targetValue(signal: Signal, parameter: Parameter, bendRange: number): number {
    if (parameter === 'pitchBend') {
        return bendRange * (signal.kind === 'bend' ? signal.value : signal.value * 2 - 1);
    }
    const level = signal.kind === 'bend' ? (signal.value + 1) / 2 : signal.value;
    return level * (parameter === 'cutoff' || parameter === 'resonance' ? 127 : 1);
}

export function simplifyCurve(points: readonly Point[], tolerance: number): Point[] {
    if (points.length < 3) return [...points];
    const keep = new Set<number>();
    const pending: [number, number][] = [];
    for (let start = 0; start < points.length - 1; start += 128) {
        const end = Math.min(start + 128, points.length - 1);
        keep.add(start);
        keep.add(end);
        pending.push([start, end]);
    }
    while (pending.length) {
        const [first, last] = pending.pop()!;
        const [start, from] = points[first];
        const [end, to] = points[last];
        let largest = tolerance, split = -1;
        for (let index = first + 1; index < last; index++) {
            const [beat, value] = points[index];
            const error = Math.abs(value - (from + (to - from) * (beat - start) / (end - start)));
            if (error > largest) {
                largest = error;
                split = index;
            }
        }
        if (split !== -1) {
            keep.add(split);
            pending.push([first, split], [split, last]);
        }
    }
    return points.filter((_, index) => keep.has(index));
}

export function automationSource(source: string, song: Inspection, placement: number, curves: Curves,
    inspect: (source: string) => Inspection): string {
    let call = song.placements[placement];
    if (!call || call.generated) throw Error('Choose a track occurrence with editable source.');
    const offset = sourceOffsets(source);
    // A reused function or an ancestor that repeats must be isolated before
    // putting occurrence-specific data inside its definition.
    let unique = true;
    for (let current: typeof call | undefined = call; current;
        current = current.parent === undefined ? undefined : song.placements[current.parent]) {
        if (song.placements.filter(other => other.track === current!.track).length > 1) unique = false;
    }
    if (!unique) {
        source = applyEdits(source, makeUnique(source, song, offset, call));
        song = inspect(source);
        const next = song.placements[placement];
        if (!next || next.beat !== call.beat || next.track === call.track) {
            throw Error('Could not isolate the selected automation occurrence.');
        }
        call = next;
    }
    const offsets = sourceOffsets(source);
    const track = tracksOf(song).find(track => track.name === call.track);
    if (!track) throw Error('The selected track definition is missing.');
    const current = track.body.find(statement => statement.Assignment?.target === 'track.automation')?.Assignment;
    const content = new Map<string, string>();
    for (const [name, expr] of current?.value.ObjectLit ?? []) {
        const points = expr.Array?.map(point => point.Array?.map(item => item.Number));
        if (!points?.every(point => point?.length === 2 && point.every(value => typeof value === 'number'))) {
            if (Object.hasOwn(curves, name)) continue;
            throw Error('Keep the hand-written automation curve in Code before adding recorded curves.');
        }
        content.set(name, points.map(point => '[' + point!.map(value => beatText(value!)).join(', ') + ']').join(', '));
    }
    for (const [name, points] of Object.entries(curves)) {
        content.set(name, points.map(point => '[' + beatText(point[0]) + ', ' + Number(point[1].toFixed(8)) + ']').join(', '));
    }
    const block = 'track.automation = {\n' + [...content].map(([name, points]) =>
        '        ' + name + ': [' + points + ']').join(',\n') + '\n    };';
    const start = current ? offsets(current.span_start) : source.indexOf('{', offsets(track.span_start)) + 1;
    let end = current ? offsets(current.span_end) : start;
    if (current && source[end] === ';') end++;
    return applyEdits(source, [{ start, end, text: current ? block : '\n    ' + block + '\n' }]);
}

export function sourceDifference(before: string, after: string) {
    let start = 0, end = before.length, nextEnd = after.length;
    while (start < end && start < nextEnd && before[start] === after[start]) start++;
    while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) { end--; nextEnd--; }
    return { start, end, text: after.slice(start, nextEnd) };
}
