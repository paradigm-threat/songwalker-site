export type MidiFileRequest =
    | { kind: 'import'; bytes: ArrayBuffer }
    | { kind: 'export'; source: string };

export type MidiFileResult =
    | { kind: 'import'; source: string; notes: number; tempo_changes: number; warnings: string[] }
    | { kind: 'export'; bytes: ArrayBuffer; warnings: string[] }
    | { kind: 'error'; message: string };

export function convertMidiFile(request: MidiFileRequest): Promise<Exclude<MidiFileResult, { kind: 'error' }>> {
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./midi-file.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<MidiFileResult>) => {
            worker.terminate();
            if (data.kind === 'error') reject(new Error(data.message));
            else if (data.kind === request.kind) resolve(data);
            else reject(new Error('Songwalker received an unexpected MIDI conversion result.'));
        };
        worker.onerror = event => {
            worker.terminate();
            reject(new Error(event.message || 'The MIDI converter could not start.'));
        };
        worker.onmessageerror = () => {
            worker.terminate();
            reject(new Error('Songwalker could not read the MIDI conversion result.'));
        };
        try {
            worker.postMessage(request, request.kind === 'import' ? [request.bytes] : []);
        } catch (error) {
            worker.terminate();
            reject(error);
        }
    });
}
