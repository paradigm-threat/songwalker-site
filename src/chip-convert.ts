import { openSongArchive, SongArchiveBuilder } from 'songwalker-js';

export const CHIP_EXTENSIONS = ['.spc', '.sp2', '.nsf', '.nsfe', '.vgm', '.vgz', '.gbs', '.hes', '.kss', '.sap', '.ay', '.gym'] as const;

const LISTEN_EXTENSIONS = new Set(['.gbs', '.hes', '.kss', '.sap', '.ay', '.gym', '.vgm', '.vgz']);
const LISTEN_HZ = 16_000;

type ConvertModule = {
    default: (input?: { module_or_path: BufferSource | URL | Response }) => Promise<unknown>;
    convert_chip: (bytes: Uint8Array, name: string, song: number, seconds: number) => Uint8Array;
    convert_chip_report: (bytes: Uint8Array, name: string, song: number, seconds: number) => string;
    list_chip_songs: (bytes: Uint8Array, name: string) => string;
    provide_isolated_voices: (names: string, pcm: Float32Array, lengths: Uint32Array) => void;
};

type ChipModule = {
    memory: WebAssembly.Memory;
    chip_alloc: (len: number) => number;
    chip_dealloc: (ptr: number, len: number) => void;
    chip_set_sample_rate: (rate: number) => number;
    chip_voice_names: (ptr: number, len: number) => number;
    chip_render: (ptr: number, len: number, track: number, mute: number, accuracy: number, limit_ms: number) => number;
    chip_pcm_ptr: () => number;
};

export type ConversionReport = {
    converter: string;
    format: string;
    game: string;
    song: string;
    source_file: string;
    note_events: number;
    voices: string[];
    warnings: string[];
    samples: unknown;
    seconds: number;
};

let convertModule: Promise<ConvertModule> | undefined;
let chipModule: Promise<ChipModule> | undefined;

export function chipExtension(name: string) {
    const lower = name.toLowerCase();
    return CHIP_EXTENSIONS.find(extension => lower.endsWith(extension));
}

export function needsIsolatedVoices(name: string, bytes: Uint8Array) {
    const extension = chipExtension(name);
    if (extension && LISTEN_EXTENSIONS.has(extension)) return true;
    return bytes.length >= 4 && bytes[0] === 0x1f && bytes[1] === 0x8b && name.toLowerCase().endsWith('.vgz');
}

function engineUrl(file: string) {
    return new URL(import.meta.env.BASE_URL + '_convert-engine/' + file, location.origin).href;
}

async function loadConvert() {
    convertModule ??= (async () => {
        const module = await import(/* @vite-ignore */ engineUrl('songwalker_convert_wasm.js')) as ConvertModule;
        await module.default({ module_or_path: new URL(engineUrl('songwalker_convert_wasm_bg.wasm')) });
        return module;
    })();
    return convertModule;
}

async function loadChip() {
    chipModule ??= (async () => {
        const response = await fetch(engineUrl('songwalker_chip.wasm'));
        if (!response.ok) throw Error('The chip decoder is not available.');
        const bytes = await response.arrayBuffer();
        return (await WebAssembly.instantiate(bytes, {})).instance.exports as unknown as ChipModule;
    })();
    return chipModule;
}

function readCString(module: ChipModule, ptr: number) {
    const memory = new Uint8Array(module.memory.buffer);
    let end = ptr;
    while (memory[end]) end++;
    return new TextDecoder().decode(memory.subarray(ptr, end));
}

function renderChip(module: ChipModule, bytes: Uint8Array, track: number, mute: number, rate: number) {
    if (module.chip_set_sample_rate(rate) !== rate) throw Error(`Unsupported chip sample rate ${rate}`);
    const ptr = module.chip_alloc(bytes.length);
    try {
        new Uint8Array(module.memory.buffer, ptr, bytes.length).set(bytes);
        const frames = module.chip_render(ptr, bytes.length, track, mute, 0, 0);
        if (!frames) throw Error('Could not render this chip file.');
        const pcm = new Float32Array(module.memory.buffer, module.chip_pcm_ptr(), frames * 2).slice();
        const voicesPtr = module.chip_alloc(bytes.length);
        new Uint8Array(module.memory.buffer, voicesPtr, bytes.length).set(bytes);
        const voices = readCString(module, module.chip_voice_names(voicesPtr, bytes.length)).split('\n').filter(Boolean);
        module.chip_dealloc(voicesPtr, bytes.length);
        return { pcm, frames, voices, rate };
    } finally {
        module.chip_dealloc(ptr, bytes.length);
    }
}

function mono(pcm: Float32Array) {
    const out = new Float32Array(pcm.length / 2);
    for (let index = 0; index < out.length; index++) out[index] = 0.5 * (pcm[index * 2] + pcm[index * 2 + 1]);
    return out;
}

function resample(samples: Float32Array, from: number, to: number) {
    if (from === to) return samples;
    const length = Math.max(1, Math.round(samples.length * to / from));
    const out = new Float32Array(length);
    for (let index = 0; index < length; index++) {
        const source = index * from / to;
        const left = Math.min(samples.length - 1, Math.floor(source));
        const right = Math.min(samples.length - 1, left + 1);
        const mix = source - left;
        out[index] = samples[left] * (1 - mix) + samples[right] * mix;
    }
    return out;
}

export async function chipSeconds(bytes: Uint8Array, track = 1) {
    const module = await loadChip();
    const rendered = renderChip(module, bytes, track, 0, 32_000);
    return Math.max(0.05, rendered.frames / rendered.rate);
}

export async function isolatedVoices(bytes: Uint8Array, track = 1) {
    const module = await loadChip();
    const probe = renderChip(module, bytes, track, 0, LISTEN_HZ);
    const rate = probe.rate;
    const names: string[] = [];
    const chunks: Float32Array[] = [];
    for (let index = 0; index < probe.voices.length; index++) {
        let mute = 0;
        probe.voices.forEach((_, voice) => { if (voice !== index) mute |= 1 << voice; });
        const rendered = renderChip(module, bytes, track, mute, rate);
        names.push(probe.voices[index]);
        chunks.push(resample(mono(rendered.pcm), rendered.rate, LISTEN_HZ));
    }
    const lengths = Uint32Array.from(chunks.map(chunk => chunk.length));
    const pcm = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
        pcm.set(chunk, offset);
        offset += chunk.length;
    }
    return { names: names.join('\n'), pcm, lengths, seconds: probe.frames / rate };
}

export async function listChipSongs(bytes: Uint8Array, name: string) {
    const module = await loadConvert();
    return module.list_chip_songs(bytes, name).split('\n').filter(Boolean);
}

export async function convertChipSong(bytes: Uint8Array, name: string, song: number, seconds: number) {
    const module = await loadConvert();
    if (needsIsolatedVoices(name, bytes)) {
        const voices = await isolatedVoices(bytes, song + 1);
        module.provide_isolated_voices(voices.names, voices.pcm, voices.lengths);
        if (!(seconds > 0)) seconds = voices.seconds;
    }
    const archive = module.convert_chip(bytes, name, song, seconds);
    const opened = openSongArchive(archive);
    try {
        const report = JSON.parse(new TextDecoder().decode(opened.embeddedFile('conversion.json'))) as ConversionReport;
        return { archive, report };
    } finally {
        opened.free();
    }
}

export function wrapChipSong(bytes: Uint8Array, filename: string, seconds: number) {
    const sourceName = safeChipName(filename);
    const beats = Math.max(0.05, seconds * 2);
    const source = [
        `// Wrapped ${sourceName}. Original chip playback is kept.`,
        '// Analyze notes to extract an editable score. Wrapping does not extract notes.',
        `const chip = Chip({file: "source/${sourceName}"});`,
        'play();',
        '',
        'track play() {',
        '  track.instrument = chip;',
        `  C4@${beats.toFixed(6)}`,
        '}',
        '',
    ].join('\n');
    const builder = new SongArchiveBuilder('song.sw');
    try {
        builder.append('song.sw', new TextEncoder().encode(source));
        builder.append(`source/${sourceName}`, bytes, `./source/${sourceName}`);
        return builder.finish();
    } finally {
        builder.free();
    }
}

export function safeChipName(filename: string) {
    const base = filename.split(/[/\\]/).pop() || 'song.bin';
    return base.replace(/[^A-Za-z0-9._-]+/g, '_') || 'song.bin';
}

export function archiveInventory(archive: { manifest: { files: { path: string }[] }; embeddedFile: (path: string) => Uint8Array }) {
    const paths = archive.manifest.files.map(file => file.path);
    const samples = paths.filter(path => /\.(wav|flac|ogg|mp3)$/i.test(path));
    const instruments = paths.filter(path => path.startsWith('library/') && path.endsWith('.json') && path !== 'library/index.json');
    let report: ConversionReport | undefined;
    if (paths.includes('conversion.json')) {
        report = JSON.parse(new TextDecoder().decode(archive.embeddedFile('conversion.json'))) as ConversionReport;
    }
    return { paths, samples, instruments, report };
}
