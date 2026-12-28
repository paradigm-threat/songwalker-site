import { beatText } from './song-edit.ts';

const rounded = (beat: number) => Number(beatText(beat));

function countBefore(sorted: readonly number[], value: number): number {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sorted[mid] < value) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

/** Address regular rows without allocating one entry per subdivision of the song. */
export function trackerRows(end: number, subdivision: number, extraBeats: Iterable<number> = []) {
    const regularCount = Math.max(0, Math.ceil(end * subdivision));
    const extras = [...new Set([...extraBeats].map(rounded))].filter(beat =>
        beat >= 0 && beat < end && rounded(Math.round(beat * subdivision) / subdivision) !== beat,
    ).sort((a, b) => a - b);
    const extraRows = extras.map((beat, index) => Math.ceil(beat * subdivision) + index);
    const length = regularCount + extras.length;

    function beatAt(row: number): number {
        if (row < 0 || row >= length) return NaN;
        const preceding = countBefore(extraRows, row);
        return extraRows[preceding] === row ? extras[preceding] : rounded((row - preceding) / subdivision);
    }

    function rowAtOrAfter(beat: number): number {
        const value = rounded(beat);
        // The display rounds to six places. Compare against the nearest regular row
        // first so a rounded 1/12 beat still addresses its original row.
        const nearest = Math.round(value * subdivision);
        const regular = rounded(nearest / subdivision) < value ? nearest + 1 : nearest;
        return Math.max(0, Math.min(length, Math.min(regularCount, regular) + countBefore(extras, value)));
    }

    return { length, beatAt, rowAtOrAfter, subdivision };
}
