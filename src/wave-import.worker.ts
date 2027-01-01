export {};

type Engine = {
    default: () => Promise<unknown>;
    analyze_wave_file: (bytes: number) => string;
    prepare_wave_reference: (source: string, codec: string, digest: string, rate: number, beats: number) => string;
    create_wave_draft: (duration: number, pitched: string, percussion: string, options: string) => string;
};

let engine: Engine;
let report: { duration: number; codec: string; source_rate: number; pitched: unknown[]; percussion: number[] };
const bridge = globalThis as typeof globalThis & {
    FileReaderSync: new () => { readAsArrayBuffer: (blob: Blob) => ArrayBuffer };
    songWalkerWaveRead: (start: number, length: number) => Uint8Array;
    songWalkerWaveProgress: (stage: string, seconds: number) => void;
};
bridge.songWalkerWaveProgress = (stage, seconds) => self.postMessage({ kind: 'progress', stage, seconds });

self.onmessage = async ({ data }) => {
    try {
        if (data.kind === 'analyze') {
            const file: File = data.file;
            const reader = new bridge.FileReaderSync();
            bridge.songWalkerWaveRead = (start, length) => new Uint8Array(reader.readAsArrayBuffer(file.slice(start, start + length)));
            engine = await import(/* @vite-ignore */ data.engine) as Engine;
            await engine.default();
            try {
                report = JSON.parse(engine.analyze_wave_file(file.size));
                self.postMessage({ kind: 'review', report });
            } finally {
                bridge.songWalkerWaveRead = () => { throw Error('No recording is being analyzed.'); };
            }
        } else if (data.kind === 'create' && report) {
            const source = engine.create_wave_draft(
                report.duration, JSON.stringify(report.pitched), JSON.stringify(report.percussion), JSON.stringify(data.options),
            );
            const reference = typeof data.digest === 'string'
                ? JSON.parse(engine.prepare_wave_reference(source, report.codec, data.digest, report.source_rate, report.duration * data.options.bpm / 60))
                : undefined;
            self.postMessage({ kind: 'draft', source, reference });
        }
    } catch (error) {
        self.postMessage({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    }
};
