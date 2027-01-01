import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { verifySiteRelease } from '../scripts/site-release.mjs';

test('checks the TV homepage, served bundle, and runtime integrity', async () => {
    const editor = 'a'.repeat(40);
    const editorBundle = 'assets/main-fixture.js';
    const files = new Map([
        [editorBundle, 'export {};'],
        ['assets/songwalker_chip-fixture.wasm', 'Studio chip decoder fixture'],
        ['songwalker-sw.js', '// service worker'],
        ['_songwalker-relay/relay_runtime.js', '// relay loader'],
        ['_songwalker-relay/relay_runtime_bg.wasm', 'relay wasm fixture'],
        ['shared-music/ct-music.js', '// player'],
        ['shared-music/media-controller.js', '// playback controller'],
        ['shared-music/music-studio.js', '// editor adapter'],
        ['shared-music/music-vgm.js', '// chip playback adapter'],
        ['shared-music/wasm/ct_music_core_bg.wasm', 'music wasm fixture'],
        ['shared-music/wasm/ct_vgm.wasm', 'Player chip decoder fixture'],
    ]);
    let example = 'fixture';
    const assets = Object.fromEntries([...files].map(([path, text]) => [
        path, createHash('sha256').update(text).digest('hex'),
    ]));
    files.set('editor-release.json', JSON.stringify({
        schema: 1, editor, editorBundle, modifiedSource: false, site: 'songwalker', examples: ['fixture'], assets,
    }));
    const server = createServer((request, response) => {
        const path = request.url.slice(1);
        if (path === '?tv=1') {
            response.end(`<script type="module" crossorigin src="/${editorBundle}"></script>` +
                `<select id="song-select"><option value="${example}">Example</option></select>`);
        } else if (files.has(path)) {
            response.end(files.get(path));
        } else {
            response.writeHead(404).end();
        }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
        const url = `http://127.0.0.1:${server.address().port}/?tv=1`;
        assert.equal((await verifySiteRelease(url, editor)).editorBundle, editorBundle);
        await assert.rejects(verifySiteRelease(url, 'b'.repeat(40)), /Expected source/);
        const temporary = await mkdtemp(join(tmpdir(), 'songwalker-webos-preflight-'));
        try {
            const output = join(temporary, 'ipk');
            const packager = fileURLToPath(new URL('../scripts/package-webos.mjs', import.meta.url));
            await assert.rejects(promisify(execFile)(process.execPath, [
                packager, url, output, '--preview', '--expect-revision', 'b'.repeat(40),
            ]), /Expected source/);
            await assert.rejects(access(output), { code: 'ENOENT' });
        } finally {
            await rm(temporary, { recursive: true, force: true });
        }
        const manifest = files.get('editor-release.json');
        for (const path of ['assets/songwalker_chip-fixture.wasm', 'shared-music/wasm/ct_vgm.wasm']) {
            const incomplete = JSON.parse(manifest);
            delete incomplete.assets[path];
            files.set('editor-release.json', JSON.stringify(incomplete));
            await assert.rejects(verifySiteRelease(url, editor), /runtime manifest is incomplete/);
        }
        files.set('editor-release.json', manifest);
        example = 'different';
        await assert.rejects(verifySiteRelease(url, editor), /different example lists/);
        example = 'fixture';
        files.set('shared-music/music-studio.js', '// stale editor adapter');
        await assert.rejects(verifySiteRelease(url, editor), /Runtime checksum mismatch for shared-music\/music-studio\.js/);
    } finally {
        await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    }
});
