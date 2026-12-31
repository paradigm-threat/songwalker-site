type Engine = {
    default: () => Promise<unknown>;
    detect_notes: (samples: Float32Array, chords: boolean) => string;
};

self.onmessage = async ({ data }: MessageEvent<{ engineUrl: string; samples: Float32Array; chords: boolean }>) => {
    try {
        const engine = await import(/* @vite-ignore */ data.engineUrl) as Engine;
        await engine.default();
        self.postMessage({ result: JSON.parse(engine.detect_notes(data.samples, data.chords)) });
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
};
