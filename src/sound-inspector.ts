import type { PresetDescriptor, SampleLibrary } from 'songwalker-js';
import { effectFields, instrumentFields, SoundSource, type SoundBinding } from './sound-edit';
import type { Edit } from './song-edit';

type Context = { source: SoundSource; binding?: SoundBinding; libraries?: SampleLibrary[] };
type Host = {
    current: () => Context | undefined;
    apply: (edits: Edit[], message: string) => void;
    choosePreset: () => void;
    reveal: (range: { start: number; end: number }) => void;
    describePreset: (name: string, libraries?: SampleLibrary[]) => Promise<PresetDescriptor>;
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
    const panel = element<HTMLDetailsElement>('song-sound-panel');
    const instruments = element<HTMLFieldSetElement>('song-instrument-fields');
    const effects = element<HTMLFieldSetElement>('song-effect-fields');
    const controls = element('song-oscillator-controls');
    const effectControls = element('song-effect-controls');
    const summary = element('song-instrument-status');
    const reveal = element<HTMLButtonElement>('song-instrument-source');
    const duplicate = element<HTMLButtonElement>('song-instrument-copy');
    const choose = element<HTMLButtonElement>('song-instrument-preset');
    const details = element<HTMLDetailsElement>('song-preset-details');
    const graph = element('song-preset-graph');
    const graphStatus = element('song-preset-detail-status');
    let binding: SoundBinding | undefined;
    let opener: HTMLElement | undefined;
    let requestedPreset = '';
    let presetRevision = '';

    const waveform = document.createElement('select');
    for (const type of ['triangle', 'sine', 'square', 'sawtooth']) waveform.add(new Option(type, type));
    const waveformLabel = document.createElement('label');
    waveformLabel.append('Waveform', waveform);
    controls.append(waveformLabel);
    waveform.onchange = () => {
        const context = host.current();
        if (context?.binding) host.apply(context.source.changeInstrument(context.binding, 'type', waveform.value), 'Waveform updated.');
    };
    const synthFields = instrumentFields.slice(1).flatMap(spec => {
        if (!('min' in spec)) return [];
        const { field, wrapper } = numberField(spec.label, spec.min, spec.max);
        field.onchange = () => {
            const context = host.current();
            if (context?.binding && field.reportValidity()) {
                host.apply(context.source.changeInstrument(context.binding, spec.key, field.valueAsNumber), `${spec.label} updated.`);
            }
        };
        controls.append(wrapper);
        return [{ spec, field }];
    });

    const fx = effectFields.map(spec => {
        const { field, wrapper } = numberField(spec.label, spec.min, spec.max);
        field.onchange = () => {
            const context = host.current();
            if (context && field.reportValidity()) host.apply(context.source.changeEffect(spec.key, field.valueAsNumber), `${spec.label} updated.`);
        };
        effectControls.append(wrapper);
        if (spec.key !== 'song.compressorThreshold') return { spec, field };
        const enabled = document.createElement('input');
        enabled.type = 'checkbox';
        const check = document.createElement('label');
        check.append(enabled, 'Compressor');
        effectControls.insertBefore(check, wrapper);
        enabled.onchange = () => {
            const context = host.current();
            if (context) host.apply(context.source.changeEffect(spec.key, enabled.checked ? spec.value : undefined), 'Compressor updated.');
        };
        return { spec, field, enabled };
    });

    function refresh() {
        if (!panel.open) return;
        const context = host.current();
        binding = context?.binding;
        effects.disabled = !context;
        instruments.disabled = !context;
        const used = binding ? context?.source.usedBy(binding) ?? [] : [];
        summary.textContent = binding ? (binding.name ?? (binding.preset ? 'Preset' : 'Oscillator')) +
            (binding.preset ? ` · ${binding.preset}` : '') +
            (used.length ? ` · Used by ${used.join(', ')}` : '') : 'Select a sounding part to edit its instrument.';
        reveal.disabled = !binding?.resolved;
        duplicate.disabled = choose.disabled = !binding;
        if (binding) {
            const value = binding.config.waveform === 'saw' ? 'sawtooth' : binding.config.waveform;
            waveform.value = value;
        }
        controls.hidden = !binding || Boolean(binding.preset);
        for (const { spec, field } of synthFields) {
            field.value = String(binding?.config[spec.key] ?? spec.value);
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
        details.hidden = !binding?.preset;
    }

    panel.addEventListener('toggle', () => {
        if (!panel.open) {
            opener?.focus();
            opener = undefined;
        }
        refresh();
    });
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
    return {
        refresh,
        openFrom(trigger: HTMLElement) {
            opener = trigger;
            panel.open = true;
            refresh();
            panel.querySelector('summary')?.focus();
        },
    };
}
