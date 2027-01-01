import { openSongArchive, SongArchiveBuilder, type OpenSongArchive, type PresetDescriptor, type SampleLibrary, type SongPresetPreparation } from 'songwalker-js';

const projectAlias = 'ProjectSamples';
const stageBase = 'https://songwalker-archive.invalid/';
const text = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export type ImportedSample = { label: string; bytes: Uint8Array; rate: number };
export type SampleMapping = { low: number; high: number; root: number; cents: number; fixedPitch: boolean };
type Asset = { path: string; reference: string; bytes: Uint8Array; externalUrl?: string };
type ProjectIndex = {
    format: string; version: number; name: string;
    entries: { type: string; name: string; path: string; category: string; tags: string[] }[];
    integrity: Record<string, string>;
};
type Zone = {
    keyRange?: { low: number; high: number };
    velocityRange?: { low: number; high: number };
    pitch: { rootNote: number; fineTuneCents: number; fixedPitch?: boolean };
    sampleRate: number;
    audio: { type: string; path?: string; url?: string; codec?: string; sha256?: string };
};
type Graph = { type: 'sampler'; config: { zones: Zone[]; oneShot?: boolean; isDrumKit?: boolean } };
type Preset = { name: string; node?: Graph; graph?: Graph; kitVoices?: { id: string; note: number }[] };
type Kit = NonNullable<ReturnType<typeof findKit>>;
export type SampleArchiveChange = { source: string; bytes: Uint8Array; reference: string };
const midiNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const noteName = (note: number) => midiNames[note % 12] + (Math.floor(note / 12) - 1);

export async function importSample(file: File, context: AudioContext): Promise<ImportedSample> {
    if (!file.size || file.size > 16 * 1024 * 1024) throw Error('Choose an audio sample under 16 MiB.');
    const audio = await context.decodeAudioData(await file.arrayBuffer()).catch(() => {
        throw Error('This audio file could not be decoded. Try a WAV file.');
    });

    const label = file.name.replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f/]/g, ' ').trim().slice(0, 70) || 'Sample';
    return encodeSample(audio, label);
}

function encodeSample(audio: AudioBuffer, label: string): ImportedSample {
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
    return { label, bytes, rate };
}

async function hash(bytes: Uint8Array) {
    const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function embeddedAsset(archive: OpenSongArchive, reference: string | undefined, relativeTo: string) {
    if (!reference) return undefined;
    const url = new URL(reference, relativeTo).href;
    return archive.manifest.files.find(file => file.reference && 'embedded' in file.storage
        && new URL(file.reference, stageBase).href === url);
}

function assetAt(archive: OpenSongArchive, reference: string | undefined, relativeTo = stageBase) {
    const asset = embeddedAsset(archive, reference, relativeTo);
    if (!asset?.reference || !('embedded' in asset.storage)) throw Error('This instrument needs an embedded archive preset.');
    return { path: asset.path, reference: asset.reference, sha256: asset.sha256, url: new URL(asset.reference, stageBase).href, bytes: archive.embeddedFile(asset.path) };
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

function embeddedSampler(archive: OpenSongArchive | undefined, libraries: SampleLibrary[] | undefined, reference?: string) {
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
        if (graph?.type !== 'sampler' || !Array.isArray(graph.config?.zones)) return undefined;
        return { reference, library, indexAsset, index, item, presetAsset, preset, graph };
    } catch {
        return undefined;
    }
}

export function findKit(archive: OpenSongArchive | undefined, libraries: SampleLibrary[] | undefined, reference?: string) {
    const target = embeddedSampler(archive, libraries, reference);
    if (!target || target.graph.config.zones.length >= 128) return undefined;
    const order = [...Array.from({ length: 92 }, (_, i) => i + 36), ...Array.from({ length: 36 }, (_, i) => i)];
    const note = order.find(pitch => target.graph.config.zones.every(
        zone => pitch < (zone.keyRange?.low ?? 0) || pitch > (zone.keyRange?.high ?? 127),
    ));
    return note === undefined ? undefined : { ...target, note };
}

function mappingOf(zone: Zone): SampleMapping {
    return {
        low: zone.keyRange?.low ?? 0, high: zone.keyRange?.high ?? 127,
        root: zone.pitch.rootNote, cents: zone.pitch.fineTuneCents ?? 0, fixedPitch: zone.pitch.fixedPitch === true,
    };
}

export function mappingError(mappings: readonly SampleMapping[], velocity: readonly (Zone['velocityRange'] | undefined)[] = []): string {
    for (const [index, value] of mappings.entries()) {
        if (![value.low, value.high, value.root].every(n => Number.isInteger(n) && n >= 0 && n <= 127)) {
            return 'Enter MIDI notes from 0 to 127.';
        }
        if (!Number.isFinite(value.cents) || Math.abs(value.cents) > 1200) return 'Enter fine tuning from −1200 to 1200 cents.';
        if (value.low > value.high) return 'The first note must be at or below the last note.';
        for (let other = 0; other < index; other++) {
            const low = Math.max(value.low, mappings[other].low);
            const high = Math.min(value.high, mappings[other].high);
            const a = velocity[index], b = velocity[other];
            if (a && b && (a.low > b.high || b.low > a.high)) continue;
            if (low <= high) return `Zones ${other + 1} and ${index + 1} both cover ${noteName(low)}${low === high ? '' : '–' + noteName(high)}.`;
        }
    }
    return '';
}

function setMapping(zone: Zone, mapping: SampleMapping) {
    zone.keyRange = { low: mapping.low, high: mapping.high };
    zone.pitch = { rootNote: mapping.root, fineTuneCents: mapping.cents,
        ...(mapping.fixedPitch ? { fixedPitch: true } : {}) };
}

export function sampleZones(archive: OpenSongArchive | undefined, libraries: SampleLibrary[], reference?: string) {
    const sampler = embeddedSampler(archive, libraries, reference);
    if (!sampler || !archive) return [];
    const zones = sampler.graph.config.zones;
    const sources = zones.map(zone => embeddedAsset(archive, zone.audio.path ?? zone.audio.url, sampler.presetAsset.url));
    if (sources.some(file => !file)) return [];
    return zones.map((zone, index) => {
        const mapping = mappingOf(zone);
        const hit = sampler.preset.kitVoices?.find(voice => voice.note === mapping.low && mapping.low === mapping.high);
        return { label: hit?.id ?? `Zone ${index + 1}`, mapping, velocity: zone.velocityRange, oneKey: Boolean(hit),
            sample: () => ({
                label: hit?.id ?? sampler.preset.name, rate: zone.sampleRate,
                bytes: archive.embeddedFile(sources[index]!.path),
            }),
        };
    });
}

export async function changeSampleMappings(source: string, archive: OpenSongArchive, libraries: SampleLibrary[],
    reference: string, mappings: SampleMapping[]): Promise<SampleArchiveChange> {
    const target = embeddedSampler(archive, libraries, reference);
    if (!target || target.graph.config.zones.length !== mappings.length) throw Error('The sampler changed. Open it again.');
    const error = mappingError(mappings, target.graph.config.zones.map(zone => zone.velocityRange));
    if (error) throw Error(error);
    for (const voice of target.preset.kitVoices ?? []) {
        const index = target.graph.config.zones.findIndex(zone => {
            const map = mappingOf(zone);
            return map.low === voice.note && map.high === voice.note;
        });
        if (index < 0) continue;
        const next = mappings[index];
        if (next.low !== next.high) throw Error('Assign one note to each named drum hit.');
        voice.note = next.low;
    }
    target.graph.config.zones.forEach((zone, i) => setMapping(zone, mappings[i]));
    return saveSampler(source, archive, target);
}

async function saveSampler(source: string, archive: OpenSongArchive,
    target: NonNullable<ReturnType<typeof embeddedSampler>>, extra: Asset[] = []): Promise<SampleArchiveChange> {
    const preset = { ...target.presetAsset, bytes: text.encode(JSON.stringify(target.preset)) };
    target.index.integrity[target.item.path] = await hash(preset.bytes);
    const index = { ...target.indexAsset, bytes: text.encode(JSON.stringify(target.index)) };
    const updatedSource = updatePin(source, target.library, await hash(index.bytes));
    return { source: updatedSource, bytes: writeArchive(updatedSource, archive, [index, preset, ...extra]), reference: target.reference };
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
    const zones = (preset.node ?? preset.graph)?.config.zones;
    const zone = zones?.length === 1 ? zones[0] : undefined;
    if (!zone) throw Error('This sample is unavailable.');
    return { label: item.name, bytes: assetAt(archive, zone.audio.path ?? zone.audio.url, presetAsset.url).bytes, rate: zone.sampleRate };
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
        for (const asset of edited) builder.append(asset.path, asset.bytes, asset.reference, asset.externalUrl);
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

export async function addSampleInstrument(source: string, archive: OpenSongArchive | undefined, libraries: SampleLibrary[], sample: ImportedSample,
    mapping: SampleMapping = {low: 0, high: 127, root: 60, cents: 0, fixedPitch: false}): Promise<SampleArchiveChange> {
    const error = mappingError([mapping]);
    if (error) throw Error(error);
    return addProjectPreset(source, archive, libraries, sample.label, async (dir, id, name) => {
        const wave = asset(`${dir}/${id}.wav`, sample.bytes);
        const digest = await hash(wave.bytes);
        return {
            preset: {
                format:'songwalker-preset', version:1, name, category:'sampler', tags:[],
                node: { type:'sampler', config:{ oneShot:true, zones:[{
                    keyRange: { low:mapping.low, high:mapping.high },
                    pitch: { rootNote:mapping.root, fineTuneCents:mapping.cents, ...(mapping.fixedPitch ? { fixedPitch:true } : {}) },
                    sampleRate:sample.rate, audio:{ type:'external', path:`${id}.wav`, codec:'wav', sha256:digest },
                }] } },
            },
            waves: [{ file:wave, digest, filename:`${id}.wav` }],
        };
    });
}

type LocalWave = { file: Asset; digest: string; filename: string };

export async function copySampleInstrument(source: string, archive: OpenSongArchive | undefined, libraries: SampleLibrary[],
    resolved: Awaited<ReturnType<SongPresetPreparation['samplerForEditing']>>): Promise<SampleArchiveChange> {
    const { preset, node, audio } = resolved;
    return addProjectPreset(source, archive, libraries, preset.name, async (dir, id, name) => {
        const unique = new Map<AudioBuffer, LocalWave>();
        const zones = [];
        for (const [index, original] of node.config.zones.entries()) {
            const sample = audio[index];
            let embedded = unique.get(sample);
            if (!embedded) {
                const filename = `${id}-${index}.wav`;
                const file = asset(`${dir}/${filename}`, encodeSample(sample, name).bytes);
                embedded = { file, filename, digest: await hash(file.bytes) };
                unique.set(sample, embedded);
            }
            const ratio = sample.sampleRate / original.sampleRate;
            const loop = original.loopPoints ?? original.loop;
            const { loop: _old, loopPoints: _points, ...properties } = original;
            zones.push({
                ...properties, sampleRate: sample.sampleRate,
                ...(loop && { loopPoints: {start:Math.round(loop.start * ratio),end:Math.round(loop.end * ratio)} }),
                audio: {type:'external', path:embedded.filename, codec:'wav', sha256:embedded.digest},
            });
        }
        const { graph: _graph, ...description } = preset;
        return { preset: {...description, name, node:{...node, config:{...node.config, zones}}}, waves:[...unique.values()] };
    });
}

async function addProjectPreset(source: string, archive: OpenSongArchive | undefined, libraries: SampleLibrary[], label: string,
    build: (dir: string, id: string, name: string) => Promise<{preset: unknown; waves: LocalWave[]; category?: string; tags?: string[]}>,
    retarget?: (reference: string) => string): Promise<SampleArchiveChange> {
    const library = libraries.find(item => item.alias === projectAlias);
    const old = archive && library ? archiveLibrary(archive, library) : undefined;
    if (library && !old) throw Error('The ProjectSamples alias is already in use.');
    const key = crypto.randomUUID();
    const dir = old?.asset.path.split('/').slice(0, -1).join('/') || 'project-samples';
    const index = old?.index ?? { format: 'songwalker-index', version: 1, name: 'Project samples', entries: [], integrity: {} };
    const names = new Set(index.entries.map(entry => entry.name));
    let name = label;
    for (let number = 2; names.has(name); number++) name = `${label} (${number})`;
    const result = await build(dir, key, name);
    const preset = asset(`${dir}/${key}.json`, JSON.stringify(result.preset));
    index.entries.push({ type: 'preset', name, path: `${key}.json`, category: result.category ?? 'sampler', tags: result.tags ?? [] });
    for (const wave of result.waves) index.integrity[wave.filename] = wave.digest;
    index.integrity[`${key}.json`] = await hash(preset.bytes);
    const indexAsset = old ? { ...old.asset, bytes: text.encode(JSON.stringify(index)) } :
        asset(`${dir}/index.json`, JSON.stringify(index));
    const pin = await hash(indexAsset.bytes);
    const declaration = 'library("' + projectAlias + '", "' + indexAsset.reference + '", "' + pin + '");';
    const reference = projectAlias + '/' + name;
    const updated = retarget?.(reference) ?? source;
    const updatedSource = library ? updatePin(updated, library, pin) : declaration + '\n' + updated;
    const bytes = writeArchive(updatedSource, archive, [indexAsset, preset, ...result.waves.map(wave => wave.file)]);
    return { source: updatedSource, bytes, reference: `${projectAlias}/${name}` };
}

export async function saveRackPreset(source: string, archive: OpenSongArchive | undefined, libraries: SampleLibrary[],
    reference: string, descriptor: PresetDescriptor,
    files: ReadonlyMap<string, { bytes: Uint8Array; externalUrl?: string }>,
    retarget: (reference: string) => string): Promise<SampleArchiveChange> {
    const waves = async (dir: string) => Promise.all([...files].map(async ([filename, { bytes, externalUrl }]) =>
        ({ filename, digest: await hash(bytes), file: { ...asset(dir + '/' + filename, bytes), externalUrl } })));
    const library = libraries.find(item => item.alias === projectAlias);
    if (archive && library && reference.startsWith(projectAlias + '/')) {
        const { asset: indexAsset, index } = archiveLibrary(archive, library);
        const item = index.entries.find(candidate => projectAlias + '/' + candidate.name === reference);
        if (!item) throw Error('The project preset is missing from the archive index.');
        const current = assetAt(archive, item.path, indexAsset.url);
        const dir = current.path.split('/').slice(0, -1).join('/');
        const assets = await waves(dir);
        const preset = { ...current, bytes: text.encode(JSON.stringify({ ...descriptor, name: item.name })) };
        for (const wave of assets) {
            const relative = new URL(wave.file.reference, stageBase).href.slice(new URL('.', indexAsset.url).href.length);
            index.integrity[relative] = wave.digest;
        }
        index.integrity[item.path] = await hash(preset.bytes);
        const updatedIndex = { ...indexAsset, bytes: text.encode(JSON.stringify(index)) };
        const updatedSource = updatePin(source, library, await hash(updatedIndex.bytes));
        return { reference, source: updatedSource, bytes: writeArchive(updatedSource, archive,
            [preset, updatedIndex, ...assets.map(wave => wave.file)]) };
    }
    return addProjectPreset(source, archive, libraries, descriptor.name, async (dir, _id, name) => ({
        preset: { ...descriptor, name }, category: descriptor.category, tags: descriptor.tags, waves: await waves(dir),
    }), retarget);
}

export async function appendKitSample(source: string, archive: OpenSongArchive, kit: Kit, sample: ImportedSample,
    mapping: SampleMapping = { low: kit.note, high: kit.note, root: kit.note, cents: 0, fixedPitch: true }): Promise<SampleArchiveChange> {
    const error = mappingError([...kit.graph.config.zones.map(mappingOf), mapping]);
    if (error) throw Error(error);
    const file = `sample-${crypto.randomUUID()}.wav`;
    const sampleUrl = new URL(file, kit.presetAsset.url);
    const dirUrl = new URL('.', kit.indexAsset.url).href;
    if (!sampleUrl.href.startsWith(dirUrl)) throw Error('The kit sample must be inside its library.');
    const base = kit.presetAsset.path.split('/').slice(0, -1).join('/');
    const wave = { ...asset(base ? `${base}/${file}` : file, sample.bytes), reference: sampleUrl.href.startsWith(stageBase) ? './' + sampleUrl.href.slice(stageBase.length) : sampleUrl.href };
    const waveHash = await hash(wave.bytes);
    const zone: Zone = {
        pitch: {rootNote: mapping.root, fineTuneCents: mapping.cents},
        sampleRate: sample.rate, audio: { type: 'external', path: file, codec: 'wav', sha256: waveHash },
    };
    setMapping(zone, mapping);
    kit.graph.config.zones.push(zone);
    kit.index.integrity[sampleUrl.href.slice(dirUrl.length)] = waveHash;
    return saveSampler(source, archive, kit, [wave]);
}

export function sourcePins(source: string) {
    return [...source.matchAll(/\blibrary\s*\(\s*["'][^"'\r\n]+["']\s*,\s*["'][^"'\r\n]+["']\s*,\s*["']([\da-f]{64})["']/gi)]
        .map(match => match[1].toLowerCase()).join(':');
}
