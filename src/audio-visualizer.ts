import { readWorkspacePreference, saveWorkspacePreference } from './workspace-tabs';

declare global {
    var ClevertreeVisualizerSignal: {
        drawBars: (canvas: HTMLCanvasElement, bands: ArrayLike<number>, color: string) => void;
    } | undefined;
}

type SharedAnalyzer = { analyze: (mono: Float32Array) => Float32Array; free: () => void };
type SharedDSP = {
    default: (options?: { module_or_path: URL }) => Promise<unknown>;
    SpectrumAnalyzer: new (rate: number) => SharedAnalyzer;
};

type VoiceReading = { id: string; source: string; peaks: number[] };

type VisualizerSource = {
    analyser: () => AnalyserNode | undefined;
    voices: () => VoiceReading[];
    playbackLabel: () => string;
    enabled: (active: boolean) => void;
};

function makeView(root: HTMLElement, compact: boolean) {
    const title = document.createElement(compact ? 'h3' : 'h2');
    title.textContent = 'Visualizer';
    title.tabIndex = -1;
    const source = document.createElement('p');
    const plot = document.createElement('canvas');
    plot.width = 640;
    plot.height = compact ? 60 : 170;
    plot.setAttribute('aria-hidden', 'true');
    const meters = document.createElement('div');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Pause visualizer';
    const header = document.createElement('div');
    header.className = 'visualizer-heading';
    if (!compact) header.append(title);
    header.append(source, button);
    root.append(header, plot);
    if (!compact) root.append(meters);
    const groups = new Map<string, { container: HTMLFieldSetElement; levels: HTMLMeterElement[] }>();
    function drawVoices(voices: VoiceReading[]) {
        if (compact) return;
        const active = new Set(voices.map(voice => voice.id));
        for (const [id, group] of groups) {
            if (!active.has(id)) { group.container.remove(); groups.delete(id); }
        }
        for (const voice of voices) {
            let group = groups.get(voice.id);
            if (!group) {
                const container = document.createElement('fieldset');
                const legend = document.createElement('legend');
                legend.textContent = voice.source + ' · SPC voices';
                container.append(legend);
                const levels = Array.from({ length: 8 }, (_, i) => {
                    const label = document.createElement('label');
                    label.textContent = 'Voice ' + (i + 1);
                    const level = document.createElement('meter');
                    level.min = 0;
                    level.max = 1;
                    label.append(level);
                    container.append(label);
                    return level;
                });
                group = { container, levels };
                groups.set(voice.id, group);
                meters.append(container);
            }
            group.levels.forEach((control, i) => {
                control.value = Math.max(0, Math.min(1, voice.peaks[i] ?? 0));
            });
        }
    }
    return { root, title, source, plot, button, drawVoices };
}

function drawFallbackBars(canvas: HTMLCanvasElement, bands: Float32Array, color: string) {
    const context = canvas.getContext('2d');
    if (!context) return;
    const { width, height } = canvas;
    const spacing = width / bands.length;
    context.clearRect(0, 0, width, height);
    context.fillStyle = color;
    bands.forEach((level, index) => {
        const bar = Math.max(2, Math.min(1, level) * height);
        context.fillRect(index * spacing, height - bar, Math.max(1, spacing - 2), bar);
    });
}

export function mountAudioVisualizer(host: VisualizerSource, openView: () => void) {
    const detail = makeView(document.getElementById('panel-visualizer')!, false);
    const strip = makeView(document.getElementById('song-visualizer-strip')!, true);
    const toggle = document.querySelector<HTMLButtonElement>('#song-visualizer-toggle')!;
    const open = document.querySelector<HTMLButtonElement>('#song-visualizer-open')!;
    const editor = document.getElementById('panel-editor')!;
    let showStrip = readWorkspacePreference('visualizer-strip') !== 'off';
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let paused = reducedMotion.matches;
    let timer: number | undefined;
    let enabled = false;
    let spectrum: Uint8Array<ArrayBuffer> | undefined;
    const browserBands = new Float32Array(32);
    const wave = new Float32Array(2048);
    let dsp: SharedDSP | undefined;
    let dspLoad: Promise<void> | undefined;
    let fft: SharedAnalyzer | undefined;
    let sampleRate = 0;

    function loadSharedDSP() {
        dspLoad ??= (async () => {
            const url = new URL('_songwalker-visualizer/ct_music_core.js', document.baseURI);
            const runtime: SharedDSP = await import(/* @vite-ignore */ url.href);
            await runtime.default();
            dsp = runtime;
        })().catch(() => {
            // WebAudio keeps the visualizer available when the shared DSP artifact is missing.
        });
    }

    function paint(readSamples: boolean) {
        const analyser = host.analyser();
        if (readSamples && analyser) loadSharedDSP();
        let displayBands: Float32Array = browserBands;
        if (readSamples && analyser && dsp) {
            if (!fft || sampleRate !== analyser.context.sampleRate) {
                fft?.free();
                sampleRate = analyser.context.sampleRate;
                fft = new dsp.SpectrumAnalyzer(sampleRate);
                analyser.fftSize = wave.length;
            }
            analyser.getFloatTimeDomainData(wave);
            displayBands = fft.analyze(wave);
        } else if (readSamples && analyser) {
            if (!spectrum || spectrum.length !== analyser.frequencyBinCount) {
                spectrum = new Uint8Array(analyser.frequencyBinCount);
            }
            analyser.getByteFrequencyData(spectrum);
            for (let i = 0; i < displayBands.length; i++) {
                const start = Math.floor((i / displayBands.length) ** 2 * spectrum.length);
                const end = Math.max(start + 1, Math.floor(((i + 1) / displayBands.length) ** 2 * spectrum.length));
                let peak = 0;
                for (let bin = start; bin < end; bin++) peak = Math.max(peak, spectrum[bin]);
                displayBands[i] = peak / 255;
            }
        } else if (readSamples) {
            displayBands.fill(0);
        }
        const description = host.playbackLabel();
        const voices = readSamples && !detail.root.closest('[hidden]') ? host.voices() : [];
        for (const view of [detail, strip]) {
            if (view.root.closest('[hidden]')) continue;
            if (view.source.textContent !== description) view.source.textContent = description;
            if (!readSamples) continue;
            const draw = globalThis.ClevertreeVisualizerSignal?.drawBars ?? drawFallbackBars;
            draw(view.plot, displayBands, getComputedStyle(view.plot).color);
            view.drawVoices(voices);
        }
    }

    function update() {
        const detailVisible = !detail.root.closest('[hidden]');
        toggle.hidden = editor.hidden || detailVisible;
        const stripVisible = !toggle.hidden && showStrip;
        if (!stripVisible && !strip.root.hidden && strip.root.contains(document.activeElement)) {
            const destination = detailVisible ? document.getElementById('song-view') :
                editor.hidden ? document.querySelector<HTMLElement>('.workspace-tabs [aria-selected="true"]') : toggle;
            destination?.focus();
        }
        strip.root.hidden = !stripVisible;
        toggle.setAttribute('aria-expanded', String(stripVisible));
        const visible = detailVisible || stripVisible;
        const active = visible && !paused && !document.hidden;
        const meterVoices = active && detailVisible;
        if (meterVoices !== enabled) { enabled = meterVoices; host.enabled(meterVoices); }
        if (!active) { fft?.free(); fft = undefined; }
        if (active && timer === undefined) timer = window.setInterval(() => paint(true), 40);
        if (!active && timer !== undefined) { clearInterval(timer); timer = undefined; }
        for (const view of [detail, strip]) {
            view.button.textContent = paused ? 'Resume visualizer' : 'Pause visualizer';
        }
        if (visible) paint(active);
    }

    for (const view of [detail, strip]) {
        view.button.onclick = () => { paused = !paused; update(); };
    }
    toggle.onclick = () => {
        showStrip = !showStrip;
        saveWorkspacePreference('visualizer-strip', showStrip ? 'on' : 'off');
        update();
    };
    open.onclick = () => { openView(); detail.title.focus(); };
    reducedMotion.addEventListener('change', event => { if (event.matches) { paused = true; update(); } });
    document.addEventListener('visibilitychange', update);
    document.addEventListener('workspacechange', update);
    update();
}
