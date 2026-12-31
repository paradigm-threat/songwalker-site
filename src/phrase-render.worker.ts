import type { DetectedNote } from './note-detection';

const RATE = 22_050;
type Phrase = {
    note_on(pitch: number, velocity: number): void;
    set_source_time(seconds: number): void;
    note_off(pitch: number): void;
    slide_next(milliseconds: number): void;
    render(samples: Float32Array): void;
    free(): void;
};
type Engine = {
    default: () => Promise<unknown>;
    Phrase: { create_with_reference: (samples: Float32Array, contour: Float32Array, config: Float32Array) => Phrase | undefined };
};
type Job = { url: string; samples: Float32Array; contour: Float32Array; notes: DetectedNote[]; settings: Float32Array; overlapSlide: boolean; followSourceClock: boolean };

self.onmessage = async ({ data }: MessageEvent<Job>) => {
    let phrase: Phrase | undefined;
    try {
        if (!data.notes.length || data.notes.length > 2048) throw Error('Choose a sequence of 1 to 2,048 notes.');
        if (data.notes.some(note => !Number.isFinite(note.start) || !Number.isFinite(note.end) ||
            note.start < 0 || note.end <= note.start || note.end > 60 || note.pitch < 0 || note.pitch > 127)) {
            throw Error('Choose a valid note sequence up to 60 seconds.');
        }
        const wasm = await import(/* @vite-ignore */ data.url) as Engine;
        await wasm.default();
        phrase = wasm.Phrase.create_with_reference(data.samples, data.contour, data.settings);
        if (!phrase) throw Error('The source or instrument settings are invalid.');
        const end = Math.max(...data.notes.map(note => note.end));
        const output = new Float32Array(Math.ceil((end + data.settings[10] / 1000) * RATE));
        const events = data.notes.flatMap(note => {
            const frame = Math.round(note.start * RATE);
            const endFrame = Math.max(frame + 1, Math.round(note.end * RATE));
            return [{ frame, note, endFrame, on: true }, { frame: endFrame, note, endFrame, on: false }];
        }).sort((left, right) => left.frame - right.frame || Number(left.on) - Number(right.on));
        const active = new Map<number, { notes: Set<DetectedNote>; end: number }>();
        let frame = 0;
        for (const event of events) {
            if (frame < event.frame) phrase.render(output.subarray(frame, event.frame));
            frame = event.frame;
            if (event.on) {
                if (data.followSourceClock) phrase.set_source_time(frame / RATE * data.settings[8]);
                const previous = [...active.values()].at(-1);
                phrase.slide_next(data.overlapSlide && previous ? Math.max(0, previous.end - frame) / RATE * 1000 : data.settings[1]);
                const same = active.get(event.note.pitch);
                const notes = same?.notes ?? new Set<DetectedNote>();
                notes.add(event.note);
                active.delete(event.note.pitch);
                active.set(event.note.pitch, { notes, end: Math.max(event.endFrame, same?.end ?? 0) });
                phrase.note_on(event.note.pitch, Math.min(1, Math.max(0.05, event.note.strength)));
            } else {
                const same = active.get(event.note.pitch);
                same?.notes.delete(event.note);
                if (!same?.notes.size) {
                    active.delete(event.note.pitch);
                    phrase.note_off(event.note.pitch);
                }
            }
        }
        phrase.render(output.subarray(frame));
        self.postMessage({ samples: output }, { transfer: [output.buffer] });
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : String(error) });
    } finally {
        phrase?.free();
    }
};
