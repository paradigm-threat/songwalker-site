import { edit_preset_rack, preset_rack_view, type PresetDescriptor, type PresetMidiControl, type PresetMidiMapping } from 'songwalker-js';
import type { EditorField } from './instrument-hook';
import type { fieldControl } from './instrument-editor';

export type PresetRackTarget = {
    descriptor: PresetDescriptor;
    save?: (descriptor: PresetDescriptor, signal: AbortSignal) => Promise<void>;
    learnMidi?: (signal: AbortSignal, learned: (control: PresetMidiControl) => void) => boolean;
    preview?: (descriptor: PresetDescriptor, signal: AbortSignal) => Promise<void>;
};

type RackField = EditorField & { value: unknown; automatable?: boolean };
type Device = {
    id: string;
    kind: string;
    label: string;
    mode?: 'layer' | 'split' | 'chain';
    fields: RackField[];
    children: Device[];
};

function button(text: string, action: () => void): HTMLButtonElement {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.onclick = action;
    return element;
}

const oscillator = { type: 'oscillator', config: { waveform: 'triangle', mixer: 0.2 } };
const effects = ['delay', 'reverb'];

export function mountPresetRackEditor(container: HTMLElement, target: PresetRackTarget, signal: AbortSignal,
    makeField: typeof fieldControl) {
    const preset = document.createElement('div');
    preset.className = 'preset-graph-editor';
    const tree = document.createElement('div');
    const actions = document.createElement('div');
    actions.className = 'sound-actions';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const expanded = new Set<string>();
    const undo: string[] = [];
    const redo: string[] = [];
    const original = JSON.stringify(target.descriptor);
    let source = original;
    let saving = false;
    let previewing = false;
    let mappings: PresetMidiMapping[] = [];
    let learning: AbortController | undefined;
    signal.addEventListener('abort', () => learning?.abort(), { once: true });
    const report = (error: unknown) => { status.textContent = error instanceof Error ? error.message : String(error); };
    const apply = button('Apply preset changes', () => { void run('save'); });
    const preview = button('Preview preset draft', () => { void run('preview'); });
    const reset = button('Discard preset changes', () => {
        undo.push(source);
        redo.length = 0;
        source = original;
        render();
        status.textContent = 'Preset changes discarded.';
        tree.querySelector('summary')?.focus();
    });
    if (target.preview) actions.append(preview);
    const undoEdit = button('Undo preset edit', () => restore(undo, redo));
    const redoEdit = button('Redo preset edit', () => restore(redo, undo));
    if (target.save) actions.append(apply, reset, undoEdit, redoEdit);
    preset.append(tree, actions, status);
    container.append(preset);

    function controls() {
        apply.disabled = saving || previewing || source === original;
        reset.disabled = saving || previewing || source === original;
        preview.disabled = saving || previewing;
        undoEdit.disabled = saving || previewing || !undo.length;
        redoEdit.disabled = saving || previewing || !redo.length;
    }

    function restore(from: string[], to: string[]) {
        const previous = from.pop();
        if (!previous || saving || previewing) return;
        to.push(source);
        source = previous;
        render();
        status.textContent = 'Preset draft restored.';
        const active = document.activeElement;
        if (active === undoEdit && undoEdit.disabled) redoEdit.focus();
        if (active === redoEdit && redoEdit.disabled) undoEdit.focus();
    }

    async function run(action: 'save' | 'preview') {
        const handler = target[action];
        if (!handler || saving || previewing || signal.aborted) return;
        learning?.abort();
        saving = action === 'save';
        previewing = !saving;
        controls();
        status.textContent = saving ? 'Checking and saving the preset…' : 'Preparing the preset…';
        try {
            await handler(JSON.parse(source) as PresetDescriptor, signal);
            if (!signal.aborted) status.textContent = saving ? 'Preset saved with the song.' : 'Playing the preset draft.';
        } catch (error) {
            if (!signal.aborted) report(error);
        } finally {
            saving = previewing = false;
            controls();
        }
    }

    function edit(command: object, focus: string, updateTree = true, focusParameter?: string) {
        if (!target.save || saving || previewing || signal.aborted) return;
        try {
            const next = edit_preset_rack(source, JSON.stringify(command));
            if (next === source) return;
            undo.push(source);
            if (undo.length > 40) undo.shift();
            redo.length = 0;
            source = next;
            if (updateTree) {
                render();
                const card = tree.querySelector<HTMLElement>('[data-rack-device="' + CSS.escape(focus) + '"]');
                const field = focusParameter && card?.querySelector<HTMLElement>('[data-instrument-field="' + CSS.escape(focusParameter) + '"]');
                (field || card?.querySelector('summary'))?.focus({ preventScroll: true });
            }
            status.textContent = 'Preset draft updated.';
            controls();
        } catch (error) {
            report(error);
        }
    }

    function nodeElement(node: Device, parent?: Device, index = 0): HTMLDetailsElement {
        const details = document.createElement('details');
        details.className = 'preset-device';
        details.dataset.rackDevice = node.id;
        details.open = !parent || expanded.has(node.id);
        details.ontoggle = () => { if (details.open) expanded.add(node.id); else expanded.delete(node.id); };
        const heading = document.createElement('summary');
        heading.textContent = node.label[0].toUpperCase() + node.label.slice(1);
        details.append(heading);
        const settings = document.createElement('div');
        settings.className = 'preset-device-settings';
        const commands = document.createElement('div');
        commands.className = 'sound-actions';
        if (target.save && parent) {
            const first = parent.mode === 'chain' ? 1 : 0;
            if (index >= first) {
                const up = button('Move up', () => edit({ action: 'move', parent: parent.id, node: node.id, to: index - 1 }, node.id));
                const down = button('Move down', () => edit({ action: 'move', parent: parent.id, node: node.id, to: index + 1 }, node.id));
                const remove = button('Remove', () => edit({ action: 'remove', parent: parent.id, node: node.id }, parent.id));
                for (const control of [up, down, remove]) control.setAttribute('aria-label', control.textContent + ' ' + heading.textContent);
                up.disabled = index <= first;
                down.disabled = index >= parent.children.length - 1;
                remove.disabled = parent.children.length === 1;
                commands.append(up, down, remove);
            }
        }
        if (target.save && node.kind !== 'effect') {
            const label = document.createElement('label');
            const mode = document.createElement('select');
            mode.add(new Option('Layer', 'layer'));
            mode.add(new Option('Key split', 'split'));
            mode.add(new Option('Effect chain', 'chain'));
            label.append('Group as ', mode);
            commands.append(label, button('Group device', () => edit({ action: 'wrap', mode: mode.value, node: node.id }, node.id)));
        }
        if (target.save && node.mode) {
            const label = document.createElement('label');
            const device = document.createElement('select');
            for (const kind of node.mode === 'chain' ? effects : ['oscillator']) {
                device.add(new Option(kind[0].toUpperCase() + kind.slice(1), kind));
            }
            label.append('Device ', device);
            commands.append(label, button('Add device', () => {
                const next = node.mode === 'chain' ? { type: 'effect', effectType: device.value, config: {} } : oscillator;
                edit({ action: 'insert', parent: node.id, index: node.children.length, device: next }, node.id);
            }));
        }
        if (commands.childElementCount) settings.append(commands);
        const fields = document.createElement('div');
        fields.className = 'preset-device-fields';
        for (const field of node.fields) {
            const label = editField(node.id, field);
            if (label) fields.append(label);
        }
        if (fields.childElementCount) settings.append(fields);
        node.children.forEach((child, i) => settings.append(nodeElement(child, node, i)));
        details.append(settings);
        return details;
    }

    function editField(nodeId: string, field: RackField) {
        if (!['number', 'integer', 'select', 'text', 'numbers', 'checkbox'].includes(field.control)) return;
        const display = makeField(field, field.value, !target.save);
        display.control.dataset.rackField = nodeId + ':' + field.id;
        display.control.onchange = () => {
            try {
                const value = display.read();
                edit({ action: 'set', node: nodeId, parameter: field.id, value }, nodeId, field.id === 'type', field.id);
                if (field.id !== 'type') {
                    const { view } = JSON.parse(preset_rack_view(source)) as { view: Device };
                    const find = (node: Device): RackField | undefined => node.id === nodeId
                        ? node.fields.find(item => item.id === field.id)
                        : node.children.map(find).find(item => item !== undefined);
                    const saved = find(view)?.value;
                    for (const control of tree.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-rack-field]')) {
                        if (control.dataset.rackField !== display.control.dataset.rackField) continue;
                        if (control instanceof HTMLInputElement && control.type === 'checkbox') control.checked = saved === true;
                        else control.value = Array.isArray(saved) ? saved.join(', ') : String(saved ?? '');
                    }
                }
            } catch (error) {
                report(error);
            }
        };
        if (!field.automatable || !target.save || !target.learnMidi) return display.label;
        const row = document.createElement('div');
        const mapping = mappings.find(item => item.nodeId === nodeId && item.parameter === field.id);
        const learn = button(mapping ? 'Reassign MIDI' : 'Learn MIDI', () => {
            if (saving || previewing) return;
            const wasLearning = learn.getAttribute('aria-pressed') === 'true';
            learning?.abort();
            if (wasLearning) {
                status.textContent = 'MIDI Learn cancelled.';
                return;
            }
            const request = new AbortController();
            learning = request;
            request.signal.addEventListener('abort', () => learn.setAttribute('aria-pressed', 'false'), { once: true });
            if (!target.learnMidi!(request.signal, control => {
                request.abort();
                edit({ action: 'mapMidi', node: nodeId, parameter: field.id, control }, nodeId, true, field.id);
                status.textContent = 'MIDI assignment ready. Apply preset changes to use it.';
            })) {
                request.abort();
                status.textContent = 'Connect and select a MIDI input before using MIDI Learn.';
                return;
            }
            learn.setAttribute('aria-pressed', 'true');
            status.textContent = 'Move a knob, press a pad with pressure, or move the pitch wheel. Press Learn MIDI again to cancel.';
        });
        learn.setAttribute('aria-label', learn.textContent + ' for ' + field.label);
        learn.setAttribute('aria-pressed', 'false');
        row.append(display.label, learn);
        if (mapping) {
            const { channel, kind, number } = mapping.control;
            const name = { cc: 'CC ' + number, poly: 'Pad ' + number + ' pressure', pressure: 'Channel pressure', bend: 'Pitch bend' }[kind];
            const description = document.createElement('span');
            description.textContent = name + ' · Ch ' + (channel + 1);
            const remove = button('Remove MIDI assignment', () =>
                edit({ action: 'mapMidi', node: nodeId, parameter: field.id, control: null }, nodeId, true, field.id));
            remove.setAttribute('aria-label', 'Remove MIDI assignment for ' + field.label);
            row.append(description, remove);
        }
        return row;
    }

    function render() {
        try {
            const { view, quickControls, preset } = JSON.parse(preset_rack_view(source)) as {
                view: Device;
                preset: PresetDescriptor;
                quickControls?: { nodeId: string; field: RackField }[];
            };
            learning?.abort();
            mappings = preset.rack?.mappings ?? [];
            const controls = document.createElement('fieldset');
            controls.className = 'preset-device-fields';
            const legend = document.createElement('legend');
            legend.textContent = 'Key controls';
            controls.append(legend);
            for (const { nodeId, field } of quickControls ?? []) {
                const label = editField(nodeId, field);
                if (label) controls.append(label);
            }
            tree.replaceChildren(...(controls.childElementCount > 1 ? [controls] : []), nodeElement(view));
        } catch (error) {
            report(error);
        }
        controls();
    }

    render();
}
