// Original parametric drum models. The build renders deterministic one-shots
// for the sampler, while the audition presets run as editable oscillators.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const tau = 2 * Math.PI;
const tone = (frequency, time) => Math.sin(tau * frequency * time);
const decay = (time, seconds) => Math.exp(-time / seconds);

function sweptTone(time, bodyHz, dropHz, dropTime, release) {
    const phase = bodyHz * time - dropHz * dropTime * Math.expm1(-time / dropTime);
    return Math.sin(tau * phase) * decay(time, release);
}

function kick(bodyHz, dropHz, release, attack) {
    return (time, noise, high) =>
        0.67 * sweptTone(time, bodyHz, dropHz, 0.012, release)
        + (0.6 * high + 0.4 * noise) * attack * decay(time, 0.0032);
}

function snare(bodyHz, shellDecay, noiseDecay, brightness) {
    return (time, noise, high) =>
        0.24 * sweptTone(time, bodyHz, 44, 0.008, shellDecay)
        + 0.10 * tone(bodyHz * 1.51, time) * decay(time, shellDecay * 0.72)
        + 0.40 * (noise * (1 - brightness) + high * brightness) * decay(time, noiseDecay);
}

function clap(brightness, spacing, tail) {
    return (time, noise, high) => {
        let flams = 0;
        for (const [hit, gain] of [[0, 1], [spacing, 0.76], [spacing * 2, 0.56]]) {
            if (time >= hit) flams += gain * decay(time - hit, 0.0046);
        }
        const body = time >= spacing * 2 ? decay(time - spacing * 2, tail) : 0;
        return (noise * (1 - brightness) + high * brightness) * (0.47 * flams + 0.16 * body);
    };
}

function tom(bodyHz, dropHz, release) {
    return (time, noise) => 0.52 * sweptTone(time, bodyHz, dropHz, 0.018, release)
        + 0.12 * tone(bodyHz * 1.64, time) * decay(time, release * 0.51)
        + 0.04 * noise * decay(time, 0.009);
}

function metallic(tones, release, noiseMix, greyscale = 0) {
    return (time, _, high) => {
        const ring = tones.reduce((sum, hz, i) =>
            sum + tone(hz, time) * decay(time, release / (1 + i * 0.17)), 0) / tones.length;
        const sample = 0.29 * (ring * (1 - noiseMix) + high * noiseMix * decay(time, release * 0.72));
        return greyscale ? Math.round(sample * greyscale) / greyscale : sample;
    };
}

const metal808 = [1871, 2417, 3089, 4129, 5861, 7237];
const hat909 = [2699, 3683, 4177, 5219, 6899, 8123];

export const drum808 = [
    ['kick', 'kick', 36, 'Long sub kick', 1.15, kick(49, 106, 0.225, 0.075)],
    ['shortkick', 'kick.short', 35, 'Short sub kick', 0.42, kick(54, 120, 0.087, 0.12)],
    ['rim', 'rim', 37, 'Rim click', 0.09, (t, n) =>
        0.33 * (tone(875, t) + 0.43 * tone(1599, t)) * decay(t, 0.010) + n * decay(t, 0.004) * 0.07],
    ['snare', 'snare', 38, 'Analog snare', 0.31, snare(167, 0.041, 0.063, 0.43)],
    ['clap', 'clap', 39, 'Triple clap', 0.30, clap(0.60, 0.010, 0.048)],
    ['hat', 'hat.closed', 42, 'Closed metal hat', 0.10, metallic(metal808, 0.018, 0.57)],
    ['openhat', 'hat.open', 46, 'Open metal hat', 0.57, metallic(metal808, 0.116, 0.51)],
    ['lowtom', 'tom.low', 45, 'Low tom', 0.48, tom(103, 65, 0.097)],
    ['midtom', 'tom.mid', 47, 'Mid tom', 0.39, tom(139, 69, 0.082)],
    ['hightom', 'tom.high', 50, 'High tom', 0.31, tom(187, 60, 0.065)],
    ['cowbell', 'cowbell', 56, 'Twin-tone cowbell', 0.36, (t) =>
        (0.19 * tone(541, t) + 0.17 * tone(803, t) + 0.032 * tone(1622, t)) * decay(t, 0.073)],
    ['crash', 'crash', 49, 'Analog cymbal', 0.95, metallic([1489, ...metal808, 8543], 0.21, 0.57)],
];

export const drum909 = [
    ['kick', 'kick', 36, 'Punch kick', 0.51, kick(58, 205, 0.105, 0.22)],
    ['shortkick', 'kick.short', 35, 'Tight kick', 0.31, kick(64, 277, 0.062, 0.25)],
    ['rim', 'rim', 37, 'Rim strike', 0.12, (t, n, h) =>
        (0.32 * tone(1123, t) + 0.14 * tone(1761, t)) * decay(t, 0.014) + 0.13 * h * decay(t, 0.007)],
    ['snare', 'snare', 38, 'Punch snare', 0.37, snare(197, 0.035, 0.076, 0.76)],
    ['clap', 'clap', 39, 'Bright clap', 0.26, clap(0.78, 0.0075, 0.037)],
    ['hat', 'hat.closed', 42, 'Closed digital-style hat', 0.13, metallic(hat909, 0.024, 0.78, 256)],
    ['openhat', 'hat.open', 46, 'Open digital-style hat', 0.61, metallic(hat909, 0.125, 0.74, 256)],
    ['lowtom', 'tom.low', 45, 'Low punch tom', 0.39, tom(114, 94, 0.082)],
    ['midtom', 'tom.mid', 47, 'Mid punch tom', 0.34, tom(147, 100, 0.071)],
    ['hightom', 'tom.high', 50, 'High punch tom', 0.29, tom(192, 112, 0.063)],
    ['crash', 'crash', 49, 'Digital-style crash', 1.14, metallic([1447, 2273, ...hat909], 0.247, 0.77, 256)],
    ['ride', 'ride', 51, 'Digital-style ride', 0.99, metallic([1637, 2143, 3041, 4199, 6221], 0.24, 0.46, 256)],
];

export const liveRetroVoices = [
    { name: '808 Live Sub Kick', path: '808-live-sub.json', previewNote: 31, tags: ['retro', 'drums', 'kick', '808'],
        config: { waveform: 'sine', mixer: 0.56, lowpass: 3400,
            envelope: { attack: 0.002, decay: 0.49, sustain: 0, release: 0.085 },
            pitch_envelope: { attack: 0, decay: 0.062, sustain: 0, release: 0.019, depth: 2100 } } },
    { name: '909 Live Punch Kick', path: '909-live-punch.json', previewNote: 34, tags: ['retro', 'drums', 'kick', '909'],
        config: { waveform: 'additive', partials: [1, 0.19, 0.05], mixer: 0.61, lowpass: 4900,
            envelope: { attack: 0.001, decay: 0.23, sustain: 0, release: 0.045 },
            pitch_envelope: { attack: 0, decay: 0.047, sustain: 0, release: 0.017, depth: 3100 } } },
    { name: '808 Live Bell', path: '808-live-bell.json', previewNote: 72, tags: ['retro', 'drums', 'bell', '808'],
        config: { waveform: 'additive', partials: [1, 0.10, 0.59, 0.06, 0.20], mixer: 0.25, highpass: 300,
            envelope: { attack: 0.003, decay: 0.18, sustain: 0, release: 0.05 } } },
];

// Layer short pitched and filtered oscillators for the analog-style voicing.
// MIDI splits give each drum an explicit single-key range.
const liveOscillator = config => ({ type: 'oscillator', config });
const liveLayer = (...nodes) => ({ type: 'composite', mode: 'layer',
    children: nodes.flatMap(node => node.mode === 'layer' ? node.children : [node]) });
const silence = liveOscillator({ waveform: 'sine', mixer: 0 });
const contour = (decay, release = 0.035) => ({ attack: 0.001, decay, sustain: 0, release });
const sweep = (decay, depth) => ({ ...contour(decay), depth });

function liveBody(mixer, detune, tail, drop) {
    return liveOscillator({ waveform: 'sine', mixer, detune, envelope: contour(tail, 0.06),
        pitch_envelope: sweep(0.049, drop) });
}

function liveMetal(highpass, length, level) {
    // Several detuned groups of sparse high partials create non-harmonic beating.
    const partials = [0, 0, 0, 0, 0.48, 0, 0.72, 0, 0.25, 0.58, 0, 0.39, 0, 0.66, 0, 0.31];
    return liveLayer(...[-540, 0, 585, 1090].map((detune, i) => liveOscillator({
        waveform: 'additive', mixer: level / (i + 2), detune, partials, brightness: 0.86,
        highpass, lowpass: 9000, envelope: contour(length, length * 0.20),
        pitch_envelope: sweep(0.013 + i * 0.004, 540 + i * 91),
    })));
}

function liveTom(decay, drop) {
    return liveLayer(liveBody(0.34, 1160, decay, drop), liveBody(0.065, 740, decay * 0.48, drop + 380));
}

const realtimeDrums = {
    35: liveBody(0.64, -410, 0.15, 2420),
    36: liveBody(0.70, -500, 0.43, 2230),
    37: liveMetal(660, 0.039, 0.51),
    38: liveLayer(liveBody(0.17, 840, 0.052, 260), liveMetal(590, 0.13, 0.68)),
    39: liveLayer(liveMetal(560, 0.10, 0.58), liveOscillator({ waveform: 'square',
        detune: 1120, highpass: 740, lowpass: 4200, mixer: 0.16,
        envelope: { attack: 0.011, decay: 0.036, sustain: 0, release: 0.017 } })),
    42: liveMetal(1080, 0.045, 0.37),
    45: liveTom(0.17, 1160),
    46: liveMetal(1250, 0.37, 0.35),
    47: liveTom(0.132, 1330),
    49: liveMetal(990, 0.62, 0.38),
    50: liveTom(0.101, 1480),
    56: liveLayer(
        liveOscillator({ waveform: 'square', detune: -323, mixer: 0.10, highpass: 200,
            lowpass: 2200, envelope: contour(0.17) }),
        liveOscillator({ waveform: 'square', detune: 358, mixer: 0.095, highpass: 400,
            lowpass: 2700, envelope: contour(0.133) })),
};

function liveSplit(ranges) {
    if (ranges.length === 1) return ranges[0].node;
    // Keep racks within the SDK's eight-child cap without widening a MIDI range.
    const size = Math.ceil(ranges.length / 8);
    const groups = [];
    for (let start = 0; start < ranges.length; start += size) {
        const group = ranges.slice(start, start + size);
        groups.push({ start: group[0].start, node: liveSplit(group) });
    }
    return { type: 'composite', mode: 'split', splitPoints: groups.slice(1).map(group => group.start),
        children: groups.map(group => group.node) };
}

export function live808Kit() {
    const directory = 'songwalker-live-808/v1';
    const roles = drum808.map(([alias, id, note, label]) => ({ alias, id, note, label }));
    const notes = Object.keys(realtimeDrums).map(Number);
    const boundaries = new Set([0, ...notes.flatMap(note => [note, note + 1])]);
    const node = liveSplit([...boundaries].sort((a, b) => a - b)
        .map(start => ({ start, node: realtimeDrums[start] ?? silence })));
    const name = 'Analog 808 Live';
    const tags = ['drums', 'retro', '808', 'live synthesis'];
    const preset = Buffer.from(JSON.stringify({ format: 'songwalker-preset', version: 1, name,
        category: 'composite', tags, kitVoices: roles, node,
        metadata: { license: 'CC0-1.0', source: 'Original SongWalker live oscillator percussion' } }));
    const sha = bytes => createHash('sha256').update(bytes).digest('hex');
    const index = Buffer.from(JSON.stringify({ format: 'songwalker-index', version: 1, name,
        entries: [{ type: 'preset', name, path: 'kit.json', category: 'composite', tags, previewNote: 36 }],
        integrity: { 'kit.json': sha(preset) } }));
    return { assets: new Map([
        [directory + '/index.json', ['application/json', index]],
        [directory + '/kit.json', ['application/json', preset]],
    ]), digest: sha(index) };
}

export function retroDemoSources(indexDigests) {
    const demo = (slug, sourceSlug, indexDigest) => {
        const source = readFileSync(new URL(`../src/examples/${sourceSlug}.sw`, import.meta.url), 'utf8');
        const pinned = source.replace('@RETRO_MACHINE_SHA256@', indexDigest)
            .replace('@AUDITION_INDEX_SHA256@', indexDigests.audition);
        return [`songs/${slug}.sw`, ['text/plain; charset=utf-8', Buffer.from(pinned)]];
    };
    const live = demo('neon-transit-live', 'neon-transit', indexDigests.live808);
    live[1][1] = Buffer.from(live[1][1].toString()
        .replace('./songwalker-808/v1/index.json', './songwalker-live-808/v1/index.json')
        .replace('Machine/Analog 808', 'Machine/Analog 808 Live')
        .replace('808-style percussion', 'per-hit 808-style synthesis')
        .replace(/^song\.masterGainDb = [^;]+;/m, 'song.masterGainDb = 4.05;'));
    return [
        demo('neon-transit', 'neon-transit', indexDigests.analog808),
        demo('warehouse-relay', 'warehouse-relay', indexDigests.hybrid909),
        demo('kick-circuit-comparison', 'kick-circuit-comparison', indexDigests.analog808),
        live,
    ];
}
