// Audit the actual packaged demos using their pinned samples and independent FFmpeg readings.
// Run with Node 24+, FFmpeg, and SONGWALKER_JS_DIST pointing at the matching SDK.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { homepageExamples, homepageExamplesPlugin } from './homepage-choir.mjs';
import { addModernEssentials } from './modern-essentials.mjs';
import { addReleaseSampleCatalog } from './release-sample-catalog.mjs';
import { MasteringMeter, ceilingDbtp, masteringRate, normalizationGain } from '../src/mastering.ts';

const sdkDirectory = resolve(process.env.SONGWALKER_JS_DIST ?? 'node_modules/songwalker-js/dist');
const catalogDirectory = process.env.SONGWALKER_EXAMPLE_CATALOG;
const sdk = await import(pathToFileURL(resolve(sdkDirectory, 'index.js')));
const examples = homepageExamples();
const sourceDirectory = new URL('../src/examples/', import.meta.url);
const slugs = [];
const excluded = [];
const proposed = process.argv.includes('--plan');
const allSources = (await readdir(sourceDirectory)).filter(name => name.endsWith('.sw'));

await addModernEssentials(examples.assets, process.env.SONGWALKER_MODERN_CATALOG ?? catalogDirectory);
if (catalogDirectory) {
    await addReleaseSampleCatalog(examples, catalogDirectory, sourceDirectory.pathname, sdkDirectory);
}
for (const name of allSources) {
    const key = 'songs/' + name;
    if (!examples.assets.has(key)) {
        const source = await readFile(new URL(name, sourceDirectory));
        if (source.includes('loadPreset(') && name !== 'rock-beat.sw') {
            excluded.push(name + ' requires the release sample catalog');
            continue;
        }
        examples.assets.set(key, ['text/plain', source]);
    }
}
for (const key of examples.assets.keys()) {
    if (key.startsWith('songs/') && key.endsWith('.sw')) slugs.push(key.slice(6, -3));
}
await homepageExamplesPlugin(examples, sdkDirectory, false, slugs);

const ffmpeg = process.env.FFMPEG ?? 'ffmpeg';
const maxBuffer = 128 * 1024 * 1024;
const loader = new sdk.PresetLoader('https://songwalker.test');
loader.setAudioContext({
    async decodeAudioData(input) {
        const bytes = Buffer.from(input);
        const ffprobe = process.env.FFPROBE ?? 'ffprobe';
        const probe = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'a:0',
            '-show_entries', 'stream=channels', '-of', 'json', 'pipe:0'], { input: bytes });
        const channels = Math.min(2, JSON.parse(probe).streams[0].channels);
        const args = ['-v', 'error', '-i', 'pipe:0', '-ac', String(channels),
            '-ar', String(masteringRate), '-f', 'f32le', 'pipe:1'];
        const pcm = execFileSync(ffmpeg, args, { input: bytes, maxBuffer });
        const data = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
        const length = data.length / channels;
        const planar = Array.from({ length: channels }, (_, channel) =>
            Float32Array.from({ length }, (_, frame) => data[frame * channels + channel]));
        return { sampleRate: masteringRate, length, numberOfChannels: channels, getChannelData: index => planar[index] };
    },
});
const prepare = new sdk.SongPresetPreparation(loader);

function measureRaw(stream) {
    const meter = new MasteringMeter();
    try {
        while (stream.position < stream.frames) meter.push(stream.next_stereo(4096));
        return { ...meter.finish(), reduction: stream.peak_reduction_db() };
    } finally {
        stream.free();
    }
}

function independent(source, presets, rate) {
    const wav = sdk.render_song_wav_with_presets(source, rate, presets);
    const run = spawnSync(ffmpeg, ['-hide_banner', '-i', 'pipe:0', '-af', 'ebur128=peak=true',
        '-f', 'null', '-'], { input: wav, maxBuffer, stdio: ['pipe', 'ignore', 'pipe'] });
    if (run.status !== 0) throw Error(run.error?.message ?? run.stderr.toString());
    const summary = run.stderr.toString().split('Summary:').at(-1);
    const lufs = Number(summary.match(/I:\s+(-?[\d.]+) LUFS/)?.[1]);
    const dbtp = Number(summary.match(/Peak:\s+(-?[\d.]+) dBFS/)?.[1]);
    if (!Number.isFinite(lufs) || !Number.isFinite(dbtp)) throw Error('Cannot read FFmpeg loudness summary: ' + summary);
    return { lufs, dbtp };
}

for (const slug of slugs.sort()) {
    const archive = sdk.openSongArchive(examples.assets.get('songs/' + slug + '.swa')[1]);
    const source = archive.playbackSource();
    const doc = new sdk.SongDocument(source);
    try {
        const { json } = await prepare.preparePackage(doc.package_bytes(), { ...archive.assetOptions(), fallback: 'error' });
        const dry = measureRaw(doc.mastering_stream(masteringRate, json, 0));
        const measured = measureRaw(doc.stream(masteringRate, json));
        const gain = normalizationGain(dry);
        const candidate = measureRaw(doc.mastering_stream(masteringRate, json, gain, ceilingDbtp));
        const independentMeasurements = Object.fromEntries([44_100, 48_000].map(rate => [rate, independent(source, json, rate)]));
        console.log(JSON.stringify({ slug, measured, independent: independentMeasurements,
            ...(proposed ? { dry, gain, candidate } : {}) }));
    } finally {
        doc.free();
        archive.free();
    }
}
for (const reason of excluded) console.warn(reason);
if (!slugs.some(slug => slug.startsWith('modern-'))) console.warn('Modern Essentials templates require the factory sample catalog.');
