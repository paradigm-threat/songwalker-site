import { export_midi_file, import_midi_file, initWasm } from 'songwalker-js';
import type { MidiFileRequest, MidiFileResult } from './midi-file';

self.onmessage = async ({ data }: MessageEvent<MidiFileRequest>) => {
    try {
        await initWasm();
        if (data.kind === 'import') {
            const imported = JSON.parse(import_midi_file(new Uint8Array(data.bytes))) as Omit<
                Extract<MidiFileResult, { kind: 'import' }>, 'kind'>;
            self.postMessage({ kind: 'import', ...imported } satisfies MidiFileResult);
        } else {
            const output = export_midi_file(data.source);
            try {
                const bytes = Uint8Array.from(output.bytes()).buffer;
                self.postMessage({ kind: 'export', bytes, warnings: output.warnings() } satisfies MidiFileResult, { transfer: [bytes] });
            } finally {
                output.free();
            }
        }
    } catch (error) {
        self.postMessage({ kind: 'error', message: String(error) } satisfies MidiFileResult);
    }
};
