type Engine = {
    default: () => Promise<unknown>;
    detect_instrument: (samples: Float32Array) => string;
    detect_notes: (samples: Float32Array, chords: boolean) => string;
};

self.onmessage = async ({ data }: MessageEvent<{ engineUrl: string; samples: Float32Array; mode: string }>) => {
    try {
        const engine = await import(/* @vite-ignore */ data.engineUrl) as Engine;
        await engine.default();
        self.postMessage({ result: JSON.parse(data.mode === 'instrument' ? engine.detect_instrument(data.samples) : engine.detect_notes(data.samples, data.mode === 'chords')) });
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
};
