import * as sdk from 'songwalker-js';

export type EditorTemplate = 'oscillator' | 'voice' | 'chip' | 'kit' | 'sampler';
export type EditorValues = Record<string, unknown>;
export type EditorField = {
    id: string;
    label: string;
    control: 'number' | 'integer' | 'select' | 'text' | 'asset' | 'tags' | 'numbers' | 'aliases' | 'checkbox';
    default: unknown;
    min?: number;
    max?: number;
    choices?: [string, string][];
};
export type EditorSchema = { version: number; template: EditorTemplate; fields: EditorField[]; actions: string[] };

type InstrumentSdk = {
    instrument_editor_schema?: (template: EditorTemplate) => string;
    validate_instrument_editor?: (template: EditorTemplate, json: string) => void;
};
const core: InstrumentSdk = sdk;
const hooks = import.meta.glob<string>('./instrument-hooks/*.jsx', { eager: true, query: '?raw', import: 'default' });
type Relay = { default: () => Promise<unknown>; run_hook_with_file: (source: string, file: string) => string };

let runtime: Promise<Relay> | undefined;
const schemas = new Map<EditorTemplate, Promise<EditorSchema>>();

async function loadRuntime(): Promise<Relay> {
    const url = new URL('_songwalker-relay/relay_runtime.js', document.baseURI).href;
    const module: Relay = await import(/* @vite-ignore */ url);
    await module.default();
    return module;
}

export async function instrumentHook(template: EditorTemplate): Promise<EditorSchema> {
    const existing = schemas.get(template);
    if (existing) return existing;
    const request = (async () => {
        if (!core.instrument_editor_schema || !core.validate_instrument_editor) throw Error('Update the Songwalker runtime to edit instrument settings.');
        const path = './instrument-hooks/' + template + '.jsx';
        const source = hooks[path];
        if (!source) throw Error('This template has no bundled editor hook.');
        runtime ??= loadRuntime();
        const relay = await runtime;
        const packet = JSON.parse(relay.run_hook_with_file(source, path))?.Element;
        if (packet?.tag !== 'songwalkerInstrumentEditor' || packet.props?.template?.value !== template ||
            packet.props?.version?.value !== '1' || packet.children?.length ||
            Object.keys(packet.props ?? {}).some(key => key !== 'template' && key !== 'version')) {
            throw Error('The bundled instrument hook returned an unsupported editor.');
        }
        const schema = JSON.parse(core.instrument_editor_schema(template)) as EditorSchema;
        if (schema.version !== 1 || schema.template !== template || !schema.fields.length) {
            throw Error('The instrument editor contract is incompatible with this build.');
        }
        return schema;
    })();
    schemas.set(template, request);
    return request;
}

export function validateEditor(template: EditorTemplate, values: EditorValues) {
    if (!core.validate_instrument_editor) throw Error('The Songwalker validator is unavailable.');
    core.validate_instrument_editor(template, JSON.stringify(values));
}
