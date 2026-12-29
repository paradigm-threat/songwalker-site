import { initWasm } from 'songwalker-js';
import * as runtime from 'songwalker-js';

type Job = { samples: Float32Array; rate: number };

self.onmessage = async ({ data }: MessageEvent<Job>) => {
    try {
        await initWasm();
        // Older pinned SDKs can still open and manually map samples.
        const analyze = Reflect.get(runtime, 'analyze_sample_pitch') as
            ((samples: Float32Array, rate: number) => Float64Array) | undefined;
        if (!analyze) throw Error('This build needs a newer Songwalker Core to detect pitches.');
        const [frequency, rootNote, fineTuneCents, confidence] = analyze(data.samples, data.rate);
        self.postMessage(frequency === undefined
            ? { estimate: null }
            : { estimate: { frequency, rootNote, fineTuneCents, confidence } });
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
};
