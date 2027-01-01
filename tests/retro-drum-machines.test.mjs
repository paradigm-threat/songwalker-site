import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { bundledExamples } from '../scripts/example-list.mjs';
import { homepageExamples } from '../scripts/homepage-choir.mjs';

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
