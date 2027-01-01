import { mountTabs, readWorkspacePreference, saveWorkspacePreference } from './workspace-tabs';
import { mountMonitorResize } from './monitor-resize';
import { drawHistory, drawSpectrum, msPerPeak, peakDb, type PeakFrame, type PeakSample } from './monitor-plots';

type VisualizerSource = {
    analyser: () => AnalyserNode | undefined;
    audioActive: () => boolean;
    compressorReduction: () => number | undefined;
    meterUnavailable: () => boolean;
    ceiling: number;
};

const db = (value: number) => value > 0 ? peakDb(value).toFixed(1) : '−∞';

export function mountAudioVisualizer(host: VisualizerSource) {
    const dock = document.querySelector<HTMLDetailsElement>('#song-visualizer-dock')!;
    const piano = document.querySelector<HTMLDetailsElement>('#song-piano-panel')!;
    const view = dock.querySelector<HTMLSelectElement>('#song-meter-view')!;
    const display = dock.querySelector<HTMLElement>('#song-meter-display')!;
    const tablist = dock.querySelector<HTMLElement>('#song-meter-tabs')!;
    const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const tabPrefix = 'song-meter-tab-';
    const charts = dock.querySelector<HTMLElement>('.monitor-charts')!;
    const swipeStatus = dock.querySelector<HTMLElement>('.monitor-swipe-status')!;
    const wide = matchMedia('(min-width: 46rem)');
    const resize = mountMonitorResize(dock, charts);
    const idleScroll = dock.querySelector<HTMLButtonElement>('#song-meter-idle-scroll')!;
    const reset = dock.querySelector<HTMLButtonElement>('#song-meter-reset')!;
    const levels = document.getElementById('song-meter-levels')!;
    const history = dock.querySelector<HTMLElement>('#song-peak-history')!;
    const spectrum = dock.querySelector<HTMLElement>('#song-spectrum')!;
    const range = dock.querySelector<HTMLElement>('#song-peak-window')!;
    const historyPlot = history.querySelector('canvas')!;
    const spectrumPlot = spectrum.querySelector('canvas')!;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const silence: PeakSample = { input: 0, output: 0 };
    const frames = new Array<PeakSample>(2048);
    let idleSince: number | undefined;
    let idleColumns = 0;
    let scrollThroughSilence = readWorkspacePreference('meter-idle') === 'scroll';
    const scrollWhenIdle = () => scrollThroughSilence && !reducedMotion.matches;
    let frameCount = 0;
    let displayFrame: PeakFrame | undefined;
    let heldPeak = 0;
    let clipped = false;
    let bins: Float32Array<ArrayBuffer> | undefined;
    let nyquist = 0;
    let timer: number | undefined;
    let slide = readWorkspacePreference('meter-slide') ?? 'history';
    if (!tabs.some(tab => tab.id === tabPrefix + slide)) slide = 'history';
    let gesture: { pointer: number; x: number; y: number } | undefined;
    const selectSlide = mountTabs(tablist, tabPrefix, id => {
        slide = id;
        saveWorkspacePreference('meter-slide', slide);
        update();
    });

    dock.open = readWorkspacePreference('visualizer-dock') !== 'off';
    piano.open = readWorkspacePreference('piano-dock') !== 'off';
    const savedView = readWorkspacePreference('meter-view');
    if (savedView && [...view.options].some(option => option.value === savedView)) view.value = savedView;

    function paintHistory() {
        if (!dock.open || history.hidden) return;
        const ceiling = displayFrame?.limited === false ? undefined : host.ceiling;
        const seconds = drawHistory(historyPlot, frames, frameCount, ceiling);
        if (seconds !== undefined) {
            const guide = ceiling === undefined ? '' : ' · ' + String(ceiling).replace('-', '−') + ' dBTP ceiling';
            const label = 'Last ' + seconds.toFixed(1) + ' s' + guide;
            if (range.textContent !== label) range.textContent = label;
        }
    }

    function paintSpectrum() {
        if (dock.open && !spectrum.hidden) drawSpectrum(spectrumPlot, bins, nyquist);
    }

    function updateReadouts() {
        const ceiling = displayFrame?.limited === false ? 'Limiter bypassed' : 'Ceiling ' + host.ceiling + ' dBTP';
        const reduction = displayFrame?.limited && displayFrame.reduction >= 0.05
            ? ' · Limiter −' + displayFrame.reduction.toFixed(1) + ' dB' : '';
        const compression = host.compressorReduction();
        const compressor = compression === undefined ? '' : ' · Playback compressor reduction ' + Math.abs(compression).toFixed(1) + ' dB';
        const peak = displayFrame ? 'Output peak ' + db(displayFrame.output) + ' dBTP' : '';
        const text = displayFrame
            ? 'Input peak ' + db(displayFrame.input) + ' dBTP · ' + peak + ' · Max ' + db(heldPeak) + ' dBTP · ' + ceiling + reduction +
                (clipped ? ' · At or above 0 dBTP' : '') + compressor
            : host.meterUnavailable() ? 'Peak measurement unavailable in this browser.' : '';
        if (levels.textContent !== text) levels.textContent = text;
    }

    function append(frame: PeakSample) {
        frames[frameCount % frames.length] = frame;
        frameCount++;
    }

    function advanceSilence() {
        if (!frameCount || idleColumns >= frames.length) return;
        // The display clock keeps running even if the audio context has suspended.
        const now = performance.now();
        idleSince ??= now;
        const elapsedColumns = Math.floor((now - idleSince) / msPerPeak);
        if (elapsedColumns <= 0) return;
        idleSince += elapsedColumns * msPerPeak;
        const columns = Math.min(elapsedColumns, frames.length - idleColumns);
        for (let i = 0; i < columns; i++) append(silence);
        idleColumns += columns;
        if (displayFrame) displayFrame = { ...displayFrame, ...silence, reduction: 0 };
        paintHistory();
    }

    function tick() {
        const audioActive = host.audioActive();
        const movingInSilence = !audioActive && scrollWhenIdle() && dock.open;
        if (movingInSilence) advanceSilence();
        else idleSince = undefined;
        if (dock.open && !spectrum.hidden) {
            const analyser = audioActive ? host.analyser() : undefined;
            if (analyser) {
                if (analyser.fftSize !== 4096) analyser.fftSize = 4096;
                if (bins?.length !== analyser.frequencyBinCount) bins = new Float32Array(analyser.frequencyBinCount);
                nyquist = analyser.context.sampleRate / 2;
                analyser.getFloatFrequencyData(bins);
                paintSpectrum();
            } else if ((audioActive || movingInSilence) && bins) {
                bins = undefined;
                paintSpectrum();
            }
        }
        updateReadouts();
    }

    function update() {
        if (wide.matches) {
            history.hidden = view.value === 'spectrum';
            spectrum.hidden = view.value === 'history';
        }
        resize(wide.matches && view.value === 'both');
        const active = !document.hidden;
        idleScroll.disabled = reducedMotion.matches;
        idleScroll.setAttribute('aria-pressed', String(scrollWhenIdle()));
        idleScroll.title = reducedMotion.matches ? 'Held during silence with reduced motion enabled' : 'Scroll through silence';
        if (!active || !dock.open) {
            if (timer !== undefined) window.clearInterval(timer);
            timer = undefined;
            idleSince = undefined;
        } else {
            if (timer === undefined) timer = window.setInterval(tick, msPerPeak);
            tick();
        }
        paintHistory();
        paintSpectrum();
        updateReadouts();
    }

    function layout() {
        const compact = !wide.matches;
        const focused = document.activeElement;
        const currentTab = document.getElementById(tabPrefix + slide);
        display.hidden = compact;
        tablist.hidden = !compact;
        charts.toggleAttribute('data-paged', compact);
        gesture = undefined;
        for (const tab of tabs) {
            const panel = document.getElementById(tab.getAttribute('aria-controls')!)!;
            if (compact) {
                panel.setAttribute('role', 'tabpanel');
                panel.setAttribute('aria-labelledby', tab.id);
                panel.tabIndex = 0;
            } else {
                panel.removeAttribute('role');
                panel.removeAttribute('aria-labelledby');
                panel.removeAttribute('tabindex');
            }
        }
        if (compact) {
            selectSlide(slide);
            if (focused === view || charts.contains(focused)) currentTab?.focus();
        } else {
            update();
            if (tablist.contains(focused) || charts.contains(focused)) view.focus();
        }
    }

    charts.onpointerdown = event => {
        if (wide.matches || !event.isPrimary || event.button !== 0 || !(event.target instanceof HTMLCanvasElement)) return;
        gesture = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
        charts.setPointerCapture(event.pointerId);
    };
    charts.onlostpointercapture = () => { gesture = undefined; };
    charts.onpointerup = event => {
        if (gesture?.pointer !== event.pointerId) return;
        const dx = event.clientX - gesture.x;
        const dy = event.clientY - gesture.y;
        gesture = undefined;
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.35) return;
        const current = tabs.findIndex(tab => tab.id === tabPrefix + slide);
        const next = tabs[current + (dx < 0 ? 1 : -1)];
        if (!next) return;
        const hadPanelFocus = charts.contains(document.activeElement);
        selectSlide(next.id.slice(tabPrefix.length), hadPanelFocus);
        swipeStatus.textContent = next.textContent + ', ' + (tabs.indexOf(next) + 1) + ' of ' + tabs.length;
    };

    function record(frame: PeakFrame) {
        if (document.hidden || (!host.audioActive() && frame.input === 0 && frame.output === 0)) return;
        // Ignore idle worklet frames. Only the display clock can add idle columns.
        idleSince = undefined;
        idleColumns = 0;
        append(frame);
        heldPeak = Math.max(heldPeak, frame.output);
        clipped ||= frame.output >= 1;
        displayFrame = frame;
        paintHistory();
        updateReadouts();
    }

    reset.onclick = () => {
        frameCount = 0;
        idleSince = undefined;
        idleColumns = 0;
        displayFrame = undefined;
        heldPeak = 0;
        clipped = false;
        paintHistory();
        updateReadouts();
    };
    idleScroll.onclick = () => {
        scrollThroughSilence = !scrollThroughSilence;
        saveWorkspacePreference('meter-idle', scrollThroughSilence ? 'scroll' : 'hold');
        update();
    };
    dock.ontoggle = () => {
        saveWorkspacePreference('visualizer-dock', dock.open ? 'on' : 'off');
        update();
    };
    piano.ontoggle = () => saveWorkspacePreference('piano-dock', piano.open ? 'on' : 'off');
    view.onchange = () => { saveWorkspacePreference('meter-view', view.value); update(); };
    reducedMotion.addEventListener('change', update);
    wide.addEventListener('change', layout);
    document.addEventListener('visibilitychange', update);
    document.addEventListener('workspacechange', update);
    const observer = new ResizeObserver(() => { paintHistory(); paintSpectrum(); });
    observer.observe(historyPlot);
    observer.observe(spectrumPlot);
    layout();
    return record;
}
