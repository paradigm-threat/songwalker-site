import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'fflate';

const rate = 22050;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value));

export async function addVocalExamples(assets, sdk, publicDir) {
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

    const detectorDir = resolve(publicDir, '_note-engine');
    const detector = await import(/* @vite-ignore */ pathToFileURL(resolve(detectorDir, 'songwalker_note_engine.js')).href);
    await detector.default({ module_or_path: readFileSync(resolve(detectorDir, 'songwalker_note_engine_bg.wasm')) });
    // Analyze the exact PCM that is stored in the archive.
    const pcm = Float32Array.from(samples, (_, i) => wave.readInt16LE(44 + 2 * i) / 32768);
    const analysis = JSON.parse(detector.detect_instrument(pcm));
    if (analysis.confidence < sdk.NOTE_CONFIDENCE_THRESHOLD || analysis.notes.length < 3) {
        throw Error(`Silver Moon needs reliable note analysis (confidence ${analysis.confidence}%).`);
    }
    const waveHash = digest(wave);
    const full = json(sdk.packPhraseAnalysis(analysis, waveHash, pcm.length, false));
    const simplified = json(sdk.packPhraseAnalysis(analysis, waveHash, pcm.length, true));
    const analyzed = gzipSync(simplified).length < gzipSync(full).length ? simplified : full;
    const analysisHash = digest(analyzed);
    const makePreset = (name, tuning) => json({
        format: 'songwalker-preset', version: 1, category: 'sampler', tags: ['voice', 'phrase'], name,
        node: { type: 'sampler', config: {
            oneShot: !tuning,
            ...(tuning && { playbackMode: 'phrase', phrase: {
                version: 1, contour: [], analysis: { path: 'analysis.json', sha256: analysisHash },
                config: { polyphony: 1, slideMs: 25, restartOnNote: false, loopSource: false,
                    autoTune: 'halfStep', tuning: 440, unvoicedGain: 1, speed: 1, attackMs: 4,
                    releaseMs: 12, velocityResponse: 0, overlapSlide: true, followSourceClock: true, ...tuning },
            } }),
            zones: [{ pitch: { rootNote: 53, fineTuneCents: 0, fixedPitch: !tuning }, sampleRate: rate,
                audio: { type: 'external', path: 'take.wav', sha256: waveHash, codec: 'wav' } }],
        } },
    });

    const presets = [
        ['Dry Vocal', 'dry.json', makePreset('Dry Vocal')],
        ['Natural Vocal', 'natural.json', makePreset('Natural Vocal', { retuneMs: 65, correction: 0.85, expression: 0.75 })],
        ['Hard Tune Vocal', 'hard.json', makePreset('Hard Tune Vocal', { retuneMs: 3, correction: 1, expression: 0, slideMs: 0 })],
    ];
    const dir = 'songwalker-vocal/v1';
    const files = [['take.wav', wave], ['analysis.json', analyzed], ...presets.map(([, name, data]) => [name, data])];
    const index = json({ format: 'songwalker-index', version: 1, name: 'Silver Moon Vocal',
        entries: presets.map(([name, path]) => ({ type: 'preset', name, path, category: 'sampler', tags: ['voice'] })),
        integrity: Object.fromEntries(files.map(([name, data]) => [name, digest(data)])),
    });
    for (const [name, data] of [...files, ['index.json', index]]) {
        assets.set(`${dir}/${name}`, [name.endsWith('.wav') ? 'audio/wav' : 'application/json', data]);
    }
    const demo = readFileSync(new URL('../src/examples/silver-moon-vocal.sw', import.meta.url), 'utf8')
        .replace('@VOCAL_INDEX_SHA256@', digest(index))
        .replace('@TAKE_SECONDS@', String(pcm.length / rate));
    assets.set('songs/silver-moon-vocal.sw', ['text/plain; charset=utf-8', Buffer.from(demo)]);
}
