export type PitchEstimate = {
    frequency: number; rootNote: number; fineTuneCents: number; confidence: number;
};

export function analyzeSample(samples: Float32Array, rate: number, signal: AbortSignal): Promise<PitchEstimate | null> {
    if (signal.aborted) return Promise.reject(signal.reason);
    const worker = new Worker(new URL('./sample-analysis.worker.ts', import.meta.url), { type: 'module' });
    return new Promise((resolve, reject) => {
        const finish = () => {
            signal.removeEventListener('abort', cancel);
            worker.terminate();
        };
        const cancel = () => { finish(); reject(signal.reason); };
        signal.addEventListener('abort', cancel, { once: true });
        worker.onerror = () => { finish(); reject(Error('Sample analysis is unavailable.')); };
        worker.onmessage = (event: MessageEvent<{estimate?: PitchEstimate | null; error?: string}>) => {
            finish();
            if (event.data.error) reject(Error(event.data.error));
            else resolve(event.data.estimate ?? null);
        };
        worker.postMessage({ samples, rate }, [samples.buffer]);
    });
}
