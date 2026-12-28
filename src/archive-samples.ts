import { openSongArchive, SongArchiveBuilder, type OpenSongArchive, type SampleLibrary } from 'songwalker-js';

const projectAlias = 'ProjectSamples';
const stageBase = 'https://songwalker-archive.invalid/';
const text = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export type ImportedSample = { label: string; bytes: Uint8Array; rate: number };
type Asset = { path: string; reference: string; bytes: Uint8Array };
type ProjectIndex = {
    format: string; version: number; name: string;
    entries: { type: string; name: string; path: string; category: string; tags: string[] }[];
    integrity: Record<string, string>;
};
type Zone = {
    keyRange?: { low: number; high: number };
    pitch: { rootNote: number; fineTuneCents: number };
    sampleRate: number;
    audio: { type: 'external'; path: string; codec: 'wav'; sha256: string };
};
type Graph = { type: 'sampler'; config: { zones: Zone[]; oneShot?: boolean; isDrumKit?: boolean } };
type Preset = { name: string; node?: Graph; graph?: Graph };
type Kit = NonNullable<ReturnType<typeof findKit>>;
export type SampleArchiveChange = { source: string; bytes: Uint8Array; reference: string };
const midiNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const noteName = (note: number) => midiNames[note % 12] + (Math.floor(note / 12) - 1);

export async function importSample(file: File, context: AudioContext): Promise<ImportedSample> {
    if (!file.size || file.size > 16 * 1024 * 1024) throw Error('Choose an audio sample under 16 MiB.');
    const audio = await context.decodeAudioData(await file.arrayBuffer()).catch(() => {
        throw Error('This audio file could not be decoded. Try a WAV file.');
    });
    const rate = audio.sampleRate;
    if (!audio.length || audio.length > 2_000_000 || rate < 8000 || rate > 96000) {
        throw Error('Choose a shorter sample at a rate from 8 to 96 kHz.');
    }
    const bytes = new Uint8Array(44 + audio.length * 2);
    const view = new DataView(bytes.buffer);
    for (const [offset, header] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']] as const) bytes.set(text.encode(header), offset);
    view.setUint32(4, bytes.length - 8, true);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    view.setUint32(40, audio.length * 2, true);
    const channels = Array.from({ length: audio.numberOfChannels }, (_, ch) => audio.getChannelData(ch));
    for (let frame = 0; frame < audio.length; frame++) {
        const value = channels.reduce((sum, channel) => sum + channel[frame], 0) / channels.length;
        view.setInt16(44 + frame * 2, Math.round(Math.max(-1, Math.min(1, value)) * 32767), true);
    }
    const label = file.name.replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f/]/g, ' ').trim().slice(0, 70) || 'Sample';
    return { label, bytes, rate };
}

async function hash(bytes: Uint8Array) {
    const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function assetAt(archive: OpenSongArchive, reference: string, relativeTo = stageBase) {
    const url = new URL(reference, relativeTo).href;
    const asset = archive.manifest.files.find(file => file.reference && new URL(file.reference, stageBase).href === url);
    if (!asset?.reference || !('embedded' in asset.storage)) throw Error('This instrument needs an embedded archive preset.');
    return { path: asset.path, reference: asset.reference, sha256: asset.sha256, url, bytes: archive.embeddedFile(asset.path) };
}

function readJson<T>(asset: { bytes: Uint8Array }): T {
    return JSON.parse(decoder.decode(asset.bytes)) as T;
}

function archiveLibrary(archive: OpenSongArchive, library: SampleLibrary) {
    const asset = assetAt(archive, library.index);
    if (asset.sha256 !== library.sha256.toLowerCase()) throw Error('The embedded preset index does not match its declared pin.');
    const index = readJson<ProjectIndex>(asset);
    if (!Array.isArray(index.entries) || !index.integrity) throw Error('This preset index cannot be edited.');
    return { asset, index };
}

export function findKit(archive: OpenSongArchive | undefined, libraries: SampleLibrary[] | undefined, reference?: string) {
    const slash = reference?.indexOf('/') ?? -1;
    const library = libraries?.find(item => item.alias === reference?.slice(0, slash));
    if (!archive || !library || !reference || slash < 1) return undefined;
    try {
        const { asset: indexAsset, index } = archiveLibrary(archive, library);
        const item = index.entries.find(entry => entry.name === reference.slice(slash + 1));
        if (!item) return undefined;
        const presetAsset = assetAt(archive, item.path, indexAsset.url);
        if (presetAsset.sha256 !== index.integrity[item.path]) return undefined;
        const preset = readJson<Preset>(presetAsset);
        const graph = preset.node ?? preset.graph;
        if (graph?.type !== 'sampler' || !Array.isArray(graph.config?.zones) || graph.config.zones.length >= 128) return undefined;
        const order = [...Array.from({ length: 92 }, (_, i) => i + 36), ...Array.from({ length: 36 }, (_, i) => i)];
        const note = order.find(pitch => graph.config.zones.every(
            zone => pitch < (zone.keyRange?.low ?? 0) || pitch > (zone.keyRange?.high ?? 127),
        ));
        if (note === undefined) return undefined;
        return { reference, library, indexAsset, index, item, presetAsset, preset, graph, note };
    } catch {
        return undefined;
    }
}

export function projectInstruments(archive: OpenSongArchive | undefined, libraries: SampleLibrary[] | undefined) {
    const library = libraries?.find(entry => entry.alias === projectAlias);
    if (!archive || !library) return [];
    try {
        const { index } = archiveLibrary(archive, library);
        return index.entries.filter(entry => entry.type === 'preset').map(entry => ({
            name: entry.name, reference: `${library.alias}/${entry.name}`,
        }));
    } catch {
        return [];
    }
}

export function projectSample(archive: OpenSongArchive, libraries: SampleLibrary[], reference: string): ImportedSample {
    const library = libraries.find(entry => entry.alias === projectAlias);
    if (!library) throw Error('This sample instrument is unavailable.');
    const { asset, index } = archiveLibrary(archive, library);
    const item = index.entries.find(entry => `${library.alias}/${entry.name}` === reference);
    if (!item) throw Error('This sample instrument is unavailable.');
    const presetAsset = assetAt(archive, item.path, asset.url);
    const preset = readJson<Preset>(presetAsset);
    const zone = (preset.node ?? preset.graph)?.config.zones[0];
    if (!zone) throw Error('This sample is unavailable.');
    return { label: item.name, bytes: assetAt(archive, zone.audio.path, presetAsset.url).bytes, rate: zone.sampleRate };
}

export function writeArchive(source: string, archive: OpenSongArchive | undefined, edited: Asset[]) {
    const entry = archive?.manifest.entry ?? 'song.sw';
    const builder = new SongArchiveBuilder(entry);
    try {
        const replaced = new Set(edited.map(file => file.path));
        builder.append(entry, text.encode(source));
        for (const file of archive?.manifest.files ?? []) {
            if (file.path === entry || replaced.has(file.path)) continue;
            if ('external' in file.storage) {
                builder.link(file.path, file.reference!, file.storage.external.url, file.sha256, file.size);
            } else {
                builder.append(file.path, archive!.embeddedFile(file.path), file.reference);
            }
        }
        for (const asset of edited) builder.append(asset.path, asset.bytes, asset.reference);
        return builder.finish();
    } finally {
        builder.free();
    }
}

function updatePin(source: string, library: SampleLibrary, digest: string) {
    // Replace the digest only on this library declaration, even if another alias pins the same index.
    const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const declaration = new RegExp(`(\\blibrary\\s*\\(\\s*(["'])${escape(library.alias)}\\2\\s*,\\s*(["'])${escape(library.index)}\\3\\s*,\\s*(["']))${escape(library.sha256)}(?=\\4)`, 'm');
    if (!declaration.test(source)) throw Error('Edit the library declaration in the entry source before changing its samples.');
    return source.replace(declaration, (_, prefix: string) => prefix + digest);
}

function asset(path: string, value: string | Uint8Array): Asset {
    return { path, reference: './' + path, bytes: typeof value === 'string' ? text.encode(value) : value };
}

export async function addSampleInstrument(source: string, archive: OpenSongArchive | undefined, libraries: SampleLibrary[], sample: ImportedSample): Promise<SampleArchiveChange> {
    const library = libraries.find(item => item.alias === projectAlias);
    const old = archive && library ? archiveLibrary(archive, library) : undefined;
    if (library && !old) throw Error('The ProjectSamples alias is already in use.');
    const key = crypto.randomUUID();
    const dir = old?.asset.path.split('/').slice(0, -1).join('/') || 'project-samples';
    const index = old?.index ?? { format: 'songwalker-index', version: 1, name: 'Project samples', entries: [], integrity: {} };
    const names = new Set(index.entries.map(entry => entry.name));
    let label = sample.label;
    for (let number = 2; names.has(label); number++) label = `${sample.label} (${number})`;
    const wave = asset(`${dir}/${key}.wav`, sample.bytes);
    const waveHash = await hash(wave.bytes);
    const preset = asset(`${dir}/${key}.json`, JSON.stringify({
        format: 'songwalker-preset', version: 1, name: label, category: 'sampler', tags: [],
        node: { type: 'sampler', config: { oneShot: true, zones: [{
            pitch: { rootNote: 60, fineTuneCents: 0 }, sampleRate: sample.rate,
            audio: { type: 'external', path: `${key}.wav`, codec: 'wav', sha256: waveHash },
        }]} },
    }));
    index.entries.push({ type: 'preset', name: label, path: `${key}.json`, category: 'sampler', tags: [] });
    index.integrity[`${key}.wav`] = waveHash;
    index.integrity[`${key}.json`] = await hash(preset.bytes);
    const indexAsset = old ? { ...old.asset, bytes: text.encode(JSON.stringify(index)) } :
        asset(`${dir}/index.json`, JSON.stringify(index));
    const pin = await hash(indexAsset.bytes);
    const header = /^(?:[ \t\r\n]|\/\/[^\r\n]*(?:\r?\n|$))*song\s*\.\s*timing\s*=\s*(["'])explicit\1[ \t]*;?/.exec(source)?.[0];
    const prefixEnd = header?.length ?? 0;
    const declaration = 'library("' + projectAlias + '", "' + indexAsset.reference + '", "' + pin + '");';
    const updatedSource = library ? updatePin(source, library, pin) :
        source.slice(0, prefixEnd) + (prefixEnd ? '\n' : '') + declaration + '\n' + source.slice(prefixEnd);
    const bytes = writeArchive(updatedSource, archive, [indexAsset, preset, wave]);
    return { source: updatedSource, bytes, reference: `${projectAlias}/${label}` };
}

export async function appendKitSample(source: string, archive: OpenSongArchive, kit: Kit, sample: ImportedSample): Promise<SampleArchiveChange> {
    const file = `sample-${crypto.randomUUID()}.wav`;
    const sampleUrl = new URL(file, kit.presetAsset.url);
    const dirUrl = new URL('.', kit.indexAsset.url).href;
    if (!sampleUrl.href.startsWith(dirUrl)) throw Error('The kit sample must be inside its library.');
    const base = kit.presetAsset.path.split('/').slice(0, -1).join('/');
    const wave = { ...asset(base ? `${base}/${file}` : file, sample.bytes), reference: sampleUrl.href.startsWith(stageBase) ? './' + sampleUrl.href.slice(stageBase.length) : sampleUrl.href };
    const waveHash = await hash(wave.bytes);
    kit.graph.config.zones.push({
        keyRange: { low: kit.note, high: kit.note }, pitch: { rootNote: kit.note, fineTuneCents: 0 },
        sampleRate: sample.rate, audio: { type: 'external', path: file, codec: 'wav', sha256: waveHash },
    });
    const preset = { ...kit.presetAsset, bytes: text.encode(JSON.stringify(kit.preset)) };
    kit.index.integrity[sampleUrl.href.slice(dirUrl.length)] = waveHash;
    kit.index.integrity[kit.item.path] = await hash(preset.bytes);
    const index = { ...kit.indexAsset, bytes: text.encode(JSON.stringify(kit.index)) };
    const updatedSource = updatePin(source, kit.library, await hash(index.bytes));
    return { source: updatedSource, bytes: writeArchive(updatedSource, archive, [index, preset, wave]), reference: kit.reference };
}

export function sourcePins(source: string) {
    return [...source.matchAll(/\blibrary\s*\(\s*["'][^"'\r\n]+["']\s*,\s*["'][^"'\r\n]+["']\s*,\s*["']([\da-f]{64})["']/gi)]
        .map(match => match[1].toLowerCase()).join(':');
}
