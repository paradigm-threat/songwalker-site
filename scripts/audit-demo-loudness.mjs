// Audit the actual packaged demos using their pinned samples and independent FFmpeg readings.
// Run with Node 24+, FFmpeg, and SONGWALKER_JS_DIST pointing at the matching SDK.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { homepageExamples, homepageExamplesPlugin } from './homepage-choir.mjs';
import { addModernEssentials, modernExamples } from './modern-essentials.mjs';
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
const requireComplete = process.argv.includes('--require-complete');
const wavDirectory = process.env.SONGWALKER_DEMO_WAV_DIRECTORY;
const sleepDemos = new Set(['432hz-meditation', 'ambient-drift', 'sleep-choir', 'tidal-sleep']);
const rates = [44_100, 48_000];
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
if (requireComplete && slugs.length !== allSources.length + modernExamples.length) {
    throw Error('The release audit requires the entire demo catalog and the Modern Essentials bank.');
}
if (wavDirectory) await mkdir(wavDirectory, { recursive: true });
await homepageExamplesPlugin(examples, sdkDirectory, false, slugs);

const ffmpeg = process.env.FFMPEG ?? 'ffmpeg';
const maxBuffer = 128 * 1024 * 1024;
function preparationAt(rate) {
    const loader = new sdk.PresetLoader('https://songwalker.test');
    loader.setAudioContext({
        async decodeAudioData(input) {
            const bytes = Buffer.from(input);
            const ffprobe = process.env.FFPROBE ?? 'ffprobe';
            const probe = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'a:0',
                '-show_entries', 'stream=channels', '-of', 'json', 'pipe:0'], { input: bytes });
            const channels = Math.min(2, JSON.parse(probe).streams[0].channels);
            const args = ['-v', 'error', '-i', 'pipe:0', '-ac', String(channels),
                '-ar', String(rate), '-f', 'f32le', 'pipe:1'];
            const pcm = execFileSync(ffmpeg, args, { input: bytes, maxBuffer });
            const data = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
            const length = data.length / channels;
            const planar = Array.from({ length: channels }, (_, channel) =>
                Float32Array.from({ length }, (_, frame) => data[frame * channels + channel]));
            return { sampleRate: rate, length, numberOfChannels: channels, getChannelData: index => planar[index] };
        },
    });
    return new sdk.SongPresetPreparation(loader);
}

const preparations = new Map(rates.map(rate => [rate, preparationAt(rate)]));

function measureRaw(stream, rate) {
    const meter = new MasteringMeter(rate);
    try {
        while (stream.position < stream.frames) meter.push(stream.next_stereo(4096));
        return { ...meter.finish(), reduction: stream.peak_reduction_db() };
    } finally {
        stream.free();
    }
}

function independent(wav) {
    const run = spawnSync(ffmpeg, ['-hide_banner', '-i', 'pipe:0', '-af', 'ebur128=peak=true',
        '-f', 'null', '-'], { input: wav, maxBuffer, stdio: ['pipe', 'ignore', 'pipe'] });
    if (run.status !== 0) throw Error(run.error?.message ?? run.stderr.toString());
    const summary = run.stderr.toString().split('Summary:').at(-1);
    const lufs = Number(summary.match(/I:\s+(-?[\d.]+) LUFS/)?.[1]);
    const dbtp = Number(summary.match(/Peak:\s+(-?[\d.]+) dBFS/)?.[1]);
    if (!Number.isFinite(lufs) || !Number.isFinite(dbtp)) throw Error('Cannot read FFmpeg loudness summary: ' + summary);
    return { lufs, dbtp };
}

const excessivePeaks = [];
for (const slug of slugs.sort()) {
    const archive = sdk.openSongArchive(examples.assets.get('songs/' + slug + '.swa')[1]);
    const source = archive.playbackSource();
    const doc = new sdk.SongDocument(source);
    try {
        const independentMeasurements = {};
        const unmastered = {};
        let measured;
        for (const rate of rates) {
            const prepare = preparations.get(rate);
            const { json } = await prepare.preparePackage(doc.package_bytes(), { ...archive.assetOptions(), fallback: 'error' });
            const wav = sdk.render_song_wav_with_presets(source, rate, json);
            const reading = independent(wav);
            independentMeasurements[rate] = reading;
            if (reading.dbtp >= ceilingDbtp) excessivePeaks.push(slug + ' at ' + rate + ' Hz (' + reading.dbtp + ' dBTP)');
            if (wavDirectory) await writeFile(resolve(wavDirectory, slug + '-' + rate + '.wav'), wav);
            if (rate === masteringRate) measured = measureRaw(doc.stream(rate, json), rate);
            if (proposed) unmastered[rate] = measureRaw(doc.mastering_stream(rate, json, 0), rate);
        }
        const targetLufs = sleepDemos.has(slug) ? -20 : -16;
        const gain = proposed ? Math.min(...rates.map(rate => {
            const dry = unmastered[rate];
            return Math.min(normalizationGain(dry), Math.floor((targetLufs - dry.lufs) * 100) / 100);
        })) : undefined;
        console.log(JSON.stringify({ slug, targetLufs, measured, independent: independentMeasurements,
            ...(proposed ? { unmastered, gain } : {}) }));
    } finally {
        doc.free();
        archive.free();
    }
}
if (requireComplete && excessivePeaks.length) {
    console.error('Peak ceiling reached or exceeded by ' + excessivePeaks.join(', '));
    process.exitCode = 1;
}
for (const reason of excluded) console.warn(reason);
if (!slugs.some(slug => slug.startsWith('modern-'))) console.warn('Modern Essentials templates require the factory sample catalog.');
