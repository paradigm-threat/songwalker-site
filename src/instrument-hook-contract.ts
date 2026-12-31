export const editorTemplates = ['oscillator', 'voice', 'chip', 'kit', 'sampler'] as const;
export type EditorTemplate = typeof editorTemplates[number];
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

export function readInstrumentEditor(template: EditorTemplate, hookResult: string, schemaResult: string): EditorSchema {
    const packet = JSON.parse(hookResult)?.Element;
    if (packet?.tag !== 'songwalkerInstrumentEditor' || packet.props?.template?.value !== template ||
        packet.props?.version?.value !== '1' || packet.children?.length ||
        Object.keys(packet.props ?? {}).some(key => key !== 'template' && key !== 'version')) {
        throw Error('The bundled instrument hook returned an unsupported editor.');
    }
    const schema = JSON.parse(schemaResult) as EditorSchema;
    if (schema.version !== 1 || schema.template !== template || !schema.fields.length) {
        throw Error('The instrument editor contract is incompatible with this build.');
    }
    return schema;
}
