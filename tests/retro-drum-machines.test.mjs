import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { bundledExamples } from '../scripts/example-list.mjs';
import { homepageExamples, homepageExamplesPlugin } from '../scripts/homepage-choir.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const { assets } = homepageExamples();
const get = path => {
    const asset = assets.get(path);
    assert.ok(asset, 'Missing asset ' + path);
    return asset[1];
};
const json = path => JSON.parse(get(path));

test('each retro kit exposes twelve distinct, pinned, unclipped PCM voices', () => {
    for (const root of ['songwalker-808/v1', 'songwalker-909/v1']) {
        const index = json(root + '/index.json');
        const preset = json(root + '/kit.json');
        assert.equal(digest(get(root + '/kit.json')), index.integrity['kit.json']);
        assert.equal(preset.kitVoices.length, 12);
        assert.equal(new Set(preset.kitVoices.map(voice => voice.note)).size, 12);
        assert.equal(preset.node.config.oneShot, true);
        assert.equal(preset.metadata.license, 'CC0-1.0');
        const hits = new Set();
        for (const [i, voice] of preset.kitVoices.entries()) {
            const zone = preset.node.config.zones[i];
            assert.deepEqual(zone.keyRange, { low: voice.note, high: voice.note });
            const wav = get(root + '/' + zone.audio.path);
            assert.equal(zone.audio.sha256, index.integrity[zone.audio.path]);
            assert.equal(digest(wav), zone.audio.sha256);
            assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
            assert.equal(wav.readUInt16LE(22), 1);
            assert.equal(wav.readUInt32LE(24), 44_100);
            assert.equal(wav.readUInt16LE(34), 16);
            assert.equal(wav.readUInt32LE(40), wav.length - 44);
            assert.equal(wav.readInt16LE(44), 0);
            let peak = 0;
            let sum = 0;
            for (let j = 44; j < wav.length; j += 2) {
                const sample = wav.readInt16LE(j);
                peak = Math.max(peak, Math.abs(sample));
                sum += sample;
            }
            assert.ok(peak > 1000 && peak < 29_000, voice.label + ' peak ' + peak);
            assert.ok(Math.abs(sum / ((wav.length - 44) / 2)) < 150, voice.label + ' DC offset');
            hits.add(digest(wav));
        }
        assert.equal(hits.size, 12);
    }
    assert.notEqual(digest(get('songwalker-808/v1/kick.wav')), digest(get('songwalker-909/v1/kick.wav')));
    assert.ok(get('songwalker-808/v1/kick.wav').length > get('songwalker-909/v1/kick.wav').length * 2);
});

test('retro demos are catalogued and use pinned, local libraries', () => {
    for (const [slug, libraries] of [
        ['neon-transit', ['songwalker-808/v1']],
        ['neon-transit-live', ['songwalker-live-808/v1']],
        ['warehouse-relay', ['songwalker-909/v1']],
        ['kick-circuit-comparison', ['songwalker-808/v1', 'songwalker-audition/v1']],
    ]) {
        assert.ok(bundledExamples.some(([name]) => name === slug));
        const source = get('songs/' + slug + '.sw').toString();
        for (const library of libraries) {
            const path = library + '/index.json';
            assert.ok(source.includes('./' + path));
            assert.ok(source.includes(digest(get(path))));
        }
        assert.doesNotMatch(source, /@[A-Z_]+SHA256@/);
    }
    const root = 'songwalker-audition/v1/';
    const audition = json(root + 'index.json');
    for (const name of ['808 Live Sub Kick', '909 Live Punch Kick', '808 Live Bell']) {
        const entry = audition.entries.find(preset => preset.name === name);
        assert.ok(entry);
        const path = root + entry.path;
        assert.equal(digest(get(path)), audition.integrity[entry.path]);
        assert.equal(json(path).node.type, 'oscillator');
    }
});


test('the live 808 contains twelve mapped voices and only oscillator graphs', () => {
    const path = 'songwalker-live-808/v1/';
    const index = json(path + 'index.json');
    const preset = json(path + 'kit.json');
    assert.deepEqual(index.integrity, {'kit.json': digest(get(path + 'kit.json'))});
    assert.deepEqual(preset.kitVoices.map(voice => voice.note), json('songwalker-808/v1/kit.json').kitVoices.map(voice => voice.note));
    function check(node) {
        if (node.type === 'oscillator') return;
        assert.equal(node.type, 'composite');
        assert.ok(node.children.length <= 8);
        for (const child of node.children) check(child);
    }
    check(preset.node);
});

test('the offline live kit renders every mapped key without decoding samples', {
    skip: !process.env.SONGWALKER_JS_DIST && 'A built SongWalker SDK is needed for the WASM render',
}, async () => {
    const directory = resolve(process.env.SONGWALKER_JS_DIST);
    const sdk = await import(pathToFileURL(resolve(directory, 'index.js')));
    const artifacts = homepageExamples();
    await homepageExamplesPlugin(artifacts, directory, false, ['neon-transit-live']);
    const archive = sdk.openSongArchive(artifacts.assets.get('songs/neon-transit-live.swa')[1]);
    try {
        const header = archive.playbackSource().split('\n')
            .filter(line => line.includes('library(') || line.includes('loadPreset(')).join('\n');
        const loader = new sdk.PresetLoader('https://songwalker.test');
        loader.setAudioContext({ async decodeAudioData() { assert.fail('Live playback tried to decode an audio asset'); } });
        const preparation = new sdk.SongPresetPreparation(loader);
        for (const note of ['B1', 'C2', 'C#2', 'D2', 'D#2', 'F#2', 'A2', 'A#2', 'B2', 'C#3', 'D3', 'G#3', 'E2']) {
            const score = header + `\nhit(); track hit() { track.instrument = kit; ${note}*100@.6 1 }`;
            const document = new sdk.SongDocument(score);
            try {
                const { json, substitutions } = await preparation.preparePackage(document.package_bytes(), {
                    ...archive.assetOptions(), fallback: 'require-sample',
                });
                assert.deepEqual(substitutions, []);
                const wav = Buffer.from(sdk.render_song_wav_with_presets(score, 44_100, json));
                let peak = 0;
                for (let frame = 44; frame + 1 < wav.length; frame += 2) {
                    peak = Math.max(peak, Math.abs(wav.readInt16LE(frame)));
                }
                if (note === 'E2') assert.ok(peak <= 1, 'Unmapped MIDI 40 played at peak ' + peak);
                else assert.ok(peak >= 85, note + ' played too quietly at peak ' + peak);
            } finally {
                document.free();
            }
        }
    } finally {
        archive.free();
    }
});
