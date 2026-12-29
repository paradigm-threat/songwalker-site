import type { SongMonitorMix, SongPlaybackOptions } from 'songwalker-js';
import type { Inspection, Placement } from './song-edit.ts';

export type CallReference = { lane: string; occurrence: number; count: number };
export type TrackCall = CallReference & { name: string; start: number; end: number };
export type PlaybackTarget =
    | { mode: 'song'; startBeat?: number; loop?: { start: number; end: number } }
    | { mode: 'audition'; lane: string }
    | { mode: 'call' | 'loop'; call: CallReference; audition: boolean };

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
