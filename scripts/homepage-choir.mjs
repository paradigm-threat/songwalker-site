// Build an original single-note sample and its pinned catalog from source.
// A 220 Hz root at 22 kHz has exactly 100 frames per period, so the loop is phase-aligned.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value));

const rate = 22_000;

function pcmWave(frames, sampleAt) {
    const wav = Buffer.alloc(44 + frames * 2);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(frames * 2, 40);
    for (let i = 0; i < frames; i++) {
        const sample = Math.max(-1, Math.min(1, sampleAt(i)));
        wav.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
    }
    return wav;
}

function choirWave() {
    const frames = 105_600;
    const partials = [0.35, 0.27, 0.15, 0.034, 0.025, 0.10, 0.045, 0.015];
    return pcmWave(frames, i => {
        const phase = Math.PI * 2 * (i % 100) / 100;
        let sample = 0;
        for (const [harmonic, amplitude] of partials.entries()) {
            sample += Math.sin(phase * (harmonic + 1)) * amplitude;
        }
        return sample * Math.min(1, (frames - i) / 2200) * 0.3;
    });
}

export function homepageChoir() {
    const wav = choirWave();
    const preset = json({
        format: 'songwalker-preset', version: 1, name: 'Soft Choir', category: 'composite', tags: ['sleep', 'choir'],
        metadata: { license: 'MIT', source: 'Songwalker homepage choir sample generator' },
        fallback: { waveform: 'triangle', gain: 0.09, attack: 1.2, release: 2 },
        node: {
            type: 'composite', mode: 'layer', mixLevels: [0.86, 0.25],
            children: [
                { type: 'sampler', config: {
                    defaultEnvelope: { attack: 2, decay: 1.1, sustain: 0.77, release: 2.5 },
                    zones: [{
                        pitch: { rootNote: 57, fineTuneCents: 0 },
                        sampleRate: 22_000,
                        loop: { start: 4400, end: 26400 },
                        audio: { type: 'external', path: 'a3.wav', codec: 'wav', sha256: digest(wav) },
                    }],
                }},
                { type: 'oscillator', config: {
                    waveform: 'triangle', mixer: 0.16, detune: -3,
                    envelope: { attack: 2.5, decay: 0.8, sustain: 0.73, release: 2.3 },
                }},
            ],
        },
    });
    const index = json({
        format: 'songwalker-index', version: 1, name: 'Evening choir',
        entries: [{ type: 'preset', name: 'Soft Choir', path: 'choir.json', category: 'composite', tags: [] }],
        integrity: { 'choir.json': digest(preset), 'a3.wav': digest(wav) },
    });
    const loadExample = name => readFileSync(new URL(`../src/examples/${name}.sw`, import.meta.url), 'utf8')
        .replace('@CHOIR_INDEX_SHA256@', digest(index));
    const source = loadExample('sleep-choir');
    const assets = new Map([
        ['songwalker-samples/index.json', ['application/json', index]],
        ['songwalker-samples/choir.json', ['application/json', preset]],
        ['songwalker-samples/a3.wav', ['audio/wav', wav]],
        ['songs/composite-demo.sw', ['text/plain; charset=utf-8', Buffer.from(loadExample('composite-demo'))]],
        ['songs/sleep-choir.sw', ['text/plain; charset=utf-8', Buffer.from(source)]],
    ]);
    return { source, assets };
}

function workshopDrums({ directory = 'songwalker-drums', includeRide = false } = {}) {
    const assets = new Map();
    const integrity = {};
    const name = includeRide ? 'Rhythm Kit' : 'Workshop Kit';
    const zone = (name, midi, seconds, voice) => {
        let noiseState = 100 + midi;
        let previousNoise = 0;
        const frames = Math.round(rate * seconds);
        const wave = pcmWave(frames, frame => {
            noiseState = (Math.imul(1664525, noiseState) + 1013904223) >>> 0;
            const noise = noiseState / 0x80000000 - 1;
            const high = (noise - previousNoise) * 0.5;
            previousNoise = noise;
            return voice(frame / rate, noise, high) * Math.min(1, frame / 25, (frames - frame) / 140);
        });
        const path = `${name}.wav`;
        integrity[path] = digest(wave);
        assets.set(`${directory}/${path}`, ['audio/wav', wave]);
        return {
            keyRange: { low: midi, high: midi },
            pitch: { rootNote: midi, fineTuneCents: 0 },
            sampleRate: rate,
            audio: { type: 'external', path, codec: 'wav', sha256: integrity[path] },
        };
    };
    const zones = [
        zone('kick', 36, 0.3, (t, noise) => 0.42 * Math.exp(-t * 15) *
            Math.sin(2 * Math.PI * (43 * t + 2 * (1 - Math.exp(-31 * t))))
            + 0.05 * noise * Math.exp(-t * 130)),
        zone('snare', 38, 0.18, (t, noise) => 0.24 * noise * Math.exp(-t * 22)
            + 0.08 * Math.sin(2 * Math.PI * 173 * t) * Math.exp(-t * 38)),
        zone('hat', 42, 0.075, (t, _, high) => high * Math.exp(-t * 64) * 0.16),
    ];
    const kitVoices = [
        { id: 'kick', note: 36, label: 'Kick', alias: 'kick' },
        { id: 'snare', note: 38, label: 'Snare', alias: 'snare' },
        { id: 'hat.closed', note: 42, label: 'Closed hi-hat', alias: 'hat' },
    ];
    if (includeRide) {
        zones.push(zone('ride', 51, 0.62, (t, _, high) =>
            0.095 * high * Math.exp(-t * 9)
            + 0.024 * Math.sin(2 * Math.PI * 3173 * t) * Math.exp(-t * 5)
            + 0.018 * Math.sin(2 * Math.PI * 4867 * t) * Math.exp(-t * 18)));
        kitVoices.push({ id: 'ride', note: 51, label: 'Ride cymbal', alias: 'ride' });
    }
    const preset = json({
        format: 'songwalker-preset', version: 1, name, category: 'sampler', tags: ['drums'],
        metadata: { license: 'MIT', source: 'Songwalker original procedural drum kit' },
        kitVoices,
        node: { type: 'sampler', config: { oneShot: true, zones } },
    });
    integrity['kit.json'] = digest(preset);
    const index = json({
        format: 'songwalker-index', version: 1, name: includeRide ? 'Rhythm drums' : 'Workshop drums',
        entries: [{ type: 'preset', name, path: 'kit.json', category: 'sampler', tags: ['drums'] }],
        integrity,
    });
    assets.set(`${directory}/index.json`, ['application/json', index]);
    assets.set(`${directory}/kit.json`, ['application/json', preset]);
    return { assets, digest: digest(index) };
}

export function homepageExamples() {
    const choir = homepageChoir();
    const drums = workshopDrums();
    const rhythm = workshopDrums({ directory: 'songwalker-rhythm/v1', includeRide: true });
    const source = readFileSync(new URL('../src/examples/first-groove.sw', import.meta.url), 'utf8')
        .replace('@DRUM_INDEX_SHA256@', drums.digest);
    const assets = new Map([
        ...choir.assets, ...drums.assets, ...rhythm.assets,
        ['songs/first-groove.sw', ['text/plain; charset=utf-8', Buffer.from(source)]],
    ]);
    return { source, assets };
}

export async function homepageExamplesPlugin({ assets }, sdkDirectory, buildPackage, extraArchives = []) {
    const compiled = new Map();
    {
        const sdk = await import(/* @vite-ignore */ pathToFileURL(resolve(sdkDirectory, 'index.js')).href);
        sdk.initSync({ module: readFileSync(resolve(sdkDirectory, 'wasm/songwalker_core_bg.wasm')) });
        const archives = [['first-groove', 'songwalker-drums/'], ['sleep-choir', 'songwalker-samples/'], ...extraArchives];
        for (const [name] of buildPackage ? archives : []) {
            const document = new sdk.SongDocument(assets.get(`songs/${name}.sw`)[1].toString('utf8'));
            try { compiled.set(`songs/${name}.score.json`, document.package_bytes()); }
            finally { document.free(); }
        }
        for (const [name, directory] of archives) {
            const builder = new sdk.SongArchiveBuilder(`${name}.sw`);
            try {
                builder.append(`${name}.sw`, assets.get(`songs/${name}.sw`)[1]);
                for (const [path, [, data]] of assets) {
                    if (path.startsWith(directory)) builder.append(path, data, `./${path}`);
                }
                const archive = builder.finish();
                assets.set(`songs/${name}.swa`, ['application/octet-stream', archive]);
            } finally {
                builder.free();
            }
        }
    }
    return {
        name: 'songwalker-homepage-examples',
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                const path = new URL(request.url, 'http://localhost').pathname.slice(1);
                const asset = assets.get(path);
                if (!asset) return next();
                const [type, bytes] = asset;
                response.setHeader('Content-Type', type);
                response.end(bytes);
            });
        },
        generateBundle() {
            for (const [fileName, source] of compiled) this.emitFile({ type: 'asset', fileName, source });
            for (const [fileName, [, source]] of assets) this.emitFile({ type: 'asset', fileName, source });
        },
    };
}
