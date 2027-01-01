import type { PresetDescriptor, SampleLibrary } from 'songwalker-js';
import { effectFields, instrumentFields, SoundSource, type InstrumentKey, type SoundBinding, type SoundConfiguration } from './sound-edit';
import type { Edit } from './song-edit';
import { mountKitInspector } from './kit-inspector';

type Context = { source: SoundSource; binding?: SoundBinding; libraries?: SampleLibrary[] };
type Host = {
    current: () => Context | undefined;
    apply: (edits: Edit[], message: string) => boolean;
    choosePreset: () => void;
    editInstrument: (site: SoundConfiguration) => void;
    reveal: (range: { start: number; end: number }) => void;
    describePreset: (name: string, libraries?: SampleLibrary[], external?: boolean) => Promise<PresetDescriptor>;
    canUpgrade: () => boolean;
    inlineMode: () => 'kit' | 'oscillator' | undefined;
};

function element<T extends HTMLElement>(id: string) {
    return document.getElementById(id) as T;
}

function numberField(label: string, min: number, max: number) {
    const field = document.createElement('input');
    field.type = 'number';
    field.min = String(min);
    field.max = String(max);
    field.step = 'any';
    field.required = true;
    const wrapper = document.createElement('label');
    wrapper.append(label, field);
    return { field, wrapper };
}

export function mountSoundInspector(host: Host) {
    const kit = mountKitInspector(host);
    const instruments = element<HTMLFieldSetElement>('song-instrument-fields');
    const effects = element<HTMLFieldSetElement>('song-effect-fields');
    const controls = element('song-oscillator-controls');
    const effectControls = element('song-effect-controls');
    const masterControls = element('song-master-controls');
    const summary = element('song-instrument-status');
    const reveal = element<HTMLButtonElement>('song-instrument-source');
    const duplicate = element<HTMLButtonElement>('song-instrument-copy');
    const choose = element<HTMLButtonElement>('song-instrument-preset');
    const editInstrument = document.createElement('button');
    editInstrument.type = 'button';
    editInstrument.hidden = true;
    choose.after(editInstrument);
    const details = element<HTMLDetailsElement>('song-preset-details');
    const graph = element('song-preset-graph');
    const graphStatus = element('song-preset-detail-status');
    let binding: SoundBinding | undefined;
    let requestedPreset = '';
    let presetRevision = '';
    let inlineContext: Context | undefined;
    const initial = new Map<HTMLInputElement | HTMLSelectElement, string>();

    const waveform = document.createElement('select');
    for (const type of ['triangle', 'sine', 'square', 'sawtooth', 'additive']) waveform.add(new Option(type, type));
    const additiveOption = waveform.options[waveform.options.length - 1];
    const advanced = document.createElement('details');
    advanced.className = 'compact-disclosure sound-synthesis';
    const advancedSummary = document.createElement('summary');
    advancedSummary.textContent = 'Advanced synthesis';
    const advancedFields = document.createElement('div');
    advancedFields.className = 'sound-controls';
    advanced.append(advancedSummary, advancedFields);
    const waveformLabel = document.createElement('label');
    waveformLabel.append('Waveform', waveform);
    controls.append(waveformLabel);
    waveform.onchange = () => {
        if (host.inlineMode()) return;
        const context = host.current();
        if (context?.binding) host.apply(context.source.changeInstrument(context.binding, 'type', waveform.value), 'Waveform updated.');
    };
    const synthFields = instrumentFields.slice(1).flatMap(spec => {
        if (!('min' in spec)) return [];
        const { field, wrapper } = numberField(spec.label, spec.min, spec.max);
        field.onchange = () => {
            if (host.inlineMode()) return;
            const context = host.current();
            if (context?.binding && field.reportValidity()) {
                host.apply(context.source.changeInstrument(context.binding, spec.key, field.valueAsNumber), `${spec.label} updated.`);
            }
        };
        ('advanced' in spec ? advancedFields : controls).append(wrapper);
        return [{ spec, field, wrapper }];
    });

    const partialLabel = document.createElement('label');
    const partials = document.createElement('input');
    partials.type = 'text';
    partials.autocomplete = 'off';
    partials.maxLength = 160;
    partialLabel.append('Partial gains (comma separated)', partials);
    advancedFields.append(partialLabel);
    controls.append(advanced);

    function partialValues() {
        const values = partials.value.split(',').map(item => item.trim());
        const gains = values.map(Number);
        if (gains.length > 16 || values.some((value, i) => !value || !Number.isFinite(gains[i]) || gains[i] < 0 || gains[i] > 1)) {
            partials.setCustomValidity('Enter one to sixteen comma-separated gains from 0 to 1.');
            partials.reportValidity();
            throw Error(partials.validationMessage);
        }
        return gains;
    }
    partials.oninput = () => partials.setCustomValidity('');
    partials.onchange = () => {
        if (host.inlineMode()) return;
        const context = host.current();
        if (context?.binding && partials.reportValidity()) {
            try {
                host.apply(context.source.changeInstrument(context.binding, 'partials', partialValues()), 'Harmonics updated.');
            } catch (error) {
                partials.setCustomValidity(String(error));
                partials.reportValidity();
            }
        }
    };

    const fx = effectFields.map(spec => {
        const { field, wrapper } = numberField(spec.label, spec.min, spec.max);
        field.onchange = () => {
            const context = host.current();
            if (context && field.reportValidity()) host.apply(context.source.changeEffect(spec.key, field.valueAsNumber), `${spec.label} updated.`);
        };
        const container = /^(song\.(master|peakCeilingDbtp|compressorThreshold))/.test(spec.key) ? masterControls : effectControls;
        container.append(wrapper);
        if (spec.key !== 'song.compressorThreshold') return { spec, field };
        const enabled = document.createElement('input');
        enabled.type = 'checkbox';
        const check = document.createElement('label');
        check.append(enabled, 'Compressor');
        container.insertBefore(check, wrapper);
        enabled.onchange = () => {
            const context = host.current();
            if (context) host.apply(context.source.changeEffect(spec.key, enabled.checked ? spec.value : undefined), 'Compressor updated.');
        };
        return { spec, field, enabled };
    });

    function refresh() {
        const context = host.current();
        const mode = host.inlineMode();
        if (mode && inlineContext?.source === context?.source && inlineContext?.binding === context?.binding) return;
        inlineContext = mode ? context : undefined;
        binding = context?.binding;
        effects.disabled = !context;
        instruments.disabled = !context;
        const used = binding ? context?.source.usedBy(binding) ?? [] : [];
        const voice = binding?.config.voice;
        const chip = binding?.config.chip;
        const kind = voice ? 'voice' : chip ? 'chip' : undefined;
        const resolved = binding?.resolved;
        const configuration = kind && resolved && context?.source.configurations().find(site =>
            site.kind === kind && site.binding?.resolved?.range.start === resolved.range.start);
        summary.textContent = binding ? (binding.name ?? (voice ? 'Voice' : chip ? 'Chip' : binding.preset ? 'Preset' : 'Oscillator')) +
            (binding.preset ? ` · ${binding.preset}` : '') +
            (used.length ? ` · Used by ${used.join(', ')}` : '') : 'Select a sounding part to edit its instrument.';
        reveal.disabled = !binding?.resolved;
        duplicate.disabled = choose.disabled = !binding || Boolean(kind);
        editInstrument.hidden = !configuration;
        if (kind && configuration) {
            editInstrument.id = 'song-edit-' + kind;
            editInstrument.textContent = kind === 'voice' ? 'Edit voice' : 'Edit Chip';
            editInstrument.onclick = () => host.editInstrument(configuration);
        }
        reveal.parentElement!.hidden = Boolean(mode);
        const editable = mode === 'oscillator' && binding ? context!.source.oscillatorFields(binding) : undefined;
        if (binding) {
            const value = binding.config.waveform === 'saw' ? 'sawtooth' : binding.config.waveform;
            waveform.value = value;
        }
        controls.hidden = !binding || Boolean(binding.preset || kind) || mode === 'kit';
        if (editable && editable.size !== instrumentFields.length) {
            summary.textContent += ' · Edit computed fields in Code.';
        }
        const additive = binding?.config.waveform === 'additive';
        additiveOption.hidden = !additive;
        waveform.disabled = additive || Boolean(editable && !editable.has('type'));
        partialLabel.hidden = !additive;
        partials.disabled = !additive || Boolean(editable && !editable.has('partials'));
        partials.setCustomValidity('');
        partials.value = binding?.config.partials?.join(', ') ?? '';
        initial.set(partials, partials.value);
        waveform.title = waveform.disabled ? 'This expression is editable in Code.' : '';
        initial.set(waveform, waveform.value);
        for (const { spec, field, wrapper } of synthFields) {
            const key = 'config' in spec ? spec.config : spec.key;
            wrapper.hidden = spec.key === 'brightness' && !additive;
            field.value = String(binding?.config[key] ?? spec.value);
            field.disabled = wrapper.hidden || Boolean(editable && !editable.has(spec.key));
            field.title = field.disabled ? 'This expression is editable in Code.' : '';
            initial.set(field, field.value);
        }
        for (const { spec, field, enabled } of fx) {
            const value = context?.source.effectsValue(spec.key);
            field.value = String(value ?? spec.value);
            if (enabled) {
                enabled.checked = value !== undefined;
                field.disabled = !enabled.checked;
            }
        }
        const reference = binding?.preset ?? '';
        const alias = reference.split('/')[0];
        const revision = context?.libraries?.find(library => library.alias === alias)?.sha256 ?? '';
        if (requestedPreset !== reference || presetRevision !== revision) {
            requestedPreset = reference;
            presetRevision = revision;
            details.open = false;
            graph.textContent = '';
            graphStatus.textContent = '';
        }
        details.hidden = !binding?.preset || Boolean(mode);
        kit.refresh();
    }

    function draftEdits(): Edit[] {
        if (host.inlineMode() === 'kit') return kit.draftEdits();
        const context = host.current();
        if (!context?.binding) return [];
        const values = new Map<InstrumentKey, string | number | number[]>();
        if (!waveform.disabled && waveform.value !== initial.get(waveform)) values.set('type', waveform.value);
        for (const { spec, field } of synthFields) {
            if (field.disabled || field.value === initial.get(field)) continue;
            if (!field.reportValidity()) throw Error('Enter a valid value for ' + spec.label + '.');
            values.set(spec.key, field.valueAsNumber);
        }
        if (!partials.disabled && partials.value !== initial.get(partials)) values.set('partials', partialValues());
        return context.source.configureOscillator(context.binding, values);
    }

    reveal.onclick = () => { if (binding?.resolved) host.reveal(binding.resolved.range); };
    duplicate.onclick = () => {
        const context = host.current();
        if (context?.binding) host.apply(context.source.duplicate(context.binding), 'Instrument duplicated for the selected track binding.');
    };
    choose.onclick = () => host.choosePreset();
    details.addEventListener('toggle', async () => {
        const preset = requestedPreset;
        const revision = presetRevision;
        if (!details.open || !preset || graph.textContent) return;
        graphStatus.textContent = 'Loading preset…';
        try {
            const item = await host.describePreset(preset, host.current()?.libraries);
            if (!details.open || requestedPreset !== preset || presetRevision !== revision) return;
            graph.textContent = JSON.stringify(item.node ?? item.graph, (key, value) =>
                key === 'data' && typeof value === 'string' ? '[embedded audio]' : value, 2);
            graphStatus.textContent = `${item.name} · ${item.category}`;
        } catch (error) {
            if (requestedPreset === preset && presetRevision === revision) graphStatus.textContent = String(error);
        }
    });
    return { refresh, draftEdits };
}
