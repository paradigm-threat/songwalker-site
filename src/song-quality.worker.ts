import { initWasm, prepareChipRenders, quality_wav, SongDocument } from 'songwalker-js';

export type QualityRequest =
    | { kind: 'score'; source: string; rules: string }
    | { kind: 'render'; source: string; rate: number; presets: string; chips: Map<string, Uint8Array> }
    | { kind: 'export'; source: string; bytes: ArrayBuffer }
    | { kind: 'wav'; bytes: ArrayBuffer };

const seconds = 90;

self.onmessage = async ({ data }: MessageEvent<QualityRequest>) => {
    let doc: SongDocument | undefined;
    try {
        await initWasm();
        if (data.kind === 'wav') {
            self.postMessage({ report: quality_wav(new Uint8Array(data.bytes), seconds) });
            return;
        }
        doc = new SongDocument(data.source);
        if (data.kind === 'score') {
            self.postMessage({ report: doc.quality_score(data.rules) });
        } else if (data.kind === 'export') {
            self.postMessage({ report: doc.quality_export(new Uint8Array(data.bytes), seconds) });
        } else {
            await prepareChipRenders(doc.inspection().score, data.rate, async path => {
                const bytes = data.chips.get(path);
                if (!bytes) throw new Error('A Chip asset is unavailable.');
                return bytes;
            });
            self.postMessage({ report: doc.quality_render(data.rate, data.presets, seconds) });
        }
    } catch (error) {
        self.postMessage({ error: String(error) });
    } finally {
        doc?.free();
    }
};
