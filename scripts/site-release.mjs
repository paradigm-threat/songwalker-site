import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const manifestName = 'editor-release.json';
const runtimeFiles = [
    'songwalker-sw.js',
    '_songwalker-relay/relay_runtime.js',
    '_songwalker-relay/relay_runtime_bg.wasm',
    'shared-music/ct-music.js',
    'shared-music/media-controller.js',
    'shared-music/music-studio.js',
    'shared-music/music-queue.js',
    'shared-music/music-vgm.js',
    'shared-music/wasm/ct_music_core_bg.wasm',
    'shared-music/wasm/ct_vgm.wasm',
];

const runtimeDirectories = [
    'assets',
    '_note-engine',
    '_phrase-engine',
    '_songwalker-relay',
    '_songwalker-visualizer',
    'shared-music',
    'shared-music/wasm',
];
const studioChipDecoder = /^assets\/songwalker_chip-[\w-]+\.wasm$/;
const runtimeFilename = /^[\w.-]+\.(css|js|wasm)$/;

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function editorBundle(html) {
    return /<script\b[^>]*\btype="module"[^>]*\bsrc="\/?(assets\/[^"/]+\.js)"/.exec(html)?.[1];
}

function exampleIDs(html) {
    const picker = /<select\b[^>]*\bid="song-select"[^>]*>(.*?)<\/select>/s.exec(html)?.[1] ?? '';
    return [...picker.matchAll(/<option\b[^>]*\bvalue="([^"]+)"/g)].map(([, id]) => id);
}

function git(root, args) {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
}

export async function writeSiteRelease(root, output, site, sharedPlayerRevision, versionedExampleArchives) {
    const read = file => readFile(resolve(output, file));
    const html = await read('index.html');
    const entry = editorBundle(html);
    if (!entry) throw Error('Cannot identify the built Studio entry point.');
    const examples = exampleIDs(html);
    if (!examples.length) throw Error('The built Studio homepage has no examples.');
    const chunks = (await Promise.all(runtimeDirectories.map(async directory => {
        const names = await readdir(resolve(output, directory)).catch(error => {
            if (error.code !== 'ENOENT') throw error;
            return [];
        });
        return names.filter(file => runtimeFilename.test(file)).map(file => directory + '/' + file);
    }))).flat();
    if (!chunks.some(file => studioChipDecoder.test(file))) throw Error('The Studio chip decoder is missing.');
    const files = [...new Set([entry, ...chunks, ...runtimeFiles])].sort();
    const assets = Object.fromEntries(await Promise.all(files.map(async file => [file, digest(await read(file))])));
    const source = {
        schema: 1,
        site,
        editor: git(root, ['rev-parse', 'HEAD']),
        core: (await readFile(resolve(root, 'scripts/core.rev'), 'utf8')).trim(),
        sdk: (await readFile(resolve(root, 'scripts/sdk.rev'), 'utf8')).trim(),
        combinedInstruments: true,
        songMetadata: true,
        // Generated and ignored assets are verified by their own digests.
        modifiedSource: Boolean(git(root, ['status', '--porcelain', '--untracked-files=no'])),
        editorBundle: entry,
        sharedMusicPlayer: { revision: sharedPlayerRevision },
        examples,
        versionedExampleArchives,
        assets,
    };
    await writeFile(resolve(output, manifestName), JSON.stringify(source, null, 2) + '\n');
}

function readTarget(target) {
    if (!/^https?:\/\//.test(target)) return path => readFile(resolve(target, path));
    const homepage = new URL(target);
    homepage.hash = '';
    if (!homepage.pathname.endsWith('/')) homepage.pathname += '/';
    return async path => {
        const url = path === 'index.html' ? homepage : new URL(path, homepage);
        const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
        if (!response.ok) throw Error(path + ' returned HTTP ' + response.status);
        return Buffer.from(await response.arrayBuffer());
    };
}

export async function verifySiteRelease(target, expectedCommit, expectedArtifact) {
    const read = readTarget(target);
    const release = JSON.parse(await read(manifestName));
    if (release.editor !== expectedCommit) throw Error(`Expected source ${expectedCommit}, found ${release.editor}.`);
    if (release.schema !== 1 || release.modifiedSource !== false || !release.assets) {
        throw Error('The release has no verified clean source and runtime manifest.');
    }
    const html = await read('index.html');
    const entry = editorBundle(html);
    if (!entry || entry !== release.editorBundle) throw Error('The homepage and release manifest use different Studio bundles.');
    const examples = exampleIDs(html);
    if (!examples.length || JSON.stringify(examples) !== JSON.stringify(release.examples)) {
        throw Error('The homepage and release manifest use different example lists.');
    }
    if (expectedArtifact) {
        const local = JSON.parse(await readFile(resolve(expectedArtifact, manifestName)));
        if (local.editor !== release.editor || local.site !== release.site ||
            local.sharedMusicPlayer.revision !== release.sharedMusicPlayer?.revision ||
            JSON.stringify(local.examples) !== JSON.stringify(release.examples) ||
            JSON.stringify(local.versionedExampleArchives) !== JSON.stringify(release.versionedExampleArchives) ||
            Object.keys(local.assets).length !== Object.keys(release.assets).length ||
            Object.entries(local.assets).some(([path, hash]) => release.assets[path] !== hash)) {
            throw Error('The served release differs from the local artifact.');
        }
    }
    const required = [entry, ...runtimeFiles];
    if (required.some(file => !Object.hasOwn(release.assets, file)) ||
        !Object.keys(release.assets).some(file => studioChipDecoder.test(file))) {
        throw Error('The runtime manifest is incomplete.');
    }
    for (const [path, hash] of Object.entries(release.assets)) {
        // Keep the hosted check on app runtime files and out of the media library.
        const separator = path.lastIndexOf('/');
        const directory = path.slice(0, separator);
        const filename = path.slice(separator + 1);
        if (!runtimeFiles.includes(path) && (!runtimeDirectories.includes(directory) || !runtimeFilename.test(filename))) {
            throw Error('Unexpected runtime path ' + path);
        }
        if (!/^[0-9a-f]{64}$/.test(hash) || digest(await read(path)) !== hash) {
            throw Error('Runtime checksum mismatch for ' + path);
        }
    }
    return release;
}
