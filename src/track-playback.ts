import type { SongMonitorMix, SongPlaybackOptions } from 'songwalker-js';
import { midiPitch, type Inspection, type Placement } from './song-edit.ts';

export type CallReference = { lane: string; occurrence: number; count: number };
export type TrackCall = CallReference & { name: string; start: number; end: number };
export type PlaybackTarget = (
    | { mode: 'song'; startBeat?: number; loop?: { start: number; end: number } }
    | { mode: 'audition'; lane: string }
    | { mode: 'call' | 'loop'; call: CallReference; audition: boolean }
    | { mode: 'first'; lane: string; repeat: boolean }
) & { ignoreInstrumentSolo?: boolean };

export function trackCalls(placements: readonly Placement[]): TrackCall[] {
    const calls: TrackCall[] = [];
    const occurrences = new Map<string, number>();
    for (const placement of placements) {
        const parent = placement.parent === undefined ? undefined : calls[placement.parent];
        const lane = parent ? `${parent.lane}/${placement.track}` : placement.track;
        const occurrence = occurrences.get(lane) ?? 0;
        occurrences.set(lane, occurrence + 1);
        const start = Math.max(parent?.start ?? 0, placement.beat);
        const end = Math.min(parent?.end ?? Infinity, placement.end_beat);
        calls.push({ lane, occurrence, count: 0, name: placement.track, start, end });
    }
    for (const call of calls) call.count = occurrences.get(call.lane)!;
    return calls;
}

/** Find the first audible invocation and its descendants by placement ID. */
function firstCallOptions(
    song: Inspection, calls: readonly TrackCall[], lane: string, repeat: boolean, muted: readonly number[],
): SongPlaybackOptions {
    const owners: Array<number | undefined> = [];
    calls.forEach((call, index) => {
        const parent = song.placements[index].parent;
        owners.push(call.lane === lane && call.end > call.start ? index : parent == null ? undefined : owners[parent]);
    });
    const mutedInstruments = new Set(muted);
    let first: number | undefined;
    let start = 0;
    for (const [index, event] of song.score.events.entries()) {
        const note = event.kind.Note;
        const origin = song.origins[index];
        if (!note || note.instrument.waveform === 'silence' || note.velocity <= 0 || (note.state?.gain ?? 1) <= 0 ||
            (origin?.instrument != null && mutedInstruments.has(origin.instrument))) continue;
        const call = origin?.placement == null ? undefined : owners[origin.placement];
        if (call === undefined || event.time >= calls[call].end) continue;
        if (first === undefined || calls[call].start < calls[first].start ||
            (calls[call].start === calls[first].start && call < first)) {
            first = call;
            start = event.time;
        } else if (call === first) {
            start = Math.min(start, event.time);
        }
    }
    if (first === undefined) throw Error('The selected track has no audible calls.');
    return {
        range: { start, end: calls[first].end, repeat, ringOut: !repeat },
        mix: { placements: owners.flatMap((owner, index) => owner === first ? [index] : []), mutedInstruments: muted },
    };
}

export function playbackOptions(
    song: Inspection, target: PlaybackTarget, muted: ReadonlySet<string>, quieterBacking: boolean,
): SongPlaybackOptions {
    const mix: SongMonitorMix = {
        mutedInstruments: song.instruments.flatMap((instrument, index) => muted.has(instrument.key) ? [index] : []),
    };
    if (target.mode === 'song') {
        const range = target.loop && target.loop.end <= song.score.total_beats + 0.00002
            ? { ...target.loop, repeat: true } : undefined;
        return { startBeat: target.startBeat, range, mix };
    }
    const calls = trackCalls(song.placements);
    if (target.mode === 'first') return firstCallOptions(song, calls, target.lane, target.repeat, mix.mutedInstruments ?? []);
    const lane = target.mode === 'audition' ? target.lane : target.call.lane;
    const named = calls.filter(call => call.lane === lane && call.end > call.start);
    if (!named.length) throw Error('The selected lane no longer has a playable track call.');
    if (target.mode === 'audition' || target.audition) {
        mix.placements = calls.flatMap((call, index) =>
            call.lane === lane || call.lane.startsWith(lane + '/') ? [index] : []);
        mix.backing = quieterBacking ? 0.25 : 0;
    }
    if (target.mode === 'audition') return { startBeat: named.reduce((start, call) => Math.min(start, call.start), Infinity), mix };
    const call = named.find(call => call.occurrence === target.call.occurrence && call.count === target.call.count);
    if (!call) throw Error('The selected track call no longer has a playable range.');
    return { range: { start: call.start, end: call.end, repeat: target.mode === 'loop' }, mix };
}

/** Index the sounding score once for inexpensive playhead and seek updates. */
export function pianoPlayback(song: Inspection, { mix, range }: SongPlaybackOptions) {
    const muted = new Set(mix?.mutedInstruments);
    const isolated = mix?.placements && !(mix.backing && mix.backing > 0) ? new Set(mix.placements) : undefined;
    const windows = new Map<number, Array<{ start: number; end: number }>>();
    song.score.events.forEach(({ time, kind }, index) => {
        const note = kind.Note;
        const origin = song.origins[index];
        if (!note || note.velocity <= 0 || note.instrument.waveform === 'silence'
            || (note.state?.gain ?? 1) <= 0 || (note.instrument.mixer ?? 1) <= 0
            || (origin?.instrument != null && muted.has(origin.instrument))
            || (isolated && (origin?.placement == null || !isolated.has(origin.placement)))) return;
        const pitch = midiPitch(note.pitch);
        const start = Math.max(time, range?.start ?? 0);
        const end = Math.min(time + note.gate, range?.end ?? Infinity);
        if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127 || !(end > start)) return;
        const notes = windows.get(pitch) ?? [];
        windows.set(pitch, notes);
        const previous = notes.at(-1);
        if (previous && previous.end >= start) previous.end = Math.max(end, previous.end);
        else notes.push({ start, end });
    });
    return function pitchesAt(beat: number) {
        const pitches: number[] = [];
        for (const [pitch, notes] of windows) {
            let low = 0;
            let high = notes.length;
            while (low < high) {
                const middle = (low + high) >>> 1;
                if (notes[middle].end <= beat) low = middle + 1;
                else high = middle;
            }
            if (low < notes.length && notes[low].start <= beat) pitches.push(pitch);
        }
        return pitches;
    };
}
