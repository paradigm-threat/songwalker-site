import type { SongMonitorMix, SongPlaybackOptions } from 'songwalker-js';
import type { Inspection, Placement } from './song-edit.ts';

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
