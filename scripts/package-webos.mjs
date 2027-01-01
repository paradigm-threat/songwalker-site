import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { verifySiteRelease } from './site-release.mjs';

const appName = JSON.parse(readFileSync(new URL('../public/songwalker.webmanifest', import.meta.url), 'utf8')).short_name;

const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
        preview: { type: 'boolean' },
        'expect-revision': { type: 'string' },
    },
});
if (positionals.length > 2) throw new Error('Specify at most a site URL and output directory.');
const [site = 'https://songwalker.net/', output = 'webos-dist'] = positionals;
const preview = values.preview;
const expected = values['expect-revision'];
const url = new URL(site);
if (url.username || url.password || (url.protocol !== 'https:' && !(preview && url.protocol === 'http:'))) {
    throw new Error('Use an HTTPS website URL. For local Developer Mode testing, pass --preview with the LAN URL.');
}
const app = preview ? 'net.clevertree.app.songwalker.preview' : 'net.clevertree.app.songwalker';
url.searchParams.set('tv', '1');
if (expected !== undefined) {
    if (!/^[a-f0-9]{40}$/.test(expected)) throw new Error('Enter the complete 40-character Git source revision.');
    const release = await verifySiteRelease(url.href, expected);
    if (release.site !== 'songwalker') throw new Error('The hosted site is not a SongWalker release.');
    console.log(`Verified hosted SongWalker source ${release.editor} before packaging.`);
}
const destination = resolve(output);
mkdirSync(destination, { recursive: true });
const staging = mkdtempSync(join(destination, 'songwalker-app-'));
try {
    const config = {
        id: app, version: '0.1.1', vendor: 'Clever Tree LLC', type: 'web',
        main: 'index.html', resolution: '1920x1080', disableBackHistoryAPI: false,
        requiredACG: [], title: preview ? `${appName} Preview` : appName, icon: 'icon.png',
    };
    writeFileSync(join(staging, 'appinfo.json'), JSON.stringify(config, null, 2) + '\n');
    copyFileSync(new URL('../public/icon.png', import.meta.url), join(staging, 'icon.png'));
    const address = JSON.stringify(url.href).replaceAll('<', '\\u003c');
    writeFileSync(join(staging, 'index.html'), '<!doctype html><html lang="en"><meta charset="utf-8">' +
        `<title>${appName}</title><p>Opening ${appName}…</p><script>location.replace(` + address + ');</script></html>');
    execFileSync('ares-package', ['--no-minify', '-o', destination, staging], { stdio: 'inherit' });
} finally {
    rmSync(staging, { recursive: true, force: true });
}
