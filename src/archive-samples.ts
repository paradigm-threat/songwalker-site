import { gzipSync } from 'fflate';
import { packPhraseAnalysis, unpackPhraseAnalysis, type PhraseAnalysis, type PhrasePlayback, type PhraseSettings } from 'songwalker-js';
import { openSongArchive, SongArchiveBuilder, type OpenSongArchive, type PresetDescriptor, type SampleLibrary, type SongPresetPreparation } from 'songwalker-js';

const projectAlias = 'ProjectSamples';
const stageBase = 'https://songwalker-archive.invalid/';
const text = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export type ImportedSample = { label: string; bytes: Uint8Array; rate: number };
export type SampleMapping = { low: number; high: number; root: number; cents: number; fixedPitch: boolean };
export type SampleZoneEdit = {
    original?: number;
    sample?: ImportedSample;
    analysis?: { analysis: PhraseAnalysis; frames: number };
    mapping: SampleMapping;
    velocity?: { low: number; high: number };
    loop?: { start: number; end: number };
    editLoop?: boolean;
};
type Asset = { path: string; reference: string; bytes: Uint8Array };
type ProjectIndex = {
    format: string; version: number; name: string;
    entries: { type: string; name: string; path: string; category: string; tags: string[] }[];
    integrity: Record<string, string>;
};
type Zone = {
    keyRange?: { low: number; high: number };
    velocityRange?: { low: number; high: number };
    loopPoints?: { start: number; end: number };
    loop?: { start: number; end: number };
    pitch: { rootNote: number; fineTuneCents: number; fixedPitch?: boolean };
    sampleRate: number;
    analysis?: PhrasePlayback['analysis'];
    audio: { type: string; path?: string; url?: string; codec?: string; sha256?: string };
};
type Graph = { type: 'sampler'; config: { zones: Zone[]; oneShot?: boolean; isDrumKit?: boolean; playbackMode?: "classic" | "phrase"; phrase?: PhrasePlayback } };
type Preset = { name: string; node?: Graph; graph?: Graph; kitVoices?: { id: string; note: number }[] };
type Kit = NonNullable<ReturnType<typeof findKit>>;
type UnusedRecording = { path: string; filename: string; notes: string[] };
export type SampleArchiveChange = { source: string; bytes: Uint8Array; reference: string; removedRecordings?: number };
const midiNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const noteName = (note: number) => midiNames[note % 12] + (Math.floor(note / 12) - 1);

export async function importSample(file: File, context: BaseAudioContext): Promise<ImportedSample> {
    if (!file.size || file.size > 16 * 1024 * 1024) throw Error('Choose an audio sample under 16 MiB.');
    const audio = await context.decodeAudioData(await file.arrayBuffer()).catch(() => {
        throw Error('This audio file could not be decoded. Try a WAV file.');
    });

    const label = file.name.replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f/]/g, ' ').trim().slice(0, 70) || 'Sample';
    return encodeSample(audio, label);
}

export function encodeSample(audio: AudioBuffer, label: string): ImportedSample {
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
        const layer = velocity[index];
        if (layer && (!Number.isInteger(layer.low) || !Number.isInteger(layer.high) ||
            layer.low < 0 || layer.high > 127 || layer.low > layer.high)) {
            return 'Enter a velocity range from 0 to 127 for zone ' + (index + 1) + '.';
        }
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

export function isEditableSampler(archive: OpenSongArchive | undefined, libraries: SampleLibrary[], reference?: string) {
    return embeddedSampler(archive, libraries, reference) !== undefined;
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
            asset: sources[index]!.path, loop: zone.loopPoints ?? zone.loop, rate: zone.sampleRate,
            sample: () => ({
                label: hit?.id ?? sampler.preset.name, rate: zone.sampleRate,
                bytes: archive.embeddedFile(sources[index]!.path),
            }),
        };
    });
}

export function phraseSettings(archive: OpenSongArchive | undefined, libraries: SampleLibrary[], reference: string) {
    const config = embeddedSampler(archive, libraries, reference)?.graph.config;
    return config?.playbackMode === 'phrase' ? config.phrase?.config : undefined;
}

export function embeddedAnalysisSample(archive: OpenSongArchive | undefined, libraries: SampleLibrary[], reference: string) {
    const target = embeddedSampler(archive, libraries, reference);
    if (!target || !archive || target.graph.config.zones.length !== 1) return;
    const zone = target.graph.config.zones[0];
    const wave = assetAt(archive, zone.audio.path ?? zone.audio.url, target.presetAsset.url);
    const link = target.graph.config.phrase?.analysis ?? zone.analysis;
    let analysis: PhraseAnalysis | undefined;
    if (link) {
        try {
            const file = assetAt(archive, link.path, target.presetAsset.url);
            if (file.sha256 !== link.sha256 || file.bytes.length > 512 * 1024) throw Error('Invalid analysis.');
            const stored = readJson<Parameters<typeof unpackPhraseAnalysis>[0]>(file);
            analysis = unpackPhraseAnalysis(stored, wave.sha256, stored.frames);
        } catch {
            // Keep the original recording available if its analysis is stale.
        }
    }
    return { wave, analysis, settings: target.graph.config.phrase?.config, root: zone.pitch.rootNote };
}

async function analysisAsset(dir: string, analysis: PhraseAnalysis, digest: string, frames: number) {
    const full = text.encode(JSON.stringify(packPhraseAnalysis(analysis, digest, frames, false)));
    const simplified = text.encode(JSON.stringify(packPhraseAnalysis(analysis, digest, frames, true)));
    const bytes = gzipSync(simplified).length < gzipSync(full).length ? simplified : full;
    const sha256 = await hash(bytes);
    const path = 'analysis-' + sha256 + '.json';
    return { link: { path, sha256 }, file: asset(dir + '/' + path, bytes), digest: sha256, filename: path };
}

export async function attachPhraseAnalysis(source: string, archive: OpenSongArchive, libraries: SampleLibrary[],
    reference: string, analysis: PhraseAnalysis, frames: number, config: PhraseSettings): Promise<SampleArchiveChange> {
    const target = embeddedSampler(archive, libraries, reference);
    if (!target || target.graph.config.zones.length !== 1) throw Error('Select a sampler that has one embedded waveform.');
    const zone = target.graph.config.zones[0];
    zone.sampleRate = 22050;
    const wave = assetAt(archive, zone.audio.path ?? zone.audio.url, target.presetAsset.url);
    const dir = target.presetAsset.path.split('/').slice(0, -1).join('/');
    const packed = await analysisAsset(dir, analysis, wave.sha256, frames);
    target.graph.config.playbackMode = 'phrase';
    target.graph.config.phrase = { version: 1, analysis: packed.link, contour: [], config };
    target.index.integrity[packed.filename] = packed.digest;
    return saveSampler(source, archive, target, [packed.file]);
}

export async function changePhraseSettings(source: string, archive: OpenSongArchive, libraries: SampleLibrary[],
    reference: string, config: PhraseSettings): Promise<SampleArchiveChange> {
    const target = embeddedSampler(archive, libraries, reference);
    if (!target?.graph.config.phrase || target.graph.config.playbackMode !== 'phrase') {
        throw Error('The Phrase sampler changed. Open it again.');
    }
    target.graph.config.phrase.config = config;
    return saveSampler(source, archive, target);
}

export async function changeSampleMappings(source: string, archive: OpenSongArchive, libraries: SampleLibrary[],
    reference: string, mappings: SampleMapping[]): Promise<SampleArchiveChange> {
    const target = embeddedSampler(archive, libraries, reference);
    if (!target || target.graph.config.zones.length !== mappings.length) throw Error('The sampler changed. Open it again.');
    return changeSampleZones(source, archive, libraries, reference, mappings.map((mapping, original) =>
        ({ original, mapping, velocity: target.graph.config.zones[original].velocityRange })));
}

type ZoneRecordingEdit = Pick<SampleZoneEdit, 'original' | 'sample'>;
type EmbeddedSampler = NonNullable<ReturnType<typeof embeddedSampler>>;

function unusedRecordings(source: string, archive: OpenSongArchive, libraries: SampleLibrary[],
    target: EmbeddedSampler, edits: readonly ZoneRecordingEdit[]): UnusedRecording[] {
    // Only prune WAVs owned by the project importer, as part of removing zones. Mixed
    // edits can introduce a recording again, so keep the bytes when they add or replace audio.
    const { library, indexAsset, presetAsset, preset, graph, index } = target;
    if (library.alias !== projectAlias || indexAsset.path !== 'project-samples/index.json' ||
        graph.config.playbackMode === 'phrase' || edits.some(edit => edit.sample) ||
        libraries.some(other => other !== library && new URL(other.index, stageBase).href === indexAsset.url)) return [];
    const remaining = new Set(edits.map(edit => edit.original));
    const candidates = new Map<string, UnusedRecording>();
    for (const [i, zone] of graph.config.zones.entries()) {
        if (remaining.has(i)) continue;
        const file = embeddedAsset(archive, zone.audio.path ?? zone.audio.url, presetAsset.url);
        const filename = file?.path.slice('project-samples/'.length);
        if (!file || !file.path.startsWith('project-samples/') || !filename ||
            !/^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:-[0-9]+)?|sample-[0-9a-f]{64})\.wav$/.test(filename) ||
            file.sha256 !== index.integrity[filename] ||
            new URL(file.reference!, stageBase).href !== new URL(filename, indexAsset.url).href) continue;
        const recording = candidates.get(file.path) ?? { path: file.path, filename, notes: [] };
        const { low, high } = mappingOf(zone);
        recording.notes.push(low === high ? noteName(low) : noteName(low) + '–' + noteName(high));
        candidates.set(file.path, recording);
    }
    if (!candidates.size) return [];

    // Inspect the other files as well as the resulting preset. Treat opaque or linked
    // documents as unknown rather than assuming they never use a project recording.
    try {
        const integrity = { ...index.integrity };
        for (const candidate of candidates.values()) delete integrity[candidate.filename];
        const nextGraph = { ...graph, config: {
            ...graph.config, zones: graph.config.zones.filter((_, i) => remaining.has(i)),
        } };
        const nextPreset = preset.node ? { ...preset, node: nextGraph } : { ...preset, graph: nextGraph };
        const documents = [source, JSON.stringify({ ...index, integrity }), JSON.stringify(nextPreset)];
        for (const file of archive.manifest.files) {
            if ([archive.manifest.entry, indexAsset.path, presetAsset.path].includes(file.path)) continue;
            if (/\.(?:wav|mp3|ogg|flac|aiff?|png|jpe?g|webp)$/i.test(file.path)) continue;
            if ('external' in file.storage) return [];
            const content = decoder.decode(archive.embeddedFile(file.path));
            if (/\.json$/i.test(file.path)) documents.push(JSON.stringify(JSON.parse(content)));
            else if (/\.sw$/i.test(file.path)) documents.push(content);
            else return [];
        }
        const references = documents.map(value => value
            .replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
            .replace(/\\(?:u([\da-f]{4})|x([\da-f]{2}))/gi, (_, u, x) => String.fromCharCode(parseInt(u ?? x, 16)))
            .toLowerCase());
        return [...candidates.values()].filter(candidate =>
            !references.some(document => document.includes(candidate.filename)));
    } catch {
        return [];
    }
}

export function unusedProjectRecordings(source: string, archive: OpenSongArchive, libraries: SampleLibrary[],
    reference: string, edits: readonly ZoneRecordingEdit[]): UnusedRecording[] {
    const target = embeddedSampler(archive, libraries, reference);
    return target ? unusedRecordings(source, archive, libraries, target, edits) : [];
}

export async function changeSampleZones(source: string, archive: OpenSongArchive, libraries: SampleLibrary[],
    reference: string, edits: SampleZoneEdit[], phraseSettings?: PhraseSettings,
    removeUnusedRecordings = false): Promise<SampleArchiveChange> {
    const target = embeddedSampler(archive, libraries, reference);
    if (!target) throw Error('The sampler changed. Open it again.');
    if (edits.length > 128) throw Error('A sampler can have up to 128 zones.');
    const problem = mappingError(edits.map(edit => edit.mapping), edits.map(edit => edit.velocity));
    if (problem) throw Error(problem);
    const unused = removeUnusedRecordings ? unusedRecordings(source, archive, libraries, target, edits) : [];

    const originals = target.graph.config.zones;
    for (const voice of target.preset.kitVoices ?? []) {
        const original = originals.findIndex(zone => {
            const map = mappingOf(zone);
            return map.low === voice.note && map.high === voice.note;
        });
        if (original < 0) continue;
        const next = edits.find(edit => edit.original === original)?.mapping;
        if (!next) throw Error('Remove the named hit from the kit before removing its zone.');
        if (next.low !== next.high) throw Error('Assign one note to each named drum hit.');
        voice.note = next.low;
    }
    if (phraseSettings && target.graph.config.phrase) target.graph.config.phrase.config = phraseSettings;
    const assets = new Map<string, Asset>();
    const seen = new Set<number>();
    const phrase = target.graph.config.playbackMode === 'phrase' ? target.graph.config.phrase : undefined;
    const zones: Zone[] = [];
    for (const edit of edits) {
        const original = edit.original === undefined ? undefined : originals[edit.original];
        if (edit.original !== undefined) {
            if (!original || seen.has(edit.original)) throw Error('The sampler zones changed. Open it again.');
            seen.add(edit.original);
        }
        if (!original && !edit.sample) throw Error('Choose a recording for the new zone.');
        const sample = edit.sample;
        let zone: Zone;
        if (sample) {
            const digest = await hash(sample.bytes);
            const name = 'sample-' + digest + '.wav';
            const url = new URL(name, target.presetAsset.url);
            const dir = new URL('.', target.indexAsset.url).href;
            if (!url.href.startsWith(dir)) throw Error('The recording must be inside its library.');
            const path = target.presetAsset.path.replace(/[^/]+$/, name);
            assets.set(path, { path, reference: url.href.startsWith(stageBase) ? './' + url.href.slice(stageBase.length) : url.href, bytes: sample.bytes });
            target.index.integrity[url.href.slice(dir.length)] = digest;
            zone = { ...original, sampleRate: sample.rate,
                pitch: { rootNote: edit.mapping.root, fineTuneCents: edit.mapping.cents },
                audio: { type: 'external', path: name, codec: 'wav', sha256: digest } };
            delete zone.analysis;
            delete zone.loop;
            delete zone.loopPoints;
            if (phrase) {
                if (!edit.analysis?.analysis.contour.length) throw Error('Analyze the replacement before saving Phrase playback.');
                const directory = target.presetAsset.path.replace(/\/[^/]+$/, '');
                const packed = await analysisAsset(directory, edit.analysis.analysis, digest, edit.analysis.frames);
                zone.analysis = packed.link;
                phrase.analysis = packed.link;
                phrase.contour = [];
                delete phrase.config.reviewBends;
                target.index.integrity[packed.filename] = packed.digest;
                assets.set(packed.file.path, packed.file);
            }
        } else {
            zone = { ...original! };
        }
        if (edit.editLoop) {
            delete zone.loop;
            delete zone.loopPoints;
            if (edit.loop) {
                const { start, end } = edit.loop;
                if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start ||
                    (sample && end > (sample.bytes.length - 44) / 2)) {
                    throw Error('Choose a valid loop start and end inside the recording.');
                }
                zone.loopPoints = edit.loop;
            }
        }
        if (edit.velocity) zone.velocityRange = edit.velocity;
        else delete zone.velocityRange;
        setMapping(zone, edit.mapping);
        zones.push(zone);
    }
    if (phrase && zones.length !== 1) throw Error('Phrase playback uses one analyzed recording.');
    target.graph.config.zones = zones;
    for (const recording of unused) delete target.index.integrity[recording.filename];
    return saveSampler(source, archive, target, [...assets.values()], new Set(unused.map(recording => recording.path)));
}

async function saveSampler(source: string, archive: OpenSongArchive,
    target: EmbeddedSampler, extra: Asset[] = [], removed = new Set<string>()): Promise<SampleArchiveChange> {
    const preset = { ...target.presetAsset, bytes: text.encode(JSON.stringify(target.preset)) };
    target.index.integrity[target.item.path] = await hash(preset.bytes);
    const index = { ...target.indexAsset, bytes: text.encode(JSON.stringify(target.index)) };
    const updatedSource = updatePin(source, target.library, await hash(index.bytes));
    return { source: updatedSource, bytes: writeArchive(updatedSource, archive, [index, preset, ...extra], removed),
        reference: target.reference, ...(removed.size && { removedRecordings: removed.size }) };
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

export function writeArchive(source: string, archive: OpenSongArchive | undefined, edited: Asset[], removed?: ReadonlySet<string>) {
    const entry = archive?.manifest.entry ?? 'song.sw';
    const builder = new SongArchiveBuilder(entry);
    try {
        const replaced = new Set(edited.map(file => file.path));
        builder.append(entry, text.encode(source));
        for (const file of archive?.manifest.files ?? []) {
            if (file.path === entry || replaced.has(file.path) || removed?.has(file.path)) continue;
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

export async function addSampleInstrument(source: string, archive: OpenSongArchive | undefined, libraries: SampleLibrary[], sample: ImportedSample,
    mapping: SampleMapping = {low: 0, high: 127, root: 60, cents: 0, fixedPitch: false}, phrase?: PhrasePlayback, analysis?: PhraseAnalysis, analysisFrames = (sample.bytes.length - 44) / 2): Promise<SampleArchiveChange> {
    const error = mappingError([mapping]);
    if (error) throw Error(error);
    return addProjectPreset(source, archive, libraries, sample.label, async (dir, id, name) => {
        const wave = asset(`${dir}/${id}.wav`, sample.bytes);
        const digest = await hash(wave.bytes);
        const packed = analysis && await analysisAsset(dir, analysis, digest, analysisFrames);
        const playback = phrase && packed ? { ...phrase, analysis: packed.link, contour: [] } : phrase;
        return {
            preset: {
                format:'songwalker-preset', version:1, name, category:'sampler', tags:[],
                node: { type:'sampler', config:{ oneShot: !phrase, ...(playback && { playbackMode: 'phrase' as const, phrase: playback }), zones:[{
                    ...(packed && { analysis: packed.link }),
                    keyRange: { low:mapping.low, high:mapping.high },
                    pitch: { rootNote:mapping.root, fineTuneCents:mapping.cents, ...(mapping.fixedPitch ? { fixedPitch:true } : {}) },
                    sampleRate:sample.rate, audio:{ type:'external', path:`${id}.wav`, codec:'wav', sha256:digest },
                }] } },
            },
            waves: [{ file:wave, digest, filename:`${id}.wav` }, ...(packed ? [packed] : [])],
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
    const waves = async (dir: string) => Promise.all([...files].map(async ([filename, { bytes }]) =>
        ({ filename, digest: await hash(bytes), file: asset(dir + '/' + filename, bytes) })));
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
    mapping: SampleMapping = { low: kit.note, high: kit.note, root: kit.note, cents: 0, fixedPitch: true },
    analysis?: { analysis: PhraseAnalysis; frames: number }): Promise<SampleArchiveChange> {
    const error = mappingError([...kit.graph.config.zones.map(mappingOf), mapping]);
    if (error) throw Error(error);
    const file = `sample-${crypto.randomUUID()}.wav`;
    const sampleUrl = new URL(file, kit.presetAsset.url);
    const dirUrl = new URL('.', kit.indexAsset.url).href;
    if (!sampleUrl.href.startsWith(dirUrl)) throw Error('The kit sample must be inside its library.');
    const base = kit.presetAsset.path.split('/').slice(0, -1).join('/');
    const wave = { ...asset(base ? `${base}/${file}` : file, sample.bytes), reference: sampleUrl.href.startsWith(stageBase) ? './' + sampleUrl.href.slice(stageBase.length) : sampleUrl.href };
    const waveHash = await hash(wave.bytes);
    const packed = analysis && await analysisAsset(kit.presetAsset.path.split('/').slice(0, -1).join('/'), analysis.analysis, waveHash, analysis.frames);
    const zone: Zone = {
        pitch: {rootNote: mapping.root, fineTuneCents: mapping.cents},
        sampleRate: sample.rate,
        ...(packed && { analysis: packed.link }), audio: { type: 'external', path: file, codec: 'wav', sha256: waveHash },
    };
    setMapping(zone, mapping);
    kit.graph.config.zones.push(zone);
    kit.index.integrity[sampleUrl.href.slice(dirUrl.length)] = waveHash;
    if (packed) kit.index.integrity[packed.filename] = packed.digest;
    return saveSampler(source, archive, kit, [wave, ...(packed ? [packed.file] : [])]);
}

export function sourcePins(source: string) {
    return [...source.matchAll(/\blibrary\s*\(\s*["'][^"'\r\n]+["']\s*,\s*["'][^"'\r\n]+["']\s*,\s*["']([\da-f]{64})["']/gi)]
        .map(match => match[1].toLowerCase()).join(':');
}
