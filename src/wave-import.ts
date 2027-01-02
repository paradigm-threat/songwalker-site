import { writeArchive } from './archive-samples';

const MAX_EMBED = 5_000_000;
const audioTypes = { 'audio/wav': ['.wav'], 'audio/mpeg': ['.mp3'], 'audio/flac': ['.flac'] };

async function pickAudio() {
    const picker = (window as Window & {
        showOpenFilePicker?: (options: { excludeAcceptAllOption: boolean; types: { description: string; accept: typeof audioTypes }[] }) =>
            Promise<{ getFile: () => Promise<File> }[]>;
    }).showOpenFilePicker;
    if (picker) {
        try {
            const [handle] = await picker.call(window, { excludeAcceptAllOption: true, types: [{ description: 'Audio recordings', accept: audioTypes }] });
            return await handle.getFile();
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') return undefined;
            if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
        }
    }

    return await new Promise<File | undefined>(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = Object.values(audioTypes).flat().join(',');
        input.addEventListener('change', () => { resolve(input.files?.[0]); input.remove(); }, { once: true });
        input.addEventListener('cancel', () => { resolve(undefined); input.remove(); }, { once: true });
        input.hidden = true;
        document.body.append(input);
        input.click();
    });
}

type Report = {
    codec: string;
    source_rate: number;
    duration: number;
    texture: 'polyphonic' | 'single_line' | 'uncertain';
    sections: { start: number; end: number; texture: Report['texture']; pitch_confidence: number; percussion_likelihood: number }[];
    grid: { bpm: number | null; first_beat: number | null; confidence: number; beats: number[] };
    pitched: unknown[];
    percussion: number[];
    warnings: string[];
};

type WorkerResult =
    | { kind: 'review'; report: Report }
    | { kind: 'progress'; stage: string; seconds: number }
    | { kind: 'draft'; source: string; reference?: ReferencePlan }
    | { kind: 'error'; message: string };

type ReferencePlan = {
    source: string;
    audio_path: string;
    assets: { path: string; contents: string }[];
};

type Host = {
    snapshot: () => () => boolean;
    busy: () => boolean;
    open: (name: string, draft: string | Uint8Array, current: () => boolean) => Promise<boolean>;
    finish: () => void;
};

const textureLabel = { single_line: 'Single line', polyphonic: 'Overlapping pitches', uncertain: 'Uncertain pitch texture' };
const percent = (value: number) => Math.round(value * 100) + '%';

export function mountWaveImport(host: Host) {
    let analyzeFile: ((file: File) => Promise<void>) | undefined;
    const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const button = get<HTMLButtonElement>('analyze-wave-btn');
    const dialog = get<HTMLDialogElement>('wave-import');
    const form = get<HTMLFormElement>('wave-import-form');
    const cancel = get<HTMLButtonElement>('wave-import-cancel');
    const create = get<HTMLButtonElement>('wave-import-create');
    const reportButton = get<HTMLButtonElement>('wave-import-report');
    const review = get('wave-import-review');
    const status = get('wave-import-status');
    const preview = get<HTMLAudioElement>('wave-import-preview');
    const bpm = get<HTMLInputElement>('wave-import-bpm');
    const meter = get<HTMLInputElement>('wave-import-meter');
    const downbeat = get<HTMLInputElement>('wave-import-downbeat');
    const quantize = get<HTMLSelectElement>('wave-import-quantize');
    const pitched = get<HTMLInputElement>('wave-import-pitched');
    const percussion = get<HTMLInputElement>('wave-import-percussion');
    const embed = get<HTMLInputElement>('wave-import-embed');
    let worker: Worker | undefined;
    let previewUrl: string | undefined;
    let choosing = false;
    let lastAnnounced = -10;
    let report: Report | undefined;
    let file: File | undefined;
    let current = () => false;
    let referenceBytes: Uint8Array<ArrayBuffer> | undefined;

    function close() {
        worker?.terminate();
        worker = undefined;
        preview.pause();
        preview.removeAttribute('src');
        preview.load();
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = undefined;
        report = undefined;
        referenceBytes = undefined;
        file = undefined;
        if (dialog.open) dialog.close();
    }

    function dismiss() {
        close();
        button.focus();
    }
    cancel.addEventListener('click', dismiss);
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });


    function showBars() {
        const values = [bpm.valueAsNumber, meter.valueAsNumber, downbeat.valueAsNumber];
        const [tempo, beats, first] = values;
        get('wave-import-bars').textContent = report && values.every(Number.isFinite) && tempo > 0 && beats > 0
            ? 'Bar starts (seconds) · ' + Array.from({ length: 4 }, (_, i) => first + i * beats * 60 / tempo)
                .filter(time => time <= report!.duration).map(time => time.toFixed(2)).join(' · ')
            : '';
    }
    for (const field of [bpm, meter, downbeat]) field.addEventListener('input', showBars);

    async function begin(selected: File) {
        file = selected;
        get('wave-import-file').textContent = file.name;
        review.hidden = reportButton.hidden = create.disabled = true;
        lastAnnounced = -10;
        cancel.textContent = 'Cancel';
        status.textContent = 'Opening local audio…';
        dialog.showModal();
        worker = new Worker(new URL('./wave-import.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = event => void receive(event.data);
        worker.onerror = () => fail('The local audio engine could not start.');
        worker.onmessageerror = () => fail('SongWalker could not read the analysis result.');
        worker.postMessage({ kind: 'analyze', file, engine: new URL(import.meta.env.BASE_URL + '_note-engine/songwalker_note_engine.js', location.origin).href });
    }

    analyzeFile = async selected => {
        if (choosing || worker || host.busy()) return;
        current = host.snapshot();
        if (!current()) return;
        await begin(selected);
    };

    button.addEventListener('click', async () => {
        if (choosing || worker || host.busy()) return;
        choosing = true;
        current = host.snapshot();
        try {
            file = await pickAudio();
            if (!file || !current()) return;
            await begin(file);
        } catch (error) {
            if (!dialog.open) dialog.showModal();
            fail(error instanceof Error ? error.message : String(error));
        } finally {
            choosing = false;
        }
    });

    function fail(message: string) {
        status.textContent = message;
        if (!report) {
            worker?.terminate();
            worker = undefined;
            cancel.textContent = 'Close';
        }
        create.disabled = !report;
    }

    async function receive(result: WorkerResult) {
        if (!file || !dialog.open) return;
        if (result.kind === 'error') {
            fail(result.message);
        } else if (result.kind === 'progress') {
            if (result.seconds - lastAnnounced >= 8 || result.stage === 'beat grid') {
                status.textContent = result.stage === 'beat grid' ? 'Estimating the beat grid…'
                    : `Analyzing locally. ${Math.floor(result.seconds)} seconds scanned…`;
                lastAnnounced = result.seconds;
            }
        } else if (result.kind === 'review') {
            report = result.report;
            const { grid } = report;
            status.textContent = 'Analysis ready for review.';
            get('wave-import-summary').textContent = `${textureLabel[report.texture]} · ${report.duration.toFixed(2)} seconds. ${report.warnings.join(' ')}`;
            bpm.value = grid.bpm === null ? '' : String(Math.round(grid.bpm * 100) / 100);
            meter.value = '4';
            quantize.value = '0';
            downbeat.max = String(report.duration);
            downbeat.value = String(Math.min(report.duration, grid.first_beat ?? 0));
            get('wave-import-grid').textContent = grid.bpm === null ? 'Tempo needs review. Meter and downbeat are set manually.'
                : `${grid.beats.length} beat estimates · ${percent(grid.confidence)} regularity. Confirm meter and the first downbeat.`;
            showBars();
            pitched.checked = report.pitched.length > 0;
            pitched.disabled = !pitched.checked;
            percussion.checked = report.percussion.length > 0;
            percussion.disabled = !percussion.checked;
            get('wave-import-pitched-label').textContent = `Pitched notes (${report.pitched.length})`;
            get('wave-import-percussion-label').textContent = `Possible percussion hits (${report.percussion.length})`;
            embed.disabled = file.size >= MAX_EMBED;
            embed.checked = false;
            get('wave-import-embed-help').textContent = embed.disabled
                ? 'This recording exceeds the 5 MB archive limit. You can still create the score and keep the original file.'
                : 'Include the original bytes in a SongWalker archive with an aligned Source Audio track.';
            const list = get('wave-import-section-list');
            list.replaceChildren(...report.sections.slice(0, 50).map(section => {
                const item = document.createElement('li');
                item.textContent = `${section.start.toFixed(1)}–${section.end.toFixed(1)} s · ${textureLabel[section.texture]} · pitch confidence ${section.pitch_confidence}% · percussion likelihood ${percent(section.percussion_likelihood)}`;
                return item;
            }));
            if (report.sections.length > 50) {
                const item = document.createElement('li');
                item.textContent = 'Download analysis JSON to inspect all sections.';
                list.append(item);
            }
            previewUrl = URL.createObjectURL(file);
            preview.src = previewUrl;
            review.hidden = reportButton.hidden = create.disabled = false;
        } else {
            const selected = file;
            const analysis = report;
            const operation = current;
            const active = () => worker && file === selected && operation();
            try {
                if (!analysis || !active()) throw Error('The song changed during analysis. Reopen the file when ready.');
                const name = selected.name.replace(/\.[^.]+$/, '') || 'Audio draft';
                let output: string | Uint8Array = result.source;
                if (result.reference && referenceBytes) {
                    const plan = result.reference;
                    const assets = plan.assets.map(asset => ({
                        path: asset.path, reference: './' + asset.path, bytes: new TextEncoder().encode(asset.contents),
                    }));
                    assets.push({ path: plan.audio_path, reference: './' + plan.audio_path, bytes: referenceBytes });
                    output = writeArchive(plan.source, undefined, assets);
                }
                if (!active()) return;
                const originalWorker = worker;
                // Close the review before the existing unsaved-song dialog.
                dialog.close();
                if (!await host.open(name, output, () => worker === originalWorker && Boolean(active()))) {
                    dialog.showModal();
                    status.textContent = 'The current song was kept.';
                    create.disabled = false;
                    return;
                }
                close();
                host.finish();
            } catch (error) {
                if (!dialog.open && worker) dialog.showModal();
                if (worker) fail(error instanceof Error ? error.message : String(error));
            }
        }
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (!report || !worker) return;
        if (!current()) { fail('The song changed during analysis. Reopen the file when ready.'); return; }
        create.disabled = true;
        status.textContent = 'Creating an editable song…';
        const job = worker;
        const options = { bpm: bpm.valueAsNumber, meter: meter.valueAsNumber,
            downbeat: downbeat.valueAsNumber, quantize: Number(quantize.value), pitched: pitched.checked, percussion: percussion.checked };
        try {
            let digest: string | undefined;
            referenceBytes = undefined;
            if (embed.checked && file) {
                const bytes = await file.arrayBuffer();
                const hash = await crypto.subtle.digest('SHA-256', bytes);
                if (job !== worker) return;
                referenceBytes = new Uint8Array(bytes);
                digest = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
            }
            job.postMessage({ kind: 'create', options, digest });
        } catch (error) {
            if (job === worker) fail(error instanceof Error ? error.message : String(error));
        }
    });

    reportButton.addEventListener('click', () => {
        if (!report) return;
        const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'songwalker-audio-analysis.json';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    return {
        analyze: (selected: File) => analyzeFile?.(selected) ?? Promise.resolve(),
    };
}
