// Build an original single-note sample and its pinned catalog from source.
// A 220 Hz root at 22 kHz has exactly 100 frames per period, so the loop is phase-aligned.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { externalAudio } from './release-sample-catalog.mjs';
import { drum808, drum909, live808Kit, liveRetroVoices, retroDemoSources } from './retro-drum-machines.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value));

const rate = 22_000;

function pcmWave(frames, sampleAt, sampleRate = rate) {
    const wav = Buffer.alloc(44 + frames * 2);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(sampleRate, 24);
    wav.writeUInt32LE(sampleRate * 2, 28);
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

function proceduralDrums(directory, name, indexName, voices, sampleRate = rate, metadata) {
    const assets = new Map();
    const integrity = {};
    const rateScale = sampleRate / rate;
    const zone = (name, midi, seconds, voice) => {
        let noiseState = 100 + midi;
        let previousNoise = 0;
        const frames = Math.round(sampleRate * seconds);
        const wave = pcmWave(frames, frame => {
            noiseState = (Math.imul(1664525, noiseState) + 1013904223) >>> 0;
            const noise = noiseState / 0x80000000 - 1;
            const high = (noise - previousNoise) * 0.5;
            previousNoise = noise;
            return voice(frame / sampleRate, noise, high) * Math.min(1, frame / (25 * rateScale), (frames - frame) / (140 * rateScale));
        }, sampleRate);
        const path = `${name}.wav`;
        integrity[path] = digest(wave);
        assets.set(`${directory}/${path}`, ['audio/wav', wave]);
        return {
            keyRange: { low: midi, high: midi },
            pitch: { rootNote: midi, fineTuneCents: 0 },
            sampleRate,
            audio: { type: 'external', path, codec: 'wav', sha256: integrity[path] },
        };
    };
    const zones = voices.map(([alias, , note, , seconds, render]) => zone(alias, note, seconds, render));
    const kitVoices = voices.map(([alias, id, note, label]) => ({ id, note, label, alias }));
    const preset = json({
        format: 'songwalker-preset', version: 1, name, category: 'sampler', tags: ['drums'],
        metadata: metadata ?? { license: 'MIT', source: 'Songwalker original procedural drum kit' },
        kitVoices,
        node: { type: 'sampler', config: { oneShot: true, zones } },
    });
    integrity['kit.json'] = digest(preset);
    const index = json({
        format: 'songwalker-index', version: 1, name: indexName,
        entries: [{ type: 'preset', name, path: 'kit.json', category: 'sampler', tags: ['drums'],
            ...(metadata && { previewNote: voices[0][2] }) }],
        integrity,
    });
    assets.set(`${directory}/index.json`, ['application/json', index]);
    assets.set(`${directory}/kit.json`, ['application/json', preset]);
    return { assets, digest: digest(index) };
}

const workshopVoices = [
    ['kick', 'kick', 36, 'Kick', 0.3, (t, noise) => 0.42 * Math.exp(-t * 15) *
        Math.sin(2 * Math.PI * (43 * t + 2 * (1 - Math.exp(-31 * t)))) + 0.05 * noise * Math.exp(-t * 130)],
    ['snare', 'snare', 38, 'Snare', 0.18, (t, noise) => 0.24 * noise * Math.exp(-t * 22)
        + 0.08 * Math.sin(2 * Math.PI * 173 * t) * Math.exp(-t * 38)],
    ['hat', 'hat.closed', 42, 'Closed hi-hat', 0.075, (t, _, high) => high * Math.exp(-t * 64) * 0.16],
];

const ride = ['ride', 'ride', 51, 'Ride cymbal', 0.62, (t, _, high) =>
    0.095 * high * Math.exp(-t * 9)
    + 0.024 * Math.sin(2 * Math.PI * 3173 * t) * Math.exp(-t * 5)
    + 0.018 * Math.sin(2 * Math.PI * 4867 * t) * Math.exp(-t * 18)];

const electroVoices = [
    ['kick', 'kick', 36, 'Sub kick', 0.27, (t, noise) =>
        0.54 * Math.sin(2 * Math.PI * (51 * t + 1.15 * (1 - Math.exp(-58 * t)))) * Math.exp(-t * 16)
        + 0.06 * noise * Math.exp(-t * 290)],
    ['clap', 'clap', 39, 'Hand clap', 0.19, (t, noise, high) => {
        const burst = offset => t >= offset ? Math.exp(-(t - offset) * 115) : 0;
        return (0.21 * high + 0.11 * noise) *
            (burst(0) + 0.72 * burst(0.009) + 0.48 * burst(0.019))
            + 0.12 * high * Math.exp(-t * 18);
    }],
    ['hat', 'hat.closed', 42, 'Tight hi-hat', 0.055, (t, _, high) =>
        0.24 * (0.7 * high + 0.3 * Math.sin(2 * Math.PI * 5749 * t)) * Math.exp(-t * 86)],
    ['openhat', 'hat.open', 46, 'Open hi-hat', 0.24, (t, _, high) =>
        0.20 * (0.77 * high + 0.23 * Math.sin(2 * Math.PI * 3919 * t)) * Math.exp(-t * 25)],
];

const retroVoices = [
    ['kick', 'kick', 36, 'Low kick', 0.22, (t, noise) =>
        0.47 * Math.sin(2 * Math.PI * (58 * t + 0.95 * (1 - Math.exp(-75 * t)))) * Math.exp(-t * 24)
        + 0.08 * noise * Math.exp(-t * 340)],
    ['snare', 'snare', 38, 'Noise snare', 0.17, (t, noise, high) =>
        (0.27 * Math.round((noise * 0.7 + high * 0.3) * 7) / 7
        + 0.1 * Math.sin(2 * Math.PI * 184 * t) * Math.exp(-t * 18)) * Math.exp(-t * 25)],
    ['hat', 'hat.closed', 42, 'Short hi-hat', 0.066, (t, _, high) =>
        (0.18 * Math.sign(high) * Math.abs(high) ** 0.65
        + 0.034 * Math.sin(2 * Math.PI * 4927 * t)) * Math.exp(-t * 95)],
    ['tom', 'tom.low', 45, 'Low tom', 0.24, (t, noise) =>
        0.33 * Math.sin(2 * Math.PI * (108 * t + 0.84 * (1 - Math.exp(-47 * t)))) * Math.exp(-t * 20)
        + 0.04 * noise * Math.exp(-t * 170)],
];

function vowelChoirAssets() {
    const directory = 'songwalker-vowels/v2';
    const files = new URL('../src/examples/choir-vowels/', import.meta.url);
    const attribution = readFileSync(new URL('ATTRIBUTION.md', files), 'utf8');
    const entries = [];
    const assets = new Map();
    const integrity = {};
    const vocalSet = {
        license: 'CC-BY-4.0', source: 'https://zenodo.org/records/1193957',
        author: 'Julia Wilkins, Prem Seetharaman, Alison Wahl, and Bryan Pardo',
    };
    const voices = [
        ['Ah', 60, 38_400, vocalSet],
        ['Oh', 60, 38_400, vocalSet],
        ['Ooh', 45, 33_600, { license: 'CC0-1.0', source: 'https://freesound.org/s/368729/', author: 'antoinevg' }],
        ['Rrr', 46, 21_600, { license: 'CC-BY-3.0', source: 'https://freesound.org/s/210434/', author: 'Iwan Gabovitch (qubodup)' }],
        ['Mmm', 60, 4_320, { license: 'CC0-1.0', source: 'https://freesound.org/s/469603/', author: 'bolkmar' }],
    ];
    for (const [name, rootNote, loopEnd, metadata] of voices) {
        const key = name.toLowerCase();
        const path = key + '.wav';
        const wav = readFileSync(new URL(path, files));
        integrity[path] = digest(wav);
        assets.set(directory + '/' + path, ['audio/wav', wav]);

        const presetPath = key + '.json';
        const preset = json({
            format: 'songwalker-preset', version: 1, name, category: 'sampler', tags: ['choir', 'voice'],
            metadata: { ...metadata, description: attribution },
            fallback: { waveform: 'sine', gain: 0.06, attack: 0.6, release: 1.6 },
            node: { type: 'sampler', config: {
                defaultEnvelope: { attack: 0.16, decay: 0.55, sustain: 0.78, release: 0.7 },
                zones: [{
                    pitch: { rootNote, fineTuneCents: 0 },
                    sampleRate: 24_000,
                    loop: { start: 0, end: loopEnd },
                    audio: { type: 'external', path, codec: 'wav', sha256: integrity[path] },
                }],
            }},
        });
        integrity[presetPath] = digest(preset);
        assets.set(directory + '/' + presetPath, ['application/json', preset]);
        entries.push({ type: 'preset', name, path: presetPath, category: 'sampler', tags: ['choir', 'voice'] });
    }
    const index = json({ format: 'songwalker-index', version: 1, name: 'Typed Vowel Choir', entries, integrity });
    assets.set(directory + '/index.json', ['application/json', index]);
    const source = readFileSync(new URL('../src/examples/talking-choir.sw', import.meta.url), 'utf8')
        .replace('@VOWEL_INDEX_SHA256@', digest(index));
    assets.set('songs/talking-choir.sw', ['text/plain; charset=utf-8', Buffer.from(source)]);
    return assets;
}

function auditionBank() {
    const directory = 'songwalker-audition/v1';
    const assets = new Map();
    const integrity = {};
    const entries = [];
    function add(path, type, bytes) {
        assets.set(directory + '/' + path, [type, bytes]);
        integrity[path] = digest(bytes);
    }

    const attack = pcmWave(6600, frame => {
        const time = frame / rate;
        const phase = (frame % 100) / 100 * Math.PI * 2;
        return (0.7 * Math.sin(phase) + 0.19 * Math.sin(phase * 3) + 0.09 * Math.sin(phase * 6))
            * Math.min(1, frame / 80, (6600 - frame) / 400) * Math.exp(-time * 22) * 0.5;
    });
    const vowel = choirWave();
    add('pluck.wav', 'audio/wav', attack);
    add('vowel.wav', 'audio/wav', vowel);

    function composite(name, path, sample, oscillator, sampleMix, sampleEnvelope, loop) {
        const preset = {
            format: 'songwalker-preset', version: 1, name, category: 'composite',
            tags: ['audition', 'additive'],
            metadata: { license: 'MIT', source: 'Original Songwalker audition bank' },
            node: { type: 'composite', mode: 'layer', mixLevels: [1, sampleMix], children: [
                { type: 'oscillator', config: { waveform: 'additive', ...oscillator } },
                { type: 'sampler', config: { defaultEnvelope: sampleEnvelope, zones: [{
                    keyRange: { low: 36, high: 84 },
                    pitch: { rootNote: 57, fineTuneCents: 0 },
                    sampleRate: rate, ...(loop ? { loop } : {}),
                    audio: { type: 'external', path: sample, codec: 'wav', sha256: integrity[sample] },
                }] } },
            ] },
        };
        add(path, 'application/json', json(preset));
        entries.push({ type: 'preset', name, path, category: 'composite', tags: ['audition', 'additive'] });
    }

    composite('Plucked Hybrid', 'pluck.json', 'pluck.wav',
        { mixer: 0.115, partials: [1, 0.53, 0.17, 0.07], brightness: 0.77,
            envelope: { attack: 0.025, decay: 0.52, sustain: 0.51, release: 1.15 } },
        0.16, { attack: 0.012, decay: 0.07, sustain: 0.6, release: 0.21 });
    composite('Soft Choir Hybrid', 'choir.json', 'vowel.wav',
        { mixer: 0.105, partials: [1, 0.39, 0.15, 0.04], brightness: 0.75, lowpass: 1350, mod_wheel_cutoff: 34,
            tremolo_rate: 0.085, tremolo_depth: 0.06, filter_motion: 0.31,
            envelope: { attack: 1.35, decay: 2.2, sustain: 0.8, release: 3.1 } },
        0.16, { attack: 1.8, decay: 2.0, sustain: 0.71, release: 3.55 },
        { start: 4400, end: 26400 });

    function oscillator(name, path, tags, config, auditionEffects, previewNote) {
        add(path, 'application/json', json({
            format: 'songwalker-preset', version: 1, name, category: 'synth', tags,
            metadata: { license: 'MIT', source: 'Original Songwalker audition bank' },
            node: { type: 'oscillator', config },
            ...(auditionEffects && { auditionEffects }),
        }));
        entries.push({ type: 'preset', name, path, category: 'synth', tags, previewNote });
    }

    oscillator('Warm Pad', 'warm-pad.json', ['audition', 'pad', 'additive'], {
        waveform: 'additive', partials: [1, 0.35, 0.16, 0.08, 0.035], brightness: 0.7,
        mixer: 0.13, lowpass: 1200, mod_wheel_cutoff: 36, tremolo_rate: 0.063, tremolo_depth: 0.07, filter_motion: 0.7,
        envelope: { attack: 1.5, decay: 3, sustain: 0.78, release: 3 },
    });
    oscillator('Resonant Keys', 'resonant-keys.json', ['audition', 'keys', 'saw'], {
        waveform: 'sawtooth', mixer: 0.073, cutoff: 81, resonance: 36, mod_wheel_cutoff: 37,
        envelope: { attack: 0.025, decay: 0.45, sustain: 0.54, release: 1 },
        cutoff_envelope: { attack: 0.08, decay: 0.65, sustain: 0.28, release: 0.72, depth: 0.39 },
    });
    oscillator('Bright Sweep', 'bright-sweep.json', ['audition', 'keys', 'saw'], {
        waveform: 'sawtooth', mixer: 0.24, highpass: 90, cutoff: 108, resonance: 78, mod_wheel_cutoff: 19,
        envelope: { attack: 0.012, decay: 0.28, sustain: 0.7, release: 0.25 },
        cutoff_envelope: { attack: 0.32, decay: 0.55, sustain: 0.55, release: 0.3, depth: 0.57 },
    });
    oscillator('Hollow Reed', 'hollow-reed.json', ['audition', 'keys', 'square'], {
        waveform: 'square', mixer: 0.12, highpass: 115, cutoff: 98, resonance: 42, mod_wheel_cutoff: 29,
        envelope: { attack: 0.06, decay: 0.42, sustain: 0.59, release: 0.45 },
        cutoff_envelope: { attack: 0.48, decay: 0.7, sustain: 0.4, release: 0.45, depth: 0.46 },
    });
    oscillator('Retro Saw Blade', 'retro-saw-blade.json', ['audition', 'lead', 'saw', 'retro', 'midi'], {
        waveform: 'sawtooth', mixer: 0.65, highpass: 95, cutoff: 76, resonance: 88,
        envelope: { attack: 0.009, decay: 0.19, sustain: 0.78, release: 0.16 },
        cutoff_envelope: { attack: 0.075, decay: 0.22, sustain: 0.4, release: 0.18, depth: 0.23 },
        glide: 0.18, mod_wheel_cutoff: 51,
    }, [
        { Delay: { seconds: 0.28, feedback: 0.34, mix: 0.23 } },
        { Reverb: { room_size: 0.37, damping: 0.63, mix: 0.045 } },
    ]);

    oscillator('Voltage Kick', 'voltage-kick.json', ['audition', 'drum', 'kick', 'retro'], {
        waveform: 'sine', mixer: 0.88, highpass: 24, lowpass: 3600, mod_wheel_cutoff: 24,
        envelope: { attack: 0.0018, decay: 0.235, sustain: 0, release: 0.045 },
        pitch_envelope: { attack: 0, decay: 0.081, sustain: 0, release: 0.035, depth: 3000 },
    });
    oscillator('Sub Dive', 'sub-dive.json', ['audition', 'bass', 'sub', 'drop', 'retro'], {
        waveform: 'additive', partials: [1, 0.26, 0.10, 0.035], brightness: 0.76,
        mixer: 0.80, highpass: 25, lowpass: 1100, mod_wheel_cutoff: 31,
        envelope: { attack: 0.018, decay: 0.68, sustain: 0.56, release: 0.21 },
        pitch_envelope: { attack: 0, decay: 0.56, sustain: 0, release: 0.09, depth: 1800 },
    });
    oscillator('Octave Pulse Bass', 'octave-pulse-bass.json', ['audition', 'bass', 'square', 'retro'], {
        waveform: 'square', mixer: 0.49, highpass: 33, cutoff: 56, resonance: 50,
        envelope: { attack: 0.004, decay: 0.145, sustain: 0.42, release: 0.075 },
        cutoff_envelope: { attack: 0.005, decay: 0.114, sustain: 0.12, release: 0.075, depth: 0.89 },
        mod_wheel_cutoff: 26,
    });

    oscillator('Detuned Subline', 'detuned-subline.json', ['audition', 'sub', 'bass', 'lead', 'retro', 'midi'], {
        waveform: 'additive',
        partials: [1, 0.68, 0.38, 0.26, 0.19, 0.15, 0.11, 0.08, 0.06, 0.045, 0.034, 0.024],
        brightness: 0.93, mixer: 0.84, highpass: 29, cutoff: 14, resonance: 32,
        envelope: { attack: 0.012, decay: 0.21, sustain: 0.78, release: 0.18 },
        cutoff_envelope: { attack: 0.038, decay: 0.30, sustain: 0.24, release: 0.14, depth: 0.36 },
        unison_detune: 17, glide: 0.125, mod_wheel_cutoff: 79,
    }, [
        { Delay: { seconds: 0.30, feedback: 0.31, mix: 0.19 } },
        { Reverb: { room_size: 0.42, damping: 0.68, mix: 0.04 } },
    ]);

    for (const { name, path, tags, config, previewNote } of liveRetroVoices) {
        oscillator(name, path, tags, config, undefined, previewNote);
    }

    const index = json({ format: 'songwalker-index', version: 1, name: 'Synth Audition', entries, integrity });
    assets.set(directory + '/index.json', ['application/json', index]);
    const source = readFileSync(new URL('../src/examples/synth-audition.sw', import.meta.url), 'utf8')
        .replace('@AUDITION_INDEX_SHA256@', digest(index));
    assets.set('songs/synth-audition.sw', ['text/plain; charset=utf-8', Buffer.from(source)]);
    return assets;
}

function instrumentalPhrase(sampleRate) {
    const duration = 3.2;
    const notes = [
        { start: 0, end: 0.94, points: [[0, 55], [0.28, 55], [0.58, 58], [0.94, 58]] },
        { start: 1.07, end: 1.72, points: [[1.07, 53], [1.72, 53]] },
        { start: 1.9, end: 3.12, points: [[1.9, 60], [2.29, 60], [2.66, 55], [3.12, 55]] },
    ];
    function pitchAt(time, note) {
        const end = note.points.findIndex(([at]) => at > time);
        const [fromTime, fromPitch] = note.points[end - 1];
        const [toTime, toPitch] = note.points[end];
        const weight = (time - fromTime) / (toTime - fromTime);
        return 440 * 2 ** ((fromPitch + (toPitch - fromPitch) * weight - 69) / 12);
    }
    let phase = 0;
    const wav = pcmWave(Math.round(duration * sampleRate), frame => {
        const at = frame / sampleRate;
        const note = notes.find(item => at >= item.start && at < item.end);
        if (!note) { phase = 0; return 0; }
        phase += 2 * Math.PI * pitchAt(at, note) / sampleRate;
        const envelope = Math.min(1, (at - note.start) * 70, (note.end - at) * 30);
        return envelope * (0.31 * Math.sin(phase) + 0.14 * Math.sin(2 * phase) + 0.06 * Math.sin(3 * phase));
    }, sampleRate);
    const contour = Array.from({ length: Math.ceil(duration * 100) }, (_, frame) => {
        const at = frame / 100;
        const note = notes.find(item => at >= item.start && at < item.end);
        return { at, hz: note ? pitchAt(at, note) : 0 };
    });
    return { wav, contour };
}

function phraseExampleAssets() {
    const sampleRate = 22_050;
    const speech = {
        wav: readFileSync(new URL('../src/examples/audio/LJ001-0009.wav', import.meta.url)),
        contour: JSON.parse(readFileSync(new URL('../src/examples/audio/LJ001-0009.pitch.json', import.meta.url), 'utf8')),
        path: 'speech.wav',
        metadata: { license: 'Public domain (US)', source: 'LJ001-0009, LJSpeech 1.1, Linda Johnson (LibriVox), https://keithito.com/LJ-Speech-Dataset/' },
    };
    const instrument = {
        ...instrumentalPhrase(sampleRate),
        path: 'instrument.wav',
        metadata: { license: 'MIT', source: 'Original Songwalker instrument phrase generated at build time' },
    };
    const makePreset = (name, input, polyphony, quarterStep) => json({
        format: 'songwalker-preset', version: 1, name, category: 'sampler', tags: ['phrase'],
        metadata: input.metadata,
        node: { type: 'sampler', config: {
            oneShot: !polyphony,
            ...(polyphony ? {
                playbackMode: 'phrase',
                phrase: { version: 1, contour: input.contour, config: {
                    polyphony, slideMs: 25, restartOnNote: false, loopSource: false,
                    autoTune: quarterStep ? 'quarterStep' : 'halfStep',
                    ...(quarterStep ? { pitchOffsetCents: 50 } : {}),
                    correction: 1,
                    expression: 1, tuning: 440, unvoicedGain: 1, speed: 1, attackMs: 5, releaseMs: 12,
                    velocityResponse: 0.6, overlapSlide: false,
                } },
            } : { playbackMode: 'classic' }),
            zones: [{
                pitch: { rootNote: 60, fineTuneCents: 0, fixedPitch: !polyphony }, sampleRate,
                audio: { type: 'external', path: input.path, codec: 'wav', sha256: digest(input.wav) },
            }],
        } },
    });
    const definitions = [
        ['Original Speech', 'speech.json', speech, 0],
        ['Speech Lead', 'lead.json', speech, 1],
        ['Speech Harmony', 'harmony.json', speech, 3],
        ['Speech Quarter Step', 'speech-quarter.json', speech, 1, true],
        ['Original Instrument', 'instrument-original.json', instrument, 0],
        ['Instrument Phrase', 'instrument-phrase.json', instrument, 3],
        ['Instrument Quarter Step', 'instrument-quarter.json', instrument, 1, true],
    ];
    const presets = definitions.map(([name, path, input, polyphony, quarterStep]) => [path, makePreset(name, input, polyphony, quarterStep)]);
    const index = json({
        format: 'songwalker-index', version: 1, name: 'Phrase Sampler Demos',
        entries: definitions.map(([name, path]) => ({ type: 'preset', name, path, category: 'sampler', tags: [] })),
        integrity: Object.fromEntries([...presets, [speech.path, speech.wav], [instrument.path, instrument.wav]]
            .map(([path, bytes]) => [path, digest(bytes)])),
    });
    const demos = ['phrase-sampler-harmony', 'phrase-sampler-instrument'].map(slug => {
        const source = readFileSync(new URL(`../src/examples/${slug}.sw`, import.meta.url), 'utf8')
            .replace('@PHRASE_INDEX_SHA256@', digest(index));
        return [`songs/${slug}.sw`, ['text/plain; charset=utf-8', Buffer.from(source)]];
    });
    return new Map([
        ['songwalker-phrase/v1/index.json', ['application/json', index]],
        ...presets.map(([path, bytes]) => [`songwalker-phrase/v1/${path}`, ['application/json', bytes]]),
        ...[speech, instrument].map(input => [`songwalker-phrase/v1/${input.path}`, ['audio/wav', input.wav]]),
        ...demos,
    ]);
}

export function homepageExamples() {
    const choir = homepageChoir();
    const drums = proceduralDrums('songwalker-drums', 'Workshop Kit', 'Workshop drums', workshopVoices);
    const rhythm = proceduralDrums('songwalker-rhythm/v1', 'Rhythm Kit', 'Rhythm drums', [...workshopVoices, ride]);
    const electro = proceduralDrums('songwalker-electro/v1', 'Electro Kit', 'Electro drums', electroVoices);
    const retro = proceduralDrums('snesology-retro/v1', 'Retro Kit', 'SNESology Retro Drums', retroVoices);
    const retroMetadata = { license: 'CC0-1.0', source: 'Original SongWalker synthesized percussion' };
    const analog808 = proceduralDrums('songwalker-808/v1', 'Analog 808', 'SongWalker 808', drum808, 44_100, retroMetadata);
    const hybrid909 = proceduralDrums('songwalker-909/v1', 'Hybrid 909', 'SongWalker 909', drum909, 44_100, retroMetadata);
    const audition = auditionBank();
    const live808 = live808Kit();
    const retroDemos = retroDemoSources({
        analog808: analog808.digest, hybrid909: hybrid909.digest, live808: live808.digest,
        audition: digest(audition.get('songwalker-audition/v1/index.json')[1]),
    });
    const chiptune = readFileSync(new URL('../src/examples/chiptune-march.sw', import.meta.url), 'utf8')
        .replace('@RETRO_INDEX_SHA256@', retro.digest);
    const synthWaves = readFileSync(new URL('../src/examples/synth-waves.sw', import.meta.url), 'utf8')
        .replace('@ELECTRO_INDEX_SHA256@', electro.digest);
    const source = readFileSync(new URL('../src/examples/first-groove.sw', import.meta.url), 'utf8')
        .replace('@DRUM_INDEX_SHA256@', drums.digest);
    const assets = new Map([
        ...choir.assets, ...phraseExampleAssets(), ...vowelChoirAssets(), ...audition, ...drums.assets, ...rhythm.assets, ...electro.assets, ...retro.assets,
        ...analog808.assets, ...hybrid909.assets, ...live808.assets, ...retroDemos,
        ['songs/first-groove.sw', ['text/plain; charset=utf-8', Buffer.from(source)]],
        ['songs/synth-waves.sw', ['text/plain; charset=utf-8', Buffer.from(synthWaves)]],
        ['songs/chiptune-march.sw', ['text/plain; charset=utf-8', Buffer.from(chiptune)]],
    ]);
    return { source, assets };
}

const archiveOrigin = 'https://songwalker-archive.invalid/';

function assetPath(reference, base = archiveOrigin) {
    const url = new URL(reference, base);
    if (typeof reference !== 'string' || /^[a-z][a-z0-9+.-]*:|^\//i.test(reference)
        || url.origin !== new URL(archiveOrigin).origin || url.search || url.hash) {
        throw Error('Example assets require a relative archive path: ' + reference);
    }
    return url.pathname.slice(1);
}

function packExampleAssets(builder, song, assets) {
    const added = new Set();
    let needsSource = false;
    function embedded(path, sha) {
        const data = assets.get(path)?.[1];
        if (!data || typeof sha !== 'string' || digest(data) !== sha.toLowerCase()) {
            throw Error('Missing or invalid embedded asset ' + path);
        }
        if (!added.has(path)) {
            builder.append(path, data, './' + path);
            added.add(path);
        }
        return data;
    }
    const libraries = new Map(song.libraries.map(library => [library.alias, library]));
    for (const ref of song.required_presets) {
        const split = ref.indexOf('/');
        const library = split > 0 && libraries.get(ref.slice(0, split));
        if (!library) throw Error('No pinned library for ' + ref);
        const indexPath = assetPath(library.index);
        const index = JSON.parse(embedded(indexPath, library.sha256));
        const entry = index.entries.find(entry => entry.type === 'preset' && entry.name === ref.slice(split + 1));
        if (!entry) throw Error('No indexed preset for ' + ref);
        const indexUrl = new URL(indexPath, archiveOrigin);
        const presetPath = assetPath(entry.path, indexUrl);
        const root = indexPath.slice(0, indexPath.lastIndexOf('/') + 1);
        if (!presetPath.startsWith(root)) throw Error('Preset escapes its library: ' + ref);
        const preset = JSON.parse(embedded(presetPath, index.integrity[entry.path]));
        const node = preset.node ?? preset.graph;
        needsSource ||= node?.type === 'sampler' && node.config?.playbackMode === 'phrase';
        const sidecar = node?.type === 'sampler' && node.config?.phrase?.analysis;
        if (sidecar) {
            const path = assetPath(sidecar.path, new URL(presetPath, archiveOrigin));
            if (!path.startsWith(root) || index.integrity[path.slice(root.length)] !== sidecar.sha256) {
                throw Error('Analysis is missing from the pinned index: ' + path);
            }
            embedded(path, sidecar.sha256);
        }
        for (const sample of externalAudio(node)) {
            const path = assetPath(sample.path ?? sample.url, new URL(presetPath, archiveOrigin));
            if (!path.startsWith(root) || index.integrity[path.slice(root.length)] !== sample.sha256) {
                throw Error('Sample is missing from the pinned index: ' + path);
            }
            embedded(path, sample.sha256);
        }
    }
    return needsSource;
}

export async function homepageExamplesPlugin({ assets }, sdkDirectory, buildPackage, slugs = ['first-groove', 'sleep-choir']) {
    const compiled = new Map();
    const archivePaths = {};
    const sdk = await import(/* @vite-ignore */ pathToFileURL(resolve(sdkDirectory, 'index.js')).href);
    sdk.initSync({ module: readFileSync(resolve(sdkDirectory, 'wasm/songwalker_core_bg.wasm')) });
    for (const slug of slugs) {
        const name = `${slug}.sw`;
        const input = assets.get(`songs/${name}`)?.[1];
        if (!input) throw Error('Missing source for example ' + slug);
        let document;
        let source;
        try {
            // Generated templates can include numeric and asset placeholders until this point.
            const text = sdk.SongDocument.format_source(input.toString('utf8'), 'inline');
            source = Buffer.from(text);
            document = new sdk.SongDocument(text);
        } catch (error) {
            throw Error(`Cannot format and read example ${slug}: ${error}`, { cause: error });
        }
        const builder = new sdk.SongArchiveBuilder(name);
        try {
            builder.append(name, source);
            const needsSource = packExampleAssets(builder, document.inspection(), assets);
            const archive = builder.finish();
            if (archive.length >= sdk.SONG_ARCHIVE_LIMIT) throw Error('Example archive exceeds 5 MB');
            const entry = ['application/octet-stream', archive];
            const versionedPath = `songs/${slug}-${digest(archive).slice(0, 16)}.swa`;
            assets.set(versionedPath, entry);
            assets.set(`songs/${slug}.swa`, entry);
            archivePaths[slug] = versionedPath;
            if (buildPackage && !needsSource) compiled.set(`songs/${slug}.score.json`, document.package_bytes());
        } catch (error) {
            throw Error(`Cannot package ${slug}: ${error.message}`, { cause: error });
        } finally {
            builder.free();
            document.free();
        }
    }
    const plugin = {
        name: 'songwalker-homepage-examples',
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                const path = new URL(request.url, 'http://localhost').pathname.slice(1);
                const asset = assets.get(path);
                if (!asset || path.endsWith('.sw')) return next();
                const [type, bytes] = asset;
                response.setHeader('Content-Type', type);
                response.end(bytes);
            });
        },
        generateBundle() {
            for (const [fileName, source] of compiled) this.emitFile({ type: 'asset', fileName, source });
            for (const [fileName, [, source]] of assets) {
                if (!fileName.endsWith('.sw')) this.emitFile({ type: 'asset', fileName, source });
            }
        },
    };
    return { plugin, archivePaths };
}
