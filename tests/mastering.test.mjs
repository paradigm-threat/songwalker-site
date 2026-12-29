import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { MasteringMeter, normalizationGain } from '../src/mastering.ts';

const sdkDirectory = resolve(process.env.SONGWALKER_JS_DIST ?? 'node_modules/songwalker-js/dist');
const sdk = await import(pathToFileURL(resolve(sdkDirectory, 'index.js')));
sdk.initSync({ module: await readFile(resolve(sdkDirectory, 'wasm/songwalker_core_bg.wasm')) });

test('a silent scan cannot save gain and quarter-sample peaks exceed the sample maximum', () => {
    const silent = new MasteringMeter();
    silent.push(new Float32Array(48_000 * 2));
    assert.throws(() => normalizationGain(silent.finish()), /silence/);

    const phase = new MasteringMeter();
    const signal = new Float32Array(48_000 * 2);
    for (let i = 0; i < signal.length; i += 2) {
        signal[i] = 0.9 * Math.sin(Math.PI * i / 4 + Math.PI / 4);
    }
    phase.push(signal);
    assert.ok(phase.finish().dbtp > -1.2);
});

test('mastered stereo stream and WAV quantization match at 44.1 and 48 kHz', () => {
    const source = 'song.masterGainDb = 24; song.peakCeilingDbtp = -1; '
        + 'const pulse = Oscillator({type:"square", gain:0.75}); '
        + 'song.instrument = pulse; C4@0.5 E4@0.5 G4@0.5 2; A4 1;';
    for (const rate of [44_100, 48_000]) {
        const wav = sdk.render_song_wav_with_presets(source, rate, '[]');
        const pcm = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
        const stream = new sdk.SongStream(source, rate, '[]');
        try {
            assert.equal(stream.frames * 4 + 44, wav.length);
            const meter = new MasteringMeter(rate);
            let index = 44;
            while (stream.position < stream.frames) {
                const samples = stream.next_stereo(947);
                meter.push(samples);
                for (const sample of samples) {
                    assert.ok(Math.abs(sample * 32767 - pcm.getInt16(index, true)) <= 1.01);
                    index += 2;
                }
            }
            assert.ok(stream.peak_reduction_db() > 0.5);
            assert.ok(meter.finish().dbtp <= -1);
        } finally {
            stream.free();
        }
    }
});

test('mastering properties reject timed writes and invalid values', () => {
    assert.throws(() => new sdk.SongDocument('C4 1; song.masterGainDb = 5;'), /beginning/);
    assert.throws(() => new sdk.SongDocument('song.peakCeilingDbtp = 1; C4 1;'), /peakCeilingDbtp/);
    assert.throws(() => new sdk.SongDocument('const loud = Compressor({ ratio: 0 }); C4 1;'), /ratio/);
});
