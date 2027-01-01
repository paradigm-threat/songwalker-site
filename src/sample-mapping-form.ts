import { noteName, type SampleMapping } from './archive-samples';
import { analyzeSample } from './sample-analysis';

export function mountSampleMappingForm(root: HTMLElement, changed: (mapping: SampleMapping) => void) {
    const element = <T extends HTMLElement>(name: string) => root.querySelector<T>('[data-sample="' + name + '"]')!;
    const field = (name: string) => element<HTMLInputElement>(name);
    const fields = { low: field('low'), high: field('high'), root: field('root'), cents: field('cents') };
    const fixed = field('fixed');
    const readout = element('analysis');
    const waveform = element<HTMLCanvasElement>('waveform');
    const detect = element<HTMLButtonElement>('detect');
    const use = element<HTMLButtonElement>('use-pitch');
    const details = element('detected');
    let decoded: Promise<AudioBuffer> | undefined;
    let recording = 0;
    let rootSuggestion: { rootNote: number; fineTuneCents: number } | undefined;
    let job: AbortController | undefined;
    let version = 0;
    let load: (() => Promise<AudioBuffer>) | undefined;
    let oneKey = false;
    let original: SampleMapping | undefined;

    function value(): SampleMapping {
        return {
            low: fields.low.valueAsNumber, high: oneKey ? fields.low.valueAsNumber : fields.high.valueAsNumber,
            root: fixed.checked ? fields.low.valueAsNumber : fields.root.valueAsNumber,
            cents: fixed.checked ? 0 : fields.cents.valueAsNumber, fixedPitch: fixed.checked,
        };
    }

    function paint() {
        fields.high.disabled = oneKey;
        if (oneKey) fields.high.value = fields.low.value;
        fields.root.disabled = fields.cents.disabled = fixed.checked;
        for (const name of ['low', 'high', 'root'] as const) {
            const midi = name === 'root' && fixed.checked ? value().root : fields[name].valueAsNumber;
            element(name + '-name').textContent = Number.isInteger(midi) && midi >= 0 && midi <= 127 ? noteName(midi) : '';
        }
    }

    function replace(mapping: SampleMapping) {
        Object.entries(fields).forEach(([key, input]) => { input.value = String(mapping[key as keyof typeof fields]); });
        fixed.checked = mapping.fixedPitch;
        paint();
    }

    function draw(audio: AudioBuffer) {
        const ctx = waveform.getContext('2d');
        if (!ctx) return;
        const mono = audio.getChannelData(0);
        const {width, height} = waveform;
        ctx.clearRect(0, 0, width, height);
        ctx.strokeStyle = getComputedStyle(waveform).color;
        ctx.beginPath();
        for (let x = 0; x < width; x++) {
            let peak = 0;
            const end = Math.min(mono.length, Math.ceil((x + 1) * mono.length / width));
            for (let i = Math.floor(x * mono.length / width); i < end; i++) peak = Math.max(peak, Math.abs(mono[i]));
            ctx.moveTo(x, height * (1 - peak) / 2);
            ctx.lineTo(x, height * (1 + peak) / 2);
        }
        ctx.stroke();
        waveform.hidden = false;
    }

    function applySuggestion() {
        if (!rootSuggestion) return;
        fields.root.value = String(rootSuggestion.rootNote);
        fields.cents.value = rootSuggestion.fineTuneCents.toFixed(2);
        fixed.checked = false;
        paint();
        changed(value());
    }

    async function analyze(prefill: boolean) {
        if (!load) return;
        job?.abort();
        const request = new AbortController();
        job = request;
        const previous = version;
        detect.disabled = true;
        readout.textContent = 'Analyzing sample…';
        details.textContent = '';
        use.hidden = true;
        try {
            const audio = await (decoded ??= load());
            if (request.signal.aborted) return;
            draw(audio);
            const channels = Array.from({length: audio.numberOfChannels}, (_, channel) => audio.getChannelData(channel));
            const mono = new Float32Array(audio.length);
            for (const channel of channels) {
                for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / channels.length;
            }
            const estimate = await analyzeSample(mono, audio.sampleRate, request.signal);
            if (request.signal.aborted) return;
            rootSuggestion = estimate ?? undefined;
            if (!estimate) { readout.textContent = 'No stable pitch detected. Set tuning manually or keep the original speed.'; return; }
            const cents = Math.round(estimate.fineTuneCents);
            readout.textContent = `${estimate.frequency.toFixed(1)} Hz · ${noteName(estimate.rootNote)} · ${cents > 0 ? '+' : ''}${cents} cents`;
            details.textContent = 'Measured against A4 at 440 Hz.';
            if (original && !original.fixedPitch) {
                const deviation = Math.round((estimate.rootNote - original.root) * 100
                    + estimate.fineTuneCents - original.cents);
                if (Math.abs(deviation) >= 600) {
                    details.textContent = 'This estimate differs from the stored pitch by six or more semitones. Check the octave by ear before entering a new tuning.';
                    rootSuggestion = undefined;
                    return;
                }
                const offset = deviation > 0 ? '+' + deviation : String(deviation);
                details.textContent = `Compared with stored tuning: ${offset} cents. Reference A4 = 440 Hz.`;
            }
            use.hidden = false;
            if (prefill && previous === version && !fixed.checked) applySuggestion();
        } catch (error) {
            if (!request.signal.aborted) readout.textContent = error instanceof Error ? error.message : 'Unable to analyze sample.';
        } finally {
            if (!request.signal.aborted) detect.disabled = false;
        }
    }

    const input = () => { version++; paint(); changed(value()); };
    Object.values(fields).forEach(field => field.addEventListener('input', input));
    fixed.onchange = input;
    detect.onclick = () => { void analyze(false); };
    use.onclick = applySuggestion;

    return {
        setRange(low: number, high: number) {
            fields.low.value = String(low);
            fields.high.value = String(high);
            input();
        },
        show(mapping: SampleMapping, decode: () => Promise<AudioBuffer>, options: { oneKey?: boolean; prefill?: boolean } = {}) {
            job?.abort();
            decoded = undefined;
            rootSuggestion = undefined;
            version++;
            load = decode;
            oneKey = options.oneKey ?? false;
            original = options.prefill ? undefined : { ...mapping };
            replace(mapping);
            waveform.hidden = true;
            use.hidden = true;
            detect.disabled = false;
            readout.textContent = '';
            details.textContent = '';
            const shown = ++recording;
            decoded = decode();
            void decoded.then(audio => {
                if (shown === recording) draw(audio);
            }).catch(error => {
                if (shown === recording) {
                    decoded = undefined;
                    readout.textContent = error instanceof Error ? error.message : 'Recording preview unavailable.';
                }
            });
            if (options.prefill) void analyze(true);
        },
        reset() { ++recording; job?.abort(); load = undefined; decoded = undefined; waveform.hidden = true; },
        destroy() {
            ++recording;
            job?.abort();
            Object.values(fields).forEach(field => field.removeEventListener('input', input));
            fixed.onchange = detect.onclick = use.onclick = null;
        },
    };
}
