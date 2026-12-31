import * as sdk from 'songwalker-js';

import { readInstrumentEditor, type EditorSchema, type EditorTemplate, type EditorValues } from './instrument-hook-contract';

export type { EditorField, EditorSchema, EditorTemplate, EditorValues } from './instrument-hook-contract';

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
        return readInstrumentEditor(template, relay.run_hook_with_file(source, path), core.instrument_editor_schema(template));
    })();
    schemas.set(template, request);
    return request;
}

export function validateEditor(template: EditorTemplate, values: EditorValues) {
    if (!core.validate_instrument_editor) throw Error('The Songwalker validator is unavailable.');
    core.validate_instrument_editor(template, JSON.stringify(values));
}
