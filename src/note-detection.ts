import type { PhrasePlayback, PhraseSettings } from 'songwalker-js';

const RATE = 22_050;
const MAX_SECONDS = 30;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const CONFIG_KEY = 'songwalker.phrase.settings.v1';

export type DetectedNote = { start: number; end: number; pitch: number; strength: number; bend_start?: number };
type Analysis = { notes: DetectedNote[]; contour: PhrasePlayback['contour']; review: NonNullable<PhraseSettings['reviewBends']> };
type Host = {
    append: (notes: readonly DetectedNote[], quantize: boolean) => boolean;
    selectedNotes: () => readonly DetectedNote[];
    embed: (samples: Float32Array, rate: number) => Promise<void>;
    save: (samples: Float32Array, rate: number, phrase: PhrasePlayback, pitch: number, notes?: readonly DetectedNote[]) => Promise<void>;
    recording: () => boolean;
};

const settings = [
    { label: 'Polyphony', value: 1, min: 1, max: 6, step: 1 },
    { label: 'Pitch slide (ms, 0 disables)', value: 25, min: 0, max: 500, step: 1 },
    { label: 'Restart source on each note', value: false },
    { label: 'Loop source at the end', value: false },
    { label: 'Pitch correction amount', value: 1, min: 0, max: 1, step: 0.05 },
    { label: 'Preserve pitch expression', value: 1, min: 0, max: 1, step: 0.05 },
    { label: 'A4 tuning (Hz)', value: 440, min: 380, max: 480, step: 1 },
    { label: 'Unpitched sound level', value: 1, min: 0, max: 1, step: 0.05 },
    { label: 'Source speed', value: 1, min: 0.5, max: 2, step: 0.05 },
    { label: 'Attack (ms)', value: 5, min: 0, max: 200, step: 1 },
    { label: 'Release (ms)', value: 12, min: 0, max: 300, step: 1 },
    { label: 'Velocity response', value: 0.6, min: 0, max: 1, step: 0.05 },
    { label: 'Use note overlap for slide duration in the arrangement', value: false },
] as const;

const settingKeys = ['polyphony', 'slideMs', 'restartOnNote', 'loopSource', 'correction', 'expression',
    'tuning', 'unvoicedGain', 'speed', 'attackMs', 'releaseMs', 'velocityResponse', 'overlapSlide'] as const;

function readSettings() {
    try {
        const stored: unknown = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? 'null');
        return Array.isArray(stored) ? stored : [];
    } catch { return []; }
}

function engineAsset(name: string) {
    return new URL(import.meta.env.BASE_URL + name, document.baseURI).href;
}

function detect(samples: Float32Array, mode: string, signal: AbortSignal): Promise<Analysis> {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const worker = new Worker(new URL('./note-detection.worker.ts', import.meta.url), { type: 'module' });
        const finish = () => {
            signal.removeEventListener('abort', abort);
            worker.terminate();
        };
        const abort = () => { finish(); reject(signal.reason); };
        signal.addEventListener('abort', abort, { once: true });
        worker.onerror = event => { finish(); reject(Error(event.message || 'The note engine could not start.')); };
        worker.onmessageerror = () => { finish(); reject(Error('The note engine returned unreadable data.')); };
        worker.onmessage = ({ data }: MessageEvent<{ result?: Analysis; error?: string }>) => {
            finish();
            if (data.result) resolve(data.result);
            else reject(Error(data.error || 'Note detection failed.'));
        };
        worker.postMessage({ engineUrl: engineAsset('_note-engine/songwalker_note_engine.js'), samples, mode }, [samples.buffer]);
    });
}

function waveform(canvas: HTMLCanvasElement, samples?: Float32Array, notes: readonly DetectedNote[] = []) {
    const context = canvas.getContext('2d');
    if (!context) return;
    const { width, height } = canvas;
    context.clearRect(0, 0, width, height);
    if (!samples?.length) return;
    context.fillStyle = '#b1a7f4';
    for (let x = 0; x < width; x++) {
        const begin = Math.floor(x * samples.length / width);
        const end = Math.floor((x + 1) * samples.length / width);
        const stride = Math.max(1, Math.floor((end - begin) / 64));
        let peak = 0;
        for (let index = begin; index < end; index += stride) peak = Math.max(peak, Math.abs(samples[index]));
        const amplitude = Math.max(1, peak * height * 0.34);
        context.fillRect(x, height / 2 - amplitude, 1, amplitude * 2);
    }
    if (!notes.length) return;
    const min = Math.min(...notes.map(note => note.pitch)) - 1;
    const max = Math.max(...notes.map(note => note.pitch)) + 1;
    const scale = RATE * width / samples.length;
    context.fillStyle = '#6de6b7';
    for (const note of notes) {
        const y = height - 5 - (note.pitch - min) / (max - min) * (height - 10);
        context.fillRect(note.start * scale, y, Math.max(1, (note.end - note.start) * scale), 3);
    }
}

export function mountNoteDetection(host: Host) {
    const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const opener = get<HTMLButtonElement>('song-detect-notes');
    const sampler = get<HTMLDetailsElement>('song-new-sampler');
    const phraseOpener = get<HTMLButtonElement>('song-open-phrase');
    let returnFocus = opener;
    let openPhraseOnDetection = false;
    const dialog = get<HTMLDialogElement>('note-detection-dialog');
    const file = get<HTMLInputElement>('note-detection-file');
    const start = get<HTMLInputElement>('note-detection-start');
    const end = get<HTMLInputElement>('note-detection-end');
    const mode = get<HTMLSelectElement>('note-detection-mode');
    const scan = get<HTMLButtonElement>('note-detection-scan');
    const cancel = get<HTMLButtonElement>('note-detection-cancel');
    const status = get('note-detection-status');
    const listing = get('note-detection-results');
    const canvas = get<HTMLCanvasElement>('note-detection-waveform');
    const apply = get<HTMLButtonElement>('note-detection-apply');
    const original = get<HTMLButtonElement>('note-detection-original');
    const detected = get<HTMLButtonElement>('note-detection-audition');
    const stopAudio = get<HTMLButtonElement>('note-detection-stop');
    const phrase = get<HTMLButtonElement>('note-detection-phrase');
    const phrasePanel = get('note-phrase-controls');
    const keys = get('note-phrase-keys');
    const reset = get<HTMLButtonElement>('note-phrase-reset');
    const save = get<HTMLButtonElement>('note-phrase-save');
    const close = get<HTMLButtonElement>('note-detection-close');
    const quantize = get<HTMLInputElement>('note-detection-quantize');
    const saved = readSettings();
    const config = settings.map((setting, index) => {
        const label = document.createElement('label');
        const field = document.createElement('input');
        field.type = typeof setting.value === 'boolean' ? 'checkbox' : 'number';
        label.append(setting.label, field);
        if ('min' in setting) {
            field.min = String(setting.min);
            field.max = String(setting.max);
            field.step = String(setting.step);
            const val: unknown = saved[index];
            field.value = String(typeof val === 'number' && val >= setting.min && val <= setting.max ? val : setting.value);
        } else {
            const val: unknown = saved[index];
            field.checked = typeof val === 'boolean' ? val : setting.value;
        }
        get('note-phrase-settings').append(label);
        return field;
    });

    let saving = false;
    let updateSaved: ((settings: PhraseSettings) => Promise<void>) | undefined;
    let previousValues: Array<number | boolean> | undefined;
    const sourcePanel = get('note-detection-source');
    const previewControls = get('note-phrase-preview-controls');
    const saveStatus = get('note-phrase-save-status');
    const bendReview = get('note-phrase-bend-review');
    let job: AbortController | undefined;
    let audio: AudioContext | undefined;
    let decoded: AudioBuffer | undefined;
    let passage: Float32Array | undefined;
    let analysis: Analysis | undefined;
    let instrumentAnalysis = false;
    let savedSettings: PhraseSettings | undefined;
    let preview: GainNode | undefined;
    let player: AudioWorkletNode | undefined;
    let phrasePreparation = 0;
    let pendingPhrase = false;
    let renderJob: Worker | undefined;
    let fileGeneration = 0;
    let kitModule: Promise<WebAssembly.Module> | undefined;
    let workletContext: AudioContext | undefined;

    function stopPreview() {
        preview?.disconnect();
        preview = undefined;
        player?.port.postMessage({ kind: 'reset' });
        stopAudio.disabled = true;
    }

    function disconnectPhrase() {
        phrasePreparation++;
        pendingPhrase = false;
        player?.disconnect();
        player?.port.close();
        player = undefined;
        keys.hidden = true;
        reset.disabled = true;
    }

    function showReview(spans: Analysis['review'] = [], canListen = false) {
        bendReview.hidden = spans.length === 0;
        bendReview.replaceChildren(...spans.map(({ start, end }) => {
            const item = document.createElement('li');
            const label = `Review bend from ${start.toFixed(2)} to ${end.toFixed(2)} seconds`;
            if (!canListen) item.textContent = label;
            else {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = label;
                button.onclick = () => {
                    const source = passage?.slice(Math.floor(start * RATE), Math.ceil(end * RATE));
                    if (!source?.length) return;
                    void listen((ctx, bus) => {
                        const buffer = ctx.createBuffer(1, source.length, RATE);
                        buffer.getChannelData(0).set(source);
                        const audio = ctx.createBufferSource();
                        audio.buffer = buffer;
                        audio.connect(bus);
                        audio.start();
                        audio.onended = () => { if (preview === bus) stopPreview(); };
                    });
                };
                item.append(button);
            }
            return item;
        }));
    }

    function state() {
        scan.disabled = !decoded || Boolean(job);
        cancel.disabled = !job && !renderJob;
        original.disabled = !passage;
        detected.disabled = !analysis?.notes.length;
        apply.disabled = !analysis?.notes.length;
        quantize.disabled = instrumentAnalysis;
        apply.textContent = instrumentAnalysis ? 'Open Phrase settings' : 'Add notes after song';
        phrase.disabled = pendingPhrase || !analysis?.contour.some(point => point.hz > 0);
        save.disabled = saving || (!updateSaved && phrase.disabled) || host.recording();
    }

    function clearResult() {
        job?.abort();
        job = undefined;
        renderJob?.terminate();
        renderJob = undefined;
        disconnectPhrase();
        stopPreview();
        analysis = undefined;
        instrumentAnalysis = false;
        showReview();
        passage = undefined;
        listing.replaceChildren();
        phrasePanel.hidden = true;
        waveform(canvas);
        state();
    }

    function context() {
        return audio ??= new AudioContext({ sampleRate: RATE });
    }

    function open(trigger: HTMLButtonElement, instrument = false) {
        if (host.recording() || dialog.open || saving) return;
        returnFocus = trigger;
        openPhraseOnDetection = instrument;
        if (instrument) mode.value = 'solo';
        dialog.showModal();
        file.focus();
    }
    opener.onclick = () => open(opener);
    phraseOpener.onclick = () => open(phraseOpener, true);
    get('song-open-classic').onclick = () => get('song-sample-import').click();
    sampler.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !sampler.open || dialog.open) return;
        event.preventDefault();
        sampler.open = false;
        sampler.querySelector('summary')?.focus();
    });
    close.onclick = closeDialog;
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(); });
    function openSaved(trigger: HTMLButtonElement, existing: PhraseSettings, onSave: typeof updateSaved) {
        if (host.recording() || dialog.open || saving) return;
        returnFocus = trigger;
        updateSaved = onSave;
        savedSettings = existing;
        showReview(existing.reviewBends);
        previousValues = config.map(field => field.type === 'checkbox' ? field.checked : field.valueAsNumber);
        config.forEach((field, index) => {
            const value = existing[settingKeys[index]];
            if (typeof value === 'boolean') field.checked = value;
            else field.value = String(value);
        });
        sourcePanel.hidden = previewControls.hidden = true;
        phrasePanel.hidden = false;
        get('note-detection-title').textContent = 'Edit Phrase sampler';
        save.textContent = 'Save settings';
        state();
        dialog.showModal();
        config[0]?.focus();
    }

    function closeDialog() {
        if (!dialog.open) return;
        dialog.close();
        if (previousValues) config.forEach((field, index) => {
            const value = previousValues?.[index];
            if (typeof value === 'boolean') field.checked = value;
            else field.value = String(value);
        });
        previousValues = undefined;
        updateSaved = undefined;
        savedSettings = undefined;
        sourcePanel.hidden = previewControls.hidden = false;
        get('note-detection-title').textContent = 'Detect Notes';
        save.textContent = 'Add Phrase Sampler';
        saveStatus.textContent = '';
        ++fileGeneration;
        clearResult();
        decoded = undefined;
        file.value = '';
        void audio?.close().catch(() => {});
        audio = undefined;
        workletContext = undefined;
        phrasePanel.hidden = true;
        status.textContent = '';
        state();
        returnFocus.focus();
    }
    file.onchange = async () => {
        const generation = ++fileGeneration;
        decoded = undefined;
        clearResult();
        const input = file.files?.[0];
        if (!input) return;
        status.textContent = 'Reading audio…';
        try {
            if (input.size > MAX_FILE_BYTES) throw Error('Choose a local audio file under 64 MiB.');
            const source = await context().decodeAudioData(await input.arrayBuffer());
            if (generation !== fileGeneration || !dialog.open) return;
            decoded = source;
            start.value = '0';
            end.value = String(Math.min(MAX_SECONDS, source.duration));
            start.max = end.max = String(source.duration);
            waveform(canvas, source.getChannelData(0));
            status.textContent = 'Choose a passage to analyze.';
        } catch (error) {
            if (generation === fileGeneration) status.textContent = error instanceof Error ? error.message : String(error);
        }
        state();
    };
    for (const control of [mode, start, end]) control.onchange = () => {
        clearResult();
        if (decoded) waveform(canvas, decoded.getChannelData(0));
        status.textContent = 'Run detection for this passage.';
    };
    cancel.onclick = () => {
        job?.abort();
        job = undefined;
        renderJob?.terminate();
        renderJob = undefined;
        status.textContent = 'Processing canceled.';
        state();
        scan.focus();
    };

    scan.onclick = async () => {
        if (!decoded || job || !start.reportValidity() || !end.reportValidity()) return;
        const low = Math.round(start.valueAsNumber * RATE);
        const high = Math.min(decoded.length, Math.round(end.valueAsNumber * RATE));
        if (!Number.isFinite(low) || !Number.isFinite(high) || low < 0 || low >= high || high - low > RATE * MAX_SECONDS) {
            status.textContent = 'Choose a positive passage of at most 30 seconds.';
            return;
        }
        clearResult();
        passage = new Float32Array(high - low);
        for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
            const channel = decoded.getChannelData(ch);
            for (let frame = 0; frame < passage.length; frame++) passage[frame] += channel[frame + low] / decoded.numberOfChannels;
        }
        waveform(canvas, passage);
        const controller = new AbortController();
        job = controller;
        status.textContent = 'Detecting notes locally…';
        state();
        cancel.focus();
        try {
            const selectedMode = mode.value;
            const result = await detect(passage.slice(), selectedMode, controller.signal);
            if (job !== controller || !dialog.open) return;
            instrumentAnalysis = selectedMode === 'instrument';
            analysis = { ...result, notes: result.notes.slice(0, 2048) };
            waveform(canvas, passage, analysis.notes);
            if (instrumentAnalysis) {
                config[0].value = '1';
                config[2].checked = false;
                config[3].checked = false;
                config[4].value = '1';
                config[5].value = '1';
                config[12].checked = true;
                showReview(analysis.review, true);
            }
            if ((openPhraseOnDetection || instrumentAnalysis) && analysis.contour.some(frame => frame.hz > 0)) phrasePanel.hidden = false;
            const rows = analysis.notes.slice(0, 30).map(note => {
                const row = document.createElement('li');
                row.textContent = `MIDI ${note.pitch}, ${note.start.toFixed(2)} to ${note.end.toFixed(2)} seconds${note.bend_start === undefined ? '' : ', slide in'}`;
                return row;
            });
            listing.replaceChildren(...rows);
            status.textContent = analysis.notes.length
                ? `${analysis.notes.length} notes detected.${analysis.notes.length > rows.length ? ' Showing the first 30 below.' : ''}`
                : 'No notes detected. Try a clearer or longer passage.';
            if (analysis.review.length) status.textContent += ` ${analysis.review.length} bend passages to review.`;
        } catch (error) {
            if (job === controller) status.textContent = error instanceof Error ? error.message : String(error);
        } finally {
            if (job === controller) {
                job = undefined;
                state();
                if (document.activeElement === cancel) scan.focus();
            }
        }
    };

    async function listen(render: (ctx: AudioContext, bus: GainNode) => void) {
        stopPreview();
        try {
            const ctx = context();
            await ctx.resume();
            if (!dialog.open || audio !== ctx) return;
            const bus = ctx.createGain();
            bus.connect(ctx.destination);
            preview = bus;
            stopAudio.disabled = false;
            render(ctx, bus);
        } catch (error) {
            status.textContent = error instanceof Error ? error.message : String(error);
        }
    }

    original.onclick = () => {
        const source = passage;
        if (!source) return;
        void listen((ctx, bus) => {
            const buffer = ctx.createBuffer(1, source.length, RATE);
            buffer.getChannelData(0).set(source);
            const node = ctx.createBufferSource();
            node.buffer = buffer;
            node.connect(bus);
            node.start();
            node.onended = () => { if (preview === bus) stopPreview(); };
        });
    };
    detected.onclick = () => {
        const notes = analysis?.notes;
        if (!notes?.length) return;
        void listen((ctx, bus) => {
            const peak = ctx.createDynamicsCompressor();
            peak.connect(bus);
            const base = ctx.currentTime + 0.04;
            bus.gain.value = 0.25;
            const last = Math.max(...notes.map(note => note.end));
            for (const note of notes) {
                const osc = ctx.createOscillator();
                osc.frequency.value = 440 * 2 ** ((note.pitch - 69) / 12);
                const gain = ctx.createGain();
                const first = base + note.start;
                const endAt = base + note.end;
                const ramp = Math.min(0.01, (endAt - first) / 2);
                gain.gain.setValueAtTime(0, first);
                gain.gain.linearRampToValueAtTime(note.strength, first + ramp);
                gain.gain.setValueAtTime(note.strength, endAt - ramp);
                gain.gain.linearRampToValueAtTime(0, endAt);
                osc.connect(gain).connect(peak);
                osc.start(first);
                osc.stop(endAt);
                if (note.end === last) osc.onended = () => { if (preview === bus) stopPreview(); };
            }
        });
    };
    stopAudio.onclick = stopPreview;
    apply.onclick = () => {
        if (!analysis?.notes.length || host.recording()) return;
        if (instrumentAnalysis) {
            phrasePanel.hidden = false;
            save.focus();
            return;
        }
        if (host.append(analysis.notes, quantize.checked)) {
            closeDialog();
        } else status.textContent = 'Could not add notes. Check the song source and try again.';
    };

    function phraseSettings(remember = true) {
        if (config.some(field => !field.reportValidity())) return;
        const values = config.map(field => field.type === 'checkbox' ? Number(field.checked) : field.valueAsNumber);
        try { if (remember) localStorage.setItem(CONFIG_KEY, JSON.stringify(values.map((value, index) =>
            typeof settings[index].value === 'boolean' ? Boolean(value) : value))); } catch { /* private mode */ }
        return values;
    }

    async function loadPhrase() {
        if (!passage || !analysis?.contour.some(frame => frame.hz > 0)) return;
        const values = phraseSettings();
        if (!values) return;
        const source = passage;
        const contour = Float32Array.from(analysis.contour.flatMap(({ at, hz, referenceHz }) => [at, hz, referenceHz ?? 0]));
        stopPreview();
        disconnectPhrase();
        const generation = phrasePreparation;
        pendingPhrase = true;
        state();
        status.textContent = 'Preparing the Phrase Instrument…';
        try {
            const ctx = context();
            await ctx.resume();
            if (ctx.sampleRate !== RATE) throw Error('The Phrase Instrument needs a 22.05 kHz playback context.');
            if (workletContext !== ctx) {
                await ctx.audioWorklet.addModule(engineAsset('phrase-processor.js'));
                workletContext = ctx;
            }
            kitModule ??= fetch(engineAsset('_phrase-engine/songwalker_phrase_engine_bg.wasm'))
                .then(response => {
                    if (!response.ok) throw Error('The Phrase Instrument WASM is unavailable.');
                    return response.arrayBuffer();
                }).then(bytes => WebAssembly.compile(bytes)).catch(error => {
                    kitModule = undefined;
                    throw error;
                });
            const module = await kitModule;
            if (generation !== phrasePreparation || !dialog.open) return;
            const node = new AudioWorkletNode(ctx, 'songwalker-phrase', {
                numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1],
            });
            player = node;
            node.port.onmessage = ({ data }) => {
                if (player !== node) return;
                pendingPhrase = false;
                if (data.kind === 'ready') {
                    keys.hidden = false;
                    reset.disabled = false;
                    status.textContent = 'Phrase ready. Hold a note or use connected MIDI.';
                } else {
                    disconnectPhrase();
                    status.textContent = String(data.message);
                }
                state();
            };
            node.onprocessorerror = () => {
                if (player !== node) return;
                disconnectPhrase();
                state();
                status.textContent = 'Phrase audio worklet stopped.';
            };
            const gain = ctx.createGain();
            gain.gain.value = 0.65;
            node.connect(gain).connect(ctx.destination);
            node.port.postMessage({ kind: 'load', module, samples: source, contour, settings: Float32Array.from(values.slice(0, -1)) });
        } catch (error) {
            if (generation !== phrasePreparation) return;
            pendingPhrase = false;
            status.textContent = error instanceof Error ? error.message : String(error);
            state();
        }
    }

    function renderArrangement(embed: boolean) {
        const values = phraseSettings();
        if (!values || !passage || !analysis?.contour.some(frame => frame.hz > 0)) return;
        if (renderJob) {
            renderJob.terminate();
            renderJob = undefined;
        }
        const useArrangement = get<HTMLSelectElement>('note-phrase-sequence').value === 'arrangement';
        const followSourceClock = instrumentAnalysis && !useArrangement;
        const notes = useArrangement ? host.selectedNotes() : analysis.notes.map(note => ({
            ...note, start: note.start / values[8], end: note.end / values[8],
        }));
        if (!notes.length) {
            status.textContent = 'Select an arrangement clip with notes, or use the detected melody.';
            return;
        }
        const worker = new Worker(new URL('./phrase-render.worker.ts', import.meta.url), { type: 'module' });
        renderJob = worker;
        state();
        status.textContent = 'Rendering the phrase locally…';
        const finish = () => {
            if (renderJob !== worker) return false;
            worker.terminate();
            renderJob = undefined;
            state();
            return dialog.open;
        };
        worker.onerror = event => { if (finish()) status.textContent = event.message || 'Phrase rendering failed.'; };
        worker.onmessageerror = () => { if (finish()) status.textContent = 'Could not read the rendered phrase.'; };
        worker.onmessage = async ({ data }: MessageEvent<{ samples?: Float32Array; error?: string }>) => {
            if (!finish()) return;
            const samples = data.samples;
            if (!samples) {
                status.textContent = data.error || 'Phrase rendering failed.';
                return;
            }
            if (embed) {
                try {
                    await host.embed(samples, RATE);
                    status.textContent = 'Rendered phrase added after the song.';
                } catch (error) {
                    status.textContent = error instanceof Error ? error.message : String(error);
                }
            } else {
                void listen((ctx, bus) => {
                    const buffer = ctx.createBuffer(1, samples.length, RATE);
                    buffer.getChannelData(0).set(samples);
                    const node = ctx.createBufferSource();
                    node.buffer = buffer;
                    node.connect(bus);
                    node.start();
                    node.onended = () => { if (preview === bus) stopPreview(); };
                });
                status.textContent = 'Playing the rendered phrase.';
            }
        };
        if (!embed) {
            // Keep the original user's gesture attached to the context before the worker replies.
            void context().resume().catch(() => {});
        }
        const samples = passage.slice();
        const contour = Float32Array.from(analysis.contour.flatMap(({ at, hz, referenceHz }) => [at, hz, referenceHz ?? 0]));
        worker.postMessage({
            url: engineAsset('_phrase-engine/songwalker_phrase_engine.js'), samples, contour, notes,
            settings: Float32Array.from(values.slice(0, -1)), overlapSlide: Boolean(values.at(-1)), followSourceClock,
        }, [samples.buffer, contour.buffer]);
    }

    save.onclick = async () => {
        if (saving || host.recording()) return;
        const values = phraseSettings(!updateSaved);
        if (!values) return;
        const [polyphony, slideMs, restart, loop, correction, expression, tuning, unvoicedGain,
            speed, attackMs, releaseMs, velocityResponse, overlapSlide] = values;
        const settings: PhraseSettings = {
            polyphony, slideMs, restartOnNote: Boolean(restart), loopSource: Boolean(loop), correction,
            expression, tuning, unvoicedGain, speed, attackMs, releaseMs, velocityResponse,
            overlapSlide: Boolean(overlapSlide),
            ...(savedSettings?.followSourceClock || instrumentAnalysis ? { followSourceClock: true } : {}),
            ...(savedSettings?.reviewBends || analysis?.review.length ? { reviewBends: savedSettings?.reviewBends ?? analysis?.review } : {}),
        };
        const first = analysis?.contour.find(point => point.hz > 0);
        if (!updateSaved && (!first || !passage || !analysis)) return;
        saving = true;
        saveStatus.textContent = '';
        state();
        try {
            if (updateSaved) await updateSaved(settings);
            else if (first && passage && analysis) {
                const pitch = Math.min(127, Math.max(0, Math.round(69 + 12 * Math.log2(first.hz / tuning))));
                await host.save(passage, RATE, { version: 1, contour: analysis.contour, config: settings }, pitch,
                    instrumentAnalysis ? analysis.notes : undefined);
            }
            closeDialog();
        } catch (error) {
            saveStatus.textContent = error instanceof Error ? error.message : String(error);
        } finally {
            saving = false;
            state();
        }
    };

    get('note-phrase-preview').onclick = () => renderArrangement(false);
    get('note-phrase-embed').onclick = () => renderArrangement(true);

    function midi(pitch: number, velocity: number, on: boolean) {
        if (!dialog.open) return false;
        if (player && !pendingPhrase) player.port.postMessage(on
            ? { kind: 'on', pitch, velocity: velocity / 127 }
            : { kind: 'off', pitch });
        return true;
    }

    phrase.onclick = () => {
        phrasePanel.hidden = false;
        get('note-phrase-load').focus();
    };
    get('note-phrase-load').onclick = () => { void loadPhrase(); };
    reset.onclick = () => player?.port.postMessage({ kind: 'reset' });
    for (let note = 60; note < 72; note++) {
        const button = document.createElement('button');
        const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
        button.textContent = names[note - 60] + '4';
        button.type = 'button';
        const press = () => midi(note, 96, true);
        const release = () => midi(note, 0, false);
        button.onpointerdown = event => { button.setPointerCapture(event.pointerId); press(); };
        button.onlostpointercapture = release;
        button.onkeydown = event => {
            if (!['Enter', ' '].includes(event.key)) return;
            event.preventDefault();
            if (!event.repeat) press();
        };
        button.onkeyup = event => {
            if (!['Enter', ' '].includes(event.key)) return;
            event.preventDefault();
            release();
        };
        button.onclick = event => {
            if (event.detail !== 0) return;
            press();
            window.setTimeout(release, 300);
        };
        button.onblur = release;
        keys.append(button);
    }
    window.addEventListener('blur', () => player?.port.postMessage({ kind: 'reset' }));
    return { midi, openSaved, open: () => dialog.open };
}
