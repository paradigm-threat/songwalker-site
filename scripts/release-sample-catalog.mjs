import { createHash } from 'node:crypto';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { posix, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const prefix = 'songwalker-example-catalog';

function relativePath(value) {
    if (typeof value !== 'string' || !value || value.startsWith('/') || /[%\\?#]/.test(value)
        || value.split('/').some(part => !part || part === '..' || part === '.')) {
        throw Error('Invalid sample catalog path: ' + value);
    }
    return value;
}

export function externalAudio(value, found = []) {
    if (!value || typeof value !== 'object') return found;
    for (const [key, child] of Object.entries(value)) {
        if (key === 'audio' && child?.type === 'external') found.push(child);
        else if (key === 'audio' && child?.type !== 'inlineFile' && child?.type !== 'inlinePcm') {
            throw Error('An example uses an unsupported catalog sample reference');
        } else externalAudio(child, found);
    }
    return found;
}

/** Package only the reviewed sample presets the bundled examples actually use. */
export async function addReleaseSampleCatalog({ assets }, catalogDirectory, publicSongs, sdkDirectory) {
    const catalog = await realpath(catalogDirectory);
    const sdk = await import(pathToFileURL(resolve(sdkDirectory, 'index.js')).href);
    sdk.initSync({ module: await readFile(resolve(sdkDirectory, 'wasm/songwalker_core_bg.wasm')) });
    const libraries = new Map();
    const songs = new Map();

    async function readCatalog(path) {
        const file = await realpath(resolve(catalog, relativePath(path)));
        if (!file.startsWith(catalog + sep)) throw Error('Sample catalog path escapes its root: ' + path);
        return readFile(file);
    }

    for (const name of (await readdir(publicSongs)).filter(name => name.endsWith('.sw')).sort()) {
        if (assets.has('songs/' + name)) continue;
        const source = await readFile(resolve(publicSongs, name), 'utf8');
        let document;
        try { document = new sdk.SongDocument(source); }
        catch (error) { throw Error(`Cannot read example ${name}: ${error}`, { cause: error }); }
        try {
            const score = document.inspection();
            const pinned = new Set((score.libraries ?? []).map(library => library.alias));
            const aliases = new Set();
            for (const reference of score.required_presets) {
                const slash = reference.indexOf('/');
                if (slash < 1) throw Error('Use an indexed preset in a bundled example: ' + reference);
                const alias = reference.slice(0, slash);
                if (pinned.has(alias)) continue;
                const preset = reference.slice(slash + 1);
                relativePath(alias);
                aliases.add(alias);
                if (!libraries.has(alias)) libraries.set(alias, new Set());
                libraries.get(alias).add(preset);
            }
            if (aliases.size) songs.set(name, { source, aliases });
        } finally {
            document.free();
        }
    }

    const pins = new Map();
    for (const [alias, requested] of libraries) {
        const original = JSON.parse(await readCatalog(alias + '/index.json'));
        const entries = [];
        const files = new Map();
        for (const name of [...requested].sort()) {
            const entry = original.entries.find(entry => entry.type === 'preset' && entry.name === name);
            if (!entry) throw Error('Missing release preset: ' + alias + '/' + name);
            const presetPath = relativePath(entry.path);
            const descriptor = await readCatalog(alias + '/' + presetPath);
            const preset = JSON.parse(descriptor);
            if (preset.name !== name) throw Error('Release preset name differs from its index: ' + name);
            files.set(presetPath, ['application/json', descriptor]);
            entries.push(entry);
            for (const sample of externalAudio(preset.node ?? preset.graph)) {
                const samplePath = posix.join(posix.dirname(presetPath), relativePath(sample.path ?? sample.url));
                let file = files.get(samplePath);
                if (!file) {
                    if (sample.codec !== 'mp3' && sample.codec !== 'wav') throw Error('Unknown sample codec: ' + sample.codec);
                    file = [sample.codec === 'mp3' ? 'audio/mpeg' : 'audio/wav', await readCatalog(alias + '/' + samplePath)];
                    files.set(samplePath, file);
                }
                if (sha256(file[1]) !== sample.sha256?.toLowerCase()) {
                    throw Error('Release sample SHA-256 differs from its preset: ' + alias + '/' + samplePath);
                }
            }
        }
        const integrity = Object.fromEntries([...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
            .map(([path, [, bytes]]) => [path, sha256(bytes)]));
        const index = Buffer.from(JSON.stringify({ format: 'songwalker-index', version: 1, name: original.name, entries, integrity }));
        const digest = sha256(index);
        const root = prefix + '/' + alias + '/' + digest;
        for (const [path, file] of files) assets.set(root + '/' + path, file);
        assets.set(root + '/index.json', ['application/json', index]);
        pins.set(alias, { root, digest });
    }

    for (const [name, { source, aliases }] of songs) {
        const declarations = [...aliases].sort().map(alias => {
            const { root, digest } = pins.get(alias);
            return 'library(' + [alias, './' + root + '/index.json', digest].map(value => JSON.stringify(value)).join(', ') + ');';
        }).join('\n') + '\n';
        const newline = source.indexOf('\n');
        const at = source.startsWith('song.timing') && newline >= 0 ? newline + 1 : 0;
        assets.set('songs/' + name, ['text/plain; charset=utf-8', Buffer.from(source.slice(0, at) + declarations + source.slice(at))]);
    }
}
