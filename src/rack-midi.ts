import { preset_rack_view, type PresetDescriptor, type PresetMidiControl } from 'songwalker-js';
import type { Signal } from './midi-automation';

type Device = {
    id: string;
    fields: { id: string; min?: number; max?: number; automatable?: boolean }[];
    children: Device[];
};

export function rackMidiRouter() {
    let receive: ((event: Signal) => boolean) | undefined;
    let learning: { signal: AbortSignal; accept: (control: PresetMidiControl) => void } | undefined;
    return {
        arm(signal: AbortSignal, accept: (control: PresetMidiControl) => void) {
            learning = { signal, accept };
        },
        clear() { learning = receive = undefined; },
        select(descriptor: PresetDescriptor, active: () => boolean,
            apply: (node: string, parameter: string, value: number) => void) {
            const { view, preset } = JSON.parse(preset_rack_view(JSON.stringify(descriptor))) as
                { view: Device; preset: PresetDescriptor };
            const devices = new Map<string, Device>();
            function add(device: Device) {
                devices.set(device.id, device);
                device.children.forEach(add);
            }
            add(view);
            const bindings = (preset.rack?.mappings ?? []).flatMap(item => {
                const field = devices.get(item.nodeId)?.fields.find(field => field.id === item.parameter && field.automatable);
                return item.control && field?.min !== undefined && field.max !== undefined
                    ? [{ ...item, min: field.min, max: field.max }] : [];
            });
            receive = event => {
                if (!active()) return false;
                const binding = bindings.find(({ control }) => control.kind === event.kind &&
                    control.channel === event.channel && control.number === event.number);
                if (!binding) return false;
                const { nodeId, parameter, min, max } = binding;
                const normalized = event.kind === 'bend' ? (event.value + 1) / 2 : event.value;
                apply(nodeId, parameter, min + (max - min) * normalized);
                return true;
            };
        },
        consume(event: Signal) {
            if (learning && !learning.signal.aborted) {
                const { channel, kind, number } = event;
                const pending = learning;
                learning = undefined;
                pending.accept({ channel, kind, number });
                return true;
            }
            return receive?.(event) ?? false;
        },
    };
}
