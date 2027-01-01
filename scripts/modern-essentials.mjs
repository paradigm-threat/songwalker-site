import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export const modernExamples = [
    ['modern-groove', 'Modern Groove', `
song.masterGainDb = 8.06;
song.peakCeilingDbtp = -1;

song.beatsPerMinute = 52;
song.chorusMix = 0.09;
song.roomMix = 0.055;
library("Rhythm", "./songwalker-rhythm/v1/index.json", "abd7259e213cccb91aa8619312de687db4b650286a9d6bbb7f034ef75b518a73");
const drums = loadPreset("Rhythm/Rhythm Kit");
drums.noteNames = {
    kick: { voiceId: "kick", note: "C2" },
    snare: { voiceId: "snare", note: "D2" },
    hat: { voiceId: "hat.closed", note: "F#2" },
};
const bass = loadPreset("ModernEssentials/Round Sub");
const keys = loadPreset("ModernEssentials/Wide Poly");
const pluck = loadPreset("ModernEssentials/Glass Pluck");
section() 4;
answer() 4;
track section() { bassPart(); chords(); detail(); percussion(); }
track answer() { bassPart(); chords(); detail()^A4; percussion(); }
track bassPart() { track.instrument = bass; A2*67@0.8 1 E2*63@0.6 1 G2*63@0.8 1 D2*61@0.7 1 }
track chords() { track.instrument = keys; C4*45@1.7 E4*42@1.7 2 D4*45@1.7 F4*42@1.7 2 }
track detail() { track.instrument = pluck; track.root = E5; 0.5 E5*52@0.34 1.5 C5*45@0.3 1 G4*49@0.6 1 }
track percussion() {
    track.instrument = drums;
    kick*74@0.25 hat*38@0.1 0.5
    hat*43@0.1 0.5
    snare*62@0.2 hat*35@0.1 0.5
    hat*47@0.1 0.5
    kick*68@0.25 hat*39@0.1 0.5
    kick*48@0.2 0.5
    snare*64@0.2 hat*38@0.1 0.5
    hat*44@0.1 0.5
}
`],
    ['additive-keys', 'Additive Keys', `
song.masterGainDb = 9.05;
song.peakCeilingDbtp = -1;

song.beatsPerMinute = 48;
song.delayMix = 0.10;
song.delayBeats = 0.75;
song.delayFeedback = 0.35;
song.roomMix = 0.11;
song.endMode = "tail";
const organ = loadPreset("ModernEssentials/Warm Organ");
const bell = loadPreset("ModernEssentials/Glass Bell");
section() 4;
answer() 4;
track section() { harmony(); bells(); }
track answer() { harmony(); bellAnswer(); }
track bellAnswer() { track.instrument = bell; track.effects = [Delay({beats: 0.6, feedback: 0.26, mix: 0.28})]; A4*41@0.32 1.5 C5*36@0.45 1.5 G4*35@0.85 1 }
track harmony() { track.instrument = organ; F3*44@1.8 A3*41@1.8 2 D3*43@1.8 G3*41@1.8 2 }
track bells() { track.instrument = bell; C5*42@0.5 1.5 G5*32@0.5 1.5 E5*35@0.7 1 }
`],
    ['tidal-sleep', 'Tidal Sleep · 432 Hz', `
song.masterGainDb = 12.32;
song.peakCeilingDbtp = -1;

song.beatsPerMinute = 23;
song.tuningPitch = 432;
song.chorusMix = 0.045;
song.roomMix = 0.07;
const tide = loadPreset("ModernEssentials/Tidal Pad");
const air = loadPreset("ModernEssentials/Cloud Choir");
bed() 16;
drift() 16;
track bed() { floor(); halo(); }
track drift() { floor(); softerHalo(); }
track softerHalo() {
    track.instrument = air;
    track.effects = [Reverb({roomSize: 0.66, damping: 0.79, mix: 0.2})];
    track.automation = { expression: [[0, 0.55], [8, 0.8], [16, 0.50]] };
    E3*22@10 G3*19@10 8 A3*22@9 E4*17@9 8
}
track floor() { track.instrument = tide; A2*26@16 16 }
track halo() { track.instrument = air; E3*23@9 A3*24@9 8 C4*22@9 E3*21@9 8 }
`],
];

/** Verify the small factory bank and serve the exact pinned descriptor bytes. */
export async function addModernEssentials(assets, directory) {
    if (!directory) return null;
    const expected = resolve(directory, 'ModernEssentials');
    let source;
    try { source = await realpath(expected); }
    catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
    const indexBytes = await readFile(resolve(source, 'index.json'));
    const index = JSON.parse(indexBytes);
    const digest = hash(indexBytes);
    const base = `sound-bank/${digest}`;
    const alias = 'ModernEssentials';
    if (index.format !== 'songwalker-index' || index.version !== 1 || !Array.isArray(index.entries) || !index.entries.length) {
        throw Error('Invalid Modern Essentials index');
    }
    const names = new Set();
    const read = async path => {
        if (!/^[a-z0-9-]+\.json$/.test(path)) throw Error('Invalid factory preset path');
        const file = await realpath(resolve(source, path));
        if (!file.startsWith(source + sep)) throw Error('Factory preset escapes its bank');
        const bytes = await readFile(file);
        if (hash(bytes) !== index.integrity?.[path]) throw Error('Factory asset does not match the pinned index: ' + path);
        assets.set(`${base}/${path}`, ['application/json', bytes]);
        return JSON.parse(bytes);
    };
    const presets = [];
    for (const entry of index.entries) {
        const preset = await read(entry.path);
        if (entry.type !== 'preset' || preset.format !== 'songwalker-preset' || preset.version !== 1
            || preset.name !== entry.name || names.has(preset.name)
            || !preset.metadata?.author || preset.metadata.license !== 'CC0-1.0') {
            throw Error('Invalid or unattributed factory preset: ' + entry.name);
        }
        const checkGraph = (node, depth = 0) => {
            if (node?.type === 'oscillator' && node.config) return;
            if (node?.type === 'composite' && node.mode === 'layer' && depth < 3 && Array.isArray(node.children)
                && node.children.length >= 1 && node.children.length <= 8) {
                node.children.forEach(child => checkGraph(child, depth + 1));
                return;
            }
            throw Error('Factory presets must use local oscillator graphs: ' + preset.name);
        };
        checkGraph(preset.node);
        names.add(preset.name);
        presets.push({ name: preset.name, description: preset.metadata.description ?? '', tags: entry.tags ?? [] });
    }
    const mixes = (await read('mixes.json')).recipes;
    if (!Array.isArray(mixes) || !mixes.length || mixes.some(mix => typeof mix?.name !== 'string' || !mix.settings
        || Object.entries(mix.settings).some(([key, value]) => !Number.isFinite(value)
            || !(key === 'song.compressorThreshold' ? value >= -60 && value <= 0
                : ['song.chorusMix', 'song.delayMix', 'song.roomMix'].includes(key) && value >= 0 && value <= 1)))) {
        throw Error('Invalid factory mix recipe');
    }
    assets.set(`${base}/index.json`, ['application/json', indexBytes]);
    const url = './' + base + '/index.json';
    for (const [slug, , source] of modernExamples) {
        const song = `library(${[alias, url, digest].map(value => JSON.stringify(value)).join(', ')});\n` + source.trim() + '\n';
        assets.set(`songs/${slug}.sw`, ['text/plain; charset=utf-8', Buffer.from(song)]);
    }
    return { alias, url, digest, presets, mixes };
}
