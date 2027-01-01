/* tslint:disable */
/* eslint-disable */

export class Phrase {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    static create(samples: Float32Array | number[], contour: Float32Array | number[], settings: Float32Array | number[]): Phrase | undefined;
    static create_with_reference(samples: Float32Array | number[], contour: Float32Array | number[], settings: Float32Array | number[]): Phrase | undefined;
    note_off(pitch: number): void;
    note_on(pitch: number, velocity: number): void;
    render(output: Float32Array): void;
    reset(): void;
    set_source_time(seconds: number): void;
    slide_next(milliseconds: number): void;
}

export function analyze_wave_file(size: number): string;

export function create_wave_draft(duration: number, pitched: string, percussion: string, options: string): string;

export function detect_instrument(samples: Float32Array | number[]): string;

export function detect_notes(samples: Float32Array | number[], chords: boolean): string;

export function prepare_wave_reference(source: string, codec: string, digest: string, rate: number, beats: number): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_phrase_free: (a: number, b: number) => void;
    readonly analyze_wave_file: (a: number) => [number, number, number, number];
    readonly create_wave_draft: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number, number];
    readonly detect_instrument: (a: number, b: number) => [number, number, number, number];
    readonly detect_notes: (a: number, b: number, c: number) => [number, number, number, number];
    readonly phrase_create: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly phrase_create_with_reference: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly phrase_note_off: (a: number, b: number) => void;
    readonly phrase_note_on: (a: number, b: number, c: number) => void;
    readonly phrase_render: (a: number, b: number, c: number, d: any) => void;
    readonly phrase_reset: (a: number) => void;
    readonly phrase_set_source_time: (a: number, b: number) => void;
    readonly phrase_slide_next: (a: number, b: number) => void;
    readonly prepare_wave_reference: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number, number];
    readonly __wbindgen_exn_store_command_export: (a: number) => void;
    readonly __externref_table_alloc_command_export: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc_command_export: (a: number, b: number) => number;
    readonly __wbindgen_free_command_export: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc_command_export: (a: number) => void;
    readonly __wbindgen_realloc_command_export: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
