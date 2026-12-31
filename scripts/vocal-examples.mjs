import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'fflate';

const rate = 22050;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value));

function renderSilverMoon(sdk) {
    const source = readFileSync(new URL('../src/examples/silver-moon-take.sw', import.meta.url), 'utf8');
    const samples = sdk.render_song_samples(source, rate);
    const wave = Buffer.alloc(44 + 2 * samples.length);
    for (const [at, text] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) wave.write(text, at);
    for (const [at, n] of [[4, wave.length - 8], [16, 16], [24, rate], [28, rate * 2], [40, samples.length * 2]]) {
        wave.writeUInt32LE(n, at);
    }
    for (const [at, n] of [[20, 1], [22, 1], [32, 2], [34, 16]]) wave.writeUInt16LE(n, at);
    for (let index = 0; index < samples.length; index++) {
        wave.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[index])) * 32767), 44 + index * 2);
    }

    return wave;
}

function analyzeVocal(sdk, detector, wave, title, minimumNotes = 1) {
    // Analyze the exact PCM that is shipped, including vowel and consonant timing.
    if (wave.toString('ascii', 36, 40) !== 'data' || wave.readUInt32LE(24) !== rate || wave.readUInt16LE(22) !== 1) {
        throw Error(`${title} needs canonical mono 22.05 kHz PCM.`);
    }
    const pcm = Float32Array.from({ length: (wave.length - 44) / 2 }, (_, i) => wave.readInt16LE(44 + 2 * i) / 32768);
    const analysis = JSON.parse(detector.detect_instrument(pcm));
    if (analysis.confidence < sdk.NOTE_CONFIDENCE_THRESHOLD || analysis.notes.length < minimumNotes) {
        throw Error(`${title} needs reliable note analysis (confidence ${analysis.confidence}%).`);
    }
    const waveHash = digest(wave);
    const full = json(sdk.packPhraseAnalysis(analysis, waveHash, pcm.length, false));
    const simplified = json(sdk.packPhraseAnalysis(analysis, waveHash, pcm.length, true));
    const analyzed = gzipSync(simplified).length < gzipSync(full).length ? simplified : full;
    const analysisHash = digest(analyzed);
    return { waveHash, analyzed, analysisHash, frames: pcm.length };
}

function vocalPreset(name, sample, tuning) {
    const { rootNote, sourceMetadata, waveHash, analysisHash, wavePath, analysisPath } = sample;
    return json({
        format: 'songwalker-preset', version: 1, category: 'sampler', tags: ['voice', 'phrase'], name,
        ...(sourceMetadata && { metadata: sourceMetadata }),
        node: { type: 'sampler', config: {
            oneShot: !tuning,
            ...(tuning && { playbackMode: 'phrase', phrase: {
                version: 1, contour: [], analysis: { path: analysisPath, sha256: analysisHash },
                config: { polyphony: 1, slideMs: 25, restartOnNote: false, loopSource: false,
                    autoTune: 'halfStep', tuning: 440, unvoicedGain: 1, speed: 1, attackMs: 4,
                    releaseMs: 12, velocityResponse: 0, overlapSlide: true, followSourceClock: true, ...tuning },
            } }),
            zones: [{ pitch: { rootNote, fineTuneCents: 0, fixedPitch: !tuning }, sampleRate: rate,
                audio: { type: 'external', path: wavePath, sha256: waveHash, codec: 'wav' } }],
        } },
    });
}

function addComparison(assets, sdk, detector, { wave, dir, slug, title, rootNote, sourceMetadata, minimumNotes = 3, naturalSettings, ensemble = [] }) {
    const model = analyzeVocal(sdk, detector, wave, title, minimumNotes);
    const lead = { ...model, rootNote, sourceMetadata, wavePath: 'take.wav', analysisPath: 'analysis.json' };
    const makePreset = (name, tuning) => vocalPreset(name, lead, tuning);

    const presets = [
        ['Dry Vocal', 'dry.json', makePreset('Dry Vocal')],
        ['Natural Vocal', 'natural.json', makePreset('Natural Vocal', { retuneMs: 65, correction: 0.85, expression: 0.75, ...naturalSettings })],
        ['Hard Tune Vocal', 'hard.json', makePreset('Hard Tune Vocal', { retuneMs: 3, correction: 1, expression: 0, slideMs: 0 })],
    ];
    const files = [['take.wav', wave], ['analysis.json', model.analyzed]];
    for (const { name, stem, rootNote, sourceId } of ensemble) {
        const sampleWave = readFileSync(new URL(`../src/examples/audio/maurolupo-${stem}-excerpt.wav`, import.meta.url));
        const analyzed = analyzeVocal(sdk, detector, sampleWave, name);
        const sample = { ...analyzed, rootNote, wavePath: `${stem}.wav`, analysisPath: `${stem}-analysis.json`,
            sourceMetadata: { source: `${name} by maurolupo · Freesound ${sourceId}`, license: 'CC0-1.0',
                licenseUrl: `https://freesound.org/people/maurolupo/sounds/${sourceId}/` } };
        files.push([sample.wavePath, sampleWave], [sample.analysisPath, analyzed.analyzed]);
        presets.push([name, `${stem}.json`, vocalPreset(name, sample,
            { retuneMs: 75, correction: 0.97, expression: 0.65, slideMs: 70, releaseMs: 65 })]);
    }
    files.push(...presets.map(([, name, data]) => [name, data]));
    const index = json({ format: 'songwalker-index', version: 1, name: title,
        entries: presets.map(([name, path]) => ({ type: 'preset', name, path, category: 'sampler', tags: ['voice'] })),
        integrity: Object.fromEntries(files.map(([name, data]) => [name, digest(data)])),
    });
    for (const [name, data] of [...files, ['index.json', index]]) {
        assets.set(`${dir}/${name}`, [name.endsWith('.wav') ? 'audio/wav' : 'application/json', data]);
    }
    const demo = readFileSync(new URL(`../src/examples/${slug}.sw`, import.meta.url), 'utf8')
        .replace('@VOCAL_INDEX_SHA256@', digest(index))
        .replace('@DRUM_INDEX_SHA256@', digest(assets.get('songwalker-drums/index.json')[1]))
        .replace('@TAKE_SECONDS@', String(model.frames / rate))
        .replace('@TAIL_SECONDS@', String(model.frames / rate - 1.25));
    assets.set(`songs/${slug}.sw`, ['text/plain; charset=utf-8', Buffer.from(demo)]);
}

export async function addVocalExamples(assets, sdk, publicDir) {
    const detectorDir = resolve(publicDir, '_note-engine');
    const detector = await import(/* @vite-ignore */ pathToFileURL(resolve(detectorDir, 'songwalker_note_engine.js')).href);
    await detector.default({ module_or_path: readFileSync(resolve(detectorDir, 'songwalker_note_engine_bg.wasm')) });
    addComparison(assets, sdk, detector, {
        wave: renderSilverMoon(sdk), dir: 'songwalker-vocal/v1',
        slug: 'silver-moon-vocal', title: 'Silver Moon Vocal', rootNote: 53,
    });
    addComparison(assets, sdk, detector, {
        wave: readFileSync(new URL('../src/examples/audio/producer-space-feel-the-rhythm.wav', import.meta.url)),
        dir: 'songwalker-human-vocal/v1', slug: 'feel-the-rhythm-vocal', title: 'Feel the Rhythm', rootNote: 60,
        sourceMetadata: {
            source: 'Producer Space · Soulful House Vocals · Can You Feel The Rhythm',
            license: 'CC0-1.0',
            licenseUrl: 'https://producerspace.com/license',
        },
    });
    addComparison(assets, sdk, detector, {
        wave: readFileSync(new URL('../src/examples/audio/maurolupo-aaahh-excerpt.wav', import.meta.url)),
        dir: 'songwalker-slow-vocal/v1', slug: 'slow-vocal-melodies', title: 'One Voice, Two New Melodies',
        rootNote: 80, minimumNotes: 1, naturalSettings: { correction: 0.96 },
        ensemble: [{ name: 'Uuuhh Harmony', stem: 'uuuhh', rootNote: 66, sourceId: 211629 },
            { name: 'Looo Answer', stem: 'looo', rootNote: 69, sourceId: 213258 }],
        sourceMetadata: {
            source: 'Aaahh by maurolupo · Freesound 211628',
            license: 'CC0-1.0',
            licenseUrl: 'https://freesound.org/people/maurolupo/sounds/211628/',
        },
    });
}
