import { midiFixture } from './midi-file-fixture.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { homepageChoir, homepageExamples } from '../scripts/homepage-choir.mjs';

const root = resolve(process.env.SONGWALKER_BUNDLE || 'dist');
const sampleCatalog = process.env.SONGWALKER_TEST_CATALOG && resolve(process.env.SONGWALKER_TEST_CATALOG);
const isSnesology = process.env.VITE_SITE_VARIANT === 'snesology';
const storageKey = JSON.stringify(isSnesology ? 'snesology_source' : 'songwalker_source');
const types = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.wasm':'application/wasm', '.svg':'image/svg+xml' };
let suppressChoirSample = false;
const choirRequests = [];
const vowelRequests = [];
const drumRequests = [];
const archiveRequests = [];
const chipRequests = [];
const archivePath = (slug, bytes) => `/songs/${slug}-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.swa`;

function sineFixture() {
    const rate = 8000;
    const count = rate * 8;
    const wav = Buffer.alloc(44 + count * 2);
    wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(count * 2, 40);
    for (let i = 0; i < count; i++) wav.writeInt16LE(Math.round(2500 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + 2 * i);
    return wav;
}

const server = createServer(async (req, res) => {
    try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const name = url.pathname;
        if (/(?:ct_vgm|songwalker_chip[^/]*?)\.wasm$/.test(name)) chipRequests.push(name);
        if (name === '/test-tone.wav') {
            const wav = sineFixture();
            const [start, end] = (req.headers.range ?? '').replace(/^bytes=/, '').split('-');
            if (start) {
                const from = Number(start);
                const through = end ? Number(end) : wav.length - 1;
                return res.writeHead(206, {
                    'Content-Type': 'audio/wav', 'Content-Range': 'bytes ' + from + '-' + through + '/' + wav.length,
                    'Content-Length': through - from + 1, 'Accept-Ranges': 'bytes',
                }).end(wav.subarray(from, through + 1));
            }
            return res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Accept-Ranges': 'bytes' }).end(wav);
        }
        if (sampleCatalog && name.startsWith('/test-catalog/')) {
            const asset = resolve(sampleCatalog, decodeURIComponent(name.slice('/test-catalog/'.length)));
            if (!asset.startsWith(sampleCatalog + '/')) return res.writeHead(404).end();
            const file = await readFile(asset);
            return res.writeHead(200, { 'Content-Type': asset.endsWith('.json') ? 'application/json' : 'application/octet-stream' }).end(file);
        }
        if (name.startsWith('/songwalker-samples/')) choirRequests.push(name);
        if (name.startsWith('/songwalker-vowels/')) vowelRequests.push(name);
        if (name.startsWith('/songwalker-drums/')) drumRequests.push(name);
        if (name.endsWith('.swa')) archiveRequests.push(name);
        if (suppressChoirSample && name === '/songwalker-samples/a3.wav') return res.writeHead(503).end();
        const path = resolve(root + (name === '/' || name === '/embedded.html' ? '/index.html' : name));
        if (!path.startsWith(root + '/')) return res.writeHead(404).end();
        const file = await readFile(path);
        if (name === '/embedded.html') {
            return res.writeHead(200, { 'Content-Type': 'text/html' })
                .end(file);
        }
        res.writeHead(200, { 'Content-Type': types[extname(name === '/' ? '.html' : name)] || (name === '/' ? 'text/html' : 'application/octet-stream') });
        res.end(file);
    } catch { res.writeHead(404).end(); }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const profile = await mkdtemp(join(tmpdir(), 'songwalker-browser-'));
const chrome = spawn(process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless', '--mute-audio',
    ...(process.env.SONGWALKER_INSTRUMENTS_ONLY === '1' ? [] : ['--autoplay-policy=no-user-gesture-required']),
    '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0',
    ...((process.env.SONGWALKER_LIVE_URL || process.env.SONGWALKER_REAL_CHAT_ONLY) ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']),
    '--user-data-dir=' + profile, 'about:blank',
], { stdio: 'ignore' });

async function until(fn, reason) {
    for (let i = 0; i < 150; i++) {
        const result = await fn();
        if (result) return result;
        await sleep(100);
    }
    throw new Error(reason);
}

let socket;
browserSuite: try {
    const port = await until(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0],
        'Chrome did not start');
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open');
    const pending = new Map();
    let next = 0;
    const pageErrors = [];
    const networkRequests = [];
    socket.onmessage = ({ data }) => {
        const reply = JSON.parse(data);
        if (reply.method === 'Network.requestWillBeSent') networkRequests.push(reply.params.request.url);
        if (reply.method === 'Fetch.requestPaused') {
            const { requestId, request } = reply.params;
            const filename = new URL(request.url).pathname.split('/').at(-1);
            const source = filename === 'clevertree-room.js' ? `
                window.CleverTreeRoom = { mount(host, { channel }) {
                    (window.chatMounts ??= []).push(channel);
                    host.innerHTML = '<textarea aria-label="Test message draft"></textarea>';
                    const draft = host.querySelector('textarea');
                    draft.value = sessionStorage.getItem('room-fixture-draft') ?? '';
                    return { destroy() {
                        sessionStorage.setItem('room-fixture-draft', draft.value);
                        window.chatCloses = (window.chatCloses ?? 0) + 1;
                    } };
                } };
            ` : '';
            void send('Fetch.fulfillRequest', {
                requestId, responseCode: 200,
                responseHeaders: [{ name: 'Content-Type', value: filename.endsWith('.css') ? 'text/css' : 'text/javascript' }],
                body: Buffer.from(source).toString('base64'),
            });
        }
        if (reply.method === 'Runtime.exceptionThrown') {
            pageErrors.push(reply.params.exceptionDetails.exception?.description ?? reply.params.exceptionDetails.text);
        }
        if (reply.method === 'Runtime.consoleAPICalled' && reply.params.type === 'error') {
            pageErrors.push(reply.params.args.map(value => value.description ?? value.value).join(' '));
        }
        if (!pending.has(reply.id)) return;
        const { resolve, reject } = pending.get(reply.id);
        pending.delete(reply.id);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result);
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        pending.set(++next, { resolve, reject });
        socket.send(JSON.stringify({ id: next, method, params }));
    });
    const evalJs = async expression => {
        const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        return result.result.value;
    };
    const click = id => evalJs('document.getElementById(' + JSON.stringify(id) + ').click()');
    const findCommand = label => evalJs('(() => { document.querySelector("#tab-commands").click(); ' +
        'const query = document.querySelector("#song-command-query"); query.value = ' + JSON.stringify(label) +
        '; query.dispatchEvent(new Event("input")); })()');
    const chooseCommand = async label => {
        await findCommand(label);
        await evalJs('document.querySelector("#song-command-results button:enabled").click()');
    };
    const mouse = (type, point) => send('Input.dispatchMouseEvent', {
        type, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...point,
    });
    const source = `const swell = 0.3;
      song.beatsPerMinute = 40;
      song.tuningPitch = 432;
      tone(Oscillator({type: 'sine', attack: swell, release: 2, gain: 0.5}));
      track tone(inst) { track.instrument = inst; [A3, C#4]*6@4 4 }`;
    const formatFixture = 'E4@0.640\n. G4 1\n// keep this comment\n';
    const trackerSong = `const bass = Oscillator({type:'sine'});
      const keys = Oscillator({type:'triangle'});
      bassline(); lead();
      track bassline() { track.instrument = bass; [C3, G3]@0.5 1; E3@0.5 1 }
      track lead() { track.instrument = keys; C5@0.5 1 }`;
    const kitTrackerSong = 'const kit = Oscillator(); ' +
        'kit.noteNames = { kick: "C2", hat: "F#2" }; beat(); ' +
        'track beat() { track.instrument = kit; kick*87@0.5 hat*55@0.25\n1\n}';
    const overlappingTrackerSong = Array.from({ length: 8 }, (_, i) => 'const other' + i + ' = Oscillator();').join('\n') +
        '\nconst pad = Oscillator(); section(); track section() { verse() 4; verse() }' +
        '\ntrack verse() {\n    track.instrument = pad;\n    C4@0.5 1;\n    G4@0.5 7\n}';
    const recordingSong = 'song.beatsPerMinute = 120; verse(); track verse() { track.instrument = "sine"; C4@1 4 E4@1 4 }';
    const continuousTrackerSong = 'song.beatsPerMinute = 120; verse(); ' +
        'track verse() { track.instrument = "triangle"; C4@0.5 7.75 D4@0.25 0.25 E4@0.25 0.25 G4@0.5 1024 }';
    const denseSong = Array.from({ length: 360 }, () => 'phrase() 4;').join('\n') +
        '\ntrack phrase() { track.instrument = "sine"; A4@0.4 1 G4@0.4 1 F4@0.4 1 E4@0.4 1 }';
    const firstCallSong = `
        const bass = Oscillator({type: 'sine'});
        const bright = Oscillator({type: 'triangle'});
        song.beatsPerMinute = 120;
        song.solo = [bass];
        2
        verse() 1;
        verse();
        track verse() { melody(); low(); }
        track melody() { track.instrument = bright; 0.25 E5@1 2 }
        track low() { track.instrument = bass; 0.5 C3@1 2 }
    `;
    const auditionSong = `song.beatsPerMinute = 120;
      const shared = Oscillator({type: 'sine'});
      intro(shared) 2; verse(shared) 4; verse(shared) 4;
      track intro(inst) { track.instrument = inst; C4 1 }
      track verse(inst) { track.instrument = inst; E4 1 G4 1 }`;
    const pitchedSong = 'motif()^C4 2; motif()^F4 2; track motif() { A4@0.5 1 E5@0.5 1 }';
    const arrangedSong = 'intro(); rhythm() 4; chorus() 4; outro(); ' +
        'track intro() { C4 4 } track rhythm() { C2 12 } track chorus() { keys(); } ' +
        'track keys() { G4 2; A4 2 } track outro() { E4 4 }';
    const chipSource = 'const chipLead = Chip({file: "fixture.nsf"}); play(); track play() { track.instrument = chipLead; C4@1 1 }';
    const configurationExample = homepageExamples().source;
    const isolatedExample = await readFile(new URL('../src/examples/slow-echo.sw', import.meta.url), 'utf8');
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `window.audioChunks = [];
          // These fixtures accepted the old window.confirm. The Player suite exercises
          // the actual save, discard, and cancel choices instead.
          if (${process.env.SONGWALKER_LIBRARY_ONLY !== '1'}) {
              new MutationObserver(() => {
                  document.querySelector('#song-switch-dialog[open] button[value="discard"]')?.click();
              }).observe(document, { attributes: true, attributeFilter: ['open'], subtree: true });
          }
          window.workspaceNavigation = Math.random();
          try {
              if (location.search !== '?midi-connection') localStorage.removeItem(${storageKey} + '_midi_input');
              if (location.search !== '?player-workspace' && location.search !== '?workspace-persistence') {
                  if (${process.env.SONGWALKER_LIBRARY_ONLY === '1'}) localStorage.removeItem(${storageKey} + '_workspace_tab');
                  else localStorage.setItem(${storageKey} + '_workspace_tab', 'editor');
                  localStorage.removeItem(${storageKey} + '_workspace_studio-tab');
                  localStorage.removeItem(${storageKey} + '_workspace_view');
              }
              if (location.search === '?sample-test') localStorage.setItem(${storageKey}, ${JSON.stringify(homepageChoir().source)});
              else if (location.search === '?format-source') localStorage.setItem(${storageKey}, ${JSON.stringify(formatFixture)});
              else if (location.search === '?arrange-controls') localStorage.setItem(${storageKey}, ${JSON.stringify(arrangedSong)});
              else if (location.search === '?arrange-test') localStorage.setItem(${storageKey}, ${JSON.stringify(homepageExamples().source)});
              else if (location.search === '?chip-editor') localStorage.setItem(${storageKey}, ${JSON.stringify(chipSource)});
              else if (location.search === '?configuration-test') localStorage.setItem(${storageKey}, ${JSON.stringify(configurationExample)});
              else if (location.search === '?mastering-test') localStorage.setItem(${storageKey}, 'song.beatsPerMinute = 120; C4@2 2; E4@2 2;');
              else if (location.search === '?isolated-effects-test') localStorage.setItem(${storageKey}, ${JSON.stringify(isolatedExample)});
              else if (location.search === '?sample-new' || location.search === '?player-workspace' ||
                  new URLSearchParams(location.search).has('tv')) localStorage.removeItem(${storageKey});
              else if (new URLSearchParams(location.search).has('example')) localStorage.setItem(${storageKey}, ${JSON.stringify(source)});
              else if (location.search === '?drag-test') localStorage.setItem(${storageKey}, ${JSON.stringify(denseSong)});
              else if (location.search === '?completion-test') localStorage.setItem(${storageKey}, 'track.no');
              else if (location.search === '?pitch-target-test') localStorage.setItem(${storageKey}, ${JSON.stringify(pitchedSong)});
              else if (location.search === '?tracker-test') localStorage.setItem(${storageKey}, ${JSON.stringify(trackerSong)});
              else if (location.search === '?tracker-scroll-test') localStorage.setItem(${storageKey}, ${JSON.stringify(continuousTrackerSong)});
              else if (location.search === '?kit-tracker-test') localStorage.setItem(${storageKey}, ${JSON.stringify(kitTrackerSong)});
              else if (location.search === '?overlapping-tracker-test') localStorage.setItem(${storageKey}, ${JSON.stringify(overlappingTrackerSong)});
              else if (location.search === '?recording-test') localStorage.setItem(${storageKey}, ${JSON.stringify(recordingSong)});
              else if (location.search === '?first-call-test') localStorage.setItem(${storageKey}, ${JSON.stringify(firstCallSong)});
              else if (location.search === '?audition-test') localStorage.setItem(${storageKey}, ${JSON.stringify(auditionSong)});
              else localStorage.setItem(${storageKey}, ${JSON.stringify(source)});
          } catch {}
          window.songSaves = 0;
          const setItem = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, ...args) {
            if (key === ${storageKey}) window.songSaves++;
            return setItem.call(this, key, ...args);
          };
          const add = EventTarget.prototype.addEventListener;
          EventTarget.prototype.addEventListener = function (type, ...args) {
            if (type === 'click' && this.id === 'play-btn') window.musicPlayAttached = true;
            return add.call(this, type, ...args);
          };
          const start = AudioBufferSourceNode.prototype.start;
          AudioBufferSourceNode.prototype.start = function (...args) {
            if (!window.audioChunks.length) window.firstAudioChunkAt = performance.now();
            window.audioChunks.push(this.buffer?.length || 0);
            if (window.checkChoirSignal && this.buffer) {
                window.choirPeak = this.buffer.getChannelData(0).reduce(
                    (peak, value) => Math.max(peak, Math.abs(value)), window.choirPeak || 0);
            }
            return start.apply(this, args);
          };`,
    });
    await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 860, deviceScaleFactor: 1, mobile: false });
    if (process.env.SONGWALKER_WAVE_FIXTURES) {
        const fixtureRoot = resolve(process.env.SONGWALKER_WAVE_FIXTURES);
        const navigate = async () => {
            await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?mode=studio' });
            await until(() => evalJs('window.musicPlayAttached'), 'Studio did not initialize');
        };
        const dialog = '#wave-import';
        const original = () => evalJs(`localStorage.getItem(${storageKey})`);
        const pick = async (path, invalid = false) => {
            const bytes = invalid ? Buffer.from('This is not audio') : await readFile(join(fixtureRoot, path));
            await evalJs(`window.showOpenFilePicker = async options => {
                window.waveFileOptions = options;
                return [{ getFile: async () => new File([Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}), c => c.charCodeAt(0))], ${JSON.stringify(path)}) }];
            };`);
        };
        const review = () => until(() => evalJs('!document.querySelector("#wave-import-review").hidden'), 'Analysis did not reach review');
        const status = () => evalJs('document.querySelector("#wave-import-status").textContent');

        await navigate();
        const before = await original();
        await pick('invalid.wav', true);
        await chooseCommand('Analyze audio file…');
        await until(async () => /audio file/.test(await status()), 'Invalid recording was not rejected');
        assert.equal(await original(), before);
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        assert.equal(await evalJs(`document.querySelector("${dialog}").open`), false);
        assert.equal(await evalJs('document.activeElement.id'), 'analyze-wave-btn');
        const filter = await evalJs('Object.values(window.waveFileOptions.types[0].accept).flat()');
        assert.deepEqual(filter.sort(), ['.flac', '.mp3', '.wav']);

        await pick('chunk-boundaries.wav');
        await click('analyze-wave-btn');
        await until(() => evalJs(`document.querySelector("${dialog}").open`), 'Analysis dialog did not open');
        await click('wave-import-cancel');
        assert.equal(await original(), before);
        assert.equal(await evalJs(`document.querySelector("${dialog}").open`), false);

        for (const path of ['solo.mp3', 'solo.flac']) {
            await pick(path);
            await click('analyze-wave-btn');
            await review();
            assert.match(await evalJs('document.querySelector("#wave-import-pitched-label").textContent'), /\([1-9][0-9]*\)/);
            await click('wave-import-cancel');
            assert.equal(await original(), before);
        }

        await pick('solo.wav');
        await click('analyze-wave-btn');
        await review();
        await evalJs(`document.querySelector('#wave-import-bpm').value = '120';
            document.querySelector('#wave-import-embed').checked = true;`);
        await click('wave-import-create');
        await until(() => evalJs('document.querySelector("#song-switch-dialog").open || document.querySelector("#save-btn").textContent === "Download .swa"'),
            'Candidate song did not validate');
        const discard = await evalJs('document.querySelector("#song-switch-dialog[open] button[value=discard]")?.id');
        if (discard) await click(discard);
        else await evalJs('document.querySelector("#song-switch-dialog[open] button[value=discard]")?.click()');
        await until(() => evalJs('document.querySelector("#save-btn").textContent === "Download .swa"'), 'Reference archive did not open');
        await evalJs(`window.showSaveFilePicker = async () => ({ async createWritable() {
            return { async write(bytes) { window.waveArchive = bytes; }, async close() {} };
        } });`);
        await click('save-btn');
        await until(() => evalJs('window.waveArchive?.byteLength > 8'), 'Reference archive could not be saved');
        const archive = Buffer.from(await evalJs('Array.from(new Uint8Array(window.waveArchive))'));
        const manifest = JSON.parse(archive.subarray(8, 8 + archive.readUInt32LE(4)));
        const wav = await readFile(join(fixtureRoot, 'solo.wav'));
        assert.equal(manifest.files.find(file => file.path.endsWith('.wav')).sha256, createHash('sha256').update(wav).digest('hex'));
        await writeFile(join(fixtureRoot, 'studio-reference.swa'), archive);
        await evalJs('window.checkChoirSignal = true; window.choirPeak = 0');
        await click('play-btn');
        await until(() => evalJs('window.choirPeak > 0.025'), 'The Source Audio sampler did not render the embedded recording');
        await click('stop-btn');
        console.log('Chrome verified picker filtering, invalid input, cancellation, MP3/FLAC/WAV analysis, review, archive reopen, the original WAV digest and audible source playback.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_FORMAT_ONLY === '1') {
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?format-source' });
        await until(() => evalJs('window.musicPlayAttached'), 'Formatter fixture did not initialize');
        const saved = () => evalJs(`localStorage.getItem(${storageKey})`);
        await findCommand('Format SongWalker source');
        await evalJs('document.querySelector("#song-command-query").focus()');
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await until(async () => (await saved())?.includes('E4@.640 . G4 1'), 'Inline format did not preserve the gate or join the wait');
        assert.ok((await saved()).includes('// keep this comment'));
        assert.equal(await evalJs('document.activeElement.closest(".monaco-editor") !== null'), true);
        await send('Input.dispatchKeyEvent', {
            type: 'rawKeyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90,
            modifiers: process.platform === 'darwin' ? 4 : 2,
        });
        await until(async () => await saved() === formatFixture, 'One Undo did not restore the source');
        await click('tab-settings');
        await evalJs(`const style = document.querySelector('#song-format-style');
            style.value = 'expanded'; style.dispatchEvent(new Event('change'));`);
        await send('Page.reload', {});
        await until(() => evalJs('window.musicPlayAttached'), 'Formatter did not initialize after reload');
        assert.equal(await evalJs('document.querySelector("#song-format-style").value'), 'expanded');
        await chooseCommand('Format SongWalker source');
        await until(async () => (await saved())?.includes('G4\n1'), 'Expanded format did not put the wait on its own line');
        const address = 'http://127.0.0.1:' + server.address().port;
        await send('Page.navigate', { url: address + '/?example=first-groove' });
        await until(() => evalJs('document.querySelector("#save-btn")?.textContent === "Download .swa"'),
            'The bundled archive did not open');
        await chooseCommand('Format SongWalker source');
        await until(() => evalJs('document.querySelector("#song-edit-status")?.textContent === "Source formatted."'),
            'The editor could not format its open archive');
        await evalJs(`window.showSaveFilePicker = async () => ({ async createWritable() {
            return { async write(bytes) { window.formattedArchive = bytes; }, async close() {} };
        } });`);
        await click('save-btn');
        await until(() => evalJs('window.formattedArchive?.byteLength > 8'), 'The formatted archive could not be saved');
        const files = await evalJs(`(() => {
            const bytes = window.formattedArchive;
            const end = 8 + new DataView(bytes).getUint32(4, true);
            return JSON.parse(new TextDecoder().decode(bytes.slice(8, end))).files;
        })()`);
        const prior = await readFile(join(root, 'songs/first-groove.swa'));
        const priorFiles = JSON.parse(prior.subarray(8, 8 + prior.readUInt32LE(4))).files;
        assert.deepEqual(files.filter(file => file.reference), priorFiles.filter(file => file.reference));
        assert.notEqual(files.find(file => file.path === 'first-groove.sw').sha256,
            priorFiles.find(file => file.path === 'first-groove.sw').sha256);
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified Format by keyboard, precise gates, Undo, the saved style, and formatting an open archive.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_SAMPLER_MAP_ONLY === '1') {
        const base = process.env.SONGWALKER_LIVE_URL || 'http://127.0.0.1:' + server.address().port;
        await send('Page.navigate', { url: base + '/?mode=studio' });
        await until(() => evalJs('window.musicPlayAttached && document.body.dataset.songActiveWorkspace === "editor"'),
            'Studio did not initialize');
        const stage = 'document.getElementById("song-sample-staged")';
        const list = 'document.getElementById("song-sample-instruments")';
        const bands = () => evalJs('[...document.querySelectorAll("[data-map-zone]")].map(zone => zone.getAttribute("aria-label"))');
        const range = () => evalJs(`['low', 'high'].map(name => document.querySelector('[data-sample=' + name + ']').valueAsNumber)`);
        const awaitDraft = () => until(() => evalJs(`!${stage}.hidden && !document.getElementById('song-sample-confirm').disabled`), 'Mapping draft did not become ready');
        await click('tab-instruments');
        await click('sound-tab-samples');
        await evalJs(`window.sampleFixture = (name, variant = 0) => {
            const waveform = new Uint8Array(${JSON.stringify([...sineFixture().subarray(0, 4044)])});
            const view = new DataView(waveform.buffer);
            view.setUint32(4, waveform.length - 8, true);
            view.setUint32(40, waveform.length - 44, true);
            if (variant) view.setInt16(80, 2900, true);
            return new File([waveform], name, { type: 'audio/wav' });
        };`);
        await evalJs(`(() => {
            const map = document.getElementById('song-sample-keymap');
            const ruler = map.querySelector('[data-map-ruler]');
            const files = new DataTransfer();
            files.items.add(window.sampleFixture('Mapped tone.wav'));
            ruler.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true,
                clientX: ruler.getBoundingClientRect().left + 52 * 20 + 10, dataTransfer: files }));
        })()`);
        await awaitDraft();
        assert.deepEqual(await range(), [52, 52]);
        assert.equal((await bands()).length, 1);
        await until(() => evalJs('!document.querySelector("[data-sample=waveform]").hidden'), 'Waveform did not render');
        await click('song-sample-original');
        await until(() => evalJs('window.audioChunks.length > 0'), 'The original recording could not audition');
        await click('song-sample-stop-preview');
        await click('song-sample-confirm');
        await until(() => evalJs(`${stage}.hidden && ${list}.value === 'ProjectSamples/Mapped tone'`), 'The import did not commit');
        await evalJs(`document.querySelector('[data-map-zone="0"]').click()`);
        await awaitDraft();
        await evalJs(`(() => {
            const key = document.getElementById('song-sample-map-key');
            key.value = '53';
            key.dispatchEvent(new Event('input'));
            const files = new DataTransfer();
            files.items.add(window.sampleFixture('Shared A.wav'));
            files.items.add(window.sampleFixture('Shared B.wav'));
            const picker = document.getElementById('song-sample-map-file');
            picker.files = files.files;
            picker.dispatchEvent(new Event('change'));
        })()`);
        await until(async () => (await bands()).length === 3, 'Batch placement did not create both zones');
        assert.deepEqual(await range(), [53, 53]);
        await click('song-sample-confirm');
        await until(() => evalJs(stage + '.hidden'), 'The batch mapping did not commit');
        await click('song-sample-edit');
        await evalJs(`(() => {
            const zones = document.getElementById('song-sample-zones');
            zones.value = '1';
            zones.dispatchEvent(new Event('change'));
        })()`);
        assert.match(await evalJs('document.getElementById("song-sample-replace-summary").textContent'), /Zone 2, Zone 3/);
        await evalJs(`(() => {
            const files = new DataTransfer();
            files.items.add(window.sampleFixture('Selected zone replacement.wav', 1));
            const picker = document.getElementById('song-sample-replace-file');
            picker.files = files.files;
            picker.dispatchEvent(new Event('change'));
        })()`);
        await until(() => evalJs('document.getElementById("song-sample-status").textContent.includes("Replacement ready for 1 zone")'), 'Selected zone replacement did not stage');
        assert.equal(await evalJs('document.getElementById("song-sample-replace-all").hidden'), true);
        await evalJs(`document.querySelector('[data-map-zone="1"]').focus()`);
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        assert.deepEqual(await range(), [54, 54]);
        assert.match(await evalJs('document.getElementById("song-sample-error").textContent'), /both cover F#3/);
        await click('song-sample-cancel');
        await click('song-sample-edit');
        assert.equal((await bands()).length, 3);
        assert.equal(await evalJs('document.getElementById("song-sample-error").textContent'), '');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth + 1'), true);
        assert.equal(await evalJs('document.getElementById("song-sample-keymap").scrollWidth > document.getElementById("song-sample-keymap").clientWidth'), true);
        await send('Emulation.clearDeviceMetricsOverride');
        const setting = '#song-remove-unused-recordings';
        const cleanup = '#song-sample-cleanup';
        const cleanupVisible = () => evalJs(`!document.querySelector('${cleanup}').hidden`);
        const mappingText = () => evalJs(`document.querySelector('${cleanup}').textContent`);
        const useSettings = () => click('tab-settings');
        const editMapping = async () => {
            await click('tab-instruments');
            await click('sound-tab-samples');
            await until(() => evalJs(`[...${list}.options].some(option => option.value === 'ProjectSamples/Mapped tone')`),
                'The sampler picker did not restore the imported instrument');
            await evalJs(`${list}.value = 'ProjectSamples/Mapped tone';
                ${list}.dispatchEvent(new Event('change', { bubbles: true }));`);
            await click('song-sample-edit');
            await awaitDraft();
        };
        const exportWaveNames = async () => {
            await click('tab-editor');
            await evalJs(`window.exportedMap = undefined;
                window.showSaveFilePicker = async () => ({ createWritable: async () => ({
                    async write(data) { window.exportedMap = new Uint8Array(data); }, async close() {},
                }) });
                document.querySelector('#song-file-drawer').open = true;
                document.querySelector('.song-file-tools').open = true;
            `);
            await click('save-btn');
            await until(() => evalJs('window.exportedMap?.length > 0'), 'Sampler archive did not export');
            return evalJs(`(() => {
                const bytes = window.exportedMap;
                const length = new DataView(bytes.buffer).getUint32(4, true);
                return JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))).files
                    .map(file => file.path).filter(path => path.startsWith('project-samples/') && path.endsWith('.wav')).sort();
            })()`);
        };

        await click('song-sample-cancel');
        const initialWaves = await exportWaveNames();
        assert.equal(initialWaves.length, 2, 'Two recordings are mapped to three zones');
        await useSettings();
        assert.equal(await evalJs(`document.querySelector('${setting}').checked`), false);
        await editMapping();
        await click('song-sample-remove');
        assert.equal(await cleanupVisible(), false);
        await click('song-sample-confirm');
        await until(() => evalJs(stage + '.hidden'), 'Default removal did not apply');
        assert.deepEqual(await exportWaveNames(), initialWaves, 'The default must preserve the archive recording');
        await click('song-undo');
        await editMapping();
        assert.equal((await bands()).length, 3);

        await click('song-sample-cancel');
        await useSettings();
        await evalJs(`document.querySelector('${setting}').focus()`);
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        assert.equal(await evalJs(`document.querySelector('${setting}').matches(':checked:focus-visible')`), true);
        await editMapping();
        await evalJs(`(() => {
            const zones = document.querySelector('#song-sample-zones');
            zones.value = '1';
            zones.dispatchEvent(new Event('change'));
        })()`);
        await click('song-sample-remove');
        assert.equal(await cleanupVisible(), true);
        assert.match(await mappingText(), /archive will keep/);
        await click('song-sample-confirm');
        await until(() => evalJs(stage + '.hidden'), 'Removing one shared zone did not apply');
        assert.deepEqual(await exportWaveNames(), initialWaves, 'The recording still needed by a shared zone must survive');

        await editMapping();
        await click('song-sample-remove');
        assert.match(await mappingText(), /remove unused recordings.*E3/);
        await click('song-sample-cancel');
        assert.deepEqual(await exportWaveNames(), initialWaves, 'Cancel keeps the recording');
        await editMapping();
        await click('song-sample-remove');
        await click('song-sample-confirm');
        await until(() => evalJs(stage + '.hidden'), 'Opt-in removal did not apply');
        const cleanedWaves = await exportWaveNames();
        assert.equal(cleanedWaves.length, 1);
        assert.match(cleanedWaves[0], /sample-[a-f0-9]{64}\.wav$/);
        await click('song-undo');
        assert.deepEqual(await exportWaveNames(), initialWaves, 'Undo restores the archive recording');

        await send('Page.navigate', { url: base + '/?mode=studio&verify=cleanup-reload' });
        await until(() => evalJs('window.musicPlayAttached'), 'Studio did not reload');
        await useSettings();
        assert.equal(await evalJs(`document.querySelector('${setting}').checked`), true, 'Opt-in preference must survive reload');
        console.log('Chrome verified sampler mapping and audition, default retention, opt-in cleanup, shared recordings, Cancel, undo, and a keyboard-accessible preference that survives reload.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_COMPOSITE_ONLY === '1') {
        const base = process.env.SONGWALKER_LIVE_URL || 'http://127.0.0.1:' + server.address().port;
        await send('Page.navigate', { url: base + '/?keep=1' });
        await until(() => evalJs("typeof document.querySelector('ct-music')?.playTrack === 'function'"),
            'The shared Player did not initialize');
        await evalJs(`(() => {
            const search = document.querySelector('#song-library-search');
            search.value = 'compact keyboard';
            search.dispatchEvent(new Event('input'));
        })()`);
        await until(() => evalJs("document.querySelector('#song-select option[value=compact-named-kit]') !== null"),
            'Stable catalog tags were not searchable');
        assert.equal(await evalJs("document.querySelector('#song-select').length"), 1);
        await evalJs(`void document.querySelector('ct-music').playTrack({
            id: 'songwalker:example/three-way-split', url: 'songwalker:example/three-way-split', title: 'Three-Way Split'
        });`);
        await until(() => evalJs('window.audioChunks.length > 0'), 'The trackless example produced no PCM');
        const displayed = () => evalJs("document.querySelector('ct-music [data-ct=now]')?.textContent");
        await until(async () => await displayed() === 'Three-Way Split', 'Initial metadata did not appear');
        await evalJs('void window.ClevertreeMediaController.seek(3100)');
        await until(async () => await displayed() === 'Three-Way Split — return', 'Forward seek did not restore display metadata');
        assert.equal(await evalJs("navigator.mediaSession.metadata?.title"), 'Three-Way Split — return');
        assert.equal(await evalJs("document.querySelector('ct-music').currentTrack().id"), 'songwalker:example/three-way-split');
        await evalJs('void window.ClevertreeMediaController.seek(150)');
        await until(async () => await displayed() === 'Three-Way Split', 'Backward seek did not restore the catalog display');
        console.log('Chrome verified catalog tag search, audible composite playback, timed metadata, seek restoration, stable queue identity, and OS media metadata.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_DEFAULT_QUEUE_ONLY === '1') {
        const base = process.env.SONGWALKER_LIVE_URL || 'http://127.0.0.1:' + server.address().port;
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            document.addEventListener('songwalker-player-ready', () => { window.defaultQueueReady = true; });
        ` });
        await send('Page.navigate', { url: base + '/?mode=player' });
        const ready = () => until(() => evalJs(`window.defaultQueueReady && document.querySelector('[data-act="clear-queue"]') !== null`),
            'The shared Queue did not initialize');
        const saved = () => evalJs('JSON.parse(localStorage.getItem("clevertree.music.queue.v1") || "null")');
        const queueItems = record => record?.items ?? record?.queue;
        await ready();
        await evalJs("document.querySelector('#tab-player').click()");
        const first = await until(saved, 'The example queue was not saved');
        const count = await evalJs('document.querySelector("#song-select").options.length');
        assert.ok(count > 1);
        assert.equal(queueItems(first).length, count);
        assert.ok(queueItems(first).every(track => track.url.startsWith('songwalker:example/')));
        assert.equal(await evalJs('window.audioChunks.length'), 0, 'Seeding must not autoplay');

        const reload = async () => {
            const oldDocument = await evalJs('performance.timeOrigin');
            await send('Page.reload');
            await until(() => evalJs('window.defaultQueueReady && performance.timeOrigin !== ' + oldDocument), 'The player did not reload');
            await ready();
        };
        await reload();
        assert.deepEqual(await saved(), first);
        await evalJs(`document.querySelector('[data-act="clear-queue"]').click();`);
        await evalJs(`[...document.querySelectorAll('dialog[open] button')].find(button => button.textContent === 'Clear').click();`);
        await until(async () => queueItems(await saved())?.length === 0, 'Clear queue did not persist');
        await reload();
        assert.deepEqual(queueItems(await saved()), [], 'An intentionally cleared queue must stay empty');
        assert.equal(await evalJs(`document.querySelector('[data-act="clear-queue"]').disabled`), true);
        console.log('Chrome verified the example queue, no autoplay, reload, and preserving an explicitly cleared queue.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_REAL_CHAT_ONLY === '1') {
        const base = process.env.SONGWALKER_LIVE_URL || 'http://127.0.0.1:' + server.address().port;
        await send('Page.navigate', { url: base + '/?keep=1' });
        await until(() => evalJs('window.musicPlayAttached && document.getElementById("tab-chat")'), 'This release has no Chat tab');
        assert.equal(networkRequests.some(url => url.includes('/fronts/room/')), false);
        assert.equal(await evalJs('document.getElementById("about").getBoundingClientRect().top >= innerHeight'), true);
        await click('tab-chat');
        await until(() => evalJs('document.querySelector("#song-chat-room [data-role=history][role=log]") !== null'),
            'The real shared room transcript did not render');
        const room = isSnesology ? '#snesology' : '#songwalker';
        assert.equal(await evalJs('document.body.dataset.chatChannel'), room);
        assert.equal(await evalJs('document.querySelector("#song-chat-room textarea") !== null'), true);
        assert.equal(await evalJs('document.querySelector("#song-chat-room .ct-room-host").scrollWidth <= innerWidth'), true);
        assert.equal(await evalJs(`[...document.querySelectorAll('#song-chat-room [data-role="chrome-fullscreen"]')]
            .every(button => !button.getClientRects().length)`), true, 'Studio must own the full-window action');
        await click('tab-editor');
        assert.equal(await evalJs('document.querySelector("#song-chat-room").childElementCount'), 0, 'The room must unmount');
        console.log('Chrome verified the shared room rendered on demand for ' + room + ', then unmounted. No public message was sent.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_SITE_SHELL_ONLY === '1') {
        await send('Fetch.enable', { patterns: [{ urlPattern: '*://api.clevertree.chat/fronts/room/*' }] });
        const base = 'http://127.0.0.1:' + server.address().port;
        const room = isSnesology ? '#snesology' : '#songwalker';
        const chatRequests = () => networkRequests.filter(url => url.startsWith('https://api.clevertree.chat/fronts/room/')).length;
        await send('Page.navigate', { url: base + '/?mode=studio&keep=1' });
        await until(() => evalJs('window.musicPlayAttached && document.querySelector("ct-music")'), 'Studio did not load');
        assert.equal(await evalJs('document.querySelectorAll("ct-music").length'), 1);
        assert.equal(await evalJs('document.documentElement.scrollHeight > innerHeight'), true);
        assert.equal(chatRequests(), 0);
        assert.equal(await evalJs(`Math.abs(document.querySelector('.studio-shell').getBoundingClientRect().bottom - innerHeight) < 2`), true);
        assert.equal(await evalJs('document.getElementById("about").getBoundingClientRect().top >= innerHeight'), true);
        await evalJs(`window.sharedPlayer = document.querySelector('ct-music'); window.playerViewportY = scrollY;`);
        await click('full-window-btn');
        assert.equal(await evalJs('new URLSearchParams(location.search).get("full-window")'), '1');
        assert.equal(await evalJs('document.getElementById("full-window-btn").textContent'), 'Back to site');
        assert.equal(await evalJs('document.getElementById("about").getClientRects().length'), 0);
        await click('full-window-btn');
        assert.equal(await evalJs('new URLSearchParams(location.search).get("keep")'), '1');
        assert.equal(await evalJs('document.getElementById("about").getClientRects().length'), 1);
        assert.equal(await evalJs('document.activeElement.id'), 'full-window-btn');
        await click('tab-player');
        assert.equal(await evalJs('document.querySelector("#tab-player").getAttribute("aria-selected")'), 'true');
        assert.equal(await evalJs('document.getElementById("song-workspace-mode")'), null);
        assert.equal(await evalJs('document.querySelector("#tab-editor").getClientRects().length'), 1);
        await click('tab-editor');
        await evalJs("document.querySelector('#tab-commands').focus()");
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        assert.equal(await evalJs('document.activeElement.id'), 'tab-chat');
        assert.equal(chatRequests(), 0, 'Focusing Chat must not load network assets');
        await evalJs('document.getElementById("tab-chat").scrollIntoView({ block: "center" });');
        await click('tab-chat');
        await until(() => evalJs('window.chatMounts?.length === 1'), 'Chat did not open when selected');
        assert.deepEqual(await evalJs('window.chatMounts'), [room]);
        await evalJs(`document.querySelector('#song-chat-room textarea').value = 'Draft for fixture only';
            document.querySelector('#song-chat-room textarea').focus();`);
        assert.equal(await evalJs('window.chatCloses ?? 0'), 0);
        await click('tab-editor');
        assert.equal(await evalJs('window.chatCloses'), 1);
        assert.equal(await evalJs('window.sharedPlayer === document.querySelector("ct-music")'), true);
        await click('tab-chat');
        await until(() => evalJs('window.chatMounts.length === 2'), 'Chat did not reconnect');
        assert.equal(await evalJs('document.querySelector("#song-chat-room textarea").value'), 'Draft for fixture only');
        await click('song-private-review');
        await until(() => evalJs('!document.getElementById("qa-share-summary").hidden'),
            'Private review did not finish');
        assert.equal(await evalJs('document.getElementById("qa-share-preview").hidden'), true);
        await click('qa-share-summary');
        assert.match(await evalJs('document.getElementById("qa-share-text").value'), /^Songwalker Audio QA/);
        assert.equal(await evalJs('document.activeElement.id'), 'qa-share-text');
        await click('tab-settings');
        await click('song-chat-enabled');
        assert.equal(await evalJs('document.getElementById("tab-chat").hidden'), true);
        const priorRequests = chatRequests();
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        await send('Page.navigate', { url: base + '/?tab=chat&full-window=1' });
        await until(() => evalJs('window.musicPlayAttached && document.querySelector("#workspace-menu-toggle").getClientRects().length'),
            'The phone workspace did not initialize');
        assert.equal(await evalJs('document.getElementById("tab-chat").hidden && document.getElementById("panel-chat").hidden'), true);
        assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth + 1'), true);
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        assert.equal(await evalJs('document.activeElement.id'), 'publication-title');
        assert.equal(await evalJs('new URLSearchParams(location.search).has("full-window")'), false);
        assert.equal(chatRequests(), priorRequests);
        console.log('Chrome verified the article below a full-height workspace, one shared player, lazy Chat, draft restore, private QA, and the disabled Chat deep link on mobile.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_NOTE_DETECTION_ONLY === '1') {
        const address = 'http://127.0.0.1:' + server.address().port + '/?notes#song-editor';
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            if (location.search === '?notes') localStorage.setItem(${storageKey},
                'song.beatsPerMinute = 120; opening(); track opening() { C4@0.25 1 }');
        ` });
        await send('Page.navigate', { url: address });
        await until(() => evalJs('window.musicPlayAttached'), 'Note test editor did not initialize');
        await click('song-detect-notes');
        assert.equal(await evalJs('document.activeElement.id'), 'note-detection-file');
        await evalJs(`window.setDetectionWave = (chords = false) => {
            const rate = 22050, frames = 2 * rate;
            const bytes = new Uint8Array(44 + frames * 2);
            const view = new DataView(bytes.buffer);
            for (const [offset, header] of [[0,'RIFF'], [8,'WAVEfmt '], [36,'data']]) {
                bytes.set(new TextEncoder().encode(header), offset);
            }
            for (const [offset, value] of [[4,bytes.length-8],[16,16],[24,rate],[28,rate*2],[40,frames*2]]) view.setUint32(offset, value, true);
            for (const [offset, value] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(offset, value, true);
            for (let frame = 0; frame < frames; frame++) {
                const t = frame / rate;
                const f = t < .8 ? 440 : t > 1 ? 523.25 : 0;
                const chord = [261.63, 329.63, 392.0].reduce((value, hz) => value
                    + (Math.sin(t * hz * Math.PI * 2) + .25 * Math.sin(t * hz * Math.PI * 4)) * .23, 0);
                const sample = chords ? chord * Math.exp(-t * 0.8) : Math.sin(t * f * Math.PI * 2);
                view.setInt16(44 + 2 * frame, Math.round(12000 * sample), true);
            }
            const files = new DataTransfer();
            files.items.add(new File([bytes], 'two-test-tones.wav', { type: 'audio/wav' }));
            const input = document.querySelector('#note-detection-file');
            input.files = files.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }; window.setDetectionWave()`);
        const status = () => evalJs('document.querySelector("#note-detection-status").textContent');
        await until(() => evalJs('!document.querySelector("#note-detection-scan").disabled'), 'WAV was not decoded');
        await click('note-detection-scan');
        await until(async () => !/Detecting notes/.test(await status()), 'WASM detection did not finish');
        assert.match(await status(), /2 notes detected/);
        assert.match(await evalJs('document.querySelector("#note-detection-results").textContent'), /MIDI 69.*MIDI 72/);
        await click('note-detection-phrase');
        await click('note-phrase-load');
        await until(async () => !/Preparing the Phrase Instrument/.test(await status()), 'Phrase AudioWorklet did not respond');
        assert.match(await status(), /Phrase ready/);
        await evalJs('document.querySelector("#note-phrase-keys button").click()');
        await click('note-phrase-preview');
        await until(async () => !/Rendering the phrase/.test(await status()), 'Phrase rendering did not finish');
        assert.match(await status(), /Playing the rendered phrase/);
        await click('note-phrase-embed');
        await until(async () => !/Rendering the phrase/.test(await status()), 'Phrase insert did not finish');
        assert.match(await status(), /Rendered phrase added/);
        assert.equal(await evalJs('document.querySelector("#save-btn").textContent'), 'Download .swa');
        await click('note-detection-apply');
        assert.equal(await evalJs('document.querySelector("#note-detection-dialog").open'), false);
        await until(() => evalJs('document.activeElement.id === "song-detect-notes"'), 'Focus did not return to Detect Notes');
        await evalJs(`
            window.phraseWav = undefined;
            const createPhraseUrl = URL.createObjectURL;
            URL.createObjectURL = function (blob) {
                if (blob.type === 'audio/wav') window.phraseWav = blob;
                return createPhraseUrl.call(this, blob);
            };
            document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
            document.querySelector('.song-file-tools').open = true;
            document.querySelector('#export-btn').click();
        `);
        await until(() => evalJs('window.phraseWav?.size > 10000'), 'The project with the rendered phrase did not export WAV');
        assert.equal(await evalJs(`(async () => {
            const ctx = new AudioContext();
            try {
                const decoded = await ctx.decodeAudioData(await window.phraseWav.arrayBuffer());
                return decoded.duration >= 2 && decoded.getChannelData(0).slice(Math.floor(decoded.sampleRate * 1.7))
                    .some(sample => Math.abs(sample) > 0.02);
            } finally { await ctx.close(); }
        })()`), true, 'The rendered phrase must be audible in the exported WAV');
        await click('tab-editor');
        await click('song-undo');
        await click('song-undo');
        await until(() => evalJs('document.querySelector("#save-btn").textContent === "Export .sw"'), 'Undo did not restore the plain project');
        await click('song-detect-notes');
        await evalJs('window.setDetectionWave()');
        await until(() => evalJs('!document.querySelector("#note-detection-scan").disabled'), 'Phrase source was not decoded');
        await click('note-detection-scan');
        await until(() => evalJs('!document.querySelector("#note-detection-phrase").disabled'), 'Phrase analysis was unavailable');
        await click('note-detection-phrase');
        await click('note-phrase-save');
        await until(() => evalJs('!document.querySelector("#note-detection-dialog").open'), 'Phrase Sampler did not save');
        assert.equal(await evalJs('document.querySelector("#save-btn").textContent'), 'Download .swa');
        await evalJs(`window.showSaveFilePicker = async () => ({ createWritable: async () => ({
            async write(data) { window.phraseArchive = new Uint8Array(data); },
            async close() {},
        }) })`);
        await click('save-btn');
        await until(() => evalJs('window.phraseArchive?.length > 1000'), 'Phrase archive did not save');
        const entries = await evalJs(`(() => {
            const bytes = window.phraseArchive;
            const length = new DataView(bytes.buffer).getUint32(4, true);
            return JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))).files.map(file => file.path);
        })()`);
        assert.equal(entries.filter(path => /analysis-[a-f0-9]{64}\.json$/.test(path)).length, 1);
        await click('tab-editor');
        await click('tab-instruments');
        await click('sound-tab-samples');
        await evalJs(`
            const sampler = document.querySelector('#song-sample-instruments');
            sampler.value = [...sampler.options].find(option => option.textContent === 'Phrase Sampler').value;
            sampler.dispatchEvent(new Event('change', { bubbles: true }));
        `);
        assert.equal(await evalJs('document.querySelector("#song-sample-edit").textContent'), 'Edit sample mapping');
        await chooseCommand('Insert notes from analysis');
        await until(() => evalJs('!document.querySelector("#note-analysis-insert").disabled && document.querySelector("#note-detection-dialog").open'),
            'Saved analysis could not be reopened from Commands');
        assert.match(await status(), /Note detection confidence: \d+%/);
        await click('note-analysis-insert');
        await until(() => evalJs('!document.querySelector("#note-detection-dialog").open'), 'Generated notes were not inserted');
        await evalJs(`
            window.phraseWav = undefined;
            document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
            document.querySelector('.song-file-tools').open = true;
            document.querySelector('#export-btn').click();
        `);
        await until(() => evalJs('window.phraseWav?.size > 10000'), 'The live Phrase Sampler did not export WAV');
        assert.equal(await evalJs(`(async () => {
            const ctx = new AudioContext();
            try {
                const wav = await ctx.decodeAudioData(await window.phraseWav.arrayBuffer());
                return wav.getChannelData(0).slice(Math.round(wav.sampleRate * 1.5))
                    .some(sample => Math.abs(sample) > 0.02);
            } finally { await ctx.close(); }
        })()`), true, 'The saved Phrase sampler must be audible in the exported WAV');
        await click('tab-instruments');
        await click('song-undo');
        await click('tab-instruments');
        await click('sound-tab-samples');
        await until(() => evalJs('[...document.querySelector("#song-sample-instruments").options].some(option => option.textContent === "Phrase Sampler")'),
            'Undo did not restore the sampler picker. ' + await evalJs(`JSON.stringify({
                download: document.querySelector('#save-btn').textContent,
                names: [...document.querySelector('#song-sample-instruments').options].map(option => option.text),
                messages: document.querySelector('#status-errors').textContent,
            })`));
        await evalJs(`{
            const sampler = document.querySelector('#song-sample-instruments');
            sampler.value = [...sampler.options].find(option => option.textContent === 'Phrase Sampler').value;
            sampler.dispatchEvent(new Event('change', { bubbles: true }));
        }`);
        const phrasePolyphony = () => evalJs('document.querySelector("#song-sample-phrase-host input").value');
        await click('song-sample-edit');
        assert.equal(await evalJs('document.querySelector("#song-sample-phrase").hidden'), false);
        assert.equal(await evalJs('document.querySelector("#note-detection-dialog").open'), false);
        assert.equal(await phrasePolyphony(), '1');
        await evalJs(`(() => {
            document.querySelector('#song-sample-phrase').open = true;
            const input = document.querySelector('#song-sample-phrase-host input');
            input.value = '2';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
        await click('song-sample-confirm');
        await until(() => evalJs('document.querySelector("#song-sample-staged").hidden'), 'Phrase settings did not save');
        await click('song-sample-edit');
        assert.equal(await phrasePolyphony(), '2');
        await click('song-sample-cancel');
        await click('song-undo');
        await click('song-undo');
        await until(() => evalJs('document.querySelector("#save-btn").textContent === "Export .sw"'), 'Undo did not remove the Phrase sampler');
        await click('song-detect-notes');
        await evalJs(`const control = document.querySelector('#note-detection-mode'); control.value = 'chords';
            control.dispatchEvent(new Event('change')); window.setDetectionWave(true)`);
        await until(() => evalJs('!document.querySelector("#note-detection-scan").disabled'), 'Chord WAV was not decoded');
        await evalJs(`document.querySelector('#note-detection-scan').click(); document.querySelector('#note-detection-cancel').click();`);
        assert.equal(await status(), 'Processing canceled.');
        await click('note-detection-scan');
        await until(async () => !/Detecting notes/.test(await status()), 'Chord detection did not finish');
        const chordResult = await evalJs('document.querySelector("#note-detection-results").textContent');
        for (const pitch of [60, 64, 67]) assert.match(chordResult, new RegExp('MIDI ' + pitch), (await status()) + ' ' + chordResult);
        await click('note-detection-close');
        await click('tab-instruments');
        await evalJs('document.querySelector("#song-new-sampler summary").click()');
        assert.equal(await evalJs('document.querySelector("#song-new-sampler").open'), true);
        await click('song-open-phrase');
        assert.equal(await evalJs('document.querySelector("#note-detection-mode").value'), 'instrument');
        await click('note-detection-close');
        await until(() => evalJs('document.activeElement.id === "song-open-phrase"'), 'Focus did not return to the Instrument rack');
        assert.equal(await evalJs(`(() => {
            const menu = document.querySelector('#song-new-sampler');
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            return !menu.open && document.activeElement === menu.querySelector('summary');
        })()`), true, 'Escape should close New Sampler and return focus to its summary');
        await click('song-detect-notes');
        await evalJs(`
            const rate = 22050, frames = rate * 2;
            const buffer = new Uint8Array(44 + frames * 2);
            const wav = new DataView(buffer.buffer);
            for (const [offset, text] of [[0,'RIFF'], [8,'WAVEfmt '], [36,'data']]) buffer.set(new TextEncoder().encode(text), offset);
            for (const [offset, value] of [[4,buffer.length-8],[16,16],[24,rate],[28,rate*2],[40,frames*2]]) wav.setUint32(offset, value, true);
            for (const [offset, value] of [[20,1],[22,1],[32,2],[34,16]]) wav.setUint16(offset, value, true);
            let phase = 0;
            for (let frame = 0; frame < frames; frame++) {
                const t = frame / rate;
                const pitch = 69 + 5 * Math.min(1, Math.max(0, (t - .45) / .26)) + 7 * Math.max(0, (t - 1.35));
                phase += 2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12) / rate;
                wav.setInt16(44 + 2 * frame, Math.round(10000 * Math.sin(phase)), true);
            }
            const selector = document.querySelector('#note-detection-mode');
            selector.value = 'instrument';
            selector.dispatchEvent(new Event('change', { bubbles: true }));
            const files = new DataTransfer();
            files.items.add(new File([buffer], 'rising-bend.wav', { type: 'audio/wav' }));
            const input = document.querySelector('#note-detection-file');
            input.files = files.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        `);
        await until(() => evalJs('!document.querySelector("#note-detection-scan").disabled'), 'Instrument fixture did not load');
        await click('note-detection-scan');
        await until(() => evalJs('!document.querySelector("#note-phrase-save").disabled'), 'Instrument analysis did not complete');
        assert.match(await evalJs('document.querySelector("#note-detection-results").textContent'), /MIDI 69.*MIDI 74.*slide in/);
        assert.match(await evalJs('document.querySelector("#note-phrase-bend-review").textContent'), /Review bend/);
        assert.deepEqual(await evalJs(`[...document.querySelectorAll('#note-phrase-settings select')]
            .map(field => [field.labels[0].firstChild.textContent, field.value, field.disabled])`),
            [['Auto-tune', 'halfStep', false], ['Quarter-step offset', '0', true], ['Vocal correction preset', 'natural', false]]);
        await evalJs(`(() => {
            const [mode, offset] = document.querySelectorAll('#note-phrase-settings select');
            mode.value = 'quarterStep';
            mode.dispatchEvent(new Event('change', { bubbles: true }));
            if (offset.disabled) throw Error('Quarter-step offset is disabled');
            offset.value = '50';
        })()`);

        await click('note-phrase-save');
        await until(() => evalJs('!document.querySelector("#note-detection-dialog").open'), 'Instrument Phrase sampler did not save');
        assert.equal(await evalJs('document.querySelector("#save-btn").textContent'), 'Download .swa');
        await click('tab-editor');
        await click('song-detect-notes');
        await evalJs(`(async () => {
            const source = await fetch('/songwalker-phrase/v1/speech.wav');
            const files = new DataTransfer();
            files.items.add(new File([await source.arrayBuffer()], 'speech.wav', { type: 'audio/wav' }));
            const input = document.querySelector('#note-detection-file');
            input.files = files.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await until(() => evalJs('!document.querySelector("#note-detection-scan").disabled'), 'Speech sample did not decode');
        await click('note-detection-scan');
        await until(async () => /One full-length sample trigger/.test(await status()), 'Speech should use the raw fallback');
        assert.equal(await evalJs('document.querySelector("#note-detection-results").children.length'), 0);
        await click('note-detection-close');
        const settings = await evalJs(`(async () => {
            const read = async file => {
                const result = await fetch('/songwalker-phrase/v1/' + file);
                return (await result.json()).node.config.phrase.config;
            };
            const lead = await read('lead.json');
            const speech = await read('speech-quarter.json');
            const instrument = await read('instrument-quarter.json');
            return [lead.autoTune, speech.autoTune, speech.pitchOffsetCents, instrument.autoTune, instrument.pitchOffsetCents];
        })()`);
        assert.deepEqual(settings, ['halfStep', 'quarterStep', 50, 'quarterStep', 50]);
        for (const example of [
            { slug: 'phrase-sampler-harmony', source: 'speech.wav', next: 8, harmony: 9 },
            { slug: 'phrase-sampler-instrument', source: 'instrument.wav', next: 3.6, harmony: 4.4 },
        ]) {
            await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?example=' + example.slug });
            await until(() => evalJs('document.querySelector("[data-example-ready]") !== null'), example.slug + ' did not open');
            assert.ok(archiveRequests.some(path => path.includes(example.slug) && path.endsWith('.swa')), 'Example should load as an archive');
            await evalJs(`
                const createExampleUrl = URL.createObjectURL;
                URL.createObjectURL = function (blob) {
                    if (blob.type === 'audio/wav') window.exampleWav = blob;
                    return createExampleUrl.call(this, blob);
                };
                document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
                document.querySelector('.song-file-tools').open = true;
                document.querySelector('#export-btn').click();
            `);
            await until(() => evalJs('window.exampleWav?.size > 10000'), example.slug + ' did not export WAV');
            const result = await evalJs(`(async () => {
                const demo = ${JSON.stringify(example)};
                const ctx = new AudioContext({ sampleRate: 22050 });
                try {
                    const response = await fetch('/songwalker-phrase/v1/' + demo.source);
                    const original = await ctx.decodeAudioData(await response.arrayBuffer());
                    const rendered = await ctx.decodeAudioData(await window.exampleWav.arrayBuffer());
                    const source = original.getChannelData(0);
                    const pcm = rendered.getChannelData(0);
                    const rate = rendered.sampleRate;
                    const peak = (start, stop) => pcm.slice(start * rate, stop * rate)
                        .reduce((largest, sample) => Math.max(largest, Math.abs(sample)), 0);
                    const correlation = (start, stop) => {
                        let best = 0;
                        for (let delay = -100; delay <= 100; delay++) {
                            let xy = 0, xx = 0, yy = 0;
                            for (let frame = Math.ceil(start * rate); frame < stop * rate; frame++) {
                                const x = source[frame], y = pcm[frame + delay];
                                xy += x * y; xx += x * x; yy += y * y;
                            }
                            if (xx && yy) best = Math.max(best, xy / Math.sqrt(xx * yy));
                        }
                        return best;
                    };
                    return {
                        opening: correlation(0.16, 0.75),
                        ending: correlation(original.duration - 0.8, original.duration - 0.24),
                        gap: peak(original.duration + 0.08, demo.next - 0.08),
                        pitched: peak(demo.next, demo.next + 0.62),
                        harmony: peak(demo.harmony, demo.harmony + 0.6),
                    };
                } finally { await ctx.close(); }
            })()`);
            assert.ok(result.opening > 0.9 && result.ending > 0.9,
                example.slug + ' original waveform should match at both ends: ' + JSON.stringify(result));
            assert.ok(result.gap < 0.004 && result.pitched > 0.01 && result.harmony > 0.01,
                example.slug + ' should pause between the source and pitched passages: ' + JSON.stringify(result));
        }
        const vocalBase = process.env.SONGWALKER_LIVE_URL || 'http://127.0.0.1:' + server.address().port;
        for (const demo of [
            { slug: 'silver-moon-vocal', take: '/songwalker-vocal/v1/take.wav', times: [0, 5, 10, 15],
                start: .1, end: 3, bandStart: 19, minimumDuration: 26, exportKey: 'SONGWALKER_VOCAL_EXPORT' },
            { slug: 'feel-the-rhythm-vocal', take: '/songwalker-human-vocal/v1/take.wav', times: [0, 2.5, 5],
                start: .06, end: 1.75, bandStart: 8, minimumDuration: 15, exportKey: 'SONGWALKER_HUMAN_VOCAL_EXPORT' },
            { slug: 'slow-vocal-melodies', take: '/songwalker-slow-vocal/v1/take.wav', times: [0, 4.5, 9],
                start: .15, end: 3.45, bandStart: 14, minimumDuration: 49, exportKey: 'SONGWALKER_SLOW_VOCAL_EXPORT',
                targets: [[80, 80, 80, 80], [76, 81, 78, 76], [73, 80, 75, 83]] },
        ]) {
            await send('Page.navigate', { url: vocalBase + '/?example=' + demo.slug });
            await until(() => evalJs('document.querySelector("[data-example-ready]") !== null'), demo.slug + ' did not open');
            await evalJs(`
                const makeUrl = URL.createObjectURL;
                URL.createObjectURL = function (blob) {
                    if (blob.type === 'audio/wav') window.vocalWav = blob;
                    return makeUrl.call(this, blob);
                };
                document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
                document.querySelector('.song-file-tools').open = true;
                document.querySelector('#export-btn').click();
            `);
            await until(() => evalJs('window.vocalWav?.size > 10000'), demo.slug + ' did not export');
            const vocal = await evalJs(`(async () => {
                const context = new AudioContext({ sampleRate: 22050 });
                try {
                    const demo = ${JSON.stringify(demo)};
                    const output = await context.decodeAudioData(await window.vocalWav.arrayBuffer());
                    const raw = await context.decodeAudioData(await (await fetch(demo.take)).arrayBuffer());
                    const channel = output.getChannelData(0);
                    const sections = demo.times.map(at =>
                        channel.slice(Math.round((at + demo.start) * output.sampleRate), Math.round((at + demo.end) * output.sampleRate)));
                    const peak = samples => samples.reduce((value, sample) => Math.max(value, Math.abs(sample)), 0);
                    const difference = (a, b) => peak(a.map((value, index) => value - b[index]));
                    const expected = raw.getChannelData(0).slice(Math.round(demo.start * raw.sampleRate), Math.round(demo.end * raw.sampleRate));
                    const cross = sections[0].reduce((value, sample, index) => value + sample * expected[index], 0);
                    const energy = samples => samples.reduce((value, sample) => value + sample * sample, 0);
                    const band = channel.slice(demo.bandStart * output.sampleRate, (demo.bandStart + 2) * output.sampleRate);
                    let low = 0;
                    const bass = band.map(sample => { low += .035 * (sample - low); return low; });
                    const bandBass = Math.sqrt(energy(bass) / bass.length);
                    let pitches;
                    if (demo.targets) {
                        const detector = await import('/_note-engine/songwalker_note_engine.js');
                        await detector.default();
                        pitches = demo.times.map(at => {
                            const start = Math.round(at * output.sampleRate);
                            const size = Math.round(3.6 * output.sampleRate);
                            const { contour } = JSON.parse(detector.detect_instrument(channel.slice(start, start + size)));
                            return demo.targets[0].map((_, i) => {
                                const voiced = contour.filter(frame => frame.hz > 0 &&
                                    frame.at > i * .9 + .26 && frame.at < i * .9 + .68)
                                    .map(frame => 69 + 12 * Math.log2(frame.hz / 440)).sort((a, b) => a - b);
                                return voiced.length ? voiced[Math.floor(voiced.length / 2)] : null;
                            });
                        });
                    }
                    return { pitches, bandBass, duration: output.duration, maximum: peak(channel), peaks: sections.map(peak), dryMatch: cross / Math.sqrt(energy(sections[0]) * energy(expected)),
                        naturalChange: difference(sections[0], sections[1]), hardChange: difference(sections[1], sections[2]),
                        ...(sections[3] && { robotChange: difference(sections[2], sections[3]) }) };
                } finally { await context.close(); }
            })()`);
            assert.ok(vocal.peaks.every(peak => peak > 0.015) && vocal.dryMatch > .92 && vocal.naturalChange > .025 &&
                vocal.hardChange > .025 && (vocal.robotChange === undefined || vocal.robotChange > .025), 'Vocal A/B export did not preserve dry audio or distinguish treatments: ' + JSON.stringify(vocal));
            assert.ok(vocal.bandBass > .008 && vocal.duration >= demo.minimumDuration && vocal.maximum < .9,
                'Band section should render with bass, full duration, and clean peak levels: ' + JSON.stringify(vocal));
            if (demo.targets) {
                for (const [pass, expected] of demo.targets.entries()) {
                    for (const [index, note] of expected.entries()) {
                        const measured = vocal.pitches[pass][index];
                        const tolerance = pass === 2 ? .3 : .55;
                        assert.ok(Number.isFinite(measured) && Math.abs(measured - note) < tolerance,
                            `Pass ${pass + 1}, note ${index + 1}: expected MIDI ${note}, measured ${measured}`);
                    }
                }
            }
            const exportPath = process.env[demo.exportKey];
            if (exportPath) {
                const encoded = await evalJs(`new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result.split(',')[1]);
                    reader.onerror = reject;
                    reader.readAsDataURL(window.vocalWav);
                })`);
                await writeFile(exportPath, Buffer.from(encoded, 'base64'));
            }
            console.log('PASS ' + demo.slug + ' dry and corrected WAV sections', JSON.stringify(vocal));
        }
        assert.deepEqual(pageErrors, []);
        console.log('PASS Phrase regressions, both original waveforms, and separate pitched and harmony playback');
        break browserSuite;
    }
    if (process.env.SONGWALKER_PIANO_PLAYBACK_ONLY === '1') {
        const address = 'http://127.0.0.1:' + server.address().port + '/';
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            if (location.search === '?piano-playback') {
                localStorage.setItem(${storageKey}, 'const tone = Oscillator({type: "sine"}); song.beatsPerMinute = 60; test(); track test() { track.instrument = tone; C4@2 E4@2 2 G4@2 2 }');
                const midi = { id: 'piano-fixture', name: 'Fixture', state: 'connected', type: 'input' };
                navigator.requestMIDIAccess = async () => ({ inputs: new Map([[midi.id, midi]]), outputs: new Map() });
                window.emitPianoMidi = data => midi.onmidimessage?.({ data: Uint8Array.from(data), timeStamp: performance.now() });
            }`
        });
        await send('Page.navigate', { url: address + '?sample-new' });
        await until(() => evalJs('window.musicPlayAttached && document.querySelector("#save-btn").textContent === "Download .swa"'),
            'Fresh browser did not open the example archive');
        const view = () => evalJs('document.querySelector("#song-view").value');
        assert.equal(await view(), 'piano');
        await evalJs(`const view = document.querySelector('#song-view'); view.value = 'tracker'; view.dispatchEvent(new Event('change'));`);
        await send('Page.navigate', { url: address + '?workspace-persistence' });
        await until(() => evalJs('window.musicPlayAttached'), 'Saved view did not initialize');
        assert.equal(await view(), 'tracker');

        await send('Page.navigate', { url: address + '?piano-playback' });
        await until(() => evalJs('window.musicPlayAttached'), 'Piano playback fixture did not initialize');
        await click('tab-settings');
        await click('song-midi-connect');
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "piano-fixture"'), 'MIDI did not connect');
        await click('tab-editor');
        const active = attr => evalJs(`[...document.querySelectorAll('[data-piano-pitch][${attr}]')].map(key => Number(key.dataset.pianoPitch))`);
        await click('play-btn');
        await until(async () => (await active('data-song-note')).includes(60), 'Song playback did not highlight C4');
        assert.deepEqual((await active('data-song-note')).sort(), [60, 64]);
        await evalJs('window.emitPianoMidi([0x90, 60, 90])');
        await until(async () => (await active('data-midi-note')).includes(60), 'Held MIDI note did not highlight');
        await evalJs('window.emitPianoMidi([0x90, 60, 0])');
        assert.deepEqual(await active('data-midi-note'), []);
        assert.ok((await active('data-song-note')).includes(60), 'MIDI release must preserve the song highlight');
        await click('play-btn');
        assert.deepEqual(await active('data-song-note'), [], 'Pause did not clear song highlights');
        await click('play-btn');
        await until(async () => (await active('data-song-note')).includes(60), 'Resume did not restore song highlights');
        await click('stop-btn');
        assert.deepEqual(await active('data-song-note'), [], 'Stop did not clear song highlights');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified fresh Piano Roll, remembered view, and independent song and MIDI key highlights.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_LIBRARY_ONLY === '1') {
        const address = 'http://127.0.0.1:' + server.address().port;
        const ready = () => until(() => evalJs(`window.musicPlayAttached &&
            Boolean(document.querySelector('ct-music [data-role="queue-heading"]')) && Boolean(document.querySelector("#song-player-edit"))`), 'The shared Music player did not initialize');
        const visible = id => evalJs('document.getElementById(' + JSON.stringify(id) + ').getClientRects().length > 0');
        const playing = () => evalJs('Boolean(ClevertreeMediaController.getState().playing)');
        const queue = () => evalJs(`[...document.querySelectorAll('ct-music [data-role="queue-list"] .ct-music-title')].map(item => item.textContent)`);
        const position = () => evalJs('ClevertreeMediaController.getPositionMs()');
        const nextTrack = () => evalJs(`document.querySelector('ct-music [data-ct="next"]').click()`);
        const dirtyDialog = () => until(() => evalJs('document.querySelector("#song-switch-dialog").open'), 'No unsaved-edits dialog');
        const key = async (key, code, windowsVirtualKeyCode) => {
            await send('Input.dispatchKeyEvent', {
                type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode,
                ...(key === 'Enter' ? { text: '\r' } : {}),
            });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
        };

        const screenshots = process.env.SONGWALKER_LAYOUT_SCREENSHOTS;
        async function captureLayout(name) {
            if (!screenshots) return;
            await mkdir(screenshots, { recursive: true });
            const screenshot = await send('Page.captureScreenshot', { format: 'png' });
            await writeFile(join(screenshots, name + '.png'), Buffer.from(screenshot.data, 'base64'));
        }

        async function expectPlayerLayout(desktop) {
            await until(() => evalJs(`(() => {
                const player = document.querySelector('#song-shared-player ct-music[layout="player"]');
                const now = player.querySelector('.ct-music-bar').getBoundingClientRect();
                const library = player.querySelector('.ct-music-embed').getBoundingClientRect();
                const queue = player.querySelector('[data-role="queue-heading"]').getBoundingClientRect();
                const active = player.querySelector('.ct-player-tabs [aria-selected="true"]');
                const panel = document.getElementById(active.getAttribute('aria-controls'));
                if (Math.min(now.width, library.width, queue.width) <= 0 || !panel?.getClientRects().length) return false;
                const shell = document.querySelector('#panel-player').getBoundingClientRect();
                if (Math.abs(library.bottom - shell.bottom) > 12 ||
                    player.querySelector('.ct-player-head').getClientRects().length ||
                    document.querySelector('.editor-statusbar').getClientRects().length ||
                    document.querySelector('.footer').getClientRects().length) return false;
                return ${desktop} ? now.right <= library.left && Math.abs(now.top - library.top) < 3
                    : now.bottom <= library.top && Math.abs(now.left - library.left) < 3;
            })()`), desktop ? 'Expected Now Playing to the left of the queue' : 'Expected the queue below Now Playing');
        }

        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await send('Page.navigate', { url: address + '/?player-workspace' });
        await ready();
        assert.ok(await visible('panel-player'));
        assert.equal(await visible('panel-editor'), false);
        assert.equal(await evalJs('document.querySelector("#tab-player").getAttribute("aria-selected")'), 'true');
        assert.ok(await evalJs('!document.querySelector(".player-workspace-actions, #song-workspace-mode")'));
        assert.ok(await evalJs(`(() => {
            const edit = document.querySelector('#song-player-edit');
            const playing = edit.closest('.ct-music-bar');
            return playing && edit.getAttribute('aria-label') === 'Edit current song' &&
                edit.getBoundingClientRect().right > playing.getBoundingClientRect().right - 20;
        })()`), 'Edit must be an accessible icon at the top right of Now Playing');
        assert.ok(await visible('song-visualizer-dock-toggle'));
        assert.equal(await visible('song-piano-panel'), false);
        await expectPlayerLayout(true);
        await captureLayout('player-wide');
        const bundled = await evalJs('[...document.querySelector("#song-select").options].map(option => option.value)');
        const seededQueue = () => evalJs(`JSON.parse(localStorage.getItem('clevertree.music.queue.v1') || '{}')
            .queue?.map(track => track.url)`);
        await until(async () => (await seededQueue())?.length === bundled.length, 'The examples did not seed the default queue');
        assert.deepEqual(await seededQueue(), bundled.map(slug => 'songwalker:example/' + slug));
        for (const slug of ['phrase-sampler-harmony', 'phrase-sampler-instrument', 'silver-moon-vocal',
            'slow-vocal-melodies', 'feel-the-rhythm-vocal']) assert.ok(bundled.includes(slug), slug);
        assert.equal(await playing(), false, 'The starter queue must wait for Play');
        await click('song-player-edit');
        assert.equal(await evalJs('document.activeElement.id'), 'tab-editor');
        await evalJs('document.querySelector("#song-file-drawer").open = true');
        assert.ok(await visible('song-select'));
        await evalJs(`{ const input = document.querySelector('#song-library-search'); input.value = 'two new melodies';
            input.dispatchEvent(new Event('input')); }`);
        assert.deepEqual(await evalJs('[...document.querySelector("#song-select").options].map(option => option.value)'),
            ['slow-vocal-melodies']);
        await evalJs(`const examples = document.querySelector('#song-select');
            examples.value = 'slow-vocal-melodies'; examples.dispatchEvent(new Event('change'));`);
        await click('song-example-open');
        await until(() => evalJs(`ClevertreeMediaController.getState().url === 'songwalker:example/slow-vocal-melodies' &&
            ClevertreeMediaController.getState().playing`), 'The recent vocal demo did not play from Examples');
        assert.deepEqual(await seededQueue(), bundled.map(slug => 'songwalker:example/' + slug));
        await evalJs(`{ const input = document.querySelector('#song-library-search'); input.value = '';
            input.dispatchEvent(new Event('input')); document.querySelector('#song-file-drawer').open = false; }`);
        await click('tab-player');
        await until(() => evalJs('document.querySelector("#song-meter-levels").textContent.includes("Output peak")'),
            'The SongWalker visualizer must report real output while Player is selected');
        await evalJs(`document.querySelector('ct-music [data-player-tab="library"]').click();
            document.querySelector('ct-music [data-mode="songs"]').click();
            const search = document.querySelector('ct-music [data-role="search"]');
            search.value = 'slow echo';
            search.dispatchEvent(new Event('input'));
        `);
        await until(() => evalJs(`[...document.querySelectorAll('ct-music [data-a="play"]')]
            .some(button => button.getClientRects().length && /Slow Echo/.test(button.getAttribute('aria-label')))`),
            'The shared Library did not show a playable SongWalker project');
        assert.equal(await visible('song-select'), false);
        await evalJs(`document.querySelector('ct-music [data-player-tab="queue"]').click()`);
        await click('tab-settings');
        assert.ok(await visible('panel-settings'));
        assert.ok(await evalJs('!document.querySelector("dialog[open]")'));
        await click('tab-player');
        await evalJs(`window.sharedPlayer = document.querySelector('ct-music');
            sharedPlayer.querySelector('[data-player-tab="library"]').click();
            [...sharedPlayer.querySelectorAll('[data-a="play"]')]
                .find(button => /Slow Echo/.test(button.getAttribute('aria-label'))).click();`);
        await until(playing, 'The packaged Slow Echo project did not start');
        await evalJs(`sharedPlayer.playTracks([sharedPlayer.currentTrack(), { id: 'qa-second', title: 'Fixture second',
            url: 'songwalker:example/first-groove' }]);
            sharedPlayer.querySelector('[data-player-tab="queue"]').click();`);
        const initialQueue = ['Slow Echo', 'Fixture second'];
        await until(async () => (await queue()).length === initialQueue.length, 'The two-track navigation fixture did not load');
        assert.deepEqual(await queue(), initialQueue);
        await expectPlayerLayout(true);
        await captureLayout('studio-player-wide');
        await evalJs('document.querySelector("#tab-player").focus()');
        await key('ArrowRight', 'ArrowRight', 39);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-editor');
        assert.ok(await visible('panel-editor'));
        assert.equal(await visible('panel-player'), false);
        assert.equal(await evalJs('document.querySelector("#song-file-drawer").open'), false);
        await captureLayout('studio-editor-wide');
        await evalJs('document.querySelector("#tab-editor").focus()');
        await key('Escape', 'Escape', 27);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-player');
        assert.ok(await visible('panel-player'));
        await click('song-player-edit');
        assert.equal(await evalJs('document.activeElement.id'), 'tab-editor');
        assert.equal(await evalJs('window.sharedPlayer === document.querySelector("ct-music")'), true);
        await until(async () => await position() > 150, 'Opening Studio interrupted the playhead');
        assert.ok(await playing());
        assert.deepEqual(await queue(), initialQueue);
        await click('stop-btn');
        await sleep(250);
        assert.equal(await playing(), false);
        assert.deepEqual(await queue(), initialQueue);

        await click('tab-editor');
        await evalJs('document.querySelector(".monaco-editor :is(.native-edit-context,.inputarea)").focus()');
        await key('Home', 'Home', 36);
        await send('Input.insertText', { text: '// preserve this edit\n' });
        await until(() => evalJs('document.querySelector("#song-draft-status").textContent === "Unsaved edits"'), 'Code edit did not register');
        await evalJs(`window.originalDraftPut = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function() { throw new DOMException('Disk full', 'QuotaExceededError'); };`);
        await click('tab-player');
        await evalJs(`document.querySelector('ct-music [data-ct="next"]').focus()`);
        await nextTrack();
        await dirtyDialog();
        assert.equal(await evalJs('document.activeElement.value'), 'stay');
        await key('Escape', 'Escape', 27);
        await until(() => evalJs('!document.querySelector("#song-switch-dialog").open && !sharedPlayer._trackChangePending'),
            'Escape did not dismiss the dialog');
        assert.equal(await evalJs('document.activeElement.dataset.ct'), 'next');
        await nextTrack();
        await dirtyDialog();
        await evalJs(`document.querySelector('#song-switch-dialog button[value="save"]').click()`);
        await until(() => evalJs('document.querySelector("#status-errors").textContent.includes("Could not save the current song")'), 'The failed save was not reported');
        assert.deepEqual(await queue(), initialQueue);
        assert.equal(await playing(), false);
        await until(() => evalJs('!sharedPlayer._trackChangePending'), 'The failed save did not finish');
        await evalJs('IDBObjectStore.prototype.put = window.originalDraftPut');
        await nextTrack();
        await dirtyDialog();
        await evalJs(`document.querySelector('#song-switch-dialog button[value="save"]').click()`);
        await until(playing, 'Playback did not resume after the verified save');

        await evalJs(`sharedPlayer.playTracks([
            { id: 'qa-tone-a', url: location.origin + '/test-tone.wav', title: 'Fixture A' },
            { id: 'qa-tone-b', url: location.origin + '/test-tone.wav?b', title: 'Fixture B' }
        ]);`);
        await until(() => evalJs(`ClevertreeMediaController.getState().url?.endsWith('/test-tone.wav') &&
            ClevertreeMediaController.getState().playing`), 'The shared browser audio transport did not start');
        await evalJs('ClevertreeMediaController.seek(6200)');
        await until(async () => await position() > 6000, 'The shared audio transport did not seek');
        await until(() => evalJs(`ClevertreeMediaController.getState().url?.endsWith('/test-tone.wav?b') &&
            ClevertreeMediaController.getState().playing`), 'Natural ending did not advance the shared queue');
        assert.deepEqual(await queue(), ['Fixture A', 'Fixture B']);
        await click('tab-editor');
        assert.ok(await visible('songwalker-media-studio'));
        assert.ok(await playing());

        await click('tab-player');
        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 780, deviceScaleFactor: 1, mobile: true });
        await send('Page.navigate', { url: address + '/embedded.html?mode=player&full-window=1' });
        await ready();
        assert.ok(await visible('panel-player'));
        assert.ok(await evalJs('document.documentElement.scrollWidth <= innerWidth + 1'));
        await expectPlayerLayout(false);
        await captureLayout('player-narrow');
        assert.deepEqual(await queue(), ['Fixture A', 'Fixture B']);
        const menuIsOpen = () => evalJs('document.querySelector("#workspace-menu").open');
        const focusedId = () => evalJs('document.activeElement.id');
        assert.ok(await visible('workspace-menu-toggle'));
        assert.equal(await evalJs('document.querySelector("#full-window-btn").textContent'), "Back to site");
        assert.equal(await evalJs(`(() => {
            const image = document.querySelector('.site-wordmark');
            return image.alt === 'SongWalker' && image.naturalWidth > 0 &&
                Math.abs(image.getBoundingClientRect().height - parseFloat(getComputedStyle(image).fontSize)) < 1;
        })()`), true, 'Render the supplied wordmark at the same size as the title');
        await captureLayout('studio-player-narrow');
        await click('workspace-menu-toggle');
        assert.equal(await evalJs(`(() => {
            const menu = document.querySelector('#workspace-menu-items').getBoundingClientRect();
            const tabs = document.querySelectorAll('#workspace-menu-items [role="tab"]:not([hidden])');
            return tabs.length === 8 && menu.left >= 0 && menu.right <= innerWidth &&
                [...tabs].every(tab => tab.getBoundingClientRect().height >= 44);
        })()`), true);
        await captureLayout('studio-menu-narrow');
        await evalJs('document.querySelector("#tab-player").focus()');
        await key('ArrowDown', 'ArrowDown', 40);
        assert.equal(await focusedId(), 'tab-editor');
        assert.ok(await visible('panel-editor'));
        assert.ok(await visible('song-midi-quick-connect'));
        await key('Escape', 'Escape', 27);
        assert.equal(await visible('song-midi-quick-connect'), false);
        assert.equal(await menuIsOpen(), false);
        assert.equal(await focusedId(), 'workspace-menu-toggle');
        assert.equal(await visible('panel-player'), false);
        await captureLayout('studio-editor-narrow');
        await key('Enter', 'Enter', 13);
        assert.equal(await menuIsOpen(), true);
        await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 420, deviceScaleFactor: 1, mobile: true });
        await evalJs('document.querySelector("#song-midi-octave").focus()');
        assert.equal(await evalJs(`(() => {
            const menu = document.querySelector('#workspace-menu-items');
            const bounds = menu.getBoundingClientRect();
            const octave = document.querySelector('#song-midi-octave').getBoundingClientRect();
            return bounds.right <= innerWidth && bounds.bottom <= innerHeight + 1 &&
                menu.scrollHeight > menu.clientHeight && menu.scrollTop > 0 && octave.bottom <= bounds.bottom;
        })()`), true, 'The short 320 px menu scrolls to the last controls without leaving the viewport');
        await key('Escape', 'Escape', 27);
        assert.equal(await focusedId(), 'workspace-menu-toggle');
        await send('Emulation.clearDeviceMetricsOverride');
        await evalJs('document.querySelector("#song-file-drawer").open = true');
        await evalJs(`window.showOpenFilePicker = async () => [{ async getFile() {
            return new File(['const tone = Oscillator(); verse(); track verse() { track.instrument = tone; C4@1 8 }'], "Studio fixture.sw");
        } }]`);
        await click('open-btn');
        await until(() => evalJs(`document.querySelector("#song-switch-dialog").open ||
            document.querySelector("#song-player-title").textContent === "Studio fixture"`), 'Open Song did not respond');
        await evalJs(`document.querySelector('#song-switch-dialog[open] button[value="discard"]')?.click()`);
        await until(() => evalJs('document.querySelector("#song-player-title").textContent === "Studio fixture"'),
            'The source file did not open in Studio');
        await click('play-btn');
        await until(playing, 'The open Studio song did not play');
        assert.deepEqual(await queue(), ['Fixture A', 'Fixture B', 'Studio fixture']);
        await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
        await click('tab-player');
        await send('Page.navigate', { url: address + '/?mode=player&tv=1' });
        await ready();
        const backState = () => evalJs('Boolean(history.state?.songwalkerTvBack)');
        const historyBack = () => evalJs('history.back()');
        const focused = () => evalJs('document.activeElement.id');
        const activeWorkspace = () => evalJs('document.body.dataset.songActiveWorkspace');
        await until(() => evalJs('document.activeElement.dataset.ct === "play"'), 'TV Player did not focus Play');
        assert.equal(await backState(), false, 'Player root should let webOS handle Back');
        await evalJs(`document.querySelector('ct-music').playTracks([
            { id: 'qa-tv-tone', url: location.origin + '/test-tone.wav', title: 'TV fixture' }
        ]);`);
        await until(playing, 'The TV fixture did not start');
        await key('Enter', 'Enter', 13);
        await until(async () => !await playing(), 'TV OK did not pause playback');
        await key('Enter', 'Enter', 13);
        await until(playing, 'TV OK did not resume playback');
        const initialPosition = await position();
        await key('ArrowRight', 'ArrowRight', 39);
        assert.notEqual(await evalJs('document.activeElement.dataset.ct'), 'play');

        await until(() => evalJs(`(() => {
            const analyser = document.querySelector('ct-music').getPlaybackAnalyser();
            if (!analyser) return false;
            const bins = new Float32Array(analyser.frequencyBinCount);
            analyser.getFloatFrequencyData(bins);
            return bins.some(db => db > -60);
        })()`), 'The in-page visualizer did not receive the TV audio fixture');
        await click('song-player-edit');
        assert.equal(await backState(), true);
        await until(() => evalJs(`document.querySelector('#songwalker-media-studio details').open &&
            !document.querySelector('#songwalker-media-studio fieldset').disabled &&
            document.querySelector('#songwalker-media-code').value.includes('/test-tone.wav')`),
            'Studio did not expose the active TV media timeline');
        assert.ok(await evalJs(`[...document.querySelectorAll('#songwalker-media-studio [data-studio-edit]')]
            .filter(button => !button.hidden).every(button => button.getBoundingClientRect().height >= 44)`),
            'TV media editing actions need 44px targets');
        assert.equal(await evalJs(`getComputedStyle(document.querySelector('#songwalker-media-code')).color`),
            await evalJs(`getComputedStyle(document.querySelector('#songwalker-media-studio fieldset')).color`));
        await captureLayout('webos-studio-editor');
        await historyBack();
        await until(async () => await activeWorkspace() === 'player', 'webOS Back did not return to the Studio Player tab');
        assert.equal(await focused(), 'tab-player');
        assert.ok(await playing(), 'TV workspace navigation interrupted playback');
        assert.ok(await position() >= initialPosition);
        await captureLayout('webos-studio-player');

        await until(async () => !await backState(), 'The Player tab should return Back to the webOS launcher');
        assert.equal(await focused(), 'tab-player');
        await evalJs(`document.querySelector('ct-music [data-act="clear-queue"]').click();
            [...document.querySelectorAll('dialog[open] button')].find(button => button.textContent === 'Clear').click();`);
        await until(async () => (await seededQueue())?.length === 0, 'The queue could not be cleared');
        await send('Page.reload', { ignoreCache: true });
        await ready();
        assert.deepEqual(await seededQueue(), [], 'Reload should preserve an intentionally cleared queue');

        await send('Emulation.setDeviceMetricsOverride', { width: 720, height: 540, deviceScaleFactor: 1, mobile: false });
        const focus = id => evalJs('document.getElementById(' + JSON.stringify(id) + ').focus()');
        await until(() => visible('workspace-menu-toggle'), 'The TV did not enter the compact layout');
        await focus('workspace-menu-toggle');
        assert.equal(await focused(), 'workspace-menu-toggle');
        await key('Enter', 'Enter', 13);
        assert.equal(await menuIsOpen(), true);
        await focus('tab-player');
        await key('ArrowDown', 'ArrowDown', 40);
        await key('Enter', 'Enter', 13);
        assert.equal(await activeWorkspace(), 'editor');
        assert.equal(await menuIsOpen(), false);
        await focus('song-code-toggle');
        await key('Enter', 'Enter', 13);
        assert.ok(await visible('song-code'));
        await until(backState, 'TV Code did not arm history Back');
        await historyBack();
        await until(async () => !await visible('song-code') && await visible('song-visual'),
            'TV Back from Code should show the visual editor before leaving Editor').catch(async error => {
                throw Error(error.message + ' (workspace ' + await activeWorkspace() + ', focus ' + await focused() +
                    ', history ' + await backState() + ')');
            });
        assert.equal(await activeWorkspace(), 'editor');
        assert.equal(await focused(), 'song-code-toggle');
        assert.equal(await backState(), true, 'Editor should still handle Back');

        await evalJs('document.querySelector("#workspace-menu-toggle").focus()');
        await key('Enter', 'Enter', 13);
        assert.equal(await menuIsOpen(), true);
        await historyBack();
        await until(async () => !await menuIsOpen(), 'TV Back did not close the open workspace Menu');
        assert.equal(await activeWorkspace(), 'editor');
        assert.equal(await focused(), 'workspace-menu-toggle');
        await key('BrowserBack', 'BrowserBack', 461);
        await until(async () => await activeWorkspace() === 'player' && !await backState(),
            'TV Back did not return from Editor to Player and release the launcher Back action');
        assert.equal(await focused(), 'workspace-menu-toggle');
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(chipRequests, [], 'Ordinary playback must not request either chip decoder');
        console.log('Chrome verified the complete example queue, Player and Studio tabs, viewport fill, draft save guards, and wide and narrow webOS remote focus and Back.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_FIRST_CALL_ONLY === '1') {
        if (process.env.SONGWALKER_FIRST_CALL_NARROW === '1') {
            await send('Emulation.setDeviceMetricsOverride', { width: 430, height: 860, deviceScaleFactor: 1, mobile: false });
        }
        const url = 'http://127.0.0.1:' + server.address().port + '/?first-call-test';
        const preference = '#song-audition-ignore-solo';
        async function selectSecondCall() {
            await until(() => evalJs('window.musicPlayAttached'), 'The first-call fixture did not initialize');
            await evalJs(`const view = document.querySelector('#song-view');
                view.value = 'arrange'; view.dispatchEvent(new Event('change'));
                document.querySelector('[data-placement="3"]').click();`);
            assert.equal(await evalJs('document.querySelector("#song-play-first-call").disabled'), false);
        }
        await send('Page.navigate', { url });
        await selectSecondCall();
        assert.equal(await evalJs('window.audioChunks.length'), 0);
        assert.equal(await evalJs(`document.querySelector('${preference}').checked`), false);
        assert.equal(await evalJs(`document.querySelector('${preference}').labels[0].textContent.trim()`),
            'Ignore instrument Solo during track audition');
        await evalJs(`document.querySelector('#song-play-options').open = true;
            document.querySelector('#song-play-first-call').focus();`);
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await until(() => evalJs('window.audioChunks.length > 0'),
            'Play first call did not start').catch(async error => {
            throw Error(error.message + ': ' + await evalJs('document.querySelector("#status-errors").textContent'));
        });
        assert.match(await evalJs('document.querySelector("#song-monitor-status").textContent'), /Play first call · verse · beats 3\.5/);
        assert.equal(await evalJs('document.activeElement.tagName'), 'SUMMARY', 'The transport disclosure should receive focus after selection');
        await until(() => evalJs('document.querySelector("#song-play-label").textContent === "Play"'), 'Play first call did not finish');
        await click('tab-settings');
        await evalJs(`document.querySelector('${preference}').focus()`);
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        assert.equal(await evalJs(`document.querySelector('${preference}').checked`), true);
        await send('Page.navigate', { url });
        await selectSecondCall();
        assert.equal(await evalJs(`document.querySelector('${preference}').checked`), true);
        await click('song-loop-first-call');
        await until(() => evalJs('window.audioChunks.length > 6'), 'Loop first call did not continue');
        assert.match(await evalJs('document.querySelector("#song-monitor-status").textContent'), /Loop first call · verse · beats 3\.25/);
        await click('stop-btn');
        assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), firstCallSong);
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified keyboard first-call playback, transport focus, loop playback, and the saved instrument Solo preference.');
        break browserSuite;
    }
    const offlineCatalog = process.env.SONGWALKER_OFFLINE_CATALOG_ONLY === '1';
    if (offlineCatalog) {
        const examples = (await readdir(join(root, 'songs')))
            .filter(name => name.endsWith('.swa') && !/-[a-f0-9]{16}[.]swa$/.test(name))
            .map(name => name.slice(0, -4));
        assert.ok(examples.length > 0);
        await send('Network.enable');
        await send('Network.setCacheDisabled', { cacheDisabled: true });
        await send('Network.setBypassServiceWorker', { bypass: true });
        for (const slug of examples) {
            const archive = await readFile(join(root, 'songs', slug + '.swa'));
            const manifest = JSON.parse(archive.subarray(8, 8 + archive.readUInt32LE(4)));
            assert.ok(archive.length <= 5_000_000 && manifest.files.every(file => 'embedded' in file.storage), slug);
            const previous = archiveRequests.length;
            await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?example=' + slug });
            await until(() => evalJs(`window.musicPlayAttached && document.querySelector('ct-music .ct-music-sheet') &&
                document.querySelector('#status').hasAttribute('data-example-ready') &&
                document.querySelector('#save-btn').textContent === 'Download .swa'`), slug + ' did not open from its archive');
            assert.deepEqual(archiveRequests.slice(previous), [archivePath(slug, archive)], slug);
            // Load the editor UI font before isolating song playback from the network.
            await evalJs("document.fonts.load('16px codicon').then(() => document.fonts.ready).then(() => true)");
            await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
            await evalJs('window.checkChoirSignal = true; window.choirPeak = 0');
            await click('play-btn');
            await until(() => evalJs('window.audioChunks.length >= 2 && window.choirPeak > 0.0004'), slug + ' did not render offline');
            assert.equal(await evalJs('document.querySelector("#status-errors").textContent.trim()'), '');
            assert.equal(await evalJs('document.querySelector("#status-warnings").textContent.trim()'), '');
            await click('stop-btn');
            await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        }
        assert.deepEqual(pageErrors, []);
        console.log('Chrome opened and played ' + examples.length + ' examples offline from their versioned archives.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_VOICE_ONLY === '1') {
        await send('Network.enable');
        const address = 'http://127.0.0.1:' + server.address().port + '/?example=voice-greeting';
        await send('Page.navigate', { url: address });
        await until(() => evalJs(`window.musicPlayAttached &&
            document.querySelector('#status').hasAttribute('data-example-ready') &&
            document.querySelector('#save-btn').textContent === 'Download .swa'`), 'Voice Greeting archive did not open');
        assert.equal(archiveRequests.length, 1);
        assert.match(archiveRequests[0], /^\/songs\/voice-greeting-[a-f0-9]{16}\.swa$/);
        await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await evalJs(`document.querySelector('#play-btn').click()`);
        await until(() => evalJs('window.audioChunks.length >= 5'), 'Voice Greeting did not render offline');
        assert.equal(await evalJs(`document.querySelector('#status-errors').textContent`), '');
        assert.equal(await evalJs(`document.querySelector('#status-warnings').textContent`), '');
        assert.deepEqual(pageErrors, []);
        await evalJs(`document.querySelector('#stop-btn').click()`);
        console.log('Chrome opened the versioned Voice Greeting archive and played it offline.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_TALKING_CHOIR_ONLY === '1') {
        const slug = 'talking-choir';
        const title = 'Frère Jacques (Talking Choir)';
        await send('Network.enable');
        await send('Emulation.setCPUThrottlingRate', { rate: 4 });
        const address = 'http://127.0.0.1:' + server.address().port + '/?example=' + slug;
        await send('Page.navigate', { url: address });
        await until(() => evalJs(`window.musicPlayAttached &&
            document.querySelector('#status').hasAttribute('data-example-ready') &&
            document.querySelector('#save-btn').textContent === 'Download .swa'`), title + ' archive did not open');
        assert.equal(await evalJs(`document.querySelector('#song-select option[value="${slug}"]').textContent`), title);
        assert.equal(await evalJs(`document.querySelector('#song-select option[value="vowel-choir"]') === null`), true);
        assert.equal(archiveRequests.length, 1);
        assert.match(archiveRequests[0], new RegExp('^/songs/' + slug + '-[a-f0-9]{16}[.]swa$'));
        assert.deepEqual(vowelRequests, []);
        await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await evalJs(`window.checkChoirSignal = true; document.querySelector('#play-btn').focus()`);
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        await until(() => evalJs('window.choirPeak > 0.02'), 'No audible choir playback after the browser went offline');
        assert.equal(await evalJs('document.querySelector("#status-errors").textContent'), '');
        assert.equal(await evalJs('document.querySelector("#status-warnings").textContent'), '');
        assert.ok(await evalJs('window.choirPeak < 1'));
        assert.deepEqual(pageErrors, []);
        await evalJs(`document.querySelector('#stop-btn').click()`);
        console.log(`Chrome played ${title} offline with no separate sample requests.`);
        break browserSuite;
    }
    if (process.env.SONGWALKER_RETRO_DRUMS_ONLY === '1') {
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?retro-drums' });
        await until(() => evalJs('window.musicPlayAttached'), 'Retro fixture did not initialize');
        await click('tab-instruments');
        await click('song-rack-browse');
        assert.equal(await evalJs('document.activeElement.type'), 'search');
        await until(() => evalJs("document.querySelector('[data-preset-status]').textContent.includes('results')"),
            'Preset list did not settle');
        for (const name of ['Analog 808', 'Analog 808 Live', 'Hybrid 909', '808 Live Sub Kick']) {
            await evalJs(`(() => {
                const input = document.querySelector('#song-rack-browser input[type=search]');
                input.value = ${JSON.stringify(name)}; input.dispatchEvent(new Event('input'));
                [...document.querySelectorAll('#song-rack-browser li button')]
                    .find(button => button.textContent === ${JSON.stringify(name)}).focus();
            })()`);
            await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
            await until(() => evalJs(`document.querySelector('[data-preset-active]').textContent.includes(${JSON.stringify('Play ' + name)})`),
                `Keyboard selection did not prepare ${name}`).catch(async error => {
                    const status = await evalJs(`JSON.stringify({ active: document.querySelector('[data-preset-active]').textContent,
                        status: document.querySelector('[data-preset-status]').textContent, focus: document.activeElement.outerHTML.slice(0, 240) })`);
                    throw Error(error.message + ': ' + status + ' ' + pageErrors.join(' | '));
                });
            await evalJs('window.checkChoirSignal = true; window.choirPeak = 0');
            await click('song-preview-midi');
            await until(() => evalJs('window.choirPeak > 0.01'), `No audible preview for ${name}`);
            await sleep(500);
        }
        await evalJs("document.querySelector('#song-rack-browser input[type=search]').focus()");
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        assert.equal(await evalJs('document.activeElement.id'), 'song-rack-browse');
        console.log('Chrome verified keyboard kit selection, audible previews, and focus restoration.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_RACK_ONLY === '1') {
        const fixture = 'const bass = Oscillator({type:"sine", gain:0.4});\n' +
            'const alias = bass;\n// Keep this with the pad.\nconst pad = Oscillator({gain:0.3, attack:0.01});\n' +
            'const lead = Oscillator({type:"triangle", gain:0.2});\n' +
            'section(); track section() { track.instrument = alias; C4@4 4 }';
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            localStorage.setItem(${storageKey}, ${JSON.stringify(fixture)});
            const origin = 'https://snesology-daa154.gitlab.io';
            const index = entries => ({format:'songwalker-index', version:1, name:'SNES', entries});
            const catalog = new Map([
                ['/index.json', index([{type:'index',name:'Arcade',path:'arcade/index.json',tags:['Bell']}])],
                ['/arcade/index.json', index([{type:'preset',name:'Arcade Bell',category:'synth',path:'bell.json',tags:['bell']}])],
                ['/arcade/bell.json', {format:'songwalker-preset',version:1,name:'Arcade Bell',node:{type:'oscillator',config:{waveform:'sine',gain:0.3}}}],
            ]);
            window.fixtureCatalogRequests = [];
            const fetchOriginal = window.fetch;
            window.fetch = (request, ...args) => {
                const url = new URL(String(request), location.href);
                if (url.origin !== origin) return fetchOriginal(request, ...args);
                window.fixtureCatalogRequests.push(url.pathname);
                return Promise.resolve(new Response(JSON.stringify(catalog.get(url.pathname)), {
                    status: catalog.has(url.pathname) ? 200 : 404,
                    headers: {'Content-Type':'application/json'},
                }));
            };
            const port = { id:'rack-midi', name:'Rack MIDI', state:'connected', type:'input' };
            Object.defineProperty(navigator, 'requestMIDIAccess', {value:async () => ({inputs:new Map([[port.id,port]])})});
            window.rackMidi = bytes => port.onmidimessage({data: Uint8Array.from(bytes), timeStamp: performance.now()});
        `});
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?rack-test' });
        await until(() => evalJs('window.musicPlayAttached'), 'Rack fixture did not initialize').catch(async error => {
            throw Error(error.message + ': ' + pageErrors.join('\n'));
        });
        await chooseCommand('Connect MIDI device');
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "rack-midi"'), 'MIDI fixture did not connect');
        await click('tab-instruments');
        const draft = () => evalJs(`localStorage.getItem(${storageKey})`);
        const invoke = name => evalJs(`document.querySelector('#song-instrument-rack [aria-label="' + ${JSON.stringify(name)} + '"]').click()`);
        const names = () => evalJs('Array.from(document.querySelectorAll(".instrument-rack-name"), el => el.textContent)');
        assert.deepEqual(await names(), ['bass','pad','lead']);
        const currentAudition = () => evalJs(`Array.from(
            document.querySelectorAll('#song-instrument-rack [data-audition]'), row => ({
                name: row.querySelector('[aria-current="true"]')?.textContent,
                visible: !row.querySelector('.instrument-rack-audition').hidden,
                label: row.querySelector('.instrument-rack-audition').textContent,
                highlighted: getComputedStyle(row).borderColor !== getComputedStyle(row.parentElement.querySelector(':scope > :not([data-audition])')).borderColor,
            }))`);
        const rackPoint = (name, part) => evalJs(`(() => {
            const button = [...document.querySelectorAll('.instrument-rack-name')].find(button => button.textContent === ${JSON.stringify(name)});
            const header = button.closest('.instrument-rack-row');
            const part = ${JSON.stringify(part)};
            const target = part === 'name' ? button : part === 'kind' ? header.querySelector('.instrument-rack-kind') : header;
            const rect = target.getBoundingClientRect();
            return part === 'background' ? { x: rect.left + 2, y: rect.top + 2 }
                : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()`);
        const clickRackPart = async (name, part) => {
            const point = await rackPoint(name, part);
            await mouse('mousePressed', point);
            await mouse('mouseReleased', point);
        };
        await clickRackPart('lead', 'background');
        assert.equal((await currentAudition())[0]?.name, 'lead', 'Blank space in the rack row selects it');
        await clickRackPart('pad', 'kind');
        const highlight = [{ name: 'pad', visible: true, label: 'Audition', highlighted: true }];
        assert.deepEqual(await currentAudition(), highlight, 'Clicking the instrument description selects its row');
        await clickRackPart('pad', 'background');
        assert.equal(await evalJs(`document.querySelector('.instrument-rack-name[aria-current]').getAttribute('aria-expanded')`), 'true',
            'Clicking the selected row again keeps its settings open');
        await clickRackPart('pad', 'name');
        assert.equal(await evalJs(`document.querySelector('.instrument-rack-name[aria-current]').getAttribute('aria-expanded')`), 'false');
        assert.deepEqual(await currentAudition(), highlight, 'Collapsing settings keeps the same audition instrument');
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
        assert.deepEqual(await currentAudition(), [{ ...highlight[0], name: 'lead' }]);
        assert.equal(await evalJs('document.activeElement.textContent'), 'lead');
        assert.equal(await draft(), fixture, 'Selecting an audition instrument leaves source intact');
        await evalJs(`(() => {
            const row = name => [...document.querySelectorAll('.instrument-rack-name')]
                .find(button => button.textContent === name).closest('.instrument-rack-row');
            const dataTransfer = new DataTransfer();
            row('lead').querySelector('[draggable]').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
            const target = row('pad');
            const clientY = target.getBoundingClientRect().top + 1;
            target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientY, dataTransfer }));
            target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientY, dataTransfer }));
        })()`);
        assert.deepEqual(await names(), ['bass','lead','pad']);
        assert.match(await draft(), /const bass[^]*const alias[^]*const lead[^]*\/\/ Keep this[^]*const pad/);
        await invoke('Move bass down');
        assert.deepEqual(await names(), ['bass','lead','pad']);
        assert.match(await evalJs('document.querySelector("#song-rack-status").textContent'), /Could not move bass after lead.*Unknown instrument 'bass'/);
        await invoke('Mute bass');
        assert.match(await draft(), /const bass = Muted\(Oscillator/);
        assert.equal(await evalJs(`document.querySelector('[aria-label="Mute bass"]')?.getAttribute('aria-pressed')`), 'true');
        assert.equal((await currentAudition())[0]?.name, 'lead', 'Mute leaves the current audition instrument selected');
        await evalJs(`document.querySelector('[aria-label="Solo pad"]').focus()`);
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        assert.match(await draft(), /song\.solo = \[pad\]/);
        assert.equal(await evalJs(`document.activeElement.getAttribute('aria-label')`), 'Solo pad');
        assert.equal(await evalJs(`document.activeElement.getAttribute('aria-pressed')`), 'true');
        await invoke('Solo lead');
        assert.match(await draft(), /song\.solo = \[(?:lead, pad|pad, lead)\]/);
        await invoke('Solo pad');
        await invoke('Solo lead');
        assert.doesNotMatch(await draft(), /song\.solo/);
        assert.match(await draft(), /const bass = Muted\(Oscillator/);
        await evalJs('window.checkChoirSignal = true; window.choirPeak = 0; document.getElementById("play-btn").click()');
        await until(() => evalJs('window.audioChunks.length > 0'), 'Muted song did not render a timed buffer');
        assert.equal(await evalJs('window.choirPeak'), 0);
        await click('stop-btn');
        await evalJs(`document.querySelector('.instrument-rack-name').click();
            document.getElementById('song-preview-midi').click();`);
        await until(() => evalJs('window.choirPeak > 0.01'), 'Focused muted bass did not audition');
        await evalJs(`const gain = document.querySelector('[aria-label="bass gain"]');
            gain.value = '0.53'; gain.dispatchEvent(new Event('input'));
            gain.value = '0.57'; gain.dispatchEvent(new Event('input')); gain.dispatchEvent(new Event('change'));`);
        assert.match(await draft(), /Muted\(Oscillator\(\{type:"sine", gain:0\.57/);
        await click('tab-editor');
        await click('song-undo');
        await until(async () => (await draft()).includes('gain:0.4'), 'Rack gain gesture failed to undo as one change');
        await click('tab-instruments');
        await click('song-rack-browse');
        await until(() => evalJs(`document.querySelector('#song-rack-browser ul').textContent.includes('Arcade Bell')`),
            'The SNESology preset metadata was not available in the shared browser');
        assert.equal(await evalJs(`document.querySelector('#song-rack-browser select').value`), '');
        assert.ok(await evalJs(`document.querySelector('#song-rack-browser ul').textContent.includes('Songwalker')`));
        await evalJs(`const search = document.querySelector('#song-rack-browser input[type=search]');
            search.value = 'Arcade Bell'; search.dispatchEvent(new Event('input'));`);
        const before = await draft();
        await evalJs(`[...document.querySelectorAll('#song-rack-browser li button')].find(el => el.textContent === 'Arcade Bell').click();`);
        await until(() => evalJs(`!document.querySelector('[data-preset-add]').disabled`), 'Selected SNESology preset did not prepare')
            .catch(async error => { throw Error(error.message + ': ' + await evalJs(`document.querySelector('[data-preset-active]').textContent`)); });
        assert.deepEqual(await currentAudition(), [], 'A catalog audition clears the project-rack highlight');
        const previewFrames = await evalJs('window.audioChunks.length');
        await click('song-preview-midi');
        await until(() => evalJs('window.audioChunks.length > ' + previewFrames), 'The selected catalog preset did not play a preview note');
        await sleep(250);
        const frames = await evalJs('window.audioChunks.length');
        await evalJs(`document.querySelector('[data-piano-pitch="60"]').focus()`);
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        await until(() => evalJs('window.audioChunks.length > ' + frames), 'Piano did not audition the selected catalog preset')
            .catch(async error => { throw Error(error.message + ': ' + await evalJs(`JSON.stringify({
                key: document.activeElement.outerHTML,
                status: ['song-piano-audition-status', 'song-preview-status', 'song-midi-target']
                    .map(id => document.getElementById(id).textContent),
                prepared: document.querySelector('[data-preset-active]').textContent,
                requests: window.fixtureCatalogRequests,
            })`) + ' ' + pageErrors.join(' | ')); });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        const midiFrames = await evalJs('window.audioChunks.length');
        await evalJs('window.rackMidi([0x90, 64, 96])');
        await until(() => evalJs('window.audioChunks.length > ' + midiFrames), 'MIDI did not audition the selected catalog preset');
        await evalJs('window.rackMidi([0x80, 64, 0])');
        assert.equal(await draft(), before);
        await evalJs(`document.querySelector('[data-preset-add]').click()`);
        assert.match(await draft(), /loadPreset\("https:\/\/snesology-daa154\.gitlab\.io\/arcade\/bell\.json"\)/);
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        assert.ok(await evalJs(`['#song-instrument-rack', '#song-rack-browser'].every(selector => {
            const el = document.querySelector(selector);
            return el.clientWidth && el.scrollWidth <= el.clientWidth + 1;
        })`), 'Rack and preset controls must fit a phone width');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified click and keyboard audition highlighting, preserved selection when collapsed, keyboard Solo, rack edits, Undo, and linked catalog audition.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_AUDIO_OUTPUT_ONLY === '1') {
        const address = 'http://127.0.0.1:' + server.address().port + '/?audio-output';
        await send('Page.navigate', { url: address });
        await until(() => evalJs('window.musicPlayAttached'), 'Songwalker did not initialize');
        const hardware = await evalJs(`(async () => ({
            sinkSelection: 'setSinkId' in AudioContext.prototype,
            browserPicker: typeof navigator.mediaDevices.selectAudioOutput === 'function',
            exposedOutputs: (await navigator.mediaDevices.enumerateDevices())
                .filter(device => device.kind === 'audiooutput').map(device => !device.deviceId ? 'hidden' :
                    device.deviceId === 'default' ? 'default' : 'specific'),
        }))()`);
        console.log('Unmodified Chrome output APIs:', hardware);

        await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `localStorage.setItem(${storageKey}, 'const lead = Oscillator(); phrase(); track phrase() { track.instrument = lead; A4@2 32; }');
                window.outputDevices = ['default', 'speakers', 'headphones', 'disconnected'].map(deviceId => ({
                    kind: 'audiooutput', deviceId, label: deviceId
                }));
                navigator.mediaDevices.enumerateDevices = async () => window.outputDevices;
                navigator.mediaDevices.selectAudioOutput = async () => ({ kind: 'audiooutput', deviceId: 'external', label: 'External output' });
                navigator.mediaDevices.getUserMedia = () => { throw Error('Unexpected microphone permission request'); };
                if (location.search === '?output-permission') {
                    const speaker = window.outputDevices[1];
                    window.outputDevices = window.outputDevices.slice(0, 1);
                    navigator.mediaDevices.selectAudioOutput = undefined;
                    window.outputPermission = { requested: 0, stopped: 0 };
                    navigator.mediaDevices.getUserMedia = async () => {
                        window.outputPermission.requested++;
                        window.outputDevices.push(speaker);
                        return { getTracks: () => [{ stop: () => window.outputPermission.stopped++ }] };
                    };
                }
                window.routes = [];
                window.renderContexts = new Set();
                if (location.search === '?output-unsupported') {
                    delete AudioContext.prototype.setSinkId;
                } else {
                    const sink = AudioContext.prototype.setSinkId;
                    AudioContext.prototype.setSinkId = async function (id) {
                        if (id === 'disconnected') throw new DOMException('Device disconnected', 'NotFoundError');
                        await sink.call(this, '');
                        window.routes.push(id);
                        window.routedContext = this;
                    };
                    const start = AudioBufferSourceNode.prototype.start;
                    AudioBufferSourceNode.prototype.start = function (...args) {
                        window.renderContexts.add(this.context);
                        return start.apply(this, args);
                    };
                }`,
        });
        await send('Page.navigate', { url: address });
        const picker = 'document.querySelector("#song-audio-output")';
        const outputStatus = 'document.querySelector("#song-audio-output-status").textContent';
        const preference = `localStorage.getItem(${storageKey} + '_audio_output')`;
        const settings = 'document.querySelector("#tab-settings").click()';
        const switchTo = id => evalJs(`${picker}.value = ${JSON.stringify(id)}; ${picker}.dispatchEvent(new Event('change'))`);
        await until(() => evalJs('window.musicPlayAttached && ' + picker + '.options.length === 4'), 'Outputs did not load');
        await evalJs('document.querySelector("#tab-editor").click()');
        assert.ok(await evalJs(`(() => {
            const output = ${picker};
            const record = document.querySelector('#song-record');
            const recordRect = record.getBoundingClientRect();
            const outputRect = output.getBoundingClientRect();
            return output.closest('#workspace-transport-options')?.previousElementSibling === record &&
                output.closest('.transport-actions') !== null &&
                outputRect.left > recordRect.right && outputRect.top < recordRect.bottom &&
                document.querySelector('#panel-settings #song-audio-output') === null;
        })()`), 'Audio output must sit directly to the right of Record in the transport');

        await evalJs(settings);
        assert.equal(await evalJs('document.querySelector("#panel-settings .shortcut-reference") === null'), true);
        assert.equal(await evalJs('document.querySelector("#tracker-profile").disabled'), false);
        await evalJs('document.querySelector("#tab-help").click(); document.querySelector("#help-keyboard summary").click()');
        assert.equal(await evalJs('document.querySelector("#panel-help").hidden'), false);
        assert.match(await evalJs('document.querySelector("#song-shortcuts").textContent'), /Play or pause from Code/);
        await evalJs(settings);

        await switchTo('headphones');
        await until(() => evalJs(`${preference} === 'headphones'`), 'Headphones selection was not applied and saved');
        await evalJs('document.querySelector("#tab-editor").click(); document.querySelector("#play-btn").click()');
        await until(() => evalJs('window.audioChunks.length > 0'), 'The song did not render on the selected context');
        await evalJs('document.querySelector("#stop-btn").click()');
        const beforePreview = await evalJs('window.audioChunks.length');
        await evalJs(`document.querySelector('#tab-instruments').click(); document.querySelector('#song-preview-midi').click();`);
        await until(() => evalJs('window.audioChunks.length > ' + beforePreview), 'Instrument audition did not render');
        assert.equal(await evalJs('window.renderContexts.size === 1 && window.renderContexts.has(window.routedContext)'), true);
        await evalJs('document.querySelector("#play-btn").click()');
        await until(() => evalJs('document.querySelector("#song-play-label").textContent === "Pause"'), 'Song did not restart');
        await evalJs(settings);
        await switchTo('speakers');
        await until(() => evalJs(`${preference} === 'speakers'`), 'Changing output during playback failed');
        assert.equal(await evalJs('document.querySelector("#song-play-label").textContent'), 'Pause');
        await switchTo('disconnected');
        await until(() => evalJs(`${outputStatus}.includes('Could not change')`), 'A failed route did not explain the problem');
        assert.equal(await evalJs(picker + '.value'), 'speakers');
        assert.equal(await evalJs(preference), 'speakers');
        await send('Page.reload');
        await until(() => evalJs('window.musicPlayAttached && ' + picker + '.value === "speakers"'), 'Output was not restored in the transport');
        await evalJs('document.querySelector("#tab-editor").click(); document.querySelector("#play-btn").click()');
        await until(() => evalJs('window.audioChunks.length > 0'), 'Playback after reload failed');
        assert.deepEqual(await evalJs('window.routes'), ['speakers']);
        await evalJs(`window.outputDevices = window.outputDevices.filter(d => d.deviceId !== 'speakers');
            navigator.mediaDevices.dispatchEvent(new Event('devicechange'));`);
        await until(() => evalJs(`${outputStatus}.includes('Using System default')`), 'Device loss did not fall back to default');
        assert.equal(await evalJs(preference), null);
        await evalJs(settings);
        await evalJs('document.querySelector("#song-audio-output-choose").click()');
        await until(() => evalJs(`${preference} === 'external'`), 'The browser-authorized device was not selected');
        assert.equal(await evalJs(picker + '.value'), 'external');
        await send('Page.navigate', { url: address.replace('audio-output', 'output-unsupported') });
        await until(() => evalJs('window.musicPlayAttached && ' + picker + '.disabled'), 'Unsupported browser did not retain System default');
        assert.match(await evalJs('document.querySelector("#song-audio-output-help").textContent'), /system Sound settings/);
        await send('Page.navigate', { url: address.replace('audio-output', 'output-permission') });
        await until(() => evalJs('window.musicPlayAttached && ' + picker + '.options.length === 1'), 'Default-only output did not load');
        await evalJs(settings);
        assert.deepEqual(await evalJs('window.outputPermission'), { requested: 0, stopped: 0 });
        assert.match(await evalJs('document.querySelector("#song-audio-output-help").textContent'), /microphone access/);
        await evalJs('document.querySelector("#song-audio-output-choose").click()');
        await until(() => evalJs(picker + '.options.length === 2'), 'The newly exposed output was not listed');
        assert.deepEqual(await evalJs('window.outputPermission'), { requested: 1, stopped: 1 });
        await switchTo('speakers');
        await until(() => evalJs(`${preference} === 'speakers'`), 'Could not route to the newly exposed output');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 760, deviceScaleFactor: 1, mobile: true });
        await until(() => evalJs('document.querySelector("#workspace-menu-toggle").getClientRects().length'), 'The mobile menu did not open up as a navigation option');
        await evalJs('document.querySelector("#workspace-menu-toggle").click()');
        await evalJs(`const output = ${picker};
            output.add(new Option('Long external audio device name '.repeat(8), 'long-device'));
            output.value = 'long-device';
            output.focus();`);
        assert.ok(await evalJs(`(() => {
            const output = ${picker};
            const bounds = output.getBoundingClientRect();
            const menu = document.querySelector('#workspace-menu-items');
            return document.activeElement === output && menu.contains(output) &&
                bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth &&
                document.documentElement.scrollWidth <= innerWidth + 1;
        })()`), 'A long output name must fit in the mobile controls menu');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified inline Help, device selection, shared playback and audition routing, restoration, device loss, and unsupported browsers.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_TRANSPORT_WHEEL_ONLY === '1') {
        await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `localStorage.setItem(${storageKey}, 'song.beatsPerMinute = 60; A4@1 40;');`,
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?transport-wheel#song-editor' });
        await until(() => evalJs('window.musicPlayAttached && !document.querySelector("#song-seek").disabled'),
            'Transport fixture did not initialize');
        const volume = 'document.querySelector("#song-volume")';
        const seek = 'document.querySelector("#song-seek")';
        await evalJs(`window.transportCommits = 0;
            ${seek}.addEventListener('change', () => window.transportCommits++);
            ${volume}.value = '50';`);
        const point = await evalJs(`(() => { const rect = ${volume}.getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY: -100 });
        await until(() => evalJs(volume + '.value === "53"'), 'The volume wheel did not advance by three points');
        assert.equal(await evalJs(`localStorage.getItem(${storageKey} + '_listening_volume')`), '53');
        const wheel = (control, options) => evalJs(`!${control}.dispatchEvent(new WheelEvent('wheel',
            { bubbles: true, cancelable: true, ...${JSON.stringify(options)} }))`);
        assert.equal(await wheel(volume, { deltaY: -100, ctrlKey: true }), false);
        assert.equal(await wheel(volume, { deltaX: 100, deltaY: 15 }), false);
        assert.equal(await evalJs(volume + '.value'), '53');
        for (let i = 0; i < 5; i++) await wheel(volume, { deltaY: -5 });
        assert.equal(await evalJs(volume + '.value'), '54', 'Small trackpad movements must accumulate');
        await evalJs(volume + '.focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        }
        assert.equal(await evalJs(volume + '.value'), '55', 'The native keyboard control must remain available');

        for (let i = 0; i < 2; i++) assert.equal(await wheel(seek, { deltaY: -100 }), true);
        assert.equal(await evalJs(seek + '.value'), '10', 'Five seconds per wheel notch at 60 BPM');
        assert.equal(await evalJs('window.transportCommits'), 0, 'The wheel previews position before committing');
        await until(() => evalJs('window.transportCommits === 1'), 'Position did not commit after the wheel stopped');
        for (let i = 0; i < 3; i++) await wheel(seek, { deltaY: -1000 });
        assert.equal(await evalJs(seek + '.value'), '40', 'Position must stay within the song');
        await evalJs('document.querySelector("#stop-btn").click()');
        await sleep(520);
        assert.equal(await evalJs('window.transportCommits'), 1, 'Stop must discard the pending wheel seek');
        await evalJs(seek + '.disabled = true');
        assert.equal(await wheel(seek, { deltaY: -100 }), false, 'Disabled position must leave wheel scrolling alone');
        await evalJs('document.querySelector("#play-btn").click()');
        await until(() => evalJs('window.audioChunks.length > 0 && !' + seek + '.disabled'), 'The test song did not start');
        assert.equal(await wheel(seek, { deltaY: -100 }), true);
        await until(() => evalJs(seek + '.valueAsNumber >= 5'), 'The playing song did not seek');
        await until(() => evalJs('window.transportCommits === 2'), 'The live seek did not commit');

        await send('Page.reload', {});
        await until(() => evalJs(volume + '?.value === "55"'), 'Wheel volume did not survive reload');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified wheel volume and persistence, native keyboard adjustment, and coalesced wheel seeks.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_MIDI_FILE_ONLY === '1') {
        const address = 'http://127.0.0.1:' + server.address().port + '/?midi-file#song-editor';
        await send('Page.navigate', { url: address });
        await until(() => evalJs('window.musicPlayAttached'), 'MIDI file fixture did not initialize');
        const bytes = JSON.stringify([...midiFixture()]);
        await evalJs(`window.showOpenFilePicker = async () => [{ async getFile() {
            return new File([Uint8Array.from(${bytes})], "tempo-change.mid", {type: 'audio/midi'});
        }}];
        document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
        document.querySelector('#open-btn').focus();`);
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', {type, key:' ', code:'Space', windowsVirtualKeyCode:32});
        }
        const fileStatus = () => evalJs('document.querySelector("#midi-file-status").textContent');
        await until(async () => (await fileStatus()).includes('Imported 2 MIDI notes.'), 'MIDI import did not finish');
        assert.match(await fileStatus(), /Original tempo changes are retained/);
        await evalJs(`const view = document.querySelector('#song-view'); view.value = 'tracker';
            view.dispatchEvent(new Event('change'));`);
        const leadCell = '#tracker-grid td[data-track="midi_t2_c3"][aria-label*="A4"]';
        await until(() => evalJs('Boolean(document.querySelector(' + JSON.stringify(leadCell) + '))'), 'The imported lead was absent from Tracker');
        await evalJs('document.querySelector(' + JSON.stringify(leadCell) + ').click()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: 'q', code: 'KeyQ', modifiers: 2, windowsVirtualKeyCode: 81 });
        }
        const editedCell = '#tracker-grid td[data-track="midi_t2_c3"][aria-label*="A#4"]';
        await until(() => evalJs('Boolean(document.querySelector(' + JSON.stringify(editedCell) + '))'), 'Tracker did not transpose the imported lead');
        await evalJs(`window.showSaveFilePicker = async options => ({
            async createWritable() { return {
                async write(data) { window.exportedMidi = [...new Uint8Array(data)]; window.exportedMidiName = options.suggestedName },
                async close() {}
            }; }
        });
        document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true; document.querySelector('#export-midi-btn').click();`);
        await until(async () => (await fileStatus()).startsWith('Exported MIDI.'), 'Edited MIDI did not export');
        assert.equal(await evalJs('window.exportedMidiName'), 'song.mid');
        assert.deepEqual(await evalJs('window.exportedMidi.slice(0, 14)'), [77,84,104,100,0,0,0,6,0,1,0,3,1,224]);
        const output = await evalJs('window.exportedMidi');
        const contains = (values) => output.some((_, index) => values.every((value, offset) => output[index+offset] === value));
        assert(contains([131,96,255,81,3,15,66,64]), 'Export lost the tempo change at tick 480');
        assert(contains([129,112,146,70,90]), 'Export lost the edited note or its original tick');
        assert(contains([120,178,64,127]), 'Export lost sustain');
        await evalJs(`window.showOpenFilePicker = async () => [{ async getFile() {
            return new File([Uint8Array.from(window.exportedMidi)], 'edited.mid');
        }}];
        document.querySelector('#open-btn').click();`);
        await until(async () => (await fileStatus()).includes('Imported 2 MIDI notes.'), 'Exported MIDI could not be reopened');
        assert.match(await evalJs('localStorage.getItem(' + storageKey + ')'), /A#4\*90/);
        const reopenedSong = await evalJs('localStorage.getItem(' + storageKey + ')');
        await send('Emulation.setDeviceMetricsOverride', {
            width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
        });
        await evalJs(`window.showOpenFilePicker = async () => [{ async getFile() {
            return new File([Uint8Array.from([0, 1, 2])], 'invalid.mid');
        }}];
        document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
        document.querySelector('#open-btn').focus();`);
        assert.equal(await evalJs('document.activeElement.id'), 'open-btn');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        await until(async () => (await fileStatus()).startsWith('MIDI import failed.'), 'Invalid MIDI was not reported');
        assert.equal(await evalJs('document.querySelector("#midi-file-status").getAttribute("role")'), 'status');
        assert.equal(await evalJs('document.querySelector("#open-btn").getAttribute("aria-disabled")'), 'false');
        assert.equal(await evalJs('localStorage.getItem(' + storageKey + ')'), reopenedSong);
        assert.ok(await evalJs(`(() => {
            const button = document.querySelector("#open-btn");
            const rect = button.getBoundingClientRect();
            return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth;
        })()`), 'The open control should fit on the narrow screen');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome imported MIDI, edited a note in Tracker, exported the retained tempo and controls, and reopened the result.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_QUALITY_ONLY === '1') {
        const address = 'http://127.0.0.1:' + server.address().port + '/?qa-test#song-editor';
        await send('Page.navigate', { url: address });
        await until(() => evalJs('window.musicPlayAttached'), 'Audio QA fixture did not initialize');
        await until(() => evalJs('document.querySelector("#qa-score-status").textContent.includes("pitched note events")'),
            'Background notation report did not finish from the editor');
        await evalJs('document.querySelector("#tab-instruments").focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        }
        assert.equal(await evalJs('document.activeElement.id'), 'tab-quality');
        assert.equal(await evalJs('document.querySelector("#panel-quality").hidden'), false);
        await until(() => evalJs('document.querySelector("#qa-score-status").textContent.includes("pitched note events")'),
            'Automatic notation report did not finish');
        await evalJs(`document.querySelector('#qa-rules').value = JSON.stringify([{start_beat:0,end_beat:4,pitch_classes:[0]}]);
            document.querySelector('#qa-check').click()`);
        await until(() => evalJs('document.querySelectorAll("#qa-score-findings li").length > 0'), 'No harmony rule finding');
        await evalJs('document.querySelector("#qa-score-findings li button:last-child").click()');
        assert.equal(await evalJs('document.querySelector("#tab-editor").getAttribute("aria-selected")'), 'true');
        assert.equal(await evalJs('document.activeElement.matches(".monaco-editor :is(.native-edit-context, .inputarea)")'), true);
        await evalJs('document.querySelector("#tab-quality").click(); document.querySelector("#qa-render").click(); document.querySelector("#qa-cancel").click()');
        assert.equal(await evalJs('document.querySelector("#qa-audio-status").textContent'), 'Audio check cancelled.');
        assert.equal(await evalJs('document.querySelector("#qa-audio-findings").children.length'), 0);
        await evalJs('document.querySelector("#qa-render").click()');
        const readStatus = () => evalJs('document.querySelector("#qa-audio-status").textContent');
        const rendered = await until(async () => {
            const status = await readStatus();
            return /checked|failed/.test(status) ? status : null;
        }, 'Rendered audio check did not finish');
        assert.match(rendered, /^Song render checked .+LUFS/);
        const { nodes } = await send('Accessibility.getFullAXTree');
        assert(nodes.some(node => !node.ignored && node.role?.value === 'tab' && node.name?.value.startsWith('Audio QA')));
        assert(nodes.some(node => !node.ignored && node.name?.value === 'Local WAV'));
        await evalJs('document.querySelector("#tab-settings").click(); document.querySelector("#export-btn").click();');
        await until(async () => (await readStatus()).startsWith('Exported WAV checked'), 'Exported WAV had no QA report');
        await evalJs('document.querySelector("#tab-quality").click()');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 760, deviceScaleFactor: 1, mobile: true });
        assert.equal(await evalJs(`[...document.querySelectorAll('#panel-quality button,#qa-wav,#qa-rules')]
            .every(el => el.getBoundingClientRect().right <= innerWidth)`), true);
        await evalJs(`(() => {
            const rate = 48000, frames = 2 * rate;
            const bytes = new ArrayBuffer(44 + frames * 2);
            const view = new DataView(bytes);
            const txt = (at, text) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
            txt(0,'RIFF'); txt(8,'WAVE'); txt(12,'fmt '); txt(36,'data');
            [[4,bytes.byteLength-8],[16,16],[24,rate],[28,rate*2],[40,frames*2]].forEach(([at,n]) => view.setUint32(at,n,true));
            [[20,1],[22,1],[32,2],[34,16]].forEach(([at,n]) => view.setUint16(at,n,true));
            for (let i = 0; i < frames; i++) {
                const phase = 2 * Math.PI * i / rate;
                view.setInt16(44 + i * 2, 5900 * (Math.sin(phase * 440) + Math.sin(phase * 466.16)), true);
            }
            const input = document.querySelector('#qa-wav');
            const dt = new DataTransfer();
            dt.items.add(new File([bytes], 'two-tones.wav', {type:'audio/wav'}));
            input.files = dt.files;
            input.dispatchEvent(new Event('change'));
        })()`);
        await until(() => evalJs('document.querySelector("#qa-audio-findings").textContent.includes("Listen here")'),
            'The local WAV did not produce a Listen here marker');
        await evalJs('document.querySelector("#qa-audio-findings button").click()');
        assert.equal(await evalJs('document.querySelector("#qa-preview").hidden'), false);
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified keyboard navigation, accessible names, cancellation, notation source links, renders, exports, and local WAV review at 360 px.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_PLAYBACK_BOOST_ONLY === '1') {
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            localStorage.setItem(${storageKey}, 'song.beatsPerMinute = 60; song.gain = 0.04; const tone = Oscillator({ type: "sine", gain: 0.5 }); part() 20; song.gain = 1; 20; track part() { track.instrument = tone; A4@39 40; }');
            localStorage.setItem(${storageKey} + '_listening_volume', '100');
            const boostPort = { id: 'boost-fixture', name: 'Boost test', state: 'connected', type: 'input' };
            Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map([[boostPort.id, boostPort]]) }) });
            window.boostMidi = bytes => boostPort.onmidimessage({ data: Uint8Array.from(bytes), timeStamp: performance.now() });
        ` });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?playback-boost' });
        await until(() => evalJs('window.musicPlayAttached'), 'The playback boost fixture did not initialize');
        const boost = 'document.querySelector("#song-playback-boost")';
        const meter = 'document.querySelector("#song-meter-levels").textContent';
        const preference = `localStorage.getItem(${storageKey} + '_playback_boost')`;
        const saved = () => evalJs(`localStorage.getItem(${storageKey})`);
        const peak = async () => {
            const text = await evalJs(meter);
            const match = /Output peak (-?\d+\.\d+) dBTP/.exec(text);
            return match ? Number(match[1]) : null;
        };
        const measured = (predicate, reason) => until(async () => {
            const value = await peak();
            return value !== null && predicate(value) ? value : null;
        }, reason);
        const expectedSource = await saved();
        assert.equal(await evalJs(boost + '.checked'), false);
        await click('tab-settings');
        await click('song-midi-connect');
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "boost-fixture"'), 'MIDI did not connect');
        await click('tab-editor');
        await click('play-btn');
        await measured(value => value < -26, 'The original quiet song did not produce a readable peak');
        await sleep(450);
        const original = await peak();
        await click('tab-settings');
        await evalJs(boost + '.focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        assert.equal(await evalJs(preference), 'on');
        await click('tab-editor');
        await measured(value => value >= original + 4.8, 'Boost did not raise the quiet song');
        await sleep(450);
        const louder = await peak();
        assert.ok(louder - original >= 5 && louder - original < 7, `Expected roughly 6 dB of boost, got ${louder - original}`);
        const quietReduction = /Playback compressor reduction (\d+\.\d+) dB/.exec(await evalJs(meter));
        assert.ok(quietReduction && Number(quietReduction[1]) < 1, 'The quiet passage should receive minimal gain reduction');
        const seek = beat => evalJs(`{ const slider = document.querySelector('#song-seek');
            slider.value = '${beat}'; slider.dispatchEvent(new Event('change')); }`);
        await seek(23);
        await until(async () => {
            const match = /Playback compressor reduction (\d+\.\d+) dB/.exec(await evalJs(meter));
            return match && Number(match[1]) > 1;
        }, 'A louder passage did not show gain reduction');
        assert.ok(await peak() <= -1.9, 'The combined output exceeded its sample peak ceiling');
        await seek(3);
        await click('tab-settings');
        await click('song-listening-limiter');
        assert.match(await evalJs('document.querySelector("#song-playback-boost-status").textContent'), /Enable the listening limiter/);
        await click('tab-editor');
        await measured(value => Math.abs(value - original) < 0.4, 'Boost remained active with the limiter off');
        await click('stop-btn');

        await click('tab-settings');
        await click('song-listening-limiter');
        await click('tab-editor');
        await evalJs('window.boostMidi([0x90,60,96])');
        await measured(value => value >= original + 10, 'The audition did not produce a level');
        await sleep(450);
        const auditionBoosted = await peak();
        await click('tab-settings');
        await click('song-playback-boost');
        await click('tab-editor');
        await sleep(500);
        assert.ok(Math.abs(await peak() - auditionBoosted) < 0.5, 'Boost changed the audition level');
        const setAuditionLevel = gain => evalJs(`{ const level = document.querySelector('#song-audition-level');
            level.value = '${gain}'; level.dispatchEvent(new Event('input')); level.dispatchEvent(new Event('change')); }`);
        await setAuditionLevel(21);
        await measured(value => Math.abs(value - (auditionBoosted - 6)) < 0.5, 'Half audition gain did not lower the held note by 6 dB');
        await setAuditionLevel(0);
        await until(async () => /−∞ dBTP/.test(await evalJs(meter)), 'Zero audition gain did not silence the held note');
        await setAuditionLevel(21);
        await evalJs('window.boostMidi([0x80,60,0])');
        assert.equal(await saved(), expectedSource, 'Listening settings changed the song source');
        await click('tab-settings');
        await click('song-playback-boost');
        await send('Page.reload');
        await until(() => evalJs('window.musicPlayAttached && ' + boost + '.checked'), 'Boost did not survive reload');
        assert.equal(await evalJs('document.querySelector("#song-audition-level").value'), '21', 'Audition level did not survive reload');
        assert.equal(await evalJs('document.querySelector("#song-audition-level").getAttribute("aria-valuetext")'), '21%');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome measured about 6 dB of quiet-song boost, protected bypass, independent audition level, and persistence.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_AUDITION_CALIBRATION_ONLY === '1') {
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            localStorage.setItem(${storageKey}, 'const pad = Oscillator({type:"sine", gain:0.042}); song.instrument = pad; A4@12 16;');
            const port = { id: 'trim-fixture', name: 'Calibration keys', state: 'connected', type: 'input' };
            Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map([[port.id, port]]) }) });
            window.calibrationMidi = bytes => port.onmidimessage({ data: Uint8Array.from(bytes), timeStamp: performance.now() });
            const Worklet = AudioWorkletNode;
            window.measuredChord = undefined;
            window.AudioWorkletNode = class extends Worklet {
                constructor(context, name, options) {
                    super(context, name, options);
                    if (name === 'songwalker-listening-limiter') {
                        this.port.addEventListener('message', ({data}) => {
                            if (data.kind === 'calibration-result') window.measuredChord = data.peak;
                        });
                    }
                }
            };
        ` });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?audition-calibration' });
        await until(() => evalJs('window.musicPlayAttached'), 'The calibration demo did not start');
        const status = () => evalJs('document.querySelector("#song-audition-calibration-status").textContent');
        const gain = 'document.querySelector("#song-audition-level")';
        const saved = `localStorage.getItem(${storageKey} + '_audition_level')`;
        const source = `localStorage.getItem(${storageKey})`;
        const code = await evalJs(source);
        await click('tab-settings');
        await click('song-midi-connect');
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "trim-fixture"'), 'Calibration MIDI did not connect');
        await click('tab-editor');
        await click('tab-instruments');
        assert.equal(await evalJs(gain + '.max'), '800');
        await click('song-audition-calibrate');
        await until(async () => (await status()).includes('Play and hold'), 'The isolated audition meter did not arm');
        await click('play-btn');
        await sleep(400);
        assert.equal(await evalJs('window.measuredChord'), undefined, 'Song playback must not satisfy chord calibration');
        await evalJs('for (const pitch of [60,64,67]) window.calibrationMidi([0x90,pitch,110])');
        await until(async () => (await status()).includes('Set audition gain'), 'The chord did not calibrate gain');
        const raw = await evalJs('window.measuredChord');
        assert.ok(raw > 0.02 && raw < 0.5, 'Calibration should use the unboosted audition signal');
        const calibrated = await evalJs(gain + '.valueAsNumber');
        assert.equal(calibrated, Math.min(800, Math.floor(100 * 10 ** (-4 / 20) / raw)));
        assert.ok(calibrated > 100);
        assert.equal(await evalJs(saved), String(calibrated));
        assert.equal(await evalJs(source), code, 'Calibration edited the song source');
        await click('stop-btn');
        await evalJs('for (const pitch of [60,64,67]) window.calibrationMidi([0x80,pitch,0])');
        await evalJs('window.calibrationMidi([0x90,60,40])');
        await sleep(220);
        assert.equal(await evalJs(gain + '.valueAsNumber'), calibrated, 'A new note changed the fixed gain');
        await evalJs('window.calibrationMidi([0x80,60,0])');
        await click('song-audition-calibrate');
        await until(async () => (await status()).includes('Play and hold'), 'Calibration did not rearm');
        await click('song-audition-calibrate');
        assert.match(await status(), /canceled/i);
        assert.equal(await evalJs(gain + '.valueAsNumber'), calibrated);
        await click('tab-settings');
        await click('song-listening-limiter');
        assert.match(await evalJs('document.querySelector("#song-audition-gain-status").textContent'), /requires the listening limiter/);
        await click('song-listening-limiter');
        await send('Page.reload');
        await until(() => evalJs('window.musicPlayAttached && ' + gain + '.valueAsNumber === ' + calibrated),
            'Calibrated gain did not restore');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified chord calibration on the isolated audition signal, fixed gain above unity, cancellation, bypass protection and persistence.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_MASTERING_ONLY === '1') {
        const address = 'http://127.0.0.1:' + server.address().port + '/?mastering-test#song-editor';
        await send('Page.navigate', { url: address });
        await until(() => evalJs('window.musicPlayAttached'), 'Mastering fixture did not initialize');
        await evalJs('document.querySelector("#tab-settings").click(); document.querySelector("#song-listening-limiter").focus();');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        const pref = 'localStorage.getItem(' + storageKey + ' + "_listening_limiter")';
        assert.equal(await evalJs(pref), 'off');
        await click('tab-instruments');
        await evalJs('document.querySelector("#sound-tab-effects").click(); document.querySelector("#song-master-analyze").focus();');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        const state = await evalJs('[document.activeElement.id, document.querySelector("#song-master-analyze").closest("[hidden]")?.id, document.querySelector("#song-master-status").textContent]');
        assert.equal(state[1], null, JSON.stringify(state));
        const result = await until(async () => {
            const status = await evalJs('document.querySelector("#song-master-status").textContent');
            return status && !/Preparing|Analyzing|Checking/.test(status) ? status : null;
        }, 'Analyze & apply did not finish (initial state ' + JSON.stringify(state) + ')');
        assert.match(result, /^Saved/);
        assert.equal(await evalJs('document.activeElement.id'), 'song-master-analyze');
        const saved = await until(async () => {
            const draft = await evalJs('localStorage.getItem(' + storageKey + ')');
            return draft?.includes('song.masterGainDb = ') ? draft : null;
        }, 'The analyzed gain was not persisted in source');
        assert.match(saved, /song.peakCeilingDbtp = -1/);
        assert.equal(await evalJs(pref), 'off');
        await evalJs(`(async () => {
            window.wavBlobs = [];
            const create = URL.createObjectURL;
            URL.createObjectURL = function (blob) {
                if (blob.type === 'audio/wav') window.wavBlobs.push(blob);
                return create.call(this, blob);
            };
            document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
            document.querySelector('.song-file-tools').open = true;
            document.querySelector('#export-btn').click();
        })()`);
        await until(() => evalJs('window.wavBlobs.length === 1'), 'No WAV exported with the listening limiter off');
        await evalJs(`(() => {
            document.querySelector('#tab-settings').click();
            document.querySelector('#song-listening-limiter').click();
            document.querySelector('#song-playback-boost').click();
            document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
            document.querySelector('.song-file-tools').open = true;
            document.querySelector('#export-btn').click();
        })()`);
        await until(() => evalJs('window.wavBlobs.length === 2'), 'No WAV exported with the listening limiter on');
        const equalWaves = await evalJs(`(async () => {
            const [off, on] = await Promise.all(window.wavBlobs.map(async blob => new Uint8Array(await blob.arrayBuffer())));
            return off.length === on.length && off.every((byte, index) => byte === on[index]);
        })()`);
        assert.equal(equalWaves, true, 'Listening protection must stay outside the WAV export');
        const workletAsset = (await readdir(join(root, 'assets'))).find(name => /^listening-limiter-.*\.js$/.test(name));
        assert.ok(workletAsset, 'The listening limiter worklet was not bundled');
        const workletPath = JSON.stringify('/assets/' + workletAsset);
        const monitored = await evalJs(`(async () => {
            async function peak(enabled) {
                const audio = new OfflineAudioContext(2, 4800, 48000);
                await audio.audioWorklet.addModule(${workletPath});
                const limiter = new AudioWorkletNode(audio, 'songwalker-listening-limiter', {
                    outputChannelCount: [2], parameterData: { enabled },
                });
                limiter.connect(audio.destination);
                for (let index = 0; index < 2; index++) {
                    const signal = audio.createConstantSource();
                    signal.offset.value = 0.7;
                    signal.connect(limiter);
                    signal.start();
                }
                const result = await audio.startRendering();
                return result.getChannelData(0)[1200];
            }
            return [await peak(1), await peak(0)];
        })()`);
        assert.ok(monitored[0] < 0.78 && monitored[0] > 0.75);
        assert.ok(monitored[1] > 1.39);
        const stereoReports = await evalJs(`(async () => {
            async function reports(enabled) {
                const audio = new OfflineAudioContext(2, 4800, 48000);
                await audio.audioWorklet.addModule(${workletPath});
                const limiter = new AudioWorkletNode(audio, 'songwalker-listening-limiter', {
                    outputChannelCount: [2], parameterData: { enabled },
                });
                const meterFrames = new Promise(resolve => {
                    const frames = [];
                    limiter.port.onmessage = event => {
                        frames.push(event.data);
                        if (frames.length === 2) resolve(frames);
                    };
                });
                limiter.connect(audio.destination);
                const source = audio.createBufferSource();
                const buffer = audio.createBuffer(2, 4800, 48000);
                buffer.getChannelData(1)[2390] = 1.4;
                source.buffer = buffer;
                source.connect(limiter);
                source.start();
                await audio.startRendering();
                return await meterFrames;
            }
            return [await reports(1), await reports(0)];
        })()`);
        for (const [first, second] of stereoReports) {
            assert.deepEqual([first.sequence, second.sequence], [0, 1]);
            assert.equal(first.input, 0, 'Input and output peaks must use the same lookahead-aligned interval');
            assert.equal(first.output, 0);
            assert.ok(second.input > 1.39, 'A one-sample peak on the right channel must be measured');
        }
        assert.ok(Math.abs(20 * Math.log10(stereoReports[0][1].output) + 2.35) < 0.01);
        assert.ok(stereoReports[0][1].reduction > 4);
        assert.equal(stereoReports[0][1].limited, true);
        assert.ok(stereoReports[1][1].output > 1.39);
        assert.equal(stereoReports[1][1].limited, false);
        const intersample = await evalJs(`(async () => {
            async function render(rate, enabled) {
                const audio = new OfflineAudioContext(2, 4800, rate);
                await audio.audioWorklet.addModule(${workletPath});
                const limiter = new AudioWorkletNode(audio, 'songwalker-listening-limiter', {
                    outputChannelCount: [2], parameterData: { enabled },
                });
                limiter.connect(audio.destination);
                const source = audio.createBufferSource();
                source.buffer = audio.createBuffer(2, 4800, rate);
                const dry = source.buffer.getChannelData(1);
                for (let i = 0; i < dry.length; i++) dry[i] = 1.02 * Math.sin(Math.PI * i / 2 + Math.PI / 4);
                source.connect(limiter);
                source.start();
                const buffer = await audio.startRendering();
                const right = buffer.getChannelData(1);
                // A quarter-rate sine in phase quadrature has amplitude hypot(a, b).
                return {
                    drySample: Math.max(...dry.subarray(600, 1600)),
                    reconstructed: Math.hypot(right[1200], right[1201]),
                };
            }
            const results = [];
            for (const rate of [44100, 48000, 96000]) results.push([await render(rate, 1), await render(rate, 0)]);
            return results;
        })()`);
        for (const [limited, bypassed] of intersample) {
            assert.ok(bypassed.drySample < 10 ** (-2 / 20), 'The fixture must evade a sample-peak limiter');
            assert.ok(bypassed.reconstructed > 1, 'The fixture must contain an inter-sample clip');
            assert.ok(limited.reconstructed <= 10 ** (-2 / 20), 'The reconstructed output exceeded the true-peak ceiling');
        }
        console.log('Chrome verified keyboard mastering, saved gain, combined limiting and stereo transient peak history.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_MIDI_CONNECT_ONLY === '1') {
        await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `window.midiRequests = 0;
                const permission = new EventTarget();
                permission.state = localStorage.getItem('fixture.midi.permission') || 'prompt';
                Object.defineProperty(navigator.permissions, 'query', { value: async options => {
                    if (options.name !== 'midi' || options.sysex !== false) throw Error('Unexpected permission descriptor');
                    window.midiPermissionChecked = true;
                    return permission;
                } });
                const first = { id: 'first', name: 'SINCO SMK25-Master', state: 'connected', type: 'input' };
                const second = { id: 'second', name: 'Second input', state: 'connected', type: 'input' };
                const access = { inputs: new Map([[first.id, first], [second.id, second]]) };
                Object.defineProperty(navigator, 'requestMIDIAccess', { value: async options => {
                    if (options.sysex !== false) throw Error('SysEx was requested');
                    window.midiRequests++;
                    permission.state = 'granted';
                    localStorage.setItem('fixture.midi.permission', 'granted');
                    permission.dispatchEvent(new Event('change'));
                    return access;
                } });
                window.midiHotplug = connected => {
                    second.state = connected ? 'connected' : 'disconnected';
                    access.onstatechange({ port: second });
                };`
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?midi-connection' });
        await until(() => evalJs('window.musicPlayAttached && window.midiPermissionChecked'), 'MIDI permission was not checked');
        const connection = 'document.querySelector("#song-midi-connect")';
        assert.equal(await evalJs(connection + '.textContent'), 'Connect MIDI');
        const quickConnect = 'document.querySelector("#song-midi-quick-connect")';
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await click('tab-instruments');
        assert.equal(await evalJs(quickConnect + '.textContent'), 'Connect MIDI');
        assert.equal(await evalJs(quickConnect + '.classList.contains("primary")'), true);
        assert.ok(await evalJs(`(() => { const rect = ${quickConnect}.getBoundingClientRect();
            return rect.width > 0 && rect.height >= 40 && rect.left >= 0 && rect.right <= innerWidth; })()`));
        assert.equal(await evalJs('document.querySelector("#panel-settings").hidden'), true);
        assert.equal(await evalJs('window.midiRequests'), 0);
        await evalJs(quickConnect + '.focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        await until(() => evalJs(connection + '.textContent === "MIDI connected"'),  'One keypress did not connect MIDI').catch(async error => {
            const diagnostic = await evalJs('JSON.stringify({requests: window.midiRequests, focus: document.activeElement.id, status: document.getElementById("song-midi-connection").textContent})');
            throw Error(error.message + ': ' + diagnostic);
        });
        assert.equal(await evalJs('window.midiRequests'), 1);
        assert.equal(await evalJs(quickConnect + '.textContent'), 'MIDI connected');
        assert.equal(await evalJs(quickConnect + '.classList.contains("primary")'), false);
        assert.equal(await evalJs('document.activeElement.id'), 'song-midi-quick-connect');
        assert.equal(await evalJs('document.querySelector("#panel-settings").hidden'), true);
        await evalJs(quickConnect + '.click()');
        assert.equal(await evalJs('document.activeElement.id'), 'song-midi-input');
        await evalJs(`const input = document.querySelector('#song-midi-input');
            input.value = 'second';
            input.dispatchEvent(new Event('change'));`);
        async function reload() {
            const previous = await evalJs('window.workspaceNavigation');
            await send('Page.reload', {});
            await until(() => evalJs(`window.musicPlayAttached && window.midiPermissionChecked && window.workspaceNavigation !== ${previous}`),
                'The MIDI connection fixture did not reload');
        }
        await reload();
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "second"'), 'The saved input was not restored');
        assert.equal(await evalJs('window.midiRequests'), 1);
        await evalJs('window.midiHotplug(false)');
        assert.equal(await evalJs('document.querySelector("#song-midi-input").value'), '');
        assert.equal(await evalJs(quickConnect + '.textContent'), 'Connect MIDI');
        await evalJs('window.midiHotplug(true)');
        assert.equal(await evalJs('document.querySelector("#song-midi-input").value'), 'second');
        assert.equal(await evalJs(quickConnect + '.textContent'), 'MIDI connected');
        await evalJs("localStorage.removeItem('fixture.midi.permission')");
        await reload();
        assert.equal(await evalJs('window.midiRequests'), 0);
        assert.equal(await evalJs(connection + '.textContent'), 'Connect MIDI');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified keyboard connection, restore without another prompt, preferred-input hotplug, and no request after permission expiry.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_CODE_OUTLINE_ONLY === '1') {
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?isolated-effects-test' });
        await until(() => evalJs('window.musicPlayAttached'), 'Code outline fixture did not initialize');
        const checkCode = () => evalJs(`(() => {
            const pane = document.querySelector('#song-code');
            return pane.getAttribute('aria-label') === 'Code' &&
                pane.querySelector('.workspace-heading') === null &&
                pane.firstElementChild.hidden &&
                pane.getBoundingClientRect().top === pane.querySelector('#editor-container').getBoundingClientRect().top;
        })()`);
        assert.equal(await checkCode(), true, 'The default Code surface should start at the top of its pane');
        const jump = async (query, label) => {
            await findCommand(query);
            const search = '#song-command-query';
            assert.equal(await evalJs(`[...document.querySelectorAll('#song-command-results button')]
                .some(button => button.textContent === ${JSON.stringify(label)})`), true, 'Track should be discoverable in Commands');
            await evalJs('document.querySelector(' + JSON.stringify(search) + ').focus()');
            await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
            await until(() => evalJs(`document.querySelector('#song-code').contains(document.activeElement)
                && !document.querySelector('#song-code').hidden
                && document.querySelector('#panel-commands').hidden`), 'The outline jump must open and focus Code');
        };
        await findCommand('outline');
        assert.deepEqual(await evalJs(`[...document.querySelectorAll('#song-command-results button')]
            .map(button => button.textContent)`), ['Go to setup', 'Go to song start', 'Go to melody()', 'Go to anchor()']);
        await jump('melody()', 'Go to melody()');
        await send('Page.reload', {});
        await until(() => evalJs('window.musicPlayAttached'), 'Code outline fixture did not restore');
        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 781, deviceScaleFactor: 1, mobile: true });
        await until(() => evalJs('document.querySelector("#song-code").hidden'), 'The narrow layout should open the visual editor');
        await jump('anchor()', 'Go to anchor()');
        assert.equal(await checkCode(), true);
        assert.equal(await evalJs('document.querySelector("#song-visual").hidden'), true);
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified a header-free Code surface and keyboard outline navigation in split and narrow layouts.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_WORKSPACE_ONLY === '1') {
        const before = await evalJs('window.workspaceNavigation');
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?workspace-persistence' });
        const ready = previous => until(() => evalJs(`window.musicPlayAttached && window.workspaceNavigation !== ${JSON.stringify(previous)}`),
            'Songwalker did not initialize after navigation');
        await ready(before);
        const reload = async () => {
            const previous = await evalJs('window.workspaceNavigation');
            await send('Page.reload', {});
            await ready(previous);
        };
        const check = async (tab, view) => {
            const state = await evalJs(`(() => {
                const tabs = [...document.querySelectorAll('.site-header .workspace-navigation [role="tablist"] [role="tab"]')];
                return {
                    selected: tabs.filter(item => item.getAttribute('aria-selected') === 'true').map(item => item.id),
                    tabStops: tabs.filter(item => item.tabIndex === 0).map(item => item.id),
                    panels: tabs.filter(item => !document.getElementById(item.getAttribute('aria-controls')).hidden)
                        .map(item => item.getAttribute('aria-controls')),
                    view: document.querySelector('#song-view').value,
                    editorToolsHidden: document.querySelector('.editor-tools').hidden,
                };
            })()`);
            assert.deepEqual(state, {
                selected: ['tab-' + tab], tabStops: ['tab-' + tab], panels: ['panel-' + tab],
                view, editorToolsHidden: tab !== 'editor'
            });
        };
        await check(isSnesology ? 'editor' : 'player', 'piano');
        await click('tab-editor');
        await evalJs(`const view = document.querySelector('#song-view');
            view.value = 'tracker'; view.dispatchEvent(new Event('change'));
            document.querySelector('#tab-editor').focus();`);
        async function key(key, code, windowsVirtualKeyCode) {
            for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode });
        }
        await key('End', 'End', 35);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-help');
        await check('help', 'tracker');
        assert.deepEqual(await evalJs(`[...document.querySelectorAll('#panel-help details > summary')]
            .map(summary => summary.textContent)`), ['Getting started', 'Keyboard shortcuts', 'Tracker shortcuts', 'Resources']);
        await evalJs('document.querySelector("#help-keyboard summary").focus()');
        await key(' ', 'Space', 32);
        assert.equal(await evalJs('document.querySelector("#help-keyboard").open'), true);
        assert.equal(await evalJs('document.activeElement === document.querySelector("#help-keyboard summary")'), true);
        assert.match(await evalJs('document.querySelector("#song-shortcuts").textContent'), /Play or pause from Code/);
        await key(' ', 'Space', 32);
        assert.equal(await evalJs('document.querySelector("#help-keyboard").open'), false);
        await reload();
        await check('help', 'tracker');
        await evalJs('document.querySelector("#tab-help").focus()');
        await key('ArrowLeft', 'ArrowLeft', 37);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-chat');
        assert.equal(await evalJs('document.querySelector("#tab-help").getAttribute("aria-selected")'), 'true');
        assert.equal(await evalJs('document.querySelector("#song-chat-room").childElementCount'), 0);
        await key('ArrowLeft', 'ArrowLeft', 37);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-commands');
        await key('ArrowLeft', 'ArrowLeft', 37);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-settings');
        await reload();
        await check('settings', 'tracker');
        assert.equal(await evalJs('document.activeElement === document.body'), true);
        const settingsCards = () => evalJs(`[...document.querySelectorAll('#panel-settings fieldset')].map(
            group => {
                const rect = group.getBoundingClientRect();
                const legend = group.querySelector('legend');
                return { title: legend.textContent, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
                    labelSize: parseFloat(getComputedStyle(legend).fontSize), border: getComputedStyle(group).borderTopWidth };
            })`);
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        assert.equal(await evalJs(`(() => {
            const tabs = document.querySelector('.site-header .workspace-tabs').getBoundingClientRect();
            const title = document.querySelector('#publication-title').getBoundingClientRect();
            const toolbar = document.querySelector('.toolbar').getBoundingClientRect();
            return tabs.bottom <= toolbar.top && title.top >= innerHeight;
        })()`), true, 'The workspace must precede the article and keep tabs above playback');
        const cards = await settingsCards();
        assert.deepEqual(cards.map(card => card.title), ['Community', 'Audio output', 'Editor', 'Playback', 'MIDI', 'Visualizer size', 'Piano keyboard']);
        assert.ok(cards.every(card => card.labelSize <= 14 && card.border === '1px'));
        assert.ok(cards[0].right < cards[1].left && cards[0].top === cards[1].top, 'Desktop fieldsets should form columns');
        const unlabeled = await evalJs(`[...document.querySelectorAll('#panel-settings :is(input, select)')]
            .filter(field => !field.labels.length).map(field => field.id)`);
        assert.deepEqual(unlabeled, []);
        await evalJs(`document.querySelector('#tab-settings').focus()`);
        await key('Home', 'Home', 36);
        await check('player', 'tracker');
        await key('ArrowRight', 'ArrowRight', 39);
        await check('editor', 'tracker');
        assert.equal(await evalJs(`document.querySelector('#tracker-grid').closest('[hidden]') === null`), true);
        await key('ArrowRight', 'ArrowRight', 39);
        await reload();
        await check('instruments', 'tracker');
        assert.equal(await evalJs('document.querySelector("#tab-instruments").nextElementSibling.id'), 'tab-quality');
        assert.equal(await evalJs('document.querySelector("#song-preview-instrument").closest("[role=tabpanel]").id'), 'panel-instruments');
        assert.deepEqual(await evalJs('[...document.querySelector("#song-view").options].map(option => option.value)'),
            ['piano', 'arrange', 'tracker', 'events']);
        await click('tab-editor');
        await check('editor', 'tracker');
        await chooseCommand('Show Instruments');
        await check('instruments', 'tracker');
        assert.equal(await evalJs('document.activeElement.id'), 'tab-instruments');
        await click('tab-editor');
        await evalJs(`localStorage.setItem(${storageKey} + '_workspace_view', 'instruments');`);
        await reload();
        await check('instruments', 'piano');
        await click('tab-editor');
        await evalJs(`localStorage.setItem(${storageKey} + '_workspace_view', 'visualizer');`);
        await reload();
        await check('editor', 'piano');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        await until(() => evalJs(`(() => {
            const header = document.querySelector('.site-header').getBoundingClientRect();
            const menu = document.querySelector('#workspace-menu-toggle').getBoundingClientRect();
            return menu.height >= 44 && header.height <= 48 && menu.right <= innerWidth &&
                document.querySelector('#tab-editor').getClientRects().length === 0;
        })()`), 'Studio navigation collapses to one menu in the phone header');
        await evalJs('document.querySelector("#tab-help").click(); document.querySelector("#help-tracker summary").click()');
        assert.match(await evalJs('document.querySelector("#tracker-shortcuts").textContent'), /ModPlug \/ OpenMPT shortcuts/);
        assert.equal(await evalJs(`document.querySelector('#panel-help').scrollWidth <=
            document.querySelector('#panel-help').clientWidth + 1`), true, 'Expanded help should fit a phone width');
        await evalJs(`document.querySelector('#tab-settings').click();
            const output = document.querySelector('#song-audio-output');
            output.add(new Option('A long system audio device name '.repeat(8), 'long-device'));
            output.value = 'long-device';`);
        const mobileCards = await settingsCards();
        assert.ok(mobileCards.every((card, index) => card.left === mobileCards[0].left &&
            card.right <= 360 && (index === 0 || card.top >= mobileCards[index - 1].bottom)),
            'Settings must stack within a narrow screen');
        const automation = '#panel-settings .settings-automation';
        await evalJs(`document.querySelector('${automation} summary').focus()`);
        await key(' ', 'Space', 32);
        assert.equal(await evalJs(`document.querySelector('${automation}').open`), true);
        assert.equal(await evalJs(`document.querySelector('#panel-settings').scrollWidth <=
            document.querySelector('#panel-settings').clientWidth + 1`), true, 'Opening MIDI Automation must preserve one-axis scroll');
        await evalJs(`localStorage.setItem(${storageKey} + '_workspace_tab', 'removed-tab');
            localStorage.setItem(${storageKey} + '_workspace_view', 'removed-view');`);
        await reload();
        await check(isSnesology ? 'editor' : 'player', 'piano');
        assert.deepEqual(pageErrors, []);
        const tvNavigation = await evalJs('window.workspaceNavigation');
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?tv' });
        await ready(tvNavigation);
        await evalJs('document.querySelector("#tab-editor").click(); document.querySelector("#play-btn").focus()');
        await key('ArrowUp', 'ArrowUp', 38);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-editor', 'The remote should reach the relocated tabs from playback');
        await key('ArrowRight', 'ArrowRight', 39);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-instruments');
        await key('ArrowDown', 'ArrowDown', 40);
        assert.equal(await evalJs('document.activeElement.id'), 'play-btn');
        await key('ArrowUp', 'ArrowUp', 38);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-instruments', 'The remote should return to the selected workspace tab');
        await key('End', 'End', 35);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-help');
        await key('ArrowDown', 'ArrowDown', 40);
        assert.equal(await evalJs('document.activeElement.id'), 'play-btn', 'The remote should return from the top bar to playback');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified top-bar tabs, inline Help and its keyboard disclosures, saved selection, and responsive Settings.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_VISUALIZER_ONLY === '1') {
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            localStorage.setItem(${storageKey}, 'song.beatsPerMinute = 60; A4@20 24;');
            window.spectrumReads = 0;
            window.peakColumn = 0;
            const fft = AnalyserNode.prototype.getFloatFrequencyData;
            AnalyserNode.prototype.getFloatFrequencyData = function (bins) {
                window.spectrumReads++;
                return fft.call(this, bins);
            };
            const history = canvas => Boolean(canvas.closest('#song-peak-history'));
            const clear = CanvasRenderingContext2D.prototype.clearRect;
            CanvasRenderingContext2D.prototype.clearRect = function (...args) {
                if (history(this.canvas)) {
                    window.historyLeft = Infinity;
                    window.historyGuides = [];
                }
                return clear.apply(this, args);
            };
            const fill = CanvasRenderingContext2D.prototype.fillRect;
            CanvasRenderingContext2D.prototype.fillRect = function (x, y, width, height) {
                if (history(this.canvas) && height > 0) {
                    window.peakColumn = width;
                    window.historyLeft = Math.min(window.historyLeft, x);
                }
                return fill.call(this, x, y, width, height);
            };
            const stroke = CanvasRenderingContext2D.prototype.stroke;
            CanvasRenderingContext2D.prototype.stroke = function (...args) {
                if (history(this.canvas)) {
                    window.historyGuides.push(this.getLineDash());
                    const shift = window.heldHistoryLeft - window.historyLeft;
                    if (window.firstHistoryShift === undefined && shift > 0) window.firstHistoryShift = shift;
                }
                return stroke.apply(this, args);
            };`
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?visualizer' });
        await until(() => evalJs('window.musicPlayAttached'), 'The monitor did not initialize');
        const measure = () => evalJs(`(() => {
            const history = document.querySelector('#song-peak-history canvas');
            const spectrum = document.querySelector('#song-spectrum canvas');
            return {
                history: history.clientWidth, pixels: history.width, spectrum: spectrum.clientWidth,
                seconds: parseFloat(document.querySelector('#song-peak-window').textContent.slice(5)),
            };
        })()`);
        assert.equal(await evalJs(`(() => {
            const meter = document.querySelector('#song-visualizer-dock');
            const piano = document.querySelector('#song-piano-panel');
            return meter.open && piano.open && meter.getBoundingClientRect().bottom <= piano.getBoundingClientRect().top &&
                document.querySelector('.workspace-header canvas') === null;
        })()`), true, 'Both docks should open under the editor by default');
        for (const id of ['status', 'song-midi-target', 'song-record-status', 'song-meter-levels']) {
            assert.equal(await evalJs(`Boolean(document.getElementById('${id}').closest('.editor-statusbar'))`), true);
        }
        assert.equal(await evalJs('document.querySelector("#song-midi-edit").getAttribute("aria-describedby")'), 'song-midi-target');
        const headerActionsFit = () => evalJs(`(() => {
            const dock = document.querySelector('#song-visualizer-dock').getBoundingClientRect();
            const title = document.querySelector('#song-visualizer-dock-toggle').getBoundingClientRect();
            const handle = document.querySelector('#song-meter-height-divider').getBoundingClientRect();
            const actions = document.querySelector('.monitor-header-actions').getBoundingClientRect();
            return actions.top === title.top && actions.left >= handle.right && actions.right <= dock.right;
        })()`);
        assert.equal(await headerActionsFit(), true, 'Icon controls must share the wide Visualizer header');
        assert.equal(await evalJs('document.querySelector("#song-meter-pause")'), null);
        for (const id of ['song-meter-idle-scroll', 'song-meter-reset']) {
            assert.equal(await evalJs(`(() => {
                const button = document.getElementById('${id}');
                return button.textContent.trim() === '' && Boolean(button.getAttribute('aria-label')) &&
                    Boolean(button.querySelector('svg[aria-hidden="true"] use'));
            })()`), true, 'Icon controls need accessible names and decorative glyphs');
        }
        assert.equal(await evalJs('window.spectrumReads'), 0, 'Idle spectrum should not sample audio');
        await click('play-btn');
        await until(() => evalJs(`window.spectrumReads > 2 && window.peakColumn === 2
            && document.querySelector('#song-meter-levels').textContent.includes('Ceiling -2 dBTP')`),
            'The dock did not draw both plots from playback');
        assert.deepEqual(await evalJs('window.historyGuides'), [[3, 3]], 'Peak history should draw a single dashed ceiling guide');
        assert.match(await evalJs('document.querySelector("#song-peak-window").textContent'), /−2 dBTP ceiling/);
        await click('stop-btn');
        await sleep(300);
        const stoppedAt = await evalJs('window.historyLeft');
        assert.ok(Number.isFinite(stoppedAt));
        await sleep(950);
        assert.equal(await evalJs('window.historyLeft'), stoppedAt, 'History must hold after sound has stopped');
        await evalJs('window.heldHistoryLeft = window.historyLeft');
        await click('play-btn');
        const shift = await until(() => evalJs('window.firstHistoryShift ?? null'), 'History did not resume when playback restarted');
        assert.equal(shift, 2, 'The first new history column must advance by one 50 ms window after a stop');

        const captionsFit = () => evalJs(`[...document.querySelectorAll('.monitor-charts figure:not([hidden])')].every(figure => {
            const canvas = figure.querySelector('canvas');
            const rect = canvas.getBoundingClientRect();
            const caption = figure.querySelector('figcaption').getBoundingClientRect();
            return rect.height === figure.getBoundingClientRect().height &&
                caption.left > rect.left && caption.right < rect.right &&
                caption.top >= rect.top && caption.bottom <= rect.bottom &&
                document.elementFromPoint(caption.left + 2, caption.top + 2) === canvas;
        })`);
        assert.equal(await captionsFit(), true, 'Captions should overlay the plots without creating a separate row');
        const full = await measure();
        assert.ok(full.history > full.spectrum && full.spectrum >= 220);
        assert.equal(await evalJs(`(() => {
            const history = document.querySelector('#song-peak-history').getBoundingClientRect();
            const spectrum = document.querySelector('#song-spectrum').getBoundingClientRect();
            return history.right <= spectrum.left && history.top === spectrum.top &&
                document.querySelector('#song-meter-tabs').hidden;
        })()`), true);
        assert.equal(await evalJs(`(() => {
            const icon = document.querySelector('#song-meter-display').getBoundingClientRect();
            return document.elementFromPoint(icon.left + icon.width / 2, icon.top + icon.height / 2)?.id;
        })()`), 'song-meter-view', 'The icon must open the native display picker');
        await evalJs('document.querySelector("#song-meter-view").focus()');
        assert.equal(await evalJs('getComputedStyle(document.querySelector("#song-meter-display")).outlineWidth'), '2px');
        await send('Emulation.setDeviceMetricsOverride', { width: 580, height: 780, deviceScaleFactor: 2, mobile: true });
        const narrow = await until(async () => {
            const values = await measure();
            return values.history < full.history && values.pixels === values.history * 2 && values.spectrum === 0 ? values : null;
        }, 'The compact layout did not use one high-density canvas');
        assert.ok(narrow.seconds < full.seconds && narrow.history >= 540);
        for (const values of [narrow, full]) {
            assert.ok(Math.abs(values.seconds - Math.floor(values.history / 2) * .05) <= .051, JSON.stringify(values));
        }
        assert.equal(await evalJs('window.peakColumn'), 2, 'Resizing must keep the same horizontal time scale');
        assert.equal(await evalJs('document.activeElement.id'), 'song-meter-tab-history');
        assert.equal(await evalJs('document.querySelector("#song-meter-display").hidden'), true);
        assert.equal(await headerActionsFit(), true, 'Icon controls must fit the narrow Visualizer header');
        const checkSlide = async id => {
            assert.equal(await evalJs(`document.querySelector('#song-meter-tabs [aria-selected="true"]').id`), 'song-meter-tab-' + id);
            assert.equal(await evalJs(`document.querySelector('#song-meter-tabs [aria-selected="true"]').tabIndex`), 0);
            assert.equal(await evalJs(`document.querySelectorAll('.monitor-charts [role="tabpanel"]:not([hidden])').length`), 1);
        };
        await checkSlide('history');
        assert.equal(await captionsFit(), true, 'The caption must fit inside the single chart on a narrow screen');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        }
        await checkSlide('spectrum');
        assert.equal(await evalJs('document.activeElement.id'), 'song-meter-tab-spectrum');
        await click('song-meter-tab-history');
        await checkSlide('history');
        await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        const touch = async (id, dx, dy) => {
            const point = await evalJs(`(() => {
                const canvas = document.querySelector('#${id} canvas');
                canvas.scrollIntoView({ block: 'nearest' });
                const rect = canvas.getBoundingClientRect();
                return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
            })()`);
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
            await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + dx / 2, y: point.y + dy / 2 }] });
            await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + dx, y: point.y + dy }] });
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        };
        await touch('song-peak-history', -10, -82);
        await checkSlide('history');
        await touch('song-peak-history', -105, 0);
        await checkSlide('spectrum');
        assert.equal(await evalJs('document.querySelector(".monitor-swipe-status").textContent'), 'Spectrum, 2 of 2');
        await touch('song-spectrum', 105, 0);
        await checkSlide('history');
        await send('Emulation.setTouchEmulationEnabled', { enabled: false });
        const dragOrigin = await evalJs(`(() => {
            const rect = document.querySelector('#song-peak-history canvas').getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()`);
        const dragEnd = { x: dragOrigin.x - 100, y: dragOrigin.y };
        await mouse('mousePressed', dragOrigin);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...dragEnd, button: 'left', buttons: 1 });
        await mouse('mouseReleased', dragEnd);
        await checkSlide('spectrum');
        await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
        await until(() => evalJs(`document.querySelector('#song-meter-tabs').hidden &&
            !document.querySelector('#song-peak-history').hidden && !document.querySelector('#song-spectrum').hidden`),
            'Returning to wide mode did not restore both charts');
        await evalJs('document.querySelector("#song-visualizer-dock-toggle").focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        assert.equal(await evalJs('document.activeElement.id'), 'song-visualizer-dock-toggle');
        assert.equal(await evalJs('document.querySelector("#song-visualizer-dock").open'), false);
        assert.equal(await evalJs('document.querySelector("#song-piano-panel").open'), true);
        const reads = await evalJs('window.spectrumReads');
        await sleep(160);
        assert.match(await evalJs('document.querySelector("#song-meter-levels").textContent'), /Output peak/);
        assert.equal(await evalJs('window.spectrumReads'), reads, 'Closed spectrum should stop sampling audio');
        await click('song-piano-dock-toggle');
        await send('Page.reload', {});
        await until(() => evalJs('window.musicPlayAttached'), 'The monitor did not restore');
        assert.deepEqual(await evalJs(`['song-visualizer-dock','song-piano-panel']
            .map(id => document.getElementById(id).open)`), [false, false]);
        await click('song-visualizer-dock-toggle');
        await evalJs(`const display = document.querySelector('#song-meter-view');
            display.value = 'history'; display.dispatchEvent(new Event('change'));`);
        assert.equal(await evalJs('document.querySelector("#song-spectrum").hidden'), true);
        await click('play-btn');
        await until(() => evalJs('document.querySelector("#song-meter-levels").textContent.includes("Output peak")'),
            'History-only mode did not measure playback');
        const scroll = 'document.querySelector("#song-meter-idle-scroll")';
        assert.equal(await evalJs(scroll + '.getAttribute("aria-pressed")'), 'false');
        await evalJs(scroll + '.focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        assert.equal(await evalJs(scroll + '.getAttribute("aria-pressed")'), 'true');
        await click('play-btn');
        await until(() => evalJs(`document.querySelector('#song-play-label').textContent === 'Resume'
            && document.querySelector('#song-meter-levels').textContent.includes('Output peak −∞')`),
            'Pausing playback should produce silent columns in scroll mode');
        const idleAt = await evalJs('window.historyLeft');
        assert.ok(Number.isFinite(idleAt));
        await until(() => evalJs('window.historyLeft < ' + (idleAt - 4)), 'Silent history did not continue moving');
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        await until(() => evalJs(scroll + '.disabled && ' + scroll + '.getAttribute("aria-pressed") === "false"'),
            'Reduced motion should hold during silence');
        const frozenAt = await evalJs('window.historyLeft');
        await sleep(225);
        assert.equal(await evalJs('window.historyLeft'), frozenAt);
        await click('play-btn');
        await until(() => evalJs('window.historyLeft < ' + frozenAt), 'Reduced motion must not suppress active playback measurements');
        await click('stop-btn');
        await sleep(300);
        await click('song-meter-reset');
        assert.doesNotMatch(await evalJs('document.querySelector("#song-meter-levels").textContent'), /Output peak/);
        await click('song-piano-dock-toggle');
        await evalJs('document.querySelector(\'[data-piano-pitch="60"]\').click()');
        await until(() => evalJs(`document.querySelector('#song-meter-levels').textContent.includes('Output peak')
            && !document.querySelector('#song-meter-levels').textContent.includes('Output peak −∞')`),
            'Live key audition should drive the history even with reduced motion enabled');
        await send('Emulation.setEmulatedMedia', { features: [] });
        await send('Page.reload', {});
        await until(() => evalJs('window.musicPlayAttached && ' + scroll + '.getAttribute("aria-pressed") === "true"'),
            'The silence-scrolling choice did not persist');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 580, deviceScaleFactor: 1, mobile: true });
        await until(() => evalJs("Boolean(document.querySelector('.workspace-scroll > .toolbar'))"), 'Short screen lost scrolling transport');
        assert.equal(await evalJs(`document.querySelector('.monitor-dock').scrollWidth <=
            document.querySelector('.monitor-dock').clientWidth + 1`), true);
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified both idle modes, live playback and audition with reduced motion, saved settings, and responsive visualizers.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_SPC_METERS_ONLY === '1') {
        const decoder = (await readdir(join(root, 'assets'))).find(name => /^songwalker_chip-.*\.wasm$/.test(name));
        assert.ok(decoder, 'The browser chip decoder is missing');
        const spc = Buffer.alloc(0x10200);
        spc.write('SNES-SPC700 Sound File Data v0.30\x1a\x1a');
        spc.writeUInt16LE(0x0200, 0x25);
        Buffer.from([0x2f, 0xfe]).copy(spc, 0x300);
        Buffer.from([0x00, 0x04, 0x00, 0x04]).copy(spc, 0x400);
        Buffer.from([0xc3, 0x03, 0x56, 0x76, 0x53, 0x0d, 0xba, 0x9a, 0xbd]).copy(spc, 0x500);
        const dsp = spc.subarray(0x10100);
        for (const address of [0, 17, 12, 28]) dsp[address] = 96;
        for (const address of [3, 19]) dsp[address] = 2;
        for (const address of [7, 23]) dsp[address] = 0x7f;
        dsp[0x4c] = dsp[0x5d] = 3;
        dsp[0x6c] = 0x20;
        const fixture = 'https://visualizer.test/fixture.spc';
        const song = `const patch = Chip({file: "${fixture}"}); play(); track play() { track.instrument = patch; C4@8 12 }`;
        await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `localStorage.setItem(${storageKey}, ${JSON.stringify(song)});
                const originalFetch = window.fetch;
                window.fetch = (url, ...args) => String(url) === ${JSON.stringify(fixture)}
                    ? Promise.resolve(new Response(Uint8Array.from(atob(${JSON.stringify(spc.toString('base64'))}), char => char.charCodeAt(0))))
                    : originalFetch(url, ...args);`
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?visualizer' });
        await until(() => evalJs('window.musicPlayAttached'), 'Visualizer DAW did not start');
        await click('play-btn');
        await until(() => evalJs(`/Output peak -?\\d+\\.\\d+ dBTP/.test(document.querySelector('#song-meter-levels').textContent)`),
            'The dock did not measure mixed SPC output');
        assert.equal(await evalJs('Boolean(document.querySelector("#panel-visualizer"))'), false);
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(chipRequests, ['/assets/' + decoder]);
        await evalJs(`document.querySelector('#stop-btn').click();
            const music = document.querySelector('ct-music');
            music.playTracks([{ id: 'fixture-spc-subsong', title: 'SPC fixture', url: ${JSON.stringify(fixture)} }]);`);
        await until(() => evalJs(`ClevertreeMediaController.getState().seekable &&
            ClevertreeMediaController.getState().url === ${JSON.stringify(fixture)}`), 'The Player did not open its own chip timeline');
        await click('song-player-edit');
        await until(() => evalJs('document.querySelector("#songwalker-media-code").value.includes(\'"kind": "chip"\')'),
            'Studio did not generate a chip media wrapper');
        await evalJs(`ClevertreeMediaController.pause();
            const code = document.querySelector('#songwalker-media-code');
            const project = JSON.parse(code.value.slice('song.media = '.length, -1));
            project.ranges[0][0] = 1200;
            code.value = 'song.media = ' + JSON.stringify(project) + ';';
            code.dispatchEvent(new Event('input'));
            document.querySelector('#songwalker-media-studio [data-studio="save"]').click();`);
        await until(() => evalJs('localStorage.getItem("songwalker.local-media.v1:fixture-spc-subsong")?.includes("1200")'),
            'Studio did not save the chip trim');
        await evalJs('ClevertreeMediaController.resume()');
        await until(() => evalJs('ClevertreeMediaController.getPositionMs() >= 1200'), 'Playback did not honor the chip trim');
        assert.deepEqual(chipRequests, ['/assets/' + decoder, '/shared-music/wasm/ct_vgm.wasm']);
        console.log('Chrome verified SPC playback, separate on-demand decoders, and a saved trim on the active chip track.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_INSTRUMENTS_ONLY === '1') {
        await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `const previewPort = { id: 'preview-fixture', name: 'MIDI preview test', state: 'connected', type: 'input' };
                Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map([[previewPort.id, previewPort]]) }) });
                window.previewMidi = bytes => previewPort.onmidimessage({ data: Uint8Array.from(bytes), timeStamp: performance.now() });`
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?example=first-groove' });
        await until(() => evalJs(`window.musicPlayAttached && document.querySelector('#save-btn').textContent === 'Download .swa'`),
            'The packaged First Groove song did not open');
        await chooseCommand('Connect MIDI device');
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "preview-fixture"'),
            'The test MIDI device did not connect');
        await click('tab-instruments');
        const pointFor = name => evalJs(`(() => {
            const row = [...document.querySelectorAll('.instrument-rack-name')].find(item => item.textContent === ${JSON.stringify(name)});
            row?.scrollIntoView({block:'nearest'});
            const rect = row?.getBoundingClientRect();
            return rect?.width ? { x: rect.left + rect.width / 2, y: (rect.top + rect.bottom) / 2 } : null;
        })()`);
        const value = () => evalJs('document.querySelector("#song-preview-instrument").value');
        const audition = async name => {
            const previous = await evalJs('window.audioChunks.length');
            await evalJs('window.previewMidi([0x90, 60, 89])');
            await until(() => evalJs('window.audioChunks.length > ' + previous), name + ' did not render MIDI audio');
            await evalJs('window.previewMidi([0x80, 60, 0])');
        };
        const bass = await until(() => pointFor('roundedBass'), 'roundedBass was not a visible row');
        assert.ok(await pointFor('glassLead'), 'glassLead was not visible beside roundedBass');
        await mouse('mousePressed', bass);
        await mouse('mouseReleased', bass);
        assert.equal(await value(), 'project:roundedBass');
        await audition('roundedBass');
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
        assert.equal(await value(), 'project:glassLead', 'The keyboard did not select the next named instrument');
        await audition('glassLead');
        await click('tab-editor');
        await until(() => evalJs(`Boolean(document.querySelector('[aria-label="Edit roundedBass oscillator"]'))`),
            'The code oscillator inspector is unavailable');
        await evalJs(`document.querySelector('[aria-label="Edit roundedBass oscillator"]').click()`);
        await until(() => evalJs('document.activeElement.id === "configuration-title" && !document.querySelector("#song-code").hidden'),
            'The oscillator configuration did not open beside Code');
        await click('tab-instruments');
        assert.equal(await evalJs('Boolean(document.querySelector("#song-visual .configuration-form"))'), false);
        assert.equal(await value(), 'project:glassLead');
        const bassAfterReturn = await until(() => pointFor('roundedBass'), 'The preview instrument list was unavailable after tab navigation');
        await mouse('mousePressed', bassAfterReturn);
        await mouse('mouseReleased', bassAfterReturn);
        assert.equal(await value(), 'project:roundedBass');
        const inspector = '#song-selected-instrument';
        const gain = inspector + ' [data-instrument-field="mixer"]';
        const selectedGain = () => evalJs(`document.querySelector(${JSON.stringify(gain)})?.value`);
        const initialGain = await until(selectedGain, 'The bundled oscillator hook did not expose Gain');
        const changeGain = amount => evalJs(`(() => {
            const input = document.querySelector(${JSON.stringify(gain)});
            input.value = ${JSON.stringify(amount)};
            input.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
        const inspectorAction = name => evalJs(`[...document.querySelectorAll('${inspector} button')]
            .find(item => item.textContent === ${JSON.stringify(name)}).click()`);
        const archiveStatus = () => evalJs('document.querySelector("#song-draft-status").textContent');
        const sourceBefore = await archiveStatus();
        await changeGain('0.42');
        await audition('roundedBass with a draft Gain');
        assert.equal(await archiveStatus(), sourceBefore);
        await inspectorAction('Cancel');
        assert.equal(await selectedGain(), initialGain);
        await changeGain('0.42');
        await inspectorAction('Apply');
        await until(async () => await archiveStatus() === 'Unsaved edits' && await selectedGain() === '0.42',
            'Applying the selected instrument draft did not update the archive source');
        await click('tab-editor');
        await evalJs(`document.querySelector('#song-undo').click()`);
        await click('tab-instruments');
        await until(async () => await selectedGain() === initialGain, 'One Undo did not restore the original Gain').catch(async error => {
            throw Error(error.message + ' ' + JSON.stringify({
                instrument: await value(), expected: initialGain, gain: await selectedGain(), archive: await archiveStatus(),
            }));
        });
        assert.equal(await evalJs('document.querySelector("#song-draft-status").textContent'), '');
        await changeGain('0.42');
        await inspectorAction('Apply');
        await until(async () => await selectedGain() === '0.42', 'The restored Gain could not be edited');
        await click('sound-tab-samples');
        const documentNode = (await send('DOM.getDocument')).root.nodeId;
        const sampleInput = await send('DOM.querySelector', { nodeId: documentNode, selector: '#song-sample-file' });
        await send('DOM.setFileInputFiles', { nodeId: sampleInput.nodeId, files: [join(root, 'songwalker-drums', 'kick.wav')] });
        await until(() => evalJs('!document.querySelector("#song-sample-staged").hidden'), 'The sample fixture did not open a mapping draft');
        await click('song-sample-confirm');
        await until(() => evalJs('document.querySelector("#song-sample-instruments").value === "ProjectSamples/kick"'),
            'The sample fixture was not stored in the project');
        await click('tab-editor');
        await evalJs(`document.querySelector('#song-file-drawer').open = true; window.showSaveFilePicker = async () => ({ createWritable: async () => ({
            async write(bytes) { window.rackArchive = new Uint8Array(bytes); },
            async close() {}
        }) });`);
        await click('save-btn');
        await until(() => evalJs('window.rackArchive?.length > 1000'), 'The edited rack archive was not exported');
        await click('new-btn');
        await until(() => evalJs('document.querySelector("#save-btn").textContent === "Export .sw"'),
            'The instrument test could not leave the archived project');
        await click('tab-editor');
        await evalJs(`document.querySelector('#song-file-drawer').open = true; window.showOpenFilePicker = async () => [{ getFile: async () =>
            new File([window.rackArchive], 'Edited First Groove.swa') }];`);
        await click('open-btn');
        await until(() => evalJs('document.querySelector("#song-player-title").textContent === "Edited First Groove"'),
            'The edited rack archive could not be reopened');
        await click('tab-instruments');
        await until(() => evalJs(`Boolean([...document.querySelectorAll('.instrument-rack-name')]
            .find(button => button.textContent === 'roundedBass'))`), 'The reopened rack was not populated');
        await evalJs(`[...document.querySelectorAll('.instrument-rack-name')]
            .find(button => button.textContent === 'roundedBass').click()`);
        await until(async () => await selectedGain() === '0.42', 'The reopened archive lost the instrument edit');
        const selectInstrument = name => evalJs(`(() => {
            const picker = document.querySelector('#song-preview-instrument');
            const option = [...picker.options].find(item => item.textContent === ${JSON.stringify(name)});
            if (!option) return false;
            picker.value = option.value;
            picker.dispatchEvent(new Event('change'));
            return true;
        })()`);
        const fieldAvailable = name => evalJs(`Boolean(document.querySelector('${inspector} [data-instrument-field="${name}"]'))`);
        await click('tab-editor');
        await evalJs(`const view = document.querySelector('#song-view');
            view.value = 'arrange'; view.dispatchEvent(new Event('change'));
            const disclosure = document.querySelector('.arrange-disclosure');
            if (disclosure?.getAttribute('aria-expanded') === 'false') disclosure.click();`);
        await until(() => evalJs(`Boolean([...document.querySelectorAll('.arrange-clip')].find(clip => clip.textContent === 'melody'))`),
            'The reopened demo did not show its melody track');
        await evalJs(`[...document.querySelectorAll('.arrange-clip')].find(clip => clip.textContent === 'melody').click();
            document.querySelector('#song-clip-instrument').click();`);
        await click('sound-tab-samples');
        assert.ok(await evalJs(`document.querySelector('#song-sample-instruments option[value="ProjectSamples/kick"]') !== null`),
            'The reopened archive lost the imported sampler');
        await evalJs(`const samples = document.querySelector('#song-sample-instruments');
            samples.value = 'ProjectSamples/kick'; samples.dispatchEvent(new Event('change'));`);
        await until(() => evalJs('!document.querySelector("#song-sample-assign").disabled'), 'The embedded sampler could not be assigned');
        await click('song-sample-assign');
        await click('sound-tab-instruments');
        await until(() => selectInstrument('glassLead'), 'The named sampler binding did not appear in the rack');
        await until(() => fieldAvailable('root'), 'The sampler hook did not render the embedded sample mapping');
        await until(() => selectInstrument('kit'), 'First Groove has no named kit');
        await until(() => fieldAvailable('alias'), 'The kit hook did not render hit aliases');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        assert.equal(await evalJs(`(() => {
            const panel = document.querySelector('${inspector}');
            return panel.clientWidth > 0 && panel.scrollWidth <= panel.clientWidth + 1;
        })()`), true, 'The kit editor overflowed the narrow Instruments pane');
        await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 860, deviceScaleFactor: 1, mobile: false });
        async function openInstrumentPage(query, name, archive = true) {
            await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?' + query });
            await until(() => evalJs(`window.musicPlayAttached && document.querySelector('#save-btn').textContent === ${JSON.stringify(archive ? 'Download .swa' : 'Export .sw')}`),
                query + ' did not load');
            await click('tab-instruments');
            try {
                await until(() => selectInstrument(name), name + ' was not available in ' + query);
            } catch (error) {
                const state = await evalJs(`({
                    options: [...document.querySelector('#song-preview-instrument').options].map(option => option.text),
                    status: document.querySelector('#song-edit-status').textContent,
                    saved: localStorage.getItem(${storageKey})?.slice(0, 200)
                })`);
                throw Error(error.message + ' ' + JSON.stringify(state));
            }
        }
        await openInstrumentPage('example=voice-greeting', 'speaker');
        await until(() => fieldAvailable('formant_scale'), 'The Voice hook did not render formant scaling');
        await openInstrumentPage('example=sleep-choir', 'choir');
        await until(() => evalJs(`document.querySelector('${inspector}').textContent.includes('pinned preset')`),
            'The pinned sampler did not explain how to make an editable copy');
        await openInstrumentPage('chip-editor', 'chipLead', false);
        await until(() => fieldAvailable('track'), 'The Chip hook did not render subsong controls');
        assert.deepEqual(pageErrors, []);

        await send('Network.enable');
        await send('Network.setCacheDisabled', { cacheDisabled: true });
        await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Network.setBlockedURLs', { urls: ['*/_songwalker-relay/relay_runtime_bg.wasm'] });
        await openInstrumentPage('example=first-groove', 'roundedBass');
        await until(() => evalJs(`document.querySelector('${inspector} [role="alert"]')?.textContent
            .includes('Visual settings could not load')`), 'The missing runtime did not announce the error');
        await inspectorAction('Open source editor');
        await until(() => evalJs('document.activeElement.id === "configuration-title"'),
            'The missing runtime made the Code configuration inaccessible');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified rack and Code forms, MIDI audition, Cancel, Apply, Undo, archive export and reopen, and an accessible fallback when runtime WASM is blocked.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_ARRANGE_ONLY === '1') {
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?arrange-controls' });
        await until(() => evalJs('window.musicPlayAttached'), 'Arrange fixture did not initialize');
        const key = async (key, code, value, modifiers = 0) => {
            await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: value, modifiers });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: value, modifiers });
        };
        const command = async name => {
            await key('K', 'KeyK', 75, 9);
            assert.equal(await evalJs('document.activeElement.id'), 'song-command-query');
            await evalJs(`(() => { const input = document.querySelector('#song-command-query');
                input.value = ${JSON.stringify(name)}; input.dispatchEvent(new Event('input')); })()`);
            await key('Enter', 'Enter', 13);
            assert.equal(await evalJs('document.querySelector("#panel-commands").hidden'), true);
        };
        const setBeat = async beat => {
            await command('Go to beat');
            assert.equal(await evalJs('document.activeElement.id'), 'arrange-position');
            await evalJs('document.querySelector("#arrange-position").value = ' + beat);
            await key('Enter', 'Enter', 13);
            await key('Tab', 'Tab', 9);
        };
        const saved = () => evalJs(`localStorage.getItem(${storageKey})`);
        await command('Show Arrange');
        await until(() => evalJs('!document.querySelector("#song-arrange").hidden'), 'Arrange did not open');
        await setBeat(3);
        const playChoices = 'document.querySelector("#song-play-options")';
        const playTrigger = playChoices + '.querySelector("summary")';
        await evalJs(playTrigger + '.focus()');
        await key(' ', 'Space', 32);
        assert.equal(await evalJs(playChoices + '.open'), true);
        assert.equal(await evalJs('document.querySelector(".play-split > #play-btn")?.id'), 'play-btn');
        assert.equal(await evalJs('document.querySelector("#song-visualizer-open")'), null);
        await key('Tab', 'Tab', 9);
        assert.equal(await evalJs('document.activeElement.id'), 'song-play-start');
        await key('Escape', 'Escape', 27);
        assert.equal(await evalJs(playChoices + '.open'), false);
        assert.equal(await evalJs(playTrigger + ' === document.activeElement'), true);
        await key(' ', 'Space', 32);
        await key('Tab', 'Tab', 9);
        await key('Tab', 'Tab', 9);
        assert.equal(await evalJs('document.activeElement.id'), 'song-play-from');
        await key(' ', 'Space', 32);
        await until(() => evalJs('document.querySelector("#song-play-label").textContent === "Pause" && ' +
            'document.querySelector("#song-seek").valueAsNumber >= 2'), 'Play from here did not start at the Arrange cursor');
        assert.equal(await evalJs(playChoices + '.open'), false);
        await key(' ', 'Space', 32);
        await key('Tab', 'Tab', 9);
        assert.equal(await evalJs('document.activeElement.id'), 'song-play-start');
        await key(' ', 'Space', 32);
        await until(() => evalJs('document.querySelector("#song-seek").valueAsNumber < 1'), 'Play from beginning did not reset playback');
        await command('Stop');
        await setBeat(9);
        assert.equal(await saved(), arrangedSong, 'Setting the playhead changed code');
        await command('Choose phrase to place');
        assert.equal(await evalJs('document.activeElement.id'), 'arrange-phrase');
        await evalJs(`const picker = document.querySelector('#arrange-phrase');
            picker.value = 'chorus()'; picker.dispatchEvent(new Event('change'));`);
        await command('Place phrase at position');
        await until(() => evalJs('document.querySelector("#arrange-status").textContent.includes("placed at beat 9")'),
            'A linked Chorus was not placed from the keyboard');
        const placed = await saved();
        const start = await evalJs(`(() => {
            const clip = [...document.querySelectorAll('.arrange-clip')].find(element => element.getAttribute('aria-label').startsWith('chorus, beat 9,'));
            const rect = clip.getBoundingClientRect();
            return { x: rect.left + 6, y: rect.top + 10 };
        })()`);
        const finish = await evalJs(`(() => {
            const ruler = document.querySelector('#song-arrange-ruler');
            const box = ruler.querySelector('.arrange-rail').getBoundingClientRect();
            return {x: box.left + box.width * 10 / Number(ruler.dataset.beats) + 6, y: ${start.y}};
        })()`);
        await evalJs('document.querySelector("#arrange-snap").value = "1"');
        await mouse('mousePressed', start);
        await mouse('mouseMoved', finish);
        await until(() => evalJs('document.querySelector(".arrange-drag-marker")?.textContent.includes("beat 11")'),
            'Dragging did not show the proposed position');
        assert.equal(await saved(), placed, 'Drag wrote to Code before drop');
        await key('Escape', 'Escape', 27);
        await mouse('mouseReleased', finish);
        assert.equal(await saved(), placed, 'Canceling a drag edited Code');
        await mouse('mousePressed', start);
        await mouse('mouseMoved', finish);
        await mouse('mouseReleased', finish);
        await until(() => evalJs('document.querySelector("#arrange-status").textContent.includes("moved at beat 11")'),
            'Dragging did not move the selected section');
        assert.ok(await evalJs(`[...document.querySelectorAll('.arrange-clip')].some(node => node.getAttribute('aria-label').startsWith('outro, beat 9,'))`),
            'Moving Chorus moved the neighboring outro');
        await command('Undo');
        assert.equal(await saved(), placed, 'Move was not one Undo step');
        const tap = await evalJs(`(() => {
            const ruler = document.querySelector('#song-arrange-ruler');
            const rect = ruler.querySelector('.arrange-scrub').getBoundingClientRect();
            return {x: rect.left + rect.width * 0.2, y: rect.top + rect.height / 2};
        })()`);
        await mouse('mousePressed', tap);
        await mouse('mouseReleased', tap);
        assert.ok(await evalJs('document.querySelector("#song-seek").valueAsNumber') > 1, 'Clicking the ruler did not set playback position');
        await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        await until(() => evalJs('document.querySelector("#song-workspace").classList.contains("single-panel")'),
            'Touch layout did not activate');
        const touchOrigin = await evalJs(`(() => {
            const rect = document.querySelector('#arrange-place').getBoundingClientRect();
            return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
        })()`);
        const touchTarget = await evalJs(`(() => {
            const ruler = document.querySelector('#song-arrange-ruler');
            const rect = ruler.querySelector('.arrange-rail').getBoundingClientRect();
            return {x: rect.left + rect.width * 10 / Number(ruler.dataset.beats), y: rect.bottom + 8};
        })()`);
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchOrigin] });
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touchTarget] });
        await until(() => evalJs('document.querySelector(".arrange-drag-marker")?.textContent.includes("beat 11")'),
            'Touch drag did not show the target beat');
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await until(() => evalJs('document.querySelector("#arrange-status").textContent.includes("placed at beat 11")'),
            'Dragging a phrase from the picker with touch did not create a placement').catch(async error => {
                throw Error(error.message + ': ' + await evalJs('document.querySelector("#arrange-status").textContent'));
            });
        await send('Emulation.setTouchEmulationEnabled', { enabled: false });
        await until(() => evalJs('!document.querySelector("#song-workspace").classList.contains("single-panel")'),
            'Desktop layout did not restore after the touch drop');
        await command('Undo');
        assert.equal(await saved(), placed, 'Undo did not remove the placement made by touch');
        await setBeat(4);
        await evalJs('document.querySelector(".song-arrange").focus()');
        await key('[', 'BracketLeft', 219, 9);
        assert.equal(await evalJs('document.querySelector("#arrange-loop-start").valueAsNumber'), 4);
        await setBeat(6);
        await evalJs('document.querySelector(".song-arrange").focus()');
        await key(']', 'BracketRight', 221, 9);
        assert.equal(await evalJs('document.querySelector("#arrange-loop-end").valueAsNumber'), 6);
        await setBeat(1);
        await evalJs('document.querySelector(".song-arrange").focus()');
        await key('L', 'KeyL', 76, 9);
        assert.equal(await evalJs('document.querySelector("#arrange-loop").getAttribute("aria-pressed")'), 'true',
            await evalJs('document.querySelector("#arrange-status").textContent'));
        await evalJs('document.querySelector(".song-arrange").focus()');
        await key(' ', 'Space', 32);
        await until(() => evalJs('document.querySelector("#song-play-label").textContent === "Pause"'), 'Space did not start Arrange playback');
        const at = () => evalJs('document.querySelector("#song-seek").valueAsNumber');
        assert.ok(await at() >= 3 && await at() < 5, 'Play did not jump to A from outside the range');
        await until(async () => await at() > 4, 'Playback did not advance within the loop');
        await until(async () => await at() < 4, 'Playback did not wrap from B to A');
        await command('Stop');
        assert.equal(await saved(), placed, 'Loop points changed the song source');
        await evalJs('document.querySelector("#tab-editor").focus()');
        await key('K', 'KeyK', 75, 9);
        await key('Escape', 'Escape', 27);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-editor');
        await command('Show Settings');
        assert.equal(await evalJs('document.querySelector("#panel-settings .shortcut-reference") === null'), true);
        await evalJs('document.querySelector("#tab-help").click(); document.querySelector("#help-keyboard summary").click()');
        assert.match(await evalJs('document.querySelector("#song-shortcuts").textContent'), /Toggle loop range.*Shift\+L/);
        assert.match(await evalJs('document.querySelector("#tracker-shortcuts").textContent'), /shortcuts/);
        const userAgent = await evalJs('navigator.userAgent');
        await send('Emulation.setUserAgentOverride', { userAgent, platform: 'Linux x86_64' });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?arrange-controls' });
        await until(() => evalJs('document.querySelector("#tab-commands").title === "Alt+Shift+K"'), 'The non-Mac binding was not displayed');
        await command('Show Arrange');
        await setBeat(5);
        assert.equal(await evalJs('document.querySelector("#arrange-position").valueAsNumber'), 5);
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        await evalJs(playTrigger + '.click()');
        assert.ok(await evalJs('(() => { const rect = document.querySelector("#song-play-choices").getBoundingClientRect(); ' +
            'return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth; })()'),
            'The Play options must stay within the viewport on narrow screens');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified keyboard placement, pointer drag/cancel, atomic Undo, playhead, looping, and shortcut discovery.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_SYNTH_AUDITION_ONLY === '1') {
        await send('Network.enable');
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            const port = {id:'audition-fixture', name:'Audition test', state:'connected', type:'input'};
            Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({inputs: new Map([[port.id, port]])}) });
            window.auditionMidi = data => port.onmidimessage({ data: Uint8Array.from(data), timeStamp: performance.now() });
            window.padPeak = 0;
            const originalFetch = window.fetch;
            window.fetch = (request, ...args) => {
                const url = new URL(String(request), location.href);
                if (url.origin === 'https://snesology-daa154.gitlab.io' && url.pathname === '/index.json') {
                    return Promise.resolve(Response.json({ format: 'songwalker-index', version: 1, entries: [] }));
                }
                return originalFetch(request, ...args);
            };
            const padStart = AudioBufferSourceNode.prototype.start;
            AudioBufferSourceNode.prototype.start = function (...args) {
                if (this.buffer?.numberOfChannels === 1 && this.buffer.length === 256) {
                    const samples = this.buffer.getChannelData(0);
                    for (const sample of samples) window.padPeak = Math.max(window.padPeak, Math.abs(sample));
                    if (window.captureSub?.length < 4096) window.captureSub.push(...samples);
                    if (window.measureSaw) {
                        const totals = window.measureSaw;
                        for (let i = 1; i < samples.length; i++) {
                            totals.energy += samples[i] ** 2;
                            totals.edge += (samples[i] - samples[i - 1]) ** 2;
                        }
                        totals.blocks++;
                    }
                }
                return padStart.apply(this, args);
            };
        ` });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?example=synth-audition' });
        await until(() => evalJs(`window.musicPlayAttached && document.querySelector('#status').hasAttribute('data-example-ready')`),
            'Synth Audition archive did not open');
        await chooseCommand('Connect MIDI device');
        await click('tab-instruments');
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "audition-fixture"'), 'MIDI fixture did not connect');
        const select = name => evalJs(`(() => { const picker = document.querySelector('#song-preview-instrument');
            picker.value = 'project:' + ${JSON.stringify(name)};
            picker.dispatchEvent(new Event('change')); return picker.value; })()`);
        const count = () => evalJs('window.audioChunks.length');
        const before = await evalJs(`localStorage.getItem(${storageKey})`);
        const auditionSounds = [
            { name: 'warmPad', note: 60, harmony: 64 },
            { name: 'resonantKeys', note: 60, harmony: 64 },
            { name: 'brightSweep', note: 60, harmony: 64 },
            { name: 'hollowReed', note: 60, harmony: 64 },
            { name: 'retroSawBlade', note: 60, harmony: 64 },
            { name: 'voltageKick', note: 33, harmony: 0 },
            { name: 'subDive', note: 33, harmony: 0 },
            { name: 'octavePulseBass', note: 33, harmony: 45 },
            { name: 'detunedSubline', note: 33, harmony: 40 },
            { name: 'pluckedHybrid', note: 60, harmony: 64 },
            { name: 'softChoirHybrid', note: 60, harmony: 64 },
        ];
        for (const { name, note, harmony } of auditionSounds) {
            assert.equal(await select(name), 'project:' + name);
            assert.deepEqual(await evalJs(`[...document.querySelectorAll('#song-instrument-rack .instrument-rack-name[aria-current="true"]')]
                .map(button => button.textContent)`), [name]);
            await evalJs(`window.checkChoirSignal = true; window.choirPeak = 0;
                window.auditionMidi([0x90,${note},80]);
                if (${harmony}) window.auditionMidi([0x90,${harmony},72]);`);
            await until(() => evalJs('window.choirPeak > 0.004'), name + ' did not make sound');
        }
        await evalJs(`window.auditionMidi([0xb0,64,127]);
            window.auditionMidi([0x80,60,0]); window.auditionMidi([0x80,64,0]);`);
        const sustainStart = await count();
        await sleep(1500);
        assert.ok(await count() > sustainStart + 100, 'Hybrid chord stopped while sustain was down');
        await evalJs('window.auditionMidi([0xb0,64,0])');
        await sleep(4700);
        const stopped = await count();
        await sleep(150);
        assert.equal(await count(), stopped, 'Hybrid voices kept scheduling after release');
        await select('warmPad');
        await evalJs('document.querySelector("#song-preview-midi").focus()');
        for (const type of ['rawKeyDown','keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        await until(async () => await count() > stopped, 'The keyboard preview button did not play');
        assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), before, 'The audition must leave the source unchanged');
        assert.equal(await evalJs('document.querySelector("#song-preview-status").textContent'), '');
        assert.equal(networkRequests.some(url => /songwalker-audition.*\.wav/.test(url)), false, 'A sample left the archive');
        await evalJs(`document.querySelector('#song-audition-level').focus()`);
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
        }
        assert.equal(await evalJs('document.querySelector("#song-audition-level").value'), '41');
        assert.equal(await evalJs(`localStorage.getItem(${storageKey} + '_audition_level')`), '41');
        await evalJs(`document.querySelector('#tab-settings').click();
            document.querySelector('#song-playback-boost').click();
            document.querySelector('#tab-editor').click();
            document.querySelector('#play-btn').click();`);
        await until(() => evalJs('document.querySelector("#song-play-label").textContent === "Pause"'), 'The pad demo did not begin');
        for (const { name, note } of auditionSounds) {
            assert.equal(await select(name), 'project:' + name);
            await evalJs('window.padPeak = 0; window.auditionMidi([0x90,' + note + ',80])');
            await until(() => evalJs('window.padPeak > 0.004'), name + ' did not render independently over the playing song');
            await evalJs('window.auditionMidi([0x80,' + note + ',0])');
            assert.equal(await evalJs('document.querySelector("#song-play-label").textContent'), 'Pause');
        }
        assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), before);
        assert.equal(networkRequests.some(url => /songwalker-audition.*\.wav/.test(url)), false, 'A sample left the archive');
        assert.deepEqual(pageErrors, []);
        await evalJs('document.querySelector("#stop-btn").click()');
        await click('tab-instruments');
        await evalJs('document.querySelector("#song-rack-browse").focus()');
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        await until(() => evalJs('document.activeElement.matches("#song-rack-browser input[type=search]")'),
            'Opening the preset browser from the keyboard did not focus search');
        for (const catalog of ['Songwalker', 'SNESology']) {
            const found = await evalJs(`(() => {
                const rack = document.querySelector('#song-rack-browser');
                const library = rack.querySelector('select');
                library.value = ` + JSON.stringify(catalog) + `;
                library.dispatchEvent(new Event('change'));
                const search = rack.querySelector('input[type=search]');
                search.value = 'Retro Saw Blade';
                search.dispatchEvent(new Event('input'));
                const result = [...rack.querySelectorAll('li button')].find(button => button.textContent === 'Retro Saw Blade');
                result?.focus();
                return result?.parentNode.querySelector('small')?.textContent;
            })()`);
            assert.match(found, new RegExp(catalog), 'The shared preset must be reachable in both catalog filters');
        }
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        await until(() => evalJs(`document.querySelector('[data-preset-active]').textContent.includes('Play Retro Saw Blade')`),
            'The catalog copy of Retro Saw Blade never became ready');
        await evalJs('window.auditionMidi([0xb0,1,0]); window.auditionMidi([0x90,57,99]);');
        await sleep(420);
        async function sawBrightness() {
            await evalJs('window.measureSaw = {blocks:0, energy:0, edge:0}');
            await until(() => evalJs('window.measureSaw.blocks >= 16'), 'The held saw did not make audio');
            return evalJs('window.measureSaw.edge / window.measureSaw.energy');
        }
        const low = await sawBrightness();
        await evalJs('window.auditionMidi([0xb0,1,127])');
        await sleep(430);
        const high = await sawBrightness();
        assert.ok(high > 1.25 * low && low > 0, 'CC1 did not brighten the same held note (' + low + ' → ' + high + ')');
        await evalJs('window.auditionMidi([0x80,57,0]); window.measureSaw = undefined;');
        console.log('Chrome verified keyboard catalog access and live CC1 brightness (' + low.toFixed(4) + ' → ' + high.toFixed(4) + ').');
        await evalJs(`(() => {
            const search = document.querySelector('#song-rack-browser input[type=search]');
            search.value = 'Detuned Subline';
            search.dispatchEvent(new Event('input'));
            [...document.querySelectorAll('#song-rack-browser li button')]
                .find(button => button.textContent === 'Detuned Subline').click();
        })()`);
        await until(() => evalJs(`document.querySelector('[data-preset-active]').textContent.includes('Play Detuned Subline')`),
            'The new bass preset was not ready in the catalog');
        await evalJs('window.auditionMidi([0xb0,1,0]); window.auditionMidi([0x90,33,100]);');
        await sleep(430);
        const subClosed = await sawBrightness();
        await evalJs('window.auditionMidi([0xb0,1,127])');
        await sleep(430);
        const subOpen = await sawBrightness();
        assert.ok(subOpen > 1.16 * subClosed && subClosed > 0, 'CC1 did not open the held sub cutoff (' + subClosed + ' → ' + subOpen + ')');

        async function subPitches() {
            await evalJs('window.captureSub = []; window.measureSaw = undefined');
            await until(() => evalJs('window.captureSub.length >= 4096'), 'The sub did not render');
            return evalJs(`[54, 80.9].map(frequency => {
                let sine = 0, cosine = 0;
                for (const [index, sample] of window.captureSub.entries()) {
                    const time = index / 44100;
                    const weight = Math.sin(Math.PI * index / window.captureSub.length) ** 2;
                    sine += sample * Math.sin(2 * Math.PI * frequency * time) * weight;
                    cosine += sample * Math.cos(2 * Math.PI * frequency * time) * weight;
                }
                return Math.hypot(sine, cosine);
            })`);
        }

        await evalJs('window.auditionMidi([0x90,40,100])');
        await sleep(700);
        const [heldA, heldE] = await subPitches();
        assert.ok(heldE > heldA * 3, 'Two held bass keys sounded together');
        await evalJs('window.auditionMidi([0x80,40,0])');
        await sleep(700);
        const [returnedA, returnedE] = await subPitches();
        assert.ok(returnedA > returnedE * 3, 'Releasing the lead key did not return to the earlier held key');
        await evalJs('window.auditionMidi([0x80,33,0]); window.captureSub = undefined;');
        console.log('Chrome verified sub cutoff modulation, monophonic priority, and return to the held note.');

        console.log('Chrome verified all eleven patches, including MIDI audition during boosted playback, sustain and release, and independent audition level.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_AUDITION_DEFAULT_ONLY === '1') {
        const withInstruments = 'const firstSound = Oscillator({type:"triangle"});\nconst secondSound = Oscillator({type:"square"});';
        const empty = '// No instruments';
        await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `localStorage.setItem(${storageKey}, location.search.includes('empty-audition') ?
                    ${JSON.stringify(empty)} : ${JSON.stringify(withInstruments)});
                const port = {id:'default-audition', name:'Audition test', state:'connected', type:'input'};
                Object.defineProperty(navigator, 'requestMIDIAccess', {value: async () => ({inputs: new Map([[port.id, port]])})});
                window.auditionMidi = data => port.onmidimessage({data: Uint8Array.from(data), timeStamp: performance.now()});`,
        });
        async function connect(url) {
            await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?' + url });
            await until(() => evalJs('window.musicPlayAttached'), 'Audition fixture did not initialize');
            await chooseCommand('Connect MIDI device');
            await evalJs('document.querySelector("#tab-editor").click()');
            await until(() => evalJs('document.querySelector("#song-midi-input").value === "default-audition"'),
                'Audition MIDI input did not connect');
        }
        async function play(name) {
            const before = await evalJs('window.audioChunks.length');
            await evalJs('window.auditionMidi([0x90,60,92])');
            await until(() => evalJs('window.audioChunks.length > ' + before), name + ' did not produce MIDI audio');
            await evalJs('window.auditionMidi([0x80,60,0])');
        }
        const picker = 'document.querySelector("#song-preview-instrument")';
        await connect('named-audition');
        await until(() => evalJs(picker + '.value === "project:firstSound"'), 'The first instrument was not selected by default');
        await play('The default named instrument');
        await click('tab-instruments');
        await evalJs(picker + '.selectedIndex = -1; ' + picker + '.dispatchEvent(new Event("change"))');
        assert.equal(await evalJs(picker + '.value'), 'project:firstSound', 'Clearing the picker did not restore the first instrument');
        await connect('empty-audition');
        await until(() => evalJs(picker + '.value === "fallback:sine"'), 'An empty song did not select the sine fallback');
        await play('The fallback from the Editor');
        await click('tab-instruments');
        await play('The fallback from Instruments');
        assert.match(await evalJs(picker + '.selectedOptions[0].textContent'), /Sine wave/);
        assert.equal(await evalJs('document.querySelector("#song-preview-source").disabled'), true);
        const before = await evalJs('window.audioChunks.length');
        await evalJs('document.querySelector("#song-preview-midi").click()');
        await until(() => evalJs('window.audioChunks.length > ' + before), 'The sine preview button did not make sound');
        assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), empty, 'Audition added a fallback instrument to the song');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified the first instrument default, cleared selection recovery, and audible sine fallback without a source edit.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_MIDI_EDIT_ONLY === '1') {
        const fixture = [
            'const lead = Oscillator({type:"triangle"});',
            'const alias = lead;',
            'C4@1 2;',
            'E4@1;',
        ].join('\n');
        await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `localStorage.setItem(${storageKey}, ${JSON.stringify(fixture)});
                const port = {id:'edit-fixture', name:'MIDI Edit test', state:'connected', type:'input'};
                Object.defineProperty(navigator, 'requestMIDIAccess', {value: async () => ({inputs: new Map([[port.id, port]])})});
                window.editMidi = (data, timeStamp) => port.onmidimessage({data:Uint8Array.from(data), timeStamp});`,
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?midi-edit' });
        await until(() => evalJs('window.musicPlayAttached'), 'MIDI Edit fixture did not initialize');
        await chooseCommand('Connect MIDI device');
        await evalJs('document.querySelector("#tab-editor").click()');
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "edit-fixture"'),
            'MIDI Edit fixture did not connect');
        const source = () => evalJs(`localStorage.getItem(${storageKey})`);
        async function caret(text) {
            const lineIndex = '[...document.querySelectorAll("#song-code .view-line")].findIndex(el => el.textContent.includes(' +
                JSON.stringify(text) + '))';
            await until(async () => await evalJs(lineIndex) >= 0, 'Code did not render ' + text);
            const index = await evalJs(lineIndex);
            await evalJs('document.querySelector("#song-code [role=textbox]").focus()');
            async function arrow(key, windowsVirtualKeyCode) {
                for (const type of ['rawKeyDown', 'keyUp']) {
                    await send('Input.dispatchKeyEvent', {type, key, code:key, windowsVirtualKeyCode});
                }
            }
            for (let line = 0; line < 8; line++) await arrow('ArrowUp', 38);
            for (let line = 0; line < index; line++) await arrow('ArrowDown', 40);
        }
        await evalJs(`const editorView = document.querySelector('#song-view'); editorView.value='piano';
            editorView.dispatchEvent(new Event('change'));`);
        await caret('alias');
        const target = () => evalJs('document.querySelector("#song-midi-target").textContent');
        await until(async () => /Audition: alias/i.test(await target()), 'Code caret did not select the alias for audition')
            .catch(async error => {
                throw Error(error.message + ': ' + await target() + ' · ' + JSON.stringify(pageErrors) +
                    ' · ' + JSON.stringify(await evalJs(`({
                        view: document.querySelector('#song-view').value,
                        options: [...document.querySelector('#song-preview-instrument').options].map(o => o.value),
                        cursor: document.querySelector('.cursors-layer .cursor')?.getAttribute('style'),
                        lines: [...document.querySelectorAll('#song-code .view-line')].map(l => [l.textContent, l.style.top])
                    })`)));
            });
        const chunks = await evalJs('window.audioChunks.length');
        await evalJs('window.editMidi([0x90, 69, 90], 100)');
        await until(() => evalJs('window.audioChunks.length > ' + chunks), 'Unarmed Code audition did not render audio');
        await evalJs('window.editMidi([0x80, 69, 0], 300)');
        assert.equal(await source(), fixture, 'Audition wrote to the song');
        await caret('C4');
        const edit = 'document.querySelector("#song-midi-edit")';
        await evalJs(edit + '.focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', {type, key:' ', code:'Space', windowsVirtualKeyCode:32});
        }
        assert.equal(await evalJs(edit + '.getAttribute("aria-pressed")'), 'true');
        await until(async () => /Song root.*Beat 1/.test(await target()), 'Code destination was lost when the toggle received focus');
        await evalJs(`window.editMidi([0x90,62,85], 1000); window.editMidi([0x90,65,96], 1050);
            window.editMidi([0xb0,64,127], 1100); window.editMidi([0x80,62,0], 1175);`);
        assert.equal(await source(), fixture, 'MIDI Edit wrote an incomplete chord');
        await evalJs('window.editMidi([0x90,65,0], 1310)');
        await until(async () => /D4\*85@0\.35;[\s\S]*F4\*96@0\.52;/.test(await source()),
            'MIDI Edit did not commit different physical hold lengths while sustain was down').catch(async error => {
                throw Error(error.message + ': ' + await source() + ' · ' + await evalJs('document.querySelector("#song-record-status").textContent'));
            });
        await evalJs('window.editMidi([0xb0,64,0], 2000); document.querySelector("#song-undo").click()');
        assert.equal(await source(), fixture, 'One Undo did not remove the entire MIDI chord');
        await caret('E4');
        await evalJs(`const grid = document.querySelector('#song-midi-length'); grid.value = '0.25'; grid.dispatchEvent(new Event('change'));
            window.editMidi([0x90,67,80], 2000); window.editMidi([0x80,67,0], 2070);`);
        await until(async () => /G4\*80@0\.25/.test(await source()), 'Quantize Length did not snap the note')
            .catch(async error => {
                throw Error(error.message + ': ' + await source() + ' · ' + await target() +
                    ' · ' + await evalJs('document.querySelector("#song-record-status").textContent'));
            });
        assert.match(await source(), /C4@1 2;/);
        await until(async () => /Song root.*Beat 3/.test(await target()), 'MIDI Edit moved away from the edited beat');
        assert.equal(await evalJs('localStorage.getItem("songwalker.midi.edit.length")'), '0.25');
        assert.equal(await evalJs('document.querySelector("#song-record-quantize").getAttribute("aria-pressed")'), 'false');
        await caret('C4');
        await evalJs('window.editMidi([0x90,60,88], 2200)');
        await caret('G4');
        await evalJs('window.editMidi([0x80,60,0], 2300)');
        assert.match(await evalJs('document.querySelector("#song-record-status").textContent'), /destination changed/);
        async function advanceMode(mode) {
            await evalJs('(() => { const mode = document.querySelector("#song-midi-advance"); mode.value = ' +
                JSON.stringify(mode) + '; mode.dispatchEvent(new Event("change")); })()');
        }
        assert.equal(await evalJs('document.querySelector("#song-midi-advance").value'), 'stay');
        assert.ok(await evalJs('document.querySelector("#song-midi-advance-grid-control").hidden'));
        await advanceMode('grid');
        assert.equal(await evalJs('document.querySelector("#song-midi-advance-grid-control").hidden'), false);
        await evalJs('(() => { const step = document.querySelector("#song-midi-advance-grid"); step.value = "0.5"; ' +
            'step.dispatchEvent(new Event("change")); document.querySelector("#song-midi-length").value = "0"; ' +
            'window.editMidi([0x90, 69, 92], 3000); window.editMidi([0x80, 69, 0], 3450); })()');
        await until(async () => (await target()).includes('Beat 3½'), 'Fixed grid did not advance one step despite a longer note').catch(async error => {
                throw Error(error.message + ': ' + await target() + ' · ' + await source() + ' · ' +
                    await evalJs('document.querySelector("#song-record-status").textContent'));
            });
        assert.match(await source(), /A4[*]92@0[.]9/);
        await advanceMode('length');
        await evalJs('window.editMidi([0x90, 71, 85], 4000); window.editMidi([0x90, 72, 81], 4060); ' +
            'window.editMidi([0x80, 72, 0], 4160); window.editMidi([0x80, 71, 0], 4475);');
        await until(async () => (await target()).includes('Beat 4½'), 'Length advance did not follow the longest chord note').catch(async error => {
                throw Error(error.message + ': ' + await target() + ' · ' + await source() + ' · ' +
                    await evalJs('document.querySelector("#song-record-status").textContent'));
            });
        assert.match(await source(), /0[.]5;[\s\S]*B4[*]85@0[.]95/);
        assert.equal(await evalJs('localStorage.getItem("songwalker.midi.edit.advance")'), 'length');
        assert.equal(await evalJs('localStorage.getItem("songwalker.midi.edit.advanceGrid")'), '0.5');
        await click('tab-instruments');
        const preview = await source();
        await evalJs('window.editMidi([0x90,64,89], 2400); window.editMidi([0x80,64,0], 2500)');
        assert.equal(await source(), preview, 'Instruments wrote to the song with MIDI Edit armed');
        await evalJs('document.querySelector("#tab-settings").click()');
        const navigation = await evalJs('window.workspaceNavigation');
        await send('Page.reload', {});
        await until(() => evalJs('window.musicPlayAttached && window.workspaceNavigation !== ' + navigation +
            ' && document.querySelector("#song-midi-advance").value === "length"'), 'Advance mode did not restore after reload');
        assert.equal(await evalJs('document.querySelector("#song-midi-advance-grid").value'), '0.5');
        assert.equal(await evalJs('document.querySelector("#song-midi-edit").getAttribute("aria-pressed")'), 'false');
        await evalJs('document.querySelector("#tab-settings").click()');
        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 780, deviceScaleFactor: 1, mobile: true });
        await until(() => evalJs('[...document.querySelectorAll("#song-midi-advance, #song-midi-advance-grid")].every(select => {' +
            'const rect = select.getBoundingClientRect(); return select.labels.length === 1 && rect.width > 24 && rect.right <= innerWidth; })'),
            'MIDI advance settings were unlabeled or overflowed at a narrow width').catch(async error => {
            const layout = await evalJs('[...document.querySelectorAll("#song-midi-advance, #song-midi-advance-grid")].map(select => ' +
                '({ labels: select.labels.length, width: select.getBoundingClientRect().width, right: select.getBoundingClientRect().right, viewport: innerWidth }))');
            throw Error(error.message + ': ' + JSON.stringify(layout));
        });
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified Code audition, MIDI Edit focus, independent held chords with sustain, length quantization, both advance modes and Undo.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_DOCK_RESIZE_ONLY === '1') {
        await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 960, deviceScaleFactor: 1, mobile: false });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?dock-resize' });
        await until(() => evalJs('window.musicPlayAttached'), 'The visualizer dock did not start');
        const get = id => 'document.getElementById(' + JSON.stringify(id) + ')';
        const width = get('song-meter-width-divider');
        const height = get('song-meter-height-divider');
        const piano = get('song-piano-divider');
        const chartSizes = () => evalJs(`['song-peak-history', 'song-spectrum'].map(id => {
            const canvas = document.getElementById(id).querySelector('canvas');
            return [canvas.clientWidth, canvas.getBoundingClientRect().height];
        })`);
        const value = element => evalJs(`Number(${element}.getAttribute('aria-valuenow'))`);
        const center = element => evalJs(`(() => {
            const rect = ${element}.getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()`);
        const press = async (element, key, windowsVirtualKeyCode) => {
            await evalJs(element + '.focus()');
            for (const type of ['rawKeyDown', 'keyUp']) {
                await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
            }
        };
        const drag = async (element, dx, dy) => {
            const from = await center(element);
            const to = { x: from.x + dx, y: from.y + dy };
            await mouse('mousePressed', from);
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...to, buttons: 1, button: 'left' });
            await mouse('mouseReleased', to);
        };

        for (const [handle, toggle] of [[height, 'song-visualizer-dock-toggle'], [piano, 'song-piano-dock-toggle']]) {
            const row = await evalJs(`(() => {
                const handle = ${handle}.getBoundingClientRect();
                const summary = ${get(toggle)}.getBoundingClientRect();
                return [handle.top === summary.top, handle.right > handle.left, handle.left >= summary.right];
            })()`);
            assert.deepEqual(row, [true, true, true], 'Disclosure and resize handle should share one row with independent hit targets');
        }
        const original = await chartSizes();
        assert.equal(await value(width), 75);
        assert.equal(await value(height), 54);
        const originalPianoHeight = await value(piano);
        await drag(width, -165, 0);
        const afterWidth = await chartSizes();
        assert.ok(afterWidth[0][0] < original[0][0] - 140 && afterWidth[1][0] > original[1][0] + 140);
        assert.equal(afterWidth[0][1], original[0][1]);
        const resizedWidth = await value(width);
        await drag(height, 0, -42);
        const afterHeight = await chartSizes();
        assert.deepEqual(afterHeight, [[afterWidth[0][0], 96], [afterWidth[1][0], 96]]);
        assert.equal(await value(piano), originalPianoHeight);
        await press(width, 'ArrowLeft', 37);
        assert.equal(await value(width), resizedWidth - 1);
        await press(height, 'ArrowUp', 38);
        assert.equal(await value(height), 100);
        await press(height, 'Home', 36);
        assert.equal(await value(height), 40);
        await press(height, 'Enter', 13);
        assert.equal(await value(height), 54);

        await evalJs(get('tab-settings') + '.click()');
        const heightSlider = get('song-meter-height');
        await press(heightSlider, 'ArrowRight', 39);
        assert.equal(await value(height), 55, 'The Settings slider must resize the same dock');
        await send('Page.reload', {});
        await until(() => evalJs('window.musicPlayAttached'), 'The resized dock did not restore');
        assert.equal(await value(height), 55);
        assert.equal(await value(width), resizedWidth - 1);

        await send('Emulation.setDeviceMetricsOverride', { width: 760, height: 860, deviceScaleFactor: 1, mobile: false });
        await press(width, 'End', 35);
        assert.ok((await chartSizes()).every(chart => chart[0] >= 218), 'Both charts need usable widths near the breakpoint');
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await until(() => evalJs(width + '.hidden'), 'Single-chart mode must hide the horizontal-width divider');
        assert.equal(await evalJs(`${height}.getBoundingClientRect().width >= 24`), true);
        assert.equal((await chartSizes()).filter(([chartWidth]) => chartWidth > 0).length, 1);
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified shared header rows, chart width and height dragging, keyboard and Settings resizing, persistence, and mobile constraints.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_PIANO_SIZE_ONLY === '1') {
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?example=synth-audition' });
        const ready = () => evalJs(`window.musicPlayAttached &&
            document.querySelector('#status').hasAttribute('data-example-ready')`);
        await until(ready, 'The audition demo did not load');
        const find = id => 'document.getElementById(' + JSON.stringify(id) + ')';
        const resize = find('song-piano-divider');
        const width = find('song-piano-width');
        const height = find('song-piano-height');
        const keySize = () => evalJs(`[...document.querySelectorAll('[data-piano-pitch="60"], [data-piano-pitch="61"]')]
            .map(key => { const {width, height} = key.getBoundingClientRect(); return [width, height]; })`);
        const resizeSize = () => evalJs(`Number(${resize}.getAttribute('aria-valuenow'))`);
        const center = control => evalJs(`(() => { const rect = ${control}.getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()`);
        const sendKey = async (key, code, target) => {
            if (target) await evalJs(target + '.focus()');
            for (const type of ['rawKeyDown', 'keyUp']) {
                await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
            }
        };

        const [white, black] = await keySize();
        assert.deepEqual(white, [40, 72]);
        assert.ok(black[0] >= 24 && black[0] < white[0] && black[1] < white[1]);
        const start = await center(resize);
        await mouse('mousePressed', start);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x, y: start.y - 55, buttons: 1, button: 'left' });
        await mouse('mouseReleased', { x: start.x, y: start.y - 55 });
        assert.equal(await resizeSize(), 127);
        assert.deepEqual((await keySize())[0], [40, 127], 'Dragging the divider must only change key height');
        await sendKey('Home', 36, resize);
        assert.deepEqual((await keySize())[0], [40, 40], 'The compact height must keep the original key width');
        assert.ok((await keySize())[1][1] >= 24, 'A compact black key must remain tall enough to click');
        await sendKey('ArrowUp', 38);
        assert.equal(await resizeSize(), 44);
        await sendKey('Enter', 13);
        assert.equal(await resizeSize(), 72);

        const split = find('song-panel-divider');
        await sendKey('ArrowRight', 39, split);
        assert.equal(await evalJs(`${split}.getAttribute('aria-valuenow')`), '57', 'The original left/right editor handle must still work');
        await sendKey('Enter', 13);
        const viewport = 'document.querySelector(".piano-dock-viewport")';
        const left = await evalJs(viewport + '.scrollLeft');
        await evalJs(find('tab-settings') + '.click()');
        await sendKey('End', 35, width);
        assert.deepEqual((await keySize())[0], [64, 72]);
        assert.ok(Math.abs(await evalJs(viewport + '.scrollLeft') - left * 64 / 40) < 2,
            'Changing width should keep the same notes near the left edge');
        await sendKey('Home', 36, height);
        assert.deepEqual((await keySize())[0], [64, 40]);
        await send('Page.reload', {});
        await until(ready, 'The resized demo did not reload');
        assert.deepEqual((await keySize())[0], [64, 40], 'Both size settings must persist on reload');
        assert.equal(await resizeSize(), 40);
        assert.deepEqual(await evalJs(`[${width}.valueAsNumber, ${height}.valueAsNumber]`), [64, 40]);

        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 480, deviceScaleFactor: 1, mobile: true });
        await until(() => evalJs(`Number(${height}.max) < 240`), 'The maximum height should adapt to a short window');
        await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        await evalJs(resize + '.scrollIntoView({ block: "nearest", inline: "nearest" })');
        const touch = await center(resize);
        assert.equal(await evalJs(`document.elementFromPoint(${touch.x}, ${touch.y})?.id`), 'song-piano-divider');
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touch.x, y: touch.y - 30 }] });
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await until(async () => await resizeSize() === 70, 'Touch should resize the keyboard');
        assert.deepEqual((await keySize())[0], [64, 70]);
        await evalJs(find('song-piano-reset-size') + '.click()');
        assert.deepEqual((await keySize())[0], [40, 72]);
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified pointer, keyboard and touch resizing, independent dimensions, saved settings, and the original editor divider.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_PIANO_DOCK_ONLY === '1') {
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            const dockPort = { id: 'dock-fixture', name: 'Piano test', state: 'connected', type: 'input' };
            Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map([[dockPort.id, dockPort]]) }) });
            window.dockMidi = bytes => dockPort.onmidimessage({ data: Uint8Array.from(bytes), timeStamp: performance.now() });`
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?example=first-groove' });
        await until(() => evalJs(`window.musicPlayAttached && document.querySelector('#status').hasAttribute('data-example-ready')`),
            'First Groove was not ready');
        const dock = 'document.querySelector("#song-piano-dock")';
        const status = 'document.querySelector("#song-piano-status").textContent';
        const activate = id => evalJs('document.querySelector(' + JSON.stringify('#' + id) + ').click()');
        const viewport = 'document.querySelector(".piano-dock-viewport")';
        const inView = `node => { const rect = node.getBoundingClientRect(); const view = ${viewport}.getBoundingClientRect();
            return rect.left >= view.left - 1 && rect.right <= view.right + 1; }`;
        const keys = () => evalJs(`[...document.querySelectorAll("[data-piano-pitch]")].filter(${inView}).length`);
        const key = pitch => `document.querySelector('[data-piano-pitch="${pitch}"]')`;
        const position = selector => evalJs(`(() => { const rect = (${selector}).getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()`);
        const keyEvent = async (code, key, number) => {
            await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key, windowsVirtualKeyCode: number });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: number });
        };

        const desktopKeys = await keys();
        assert.ok(desktopKeys > 24, 'A desktop window should show more than two octaves');
        assert.equal(await evalJs(key(60) + '.getBoundingClientRect().width'), 40);
        const blackWidth = await evalJs(key(61) + '.getBoundingClientRect().width');
        assert.ok(blackWidth >= 24 && blackWidth < 40, 'Black keys should be narrower while retaining a generous hit target');
        await evalJs('window.originalKeyboard = ' + dock);
        await activate('tab-settings');
        await activate('song-midi-connect');
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "dock-fixture"'), 'The MIDI fixture did not connect');
        await activate('tab-editor');
        await evalJs(`document.querySelector('#tab-instruments').click();
            const picker = document.querySelector('#song-preview-instrument');
            picker.value = 'project:roundedBass'; picker.dispatchEvent(new Event('change'));`);
        await until(() => evalJs('document.querySelector("#song-preview-instrument").value === "project:roundedBass" &&' +
            ' document.querySelector(".piano-dock-tools").offsetHeight === 0'),
            'The synth should show piano keys without a redundant header');
        await evalJs(viewport + '.scrollLeft = 1400');
        const originalSource = await evalJs(`localStorage.getItem(${storageKey})`);
        const chunks = () => evalJs('window.audioChunks.length');
        const startScroll = await evalJs(viewport + '.scrollLeft');
        const midiOctave = await evalJs('document.querySelector("#song-midi-octave").value');
        const beforeDrag = await chunks();
        const dragOrigin = await position(key(60));
        const dragDestination = await position(key(64));
        await evalJs(`window.sweptNotes = [];
            new MutationObserver(changes => {
                for (const change of changes) {
                    if (change.oldValue === null) window.sweptNotes.push(Number(change.target.dataset.pianoPitch));
                }
            }).observe(document.getElementById('song-piano-keys'), {
                subtree: true, attributes: true, attributeFilter: ['data-sounding'], attributeOldValue: true,
            });`);
        const movePointer = point => send('Input.dispatchMouseEvent', {
            type: 'mouseMoved', ...point, button: 'left', buttons: 1,
        });
        const sounding = () => evalJs(`[...document.querySelectorAll('[data-piano-pitch][data-sounding]')]
            .map(key => Number(key.dataset.pianoPitch))`);
        await mouse('mousePressed', dragOrigin);
        await movePointer(dragDestination);
        assert.deepEqual(await evalJs('window.sweptNotes'), [60, 61, 62, 63, 64],
            'One fast drag should play every crossed key, including black keys');
        assert.deepEqual(await sounding(), [64], 'The current drag key should be highlighted');
        await movePointer(dragDestination);
        assert.deepEqual(await evalJs('window.sweptNotes'), [60, 61, 62, 63, 64], 'Staying on a key retriggered it');
        await until(async () => await chunks() > beforeDrag, 'The piano sweep did not produce audio');
        await movePointer(dragOrigin);
        assert.deepEqual(await evalJs('window.sweptNotes'), [60, 61, 62, 63, 64, 63, 62, 61, 60],
            'A reverse sweep must retrigger keys in order');
        await movePointer({ ...dragOrigin, y: dragOrigin.y - 60 });
        assert.deepEqual(await sounding(), [], 'Leaving the keyboard must release the last key');
        await movePointer(dragOrigin);
        assert.deepEqual((await evalJs('window.sweptNotes')).slice(-2), [60, 60], 'Reentering the same key must retrigger it');
        await mouse('mouseReleased', dragOrigin);
        assert.deepEqual(await sounding(), [], 'Releasing the pointer must clear the active key');
        assert.equal(await evalJs(viewport + '.scrollLeft'), startScroll, 'Dragging a key scrolled the keyboard');
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...dragOrigin, deltaX: 120, deltaY: 0 });
        await until(async () => await evalJs(viewport + '.scrollLeft') > startScroll + 80, 'Horizontal scrolling no longer browses higher notes');
        assert.equal(await evalJs('document.querySelector("#song-midi-octave").value'), midiOctave, 'Browsing changed the MIDI octave');
        await evalJs(viewport + '.scrollLeft = 1400');
        const before = await chunks();
        const point = await position(key(60));
        await mouse('mousePressed', point);
        await until(() => evalJs(key(60) + '?.hasAttribute("data-sounding")'), 'The pointer did not press middle C');
        await until(async () => (await chunks()) > before, 'The pointer did not play a rendered note');
        await mouse('mouseReleased', point);
        assert.equal(await evalJs(key(60) + '.hasAttribute("data-sounding")'), false);
        await keyEvent('ArrowRight', 'ArrowRight', 39);
        assert.equal(await evalJs('document.activeElement.dataset.pianoPitch'), '61');
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: 'Space', key: ' ', windowsVirtualKeyCode: 32 });
        assert.equal(await evalJs(key(61) + '.hasAttribute("data-sounding")'), true);
        await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Space', key: ' ', windowsVirtualKeyCode: 32 });
        assert.equal(await evalJs(key(61) + '.hasAttribute("data-sounding")'), false);
        await evalJs('window.dockMidi([0x90,64,91])');
        await until(() => evalJs(key(64) + '.hasAttribute("data-sounding")'), 'The dock did not show live MIDI input');
        await evalJs('window.dockMidi([0x80,64,0])');
        assert.equal(await evalJs(key(64) + '.hasAttribute("data-sounding")'), false);
        assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), originalSource, 'Audition keys edited the song');

        await evalJs(`const kit = document.querySelector('#song-preview-instrument'); kit.value = 'project:kit'; kit.dispatchEvent(new Event('change'));`);
        await until(() => evalJs(`!document.querySelector('#song-piano-edit').hidden &&
            ${key(36)}?.hasAttribute('data-mapped')`), 'The drum mapping did not align with C2');
        assert.equal(await evalJs(`(() => {
            const panel = document.querySelector('#song-piano-panel').getBoundingClientRect();
            const header = document.querySelector('#song-piano-dock-toggle').getBoundingClientRect();
            const edit = document.querySelector('#song-piano-edit').getBoundingClientRect();
            return edit.top === header.top && edit.right <= panel.right && panel.right - edit.right <= 16 &&
                document.querySelector('#song-piano-zone') === null && document.querySelector('.piano-dock-map').hidden;
        })()`), true, 'Mapped keys should have one header action and no range picker or band during audition');
        await evalJs('document.querySelector("#song-piano-edit").focus()');
        await keyEvent('Space', ' ', 32);
        await until(() => evalJs('!document.querySelector("#song-sample-staged").hidden'), 'Dock did not open a mapping draft');
        assert.equal(await evalJs('document.activeElement.id'), 'song-sample-mapping');
        assert.match(await evalJs('document.querySelector("#song-sample-zones").textContent'), /kick/i);
        assert.equal(await evalJs(dock + ' === window.originalKeyboard'), true, 'Samples remounted the persistent keyboard');

        const low = () => evalJs('document.querySelector("[data-sample=low]").valueAsNumber');
        assert.equal(await low(), 36);
        const grip = 'document.querySelector("#song-piano-range")';
        await until(() => evalJs('!' + grip + '.hidden'), 'The active sample range was not shown in the dock');
        await evalJs(grip + '.focus()');
        await keyEvent('ArrowRight', 'ArrowRight', 39);
        await until(async () => await low() === 37, 'ArrowRight did not move the sample draft');
        assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), originalSource, 'A draft range move was published');
        await until(() => evalJs(key(37) + '.hasAttribute("data-mapped")'), 'The new draft range was not shown');
        const beforeDraft = await chunks();
        await mouse('mousePressed', await position(key(37)));
        const draftPoint = await position(key(37));
        await mouse('mouseReleased', draftPoint);
        await until(async () => await chunks() > beforeDraft, 'The moved sample could not be auditioned from its draft')
            .catch(async error => { throw Error(error.message + ': ' +
                await evalJs('document.querySelector("#song-piano-audition-status").textContent') + ' | ' + pageErrors.join(' | ')); });
        const dragStart = await position(grip);
        const dragTo = await position(key(38));
        await evalJs(`window.dockPointer = [];
            for (const name of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
                ${grip}.addEventListener(name, event => window.dockPointer.push([name, event.clientX, event.clientY]));
            }`);
        assert.equal(await evalJs(`document.elementFromPoint(${dragStart.x}, ${dragStart.y}) === ${grip}`), true,
            'The draft range is blocked by another element');
        await mouse('mousePressed', dragStart);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragTo.x, y: dragStart.y, button: 'left', buttons: 1 });
        await mouse('mouseReleased', { x: dragTo.x, y: dragStart.y });
        await until(async () => await low() === 38, 'Dragging did not update the draft mapping').catch(async error => {
            throw Error(error.message + ': ' + await evalJs(grip + '.textContent') + ' | ' +
                JSON.stringify(await evalJs('window.dockPointer')) + ' | ' + await evalJs(status));
        });
        assert.equal(await evalJs('document.querySelector("#song-sample-confirm").disabled'), true, 'An overlapping range could be applied');
        await until(async () => /both cover D2/.test(await evalJs(status)), 'The overlap was not announced in the dock');
        await evalJs('document.querySelectorAll("[data-piano-move]")[0].click()');
        await until(async () => await low() === 37, 'The move button did not resolve the conflict');
        await activate('song-sample-confirm');
        await until(() => evalJs('document.querySelector("#song-sample-status").textContent.includes("Sample mapping updated")'),
            'Apply did not save the new mapping');
        await until(() => evalJs(`${key(37)}.hasAttribute('data-mapped') && !${key(36)}.hasAttribute('data-mapped')`),
            'The applied mapping was not shown on the keys');
        assert.equal(await evalJs('document.querySelector(".piano-dock-map").hidden'), true,
            'The draft range strip should close after applying the mapping');
        const { root: { nodeId } } = await send('DOM.getDocument');
        const input = await send('DOM.querySelector', { nodeId, selector: '#song-sample-file' });
        await send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [join(root, 'songwalker-drums', 'kick.wav')] });
        await until(() => evalJs(`!document.querySelector("#song-sample-staged").hidden &&
            !document.querySelector('[data-sample="detect"]').disabled`), 'Sample import did not finish preparing a draft');
        await evalJs(`const lower = document.querySelector('[data-sample=low]'); lower.value = '36';
            const upper = document.querySelector('[data-sample=high]'); upper.value = '47';
            lower.dispatchEvent(new Event('input'));`);
        await until(() => evalJs(`${grip}.textContent === 'C2–B2'`), 'The resized range draft was not shown');
        const edge = await evalJs(`(() => { const rect = ${grip}.getBoundingClientRect();
            return { x: rect.right - 3, y: rect.top + rect.height / 2 };
        })()`);
        const resizeTo = await position(key(45));
        await mouse('mousePressed', edge);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: resizeTo.x, y: edge.y, button: 'left', buttons: 1 });
        await mouse('mouseReleased', { x: resizeTo.x, y: edge.y });
        await until(() => evalJs('document.querySelector("[data-sample=high]").valueAsNumber === 45'),
            'Dragging the end did not resize the zone').catch(async error => {
            throw Error(error.message + ': ' + await evalJs(grip + '.textContent') + ' at ' +
                JSON.stringify({ edge, resizeTo }) + ' | ' + await evalJs(status));
        });
        assert.equal(await low(), 36, 'Resizing the end changed the low note');
        await activate('song-sample-cancel');
        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 780, deviceScaleFactor: 1, mobile: true });
        await activate('tab-editor');
        await evalJs('document.querySelector("#song-file-drawer").open = true');
        await until(async () => {
            const visible = await keys();
            return visible >= 12 && visible < desktopKeys;
        }, 'The narrow-screen keyboard should show fewer fixed-width keys');
        assert.equal(await evalJs(key(60) + '.getBoundingClientRect().width'), 40);
        assert.equal(await evalJs(key(61) + '.getBoundingClientRect().width'), blackWidth);
        assert.equal(await evalJs(dock + ' === window.originalKeyboard'), true, 'Switching tabs remounted the keyboard');
        assert.ok(await evalJs(`(() => { const dock = ${dock}.getBoundingClientRect();
            const scroll = document.querySelector('.workspace-scroll').getBoundingClientRect();
            return dock.y >= scroll.bottom - 1 && dock.bottom <= innerHeight && dock.right <= innerWidth;
        })()`), 'The dock must fit under the workspace on mobile');
        await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        const mobileKey = `[...document.querySelectorAll(".piano-key-white")].filter(${inView})[0]`;
        await evalJs(mobileKey + '.scrollIntoView({ block: "nearest", inline: "nearest" })');
        const touchPoint = await position(mobileKey);
        assert.equal(await evalJs(`document.elementFromPoint(${touchPoint.x}, ${touchPoint.y}) === ${mobileKey}`), true,
            'The active piano key must be reachable by touch after scrolling the dock');
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchPoint] });
        await until(() => evalJs(mobileKey + '.hasAttribute("data-sounding")'), 'Touch did not press a piano key');
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await until(() => evalJs('!(' + mobileKey + ').hasAttribute("data-sounding")'), 'Touch did not release the piano key');
        const touchKeys = offset => `[...document.querySelectorAll(".piano-key-white")].filter(${inView})[${offset}]`;
        const touchStart = await position(touchKeys(3));
        const touchDestination = await position(touchKeys(1));
        const beforeSwipe = await evalJs(viewport + '.scrollLeft');
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchStart] });
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touchDestination] });
        assert.equal(await evalJs(touchKeys(3) + '.hasAttribute("data-sounding")'), false);
        assert.equal(await evalJs(touchKeys(1) + '.hasAttribute("data-sounding")'), true, 'A touch sweep must play the crossed key');
        assert.equal(await evalJs(viewport + '.scrollLeft'), beforeSwipe, 'A touch drag scrolled the piano range');
        await send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await until(async () => (await sounding()).length === 0, 'Touch cancellation left a note held');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified mouse and touch sweeps, intermediate black keys, retriggering, horizontal scrolling, MIDI audition, and sample mapping.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_MIDI_OCTAVE_ONLY === '1') {
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `
            localStorage.setItem(${storageKey}, 'const lead = Oscillator({type:"sine", release:0.04}); part() 32; track part() { track.instrument = lead; A3@0.1 32; }');
            const port = { id: 'octave-fixture', name: 'Octave test', state: 'connected', type: 'input' };
            Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map([[port.id, port]]) }) });
            window.sendMidi = bytes => port.onmidimessage({ data: Uint8Array.from(bytes), timeStamp: performance.now() });
            window.observedPitch = 0;
            let octaveOffset = 0, octavePrevious = 0, octaveCrossing = -1;
            const octaveStart = AudioBufferSourceNode.prototype.start;
            AudioBufferSourceNode.prototype.start = function (...args) {
                if (this.buffer?.numberOfChannels === 1 && this.buffer.length === 256) {
                    for (const sample of this.buffer.getChannelData(0)) {
                        if (octavePrevious <= 0 && sample > 0) {
                            const period = octaveOffset - octaveCrossing;
                            if (octaveCrossing >= 0 && period > 1 && period <= 256) {
                                window.observedPitch = this.buffer.sampleRate / period;
                            }
                            octaveCrossing = octaveOffset;
                        }
                        octavePrevious = sample;
                        octaveOffset++;
                    }
                }
                return octaveStart.apply(this, args);
            };`
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?midi-octave' });
        await until(() => evalJs('window.musicPlayAttached'), 'MIDI octave fixture did not initialize');
        await evalJs('document.querySelector("#tab-settings").click(); document.querySelector("#song-midi-connect").click()');
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "octave-fixture"'), 'MIDI did not connect')
            .catch(async error => { throw Error(error.message + ': ' + await evalJs('document.querySelector("#song-midi-status").textContent') +
                ' | ' + pageErrors.join(' | ')); });
        const changeView = name => evalJs(`document.querySelector('#tab-editor').click();
            { const view = document.querySelector('#song-view'); view.value = ${JSON.stringify(name)};
              view.dispatchEvent(new Event('change')); }`);
        const octave = 'document.querySelector("#song-midi-octave")';
        const setOctave = value => evalJs(`${octave}.value = '${value}'; ${octave}.dispatchEvent(new Event('change'))`);
        const source = () => evalJs(`localStorage.getItem(${storageKey})`);
        await click('tab-instruments');
        assert.equal(await evalJs(octave + '.value'), '0');
        assert.deepEqual(await evalJs(`[...${octave}.options].map(option => option.value)`),
            ['-4', '-3', '-2', '-1', '0', '1', '2', '3', '4']);
        assert.ok(await evalJs(octave + '.closest(".transport-actions").contains(document.querySelector("#song-midi-quick-connect"))'));
        await evalJs('window.sendMidi([0x90,60,100])');
        await until(() => evalJs('Math.abs(window.observedPitch - 261.63) < 5'), 'Default octave changed the controller register');
        await evalJs('window.sendMidi([0x80,60,0]); document.querySelector("#song-midi-edit").focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        }
        assert.equal(await evalJs('document.activeElement.id'), 'song-midi-octave');
        await setOctave(1);
        await sleep(500);
        await evalJs('window.sendMidi([0x90,60,100])');
        await until(() => evalJs('Math.abs(window.observedPitch - 523.25) < 5'), 'C4 with +1 did not sound as C5');
        await setOctave(2);
        await evalJs('window.sendMidi([0x80,60,0])');
        await sleep(550);
        const afterRelease = await evalJs('window.audioChunks.length');
        await sleep(160);
        assert.equal(await evalJs('window.audioChunks.length'), afterRelease, 'A note held during an octave shift did not release');

        await changeView('tracker');
        await until(() => evalJs('Boolean(document.querySelector("#tracker-grid td[data-instrument]"))'), 'Tracker did not load');
        await evalJs('document.querySelector("#tracker-grid td[data-instrument]").click(); document.querySelector("#song-record").click()');
        await until(() => evalJs('document.querySelector("#song-record-status").textContent.startsWith("Recording into")'),
            'Recording did not start');
        await evalJs('window.sendMidi([0x90,64,103])');
        await until(async () => /E6\*103/.test(await source()), 'Recording did not use the +2 octave offset');
        await setOctave(1);
        await evalJs('window.sendMidi([0x80,64,0]); window.sendMidi([0x90,65,101])');
        await until(async () => /F5\*101/.test(await source()), 'The next recorded note did not use the new octave');
        await evalJs('window.sendMidi([0x80,65,0]); document.querySelector("#stop-btn").click()');
        assert.match(await source(), /E6\*103/);
        assert.match(await source(), /F5\*101/);
        await send('Page.reload');
        await until(() => evalJs('window.musicPlayAttached && ' + octave + '.value === "1"'), 'MIDI octave did not survive reload');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified the transport octave dropdown, the controller register at zero, shifted notes, recording, and persistence.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_MIDI_ONLY === '1') {
        const fixture = 'song.beatsPerMinute = 120; part() 8; track part() { track.instrument = "saw"; C4@1 1 E4@1 1 G4@1 1 5 } const spare = Oscillator({type:"triangle", cutoff:64}); const alias = spare;';
        await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `localStorage.setItem(${storageKey}, ${JSON.stringify(fixture)});
                const port = {id: "usb-fixture", name: "SINCO SMK25-Master", state: "connected", type: "input"};
                const other = {id: "other-fixture", name: "Second MIDI input", state: "connected", type: "input"};
                const access = { inputs: new Map([[port.id, port], [other.id, other]]) };
                Object.defineProperty(navigator, "requestMIDIAccess", { value: async () => access });
                window.testMidi = (data, unselected = false) => (unselected ? other : port).onmidimessage({
                    data: Uint8Array.from(data), timeStamp: performance.now()
                });
                window.disconnectMidi = () => {
                    for (const device of [port, other]) {
                        device.state = 'disconnected';
                        access.onstatechange({port: device});
                    }
                };`
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?midi-automation' });
        await until(() => evalJs('window.musicPlayAttached'), 'MIDI fixture failed to initialize');
        const quantizeToggle = 'document.querySelector("#song-record-quantize")';
        assert.equal(await evalJs(quantizeToggle + '.closest(".transport-actions") !== null'), true);
        assert.equal(await evalJs(quantizeToggle + '.getAttribute("aria-pressed")'), 'false');
        await evalJs(quantizeToggle + '.focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        assert.equal(await evalJs(quantizeToggle + '.getAttribute("aria-pressed")'), 'true');
        assert.equal(await evalJs(quantizeToggle + '.querySelector("span").textContent'), '1/16');
        assert.equal(await evalJs('localStorage.getItem("songwalker.record.quantize")'), 'on');
        await evalJs(quantizeToggle + '.click()');
        assert.equal(await evalJs(quantizeToggle + '.getAttribute("aria-pressed")'), 'false');
        assert.equal(await evalJs('localStorage.getItem("songwalker.record.quantize")'), 'off');
        await chooseCommand('Open MIDI settings');
        assert.equal(await evalJs('document.activeElement.id'), 'song-midi-connect');
        await evalJs(`document.querySelector('#song-midi-connect').click()`);
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "usb-fixture"'), 'SMK25 Master was not selected');
        const midiActivity = () => evalJs('document.querySelector("#song-midi-activity").textContent');
        assert.match(await evalJs('document.querySelector("#song-midi-connection").textContent'), /Listening on SINCO SMK25-Master/);
        const silent = await evalJs('window.audioChunks.length');
        await evalJs('window.testMidi([0x92, 60, 95], true); window.testMidi([0xf8]);');
        await until(async () => (await midiActivity()).includes('2 events'), 'MIDI activity did not count note and clock events');
        assert.match(await midiActivity(), /Second MIDI input \(unselected\) · Ch 3 · Note on C4 · Velocity 95/);
        assert.equal(await evalJs('window.audioChunks.length'), silent, 'MIDI from an unselected input reached playback');
        assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), fixture);
        await evalJs('window.testMidi([0x91, 64, 0]);');
        await until(async () => (await midiActivity()).includes('Ch 2 · Note off E4 · Velocity 0'),
            'Velocity zero was not reported as Note off');
        await evalJs('window.testMidi([0xb2, 42, 55]);');
        await until(async () => (await midiActivity()).includes('Ch 3 · CC 42 · 55'), 'MIDI CC was not reported');

        await evalJs(`var picker = document.querySelector('#song-midi-mode');
            picker.value = 'step'; picker.dispatchEvent(new Event('change'));
            document.querySelector('#tab-editor').click();`);
        await until(() => evalJs('Boolean(document.querySelector("#tracker-grid td[data-instrument]"))'), 'Tracker did not open for Step Entry');
        await evalJs(`document.querySelector('#tracker-grid td[data-instrument]').focus();
            window.testMidi([0x90, 61, 85]); window.testMidi([0x90, 66, 96]); window.testMidi([0x80, 61, 0]);`);
        assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), fixture);
        await evalJs('window.testMidi([0x80, 66, 0])');
        await until(() => evalJs(`localStorage.getItem(${storageKey}).includes("C#4") &&
            localStorage.getItem(${storageKey}).includes("F#4")`), 'Step chord did not commit together');
        await evalJs(`document.querySelector('#tracker-grid td[data-instrument]').click()`);
        for (let row = 0; row < 4; row++) {
            await send('Input.dispatchKeyEvent', {
                type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 8,
            });
        }
        await evalJs(`var picker = document.querySelector('#song-midi-mode');
            picker.value = 'replace'; picker.dispatchEvent(new Event('change'));
            window.testMidi([0x90, 62, 85]); window.testMidi([0x80, 62, 0]);`);
        await until(() => evalJs(`localStorage.getItem(${storageKey}).includes("D4") &&
            localStorage.getItem(${storageKey}).includes("E4")`), 'The first replacement changed the next position');
        await evalJs(`window.testMidi([0x90, 65, 90]); window.testMidi([0x80, 65, 0]);`);
        await until(() => evalJs(`localStorage.getItem(${storageKey}).includes("F4") &&
            !localStorage.getItem(${storageKey}).includes("E4")`), 'Replace did not advance to the next position').catch(async error => {
            throw Error(error.message + ': ' + await evalJs(`localStorage.getItem(${storageKey})`));
        });
        await evalJs(`document.querySelector('#tab-settings').click();
            var picker = document.querySelector('#song-midi-mode');
            picker.value = 'audition'; picker.dispatchEvent(new Event('change'));
            document.querySelector('#song-midi-parameter').value = 'cutoff';
            document.querySelector('#song-midi-learn').click();
            window.testMidi([0xa0, 38, 63]);
            document.querySelector('#song-midi-write').checked = true;
            document.querySelector('#tab-editor').click();
            document.querySelector('#song-record').click();`);
        await until(() => evalJs('document.querySelector("#song-record-status").textContent.startsWith("Recording into")'),
            'Automation recording did not arm');
        await evalJs(`window.testMidi([0x90, 38, 100]); window.testMidi([0xa0, 38, 32]);`);
        const beforeSweep = await evalJs('Number(document.querySelector("#song-seek").value)');
        await until(() => evalJs('Number(document.querySelector("#song-seek").value) > ' + (beforeSweep + 0.25)),
            'Playback did not advance during the automation take');
        await evalJs(`window.testMidi([0xa0, 38, 96]); window.testMidi([0x80, 38, 0]); document.querySelector('#stop-btn').click();`);
        await until(() => evalJs(`localStorage.getItem(${storageKey}).includes('track.automation')`),
            'The pad gesture did not save as a curve').catch(async error => {
                throw Error(error.message + ': ' + await evalJs(`['song-record-status', 'song-edit-status', 'status-errors'].map(id => document.getElementById(id).textContent).join(' | ')`));
            });
        const automated = await evalJs(`localStorage.getItem(${storageKey})`);
        assert.match(automated, /cutoff: \[.*32.*96/);
        assert.doesNotMatch(automated, /D2\*100/, 'Automation-only pad must suppress its note');
        await evalJs(`document.querySelector('#song-automation-lanes').open = true`);
        await until(() => evalJs('document.querySelector("#song-automation-curve").value === "cutoff" && document.querySelector("#song-automation-point").options.length >= 2'),
            'Automation points did not render');
        const setSongView = value => evalJs(`(() => {
            document.querySelector('#tab-editor').click();
            const select = document.querySelector('#song-view');
            select.value = ${JSON.stringify(value)};
            select.dispatchEvent(new Event('change'));
        })()`);
        const persistedSource = () => evalJs(`localStorage.getItem(${storageKey})`);
        await click('tab-instruments');
        assert.equal(await evalJs('document.querySelector("#tab-instruments").getAttribute("aria-selected")'), 'true');
        assert.equal(await evalJs('document.querySelector("#panel-instruments").hidden'), false);
        assert.equal(await evalJs('document.querySelector("#panel-editor").hidden'), true);
        await evalJs(`document.querySelector('#sound-tab-instruments').focus()`);
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        assert.equal(await evalJs('document.activeElement.id'), 'sound-tab-samples');
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
        assert.equal(await evalJs('document.activeElement.id'), 'sound-tab-effects');
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
        assert.equal(await evalJs('document.activeElement.id'), 'sound-tab-instruments');
        assert.ok(await evalJs(`[...document.querySelector('#song-preview-instrument').options].some(option => option.value === 'project:alias')`));
        await evalJs(`const instrument = document.querySelector('#song-preview-instrument');
            instrument.value = 'project:spare'; instrument.dispatchEvent(new Event('change'));
            const mode = document.querySelector('#song-midi-mode');
            mode.value = 'step'; mode.dispatchEvent(new Event('change'));`);
        const beforeAudition = await evalJs('window.audioChunks.length');
        await evalJs('window.testMidi([0x90, 72, 90]);');
        await until(() => evalJs('window.audioChunks.length > ' + beforeAudition), 'The unused instrument did not audition');
        await evalJs('window.testMidi([0x80, 72, 0]); window.testMidi([0xb0, 7, 80]);');
        assert.equal(await persistedSource(), automated, 'Preview changed the song with Step active');
        if (process.env.SONGWALKER_TEST_MODERN_CATALOG === '1') {
            const beforeFactory = await evalJs('window.audioChunks.length');
            await evalJs(`document.querySelector('#song-factory-preset').dispatchEvent(new Event('change'));
                window.testMidi([0x90, 72, 86]);`);
            assert.match(await evalJs('document.querySelector("#song-preview-instrument").value'), /^factory:/);
            await until(() => evalJs('window.audioChunks.length > ' + beforeFactory), 'The factory instrument did not audition');
            await evalJs('window.testMidi([0x80, 72, 0]);');
            assert.equal(await persistedSource(), automated, 'Factory preview changed the song');
        }
        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 780, deviceScaleFactor: 1, mobile: true });
        await until(() => evalJs(`(() => {
            const r = document.querySelector('#song-instrument-rack .instrument-rack-name').getBoundingClientRect();
            return r.width >= 24 && r.right <= innerWidth;
        })()`), 'The instrument picker overflowed at a narrow width');
        await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 860, deviceScaleFactor: 1, mobile: false });
        await setSongView('tracker');
        await evalJs(`document.querySelector('#tracker-grid td[data-instrument]').focus();
            document.querySelector('#song-record').click();`);
        await until(() => evalJs('document.querySelector("#song-record-status").textContent.startsWith("Recording into")'),
            'Recording did not start before the view switch');
        await evalJs('window.testMidi([0x90, 67, 77]);');
        await until(() => evalJs(`localStorage.getItem(${storageKey}).includes("G4*77")`), 'A note did not reach Code before release');
        assert.equal(await evalJs('document.querySelector("#song-undo").disabled'), true);
        await click('tab-instruments');
        const beforePreview = await persistedSource();
        await evalJs('window.testMidi([0x80, 67, 0]); window.testMidi([0x90, 73, 99]); window.testMidi([0x80, 73, 0]);');
        assert.equal(await persistedSource(), beforePreview, 'Audition wrote notes into the active take');
        assert.equal(await evalJs('document.querySelector("#song-record").hasAttribute("data-recording")'), true);
        await setSongView('arrange');
        await evalJs('window.testMidi([0x90, 69, 91]); window.testMidi([0x80, 69, 0]);');
        await until(async () => /A4\*91/.test(await persistedSource()), 'Recording did not resume in Arrange').catch(async error => {
            const details = await evalJs(`['song-record-status', 'song-edit-status', 'status-errors']
                .map(id => document.getElementById(id).textContent).join(' | ')`);
            throw Error(error.message + ': ' + details);
        });
        await evalJs('document.querySelector("#stop-btn").click(); document.querySelector("#song-undo").click();');
        assert.equal(await persistedSource(), automated, 'One Undo did not remove the entire take');
        assert.deepEqual(pageErrors, []);
        await evalJs('window.disconnectMidi()');
        await until(() => evalJs('document.querySelector("#song-midi-connection").textContent.includes("No MIDI devices connected")'),
            'MIDI status did not report disconnected devices');
        assert.equal(await midiActivity(), '');
        console.log('Chrome verified MIDI Step, Replace, automation, unused-instrument preview and one live take across view changes.');
        break browserSuite;
    }
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?pitch-target-test' });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector("#song-view")'), 'The pitched phrase did not load');
    const setView = value => evalJs('var pitchTestView = document.querySelector("#song-view"); pitchTestView.value = ' +
        JSON.stringify(value) + '; pitchTestView.dispatchEvent(new Event("change"));');
    await setView('piano');
    const pitchedNote = JSON.stringify('.piano-roll-note[aria-label^="F4, beat 3"]');
    await until(() => evalJs('Boolean(document.querySelector(' + pitchedNote + '))'), 'The Piano Roll did not show the sounding pitch');
    await evalJs('document.querySelector(' + pitchedNote + ').focus();');
    for (const type of ['rawKeyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', { type, key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    }
    const editedNote = JSON.stringify('.piano-roll-note[aria-label^="F#4, beat 3"]');
    await until(() => evalJs('localStorage.getItem(' + storageKey + ').includes("A#4@0.5") && document.activeElement.matches(' +
        editedNote + ')'), 'Keyboard edit did not update the written pitch and keep focus on the sounding note');
    await setView('tracker');
    const trackerPitch = JSON.stringify('#tracker-grid td[aria-label*="F#4"]');
    await until(() => evalJs('Boolean(document.querySelector(' + trackerPitch + '))'), 'Tracker did not reflect the sounding pitch');
    console.log('Chrome verified sounding pitches in both visual editors and keyboard editing on a transposed call.');
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?tracker-scroll-test' });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector("#song-grid button")'), 'The long Tracker fixture did not compile');
    await evalJs(`const view = document.querySelector('#song-view'); view.value = 'tracker'; view.dispatchEvent(new Event('change'));`);
    assert.ok(await evalJs(`Number(document.querySelector('#tracker-grid').getAttribute('aria-rowcount')) > 4000 &&
        document.querySelectorAll('#tracker-grid [data-tracker-row]').length < 55`));
    assert.ok(await evalJs(`!document.querySelector('#song-advanced').checked &&
        [...document.querySelectorAll('[data-editor-advanced]')].every(section => section.hidden) &&
        document.querySelector('#tracker-grid thead th').textContent === 'Beat' &&
        document.querySelector('#tracker-grid thead th').offsetWidth < 112 &&
        document.querySelector('#tracker-grid [data-tracker-row="1"] th').textContent === '1¼' &&
        document.querySelector('#tracker-grid [data-tracker-row="2"] th').getAttribute('aria-label') === 'Beat 1.5' &&
        document.querySelector('#tracker-grid td[data-row="0"]').textContent === 'C4(½)'`),
        'Simple Tracker must start with compact fraction and pitch labels, and hide advanced tools');
    await evalJs('document.querySelector("#tab-settings").click(); document.querySelector("#song-advanced").focus()');
    assert.equal(await evalJs('document.activeElement.closest("#panel-settings") !== null && ' +
        'document.activeElement.labels[0].textContent.trim() === "Show advanced editor controls"'), true);
    for (const type of ['rawKeyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    }
    assert.equal(await evalJs('localStorage.getItem("songwalker.editor-advanced")'), 'true');
    await evalJs('document.querySelector("#tab-editor").click()');

    assert.ok(await evalJs(`document.querySelector('#tracker-scroll').getBoundingClientRect().bottom <=
        document.querySelector('#song-range-tools').getBoundingClientRect().top &&
        document.querySelector('#tracker-edit').getBoundingClientRect().top >=
        document.querySelector('#song-range-tools').getBoundingClientRect().bottom`));
    const keyInTracker = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
        for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers });
    };
    await evalJs('document.querySelector("#tracker-scroll").scrollTop = 25 * 30');
    await until(() => evalJs(`document.querySelector('#tracker-grid td[data-row="31"][data-column="0"]') &&
        document.querySelector('#tracker-grid tr[data-tracker-row="32"]')?.getAttribute('aria-rowindex') === '34'`),
        'Scrolling to the old boundary did not render adjacent absolute rows');
    await evalJs('document.querySelector(\'#tracker-grid td[data-row="31"][data-column="0"]\').click()');
    await keyInTracker('ArrowDown', 'ArrowDown', 40, 8);
    assert.ok(await evalJs(`document.activeElement.dataset.row === '32' &&
        [...document.querySelectorAll('#tracker-grid [aria-selected="true"]')].map(cell => cell.dataset.row).join() === '31,32'`));
    await evalJs('document.querySelector("#tracker-scroll").scrollTop = 2400');
    await until(() => evalJs(`document.activeElement.id === 'tracker-grid' && !document.querySelector('#tracker-grid td[data-row="32"]')`),
        'Scrolling the active cell out of the window lost grid focus');
    await evalJs('document.querySelector("#tracker-scroll").scrollTop = 25 * 30');
    await until(() => evalJs(`document.activeElement.dataset.row === '32' &&
        [...document.querySelectorAll('#tracker-grid [aria-selected="true"]')].map(cell => cell.dataset.row).join() === '31,32'`),
        'The edit cursor and selection did not survive recycling rows');
    await evalJs('document.querySelector("#tracker-edit").click()');
    await keyInTracker('z', 'KeyZ', 90);
    await until(() => evalJs(`localStorage.getItem(${storageKey}) !== ${JSON.stringify(continuousTrackerSong)}`),
        'Step entry after the boundary did not update the source');
    await evalJs('document.querySelector("#song-undo").click(); document.querySelector("#play-btn").focus(); document.querySelector("#play-btn").click();');
    await until(() => evalJs(`localStorage.getItem(${storageKey}) === ${JSON.stringify(continuousTrackerSong)} &&
        window.audioChunks.length > 0 && document.querySelector('#tracker-grid [data-playing]')`), 'Undo or Tracker playback did not settle');
    const wheelAt = await evalJs(`(() => { const rect = document.querySelector('#tracker-scroll').getBoundingClientRect();
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...wheelAt, deltaX: 0, deltaY: 1300 });
    await until(() => evalJs('!document.querySelector("#tracker-return-playhead").hidden && document.querySelector("#tracker-scroll").scrollTop > 700'),
        'Scrolling while playing did not pause follow');
    const scrollDuringBrowse = await evalJs('document.querySelector("#tracker-scroll").scrollTop');
    const transportBeforeReturn = await evalJs('document.querySelector("#song-seek").valueAsNumber');
    const selectionBeforeMode = await evalJs(`[...document.querySelectorAll('#tracker-grid [aria-selected="true"]')].map(cell => cell.dataset.row).join()`);
    await evalJs('document.querySelector("#song-advanced").click()');
    assert.equal(await evalJs(`[...document.querySelectorAll('#tracker-grid [aria-selected="true"]')].map(cell => cell.dataset.row).join()`), selectionBeforeMode);
    assert.equal(await evalJs('document.querySelector("#tracker-scroll").scrollTop'), scrollDuringBrowse);
    assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), continuousTrackerSong);
    assert.equal(await evalJs('document.querySelector("#song-play-label").textContent'), 'Pause');
    await evalJs('document.querySelector("#song-advanced").click()');

    await until(() => evalJs('document.querySelector("#song-seek").valueAsNumber > ' + transportBeforeReturn), 'Browsing interrupted playback');
    assert.equal(await evalJs('document.querySelector("#tracker-scroll").scrollTop'), scrollDuringBrowse);
    await evalJs('document.querySelector("#tracker-return-playhead").click()');
    await until(() => evalJs(`document.querySelector('#tracker-scroll').scrollTop < ${scrollDuringBrowse} &&
        document.querySelector('#tracker-return-playhead').hidden && document.activeElement.id === 'song-follow'`),
        'Return to playhead did not resume following and restore focus');
    assert.ok(await evalJs('document.querySelector("#song-seek").valueAsNumber >= ' + transportBeforeReturn));
    await evalJs('document.querySelector("#stop-btn").click(); document.querySelector("#song-next").click()');
    await until(() => evalJs(`document.querySelector('#tracker-grid td[data-row="33"][data-column="0"]')?.tabIndex === 0`),
        'Following playback or jumping changed the edit cursor');
    console.log('Chrome verified continuous Tracker scrolling, cross-boundary selection and step entry, bounded rows, and playback follow.');
    if (process.env.SONGWALKER_TRACKER_SCROLL_TEST === 'only') break browserSuite;
    if (process.env.SONGWALKER_TEST_MODERN_CATALOG === '1') {
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?example=additive-keys' });
        await until(() => evalJs('window.musicPlayAttached && document.querySelector("#save-btn").textContent === "Download .swa"'),
            'The additive example did not open as an archive');
        await evalJs(`const view = document.querySelector('#song-view'); view.value = 'piano'; view.dispatchEvent(new Event('change'));
            document.querySelector('.piano-roll-note').click(); document.querySelector('#play-btn').click();`);
        await until(() => evalJs('document.querySelector("#song-play-label").textContent === "Pause"'),
            'The additive archive did not play');
        const beforePreview = await evalJs('Number(document.querySelector("#song-seek").value)');
        await evalJs(`document.querySelector('#tab-instruments').click();
            const family = document.querySelector('#song-factory-family');
            family.value = 'additive'; family.dispatchEvent(new Event('change'));
            document.querySelector('#song-factory-preview').click();`);
        await until(() => evalJs('document.querySelector("#song-factory-status").textContent === "Playing preview."'),
            'The preset preview did not sound');
        await until(() => evalJs('Number(document.querySelector("#song-seek").value) > ' + beforePreview), 'Preview interrupted the song');
        assert.equal(await evalJs('document.querySelector("#song-play-label").textContent'), 'Pause');
        await evalJs(`document.querySelector('#stop-btn').click();
            document.querySelector('#song-factory-preset').value = 'Tidal Pad';
            document.querySelector('#song-factory-use').click();`);
        await until(() => evalJs('document.querySelector("#song-factory-status").textContent === "Applied Tidal Pad."'),
            'A preset could not be applied to the additive archive');
        await evalJs(`document.querySelector('#tab-editor').click(); document.querySelector('#song-undo').click();
            document.querySelector('#play-btn').click();`);
        await until(() => evalJs('document.querySelector("#song-play-label").textContent === "Pause"'),
            'Undo did not restore the prior preset and playable archive');
        assert.equal(await evalJs('document.querySelector("#status-errors").textContent'), '');
        assert.equal(await evalJs('document.querySelector("#status-warnings").textContent'), '');
        await evalJs('document.querySelector("#stop-btn").click()');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        await evalJs(`document.querySelector('#tab-instruments').click();
            document.querySelector('#song-factory-bank summary').focus();`);
        assert.ok(await evalJs(`document.activeElement === document.querySelector('#song-factory-bank summary')`),
            'The mix disclosure must be focusable at phone width');
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', windowsVirtualKeyCode: 32 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        await until(() => evalJs(`document.querySelector('#song-factory-bank details').open`),
            'Mix recipes did not open from the keyboard at phone width');
        assert.ok(await evalJs(`[...document.querySelectorAll('#song-factory-bank button, #song-factory-bank select')]
            .every(control => {
                const rect = control.getBoundingClientRect();
                return rect.width > 0 && rect.left >= 0 && rect.right <= window.innerWidth;
            })`), 'The factory bank controls must fit on a phone');
        await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 860, deviceScaleFactor: 1, mobile: false });
        console.log('Chrome verified factory filtering, independent preview, archive assignment, Undo, and phone-width keyboard access.');
    }
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?configuration-test' });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector("[aria-label=\'Edit roundedBass oscillator\']")'),
        'Inline configuration controls were not attached');
    const bass = '[aria-label="Edit roundedBass oscillator"]';
    const disclose = '[aria-label="Source for glassLead oscillator"]';
    await until(async () => {
        const rootForConfiguration = (await send('DOM.getDocument')).root.nodeId;
        const { nodeId } = await send('DOM.querySelector', { nodeId: rootForConfiguration, selector: bass });
        if (!nodeId) return false;
        const { nodes } = await send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
        return nodes.some(node => !node.ignored && node.role?.value === 'button' &&
            node.name?.value === 'Edit roundedBass oscillator');
    }, 'The inline edit button was absent from the accessibility tree');
    const draft = () => evalJs(`localStorage.getItem(${storageKey})`);
    const originalConfiguration = await draft();
    await until(() => evalJs(`document.querySelector(${JSON.stringify(disclose)})?.getAttribute('aria-expanded') === 'false'`),
        'Long configuration did not start collapsed');
    const kitDisclose = '[aria-label="Source for kit kit aliases"]';
    const visibleClosing = (selector, text) => evalJs(`(() => {
        const button = document.querySelector(${JSON.stringify(selector)});
        const brace = button?.nextElementSibling;
        return brace?.dataset.foldDelimiter === 'closing' && brace.textContent === ${JSON.stringify(text)} &&
            !brace.hidden && brace.getAttribute('aria-hidden') === 'true' &&
            brace.getBoundingClientRect().left >= button.getBoundingClientRect().right &&
            brace.getBoundingClientRect().bottom > button.getBoundingClientRect().top;
    })()`);
    await until(() => visibleClosing(disclose, '})'), 'Collapsed oscillator must show its closing delimiters')
        .catch(async error => { throw Error(error.message + ': ' + JSON.stringify(await evalJs(`(() => {
            const button = document.querySelector(${JSON.stringify(disclose)});
            const brace = button?.nextElementSibling;
            return { widget: button?.parentElement.outerHTML, button: button?.getBoundingClientRect().toJSON(), brace: brace?.getBoundingClientRect().toJSON() };
        })()`))); });
    await until(() => visibleClosing(kitDisclose, '}'), 'Collapsed kit must show its closing brace');
    assert.ok(await evalJs(`[...document.querySelectorAll('.view-line')].some(line => line.textContent.includes('Oscillator({'))`),
        'The written opening brace must remain visible');
    await evalJs(`document.querySelector(${JSON.stringify(disclose)}).focus()`);
    const toggleByKey = async (key, code, windowsVirtualKeyCode) => {
        for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode });
    };
    await toggleByKey('Enter', 'Enter', 13);
    await until(() => evalJs(`document.activeElement.matches(${JSON.stringify(disclose)}) &&
        document.activeElement.getAttribute('aria-expanded') === 'true' &&
        document.activeElement.nextElementSibling.hidden`), 'Enter must expand the source and keep focus on the disclosure');
    await toggleByKey(' ', 'Space', 32);
    await until(() => visibleClosing(disclose, '})'), 'Space must restore the collapsed line with a visible closer');
    const inlineSource = '[aria-label="Source for roundedBass oscillator"]';
    const configuredBass = configurationExample.split('\n').find(line => line.startsWith('const roundedBass = '))
        .replace('const roundedBass = ', '');
    const inlineState = closed => evalJs(`(() => {
        const disclosure = document.querySelector(${JSON.stringify(inlineSource)});
        const line = [...document.querySelectorAll('.view-line')].find(line => line.textContent.includes('roundedBass'));
        if (!line || disclosure?.getAttribute('aria-expanded') !== '${!closed}') return false;
        const text = [...line.firstElementChild.children].filter(token => getComputedStyle(token).display !== 'none')
            .map(token => token.textContent).join('').replaceAll('\\u00A0', ' ');
        const expected = ${JSON.stringify(closed ? 'Oscillator({ … });' : configuredBass)};
        return text.includes(expected);
    })()`);
    await until(() => inlineState(true), 'Inline instrument should start collapsed with both source braces visible')
        .catch(async error => { throw Error(error.message + ': ' + JSON.stringify(await evalJs(`({
            button: document.querySelector(${JSON.stringify(inlineSource)})?.outerHTML,
            line: [...document.querySelectorAll('.view-line')].find(line => line.textContent.includes('roundedBass'))?.outerHTML
        })`))); });
    await evalJs(`document.querySelector(${JSON.stringify(inlineSource)}).focus()`);
    await toggleByKey('Enter', 'Enter', 13);
    await until(() => inlineState(false), 'Enter should reveal the complete single-line object');
    assert.ok(await evalJs(`document.activeElement.matches(${JSON.stringify(inlineSource)})`));
    await toggleByKey(' ', 'Space', 32);
    await until(() => inlineState(true), 'Space should collapse the object again');
    await evalJs(`document.querySelector('#song-expand-settings').click()`);
    await until(() => inlineState(false), 'Expand configuration should include single-line instrument objects');
    await evalJs(`document.querySelector('#song-fold-settings').click()`);
    await until(() => inlineState(true), 'Fold configuration should include single-line instrument objects');
    assert.equal(await draft(), originalConfiguration);
    await evalJs(`document.querySelector(${JSON.stringify(bass)}).focus()`);
    assert.equal(await evalJs('document.activeElement.getAttribute("aria-label")'), 'Edit roundedBass oscillator');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(() => evalJs(`document.activeElement.id === 'configuration-title' &&
        Boolean(document.querySelector('#song-visual .configuration-form') && document.querySelector('#song-workspace > #song-code')?.getBoundingClientRect().width)`), 'Keyboard edit did not open beside Code')
        .catch(async error => { throw Error(error.message + ': ' + JSON.stringify(await evalJs(`({
            focus: document.activeElement.outerHTML.slice(0, 160), title: document.querySelector('#configuration-title')?.textContent,
            layout: document.querySelector('.configuration-layout')?.className, selected: document.querySelector('[role=tab][aria-selected=true]')?.id
        })`)) + '\n' + pageErrors.join('\n')); });
    await evalJs(`document.querySelector('#song-oscillator-controls label:nth-of-type(2) input').value = '0.42';
        document.querySelector('#song-oscillator-controls label:nth-of-type(3) input').value = '0.12';`);
    assert.equal(await draft(), originalConfiguration);
    await send('Emulation.setDeviceMetricsOverride', { width: 540, height: 860, deviceScaleFactor: 1, mobile: false });
    await until(() => evalJs('document.querySelector("#song-code").hidden && document.querySelector("#song-visual .configuration-form")'),
        'The narrow form did not occupy the pane');
    assert.equal(await evalJs(`document.querySelector('#song-oscillator-controls label:nth-of-type(2) input').value`), '0.42');
    await evalJs(`[...document.querySelectorAll('.configuration-form button')].find(button => button.textContent === 'Apply').click()`);
    await until(() => evalJs(`document.querySelector('#tab-editor').getAttribute('aria-selected') === 'true' &&
        document.querySelector('#song-code').contains(document.activeElement)`), 'Apply did not restore keyboard focus to Code').catch(async error => {
        throw Error(error.message + ': ' + JSON.stringify(await evalJs(`({
            focus: document.activeElement.id || document.activeElement.className,
            hidden: document.querySelector('#song-code').hidden,
            form: document.querySelector('.configuration-form [role=status]')?.textContent,
            edit: document.querySelector('#song-edit-status').textContent
        })`)));
    });
    assert.match(await draft(), /const roundedBass = Oscillator\(\{[\s\S]*?gain: 0.42,[\s\S]*?attack: 0.12/);
    const modifiersForConfiguration = await evalJs('navigator.platform.includes("Mac") ? 12 : 10');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: modifiersForConfiguration });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: modifiersForConfiguration });
    await until(() => evalJs('document.querySelector("#configuration-title")?.textContent === "Edit roundedBass oscillator"'),
        'The editor shortcut did not reopen the configuration at the caret').catch(async error => {
        throw Error(error.message + ': ' + JSON.stringify(await evalJs(`({
            focus: document.activeElement.outerHTML.slice(0, 240),
            view: document.querySelector('#song-view').value,
            visualHidden: document.querySelector('#song-visual').hidden,
            title: document.querySelector('#configuration-title')?.textContent,
            error: document.querySelector('#song-edit-status').textContent
        })`)) + '\n' + pageErrors.join('\n'));
    });
    await evalJs(`[...document.querySelectorAll('.configuration-form button')].find(button => button.textContent === 'Cancel').click()`);
    await evalJs('document.querySelector("#song-undo").click()');
    assert.equal(await draft(), originalConfiguration, 'One undo must restore the configuration');
    await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 860, deviceScaleFactor: 1, mobile: false });
    await until(() => evalJs('!!document.querySelector(".configuration-inline [aria-label=\'Edit Workshop library\']")'), 'Library edit did not return after undo');
    await evalJs('document.querySelector("[aria-label=\'Edit Workshop library\']").click()');
    await evalJs(`document.querySelector('.configuration-fields input').value = 'House';
        [...document.querySelectorAll('.configuration-form button')].find(button => button.textContent === 'Apply').click()`);
    await until(async () => (await draft())?.includes('library("House",'), 'The library rename was not applied');
    assert.match(await draft(), /loadPreset\("House\/Workshop Kit"\)/);
    await evalJs('document.querySelector("[aria-label=\'Edit kit preset\']").click()');
    await until(() => evalJs('[...document.querySelectorAll(".configuration-fields select option")].some(option => option.textContent === "Workshop Kit")'),
        'The pinned preset list was not available');
    await evalJs(`[...document.querySelectorAll('.configuration-form button')].find(button => button.textContent === 'Cancel').click()`);
    await evalJs('document.querySelector("[aria-label=\'Edit kit kit aliases\']").click()');
    await until(() => evalJs('document.querySelector("#song-kit-rows select")?.options.length > 1'), 'The kit did not show its sample voices');
    assert.match(await evalJs('document.querySelector("#song-kit-rows select").textContent'), /Kick.*mapped/);
    await evalJs(`document.querySelector('#song-kit-rows input').value = 'thump';
        [...document.querySelectorAll('.configuration-form button')].find(button => button.textContent === 'Apply').click()`);
    await until(async () => (await draft())?.includes('"thump"'), 'Kit aliases were not applied');
    assert.match(await draft(), /\bthump\*\d+/);
    console.log('Chrome verified inline folding, keyboard editing, responsive drafts, atomic Undo, library and kit edits, and a verified preset list.');
    choirRequests.length = drumRequests.length = archiveRequests.length = 0;
    if (process.env.SONGWALKER_CONFIGURATION_TEST === 'only') break browserSuite;
    if (process.env.SONGWALKER_TEST_ISOLATED_TRACKS === '1') {
        const pressSpace = async () => {
            await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', windowsVirtualKeyCode: 32 });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        };
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?isolated-effects-test' });
        await until(() => evalJs('window.musicPlayAttached'), 'The isolated demo did not load');
        await chooseCommand('Go to melody()');
        await until(() => evalJs('document.querySelector("#song-code").contains(document.activeElement)'),
            'The outline jump must focus Code');
        await evalJs(`const view = document.querySelector('#song-view');
            view.value = 'arrange'; view.dispatchEvent(new Event('change'));
            [...document.querySelectorAll('.arrange-clip')].find(clip => clip.textContent === 'melody').click();`);
        assert.equal(await evalJs('document.querySelector("#song-function-source").disabled'), false);
        await evalJs('document.querySelector("#tab-instruments").click(); document.querySelector("#sound-tab-effects").click()');
        await until(() => evalJs('!document.querySelector("#song-track-effect-fields").hidden'),
            'Sounds did not show the selected track chain');
        await evalJs(`document.querySelector('#song-track-effect-choice').value = 'echo';
            document.querySelector('#song-track-effect-add').click();`);
        assert.equal(await draft(), isolatedExample, 'A chain draft must leave source untouched');
        await evalJs('document.querySelector("#song-track-effect-apply").focus()');
        await pressSpace();
        await until(async () => (await draft()).includes('track melody() {\n    track.effects = [echo];'),
            'Applying the draft did not write the track chain');
        assert.equal(await evalJs('document.activeElement.id'), 'song-track-effect-source');
        await evalJs(`document.querySelector('#tab-editor').click(); document.querySelector('#song-undo').click();`);
        assert.equal(await draft(), isolatedExample, 'One undo must restore the original chain');
        console.log('Chrome verified the keyboard Code outline, selected track effect draft, Apply, and Undo.');
    }
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?completion-test' });
    const codeInput = JSON.stringify('.monaco-editor :is(.native-edit-context, .inputarea)');
    const tabsAboveTransport = () => evalJs(`(() => {
        const tabs = document.querySelector('.workspace-menu:not([hidden]) > summary, .workspace-navigation > .workspace-tabs').getBoundingClientRect();
        const transport = document.querySelector('.toolbar').getBoundingClientRect();
        return tabs.height > 0 && tabs.bottom <= transport.top;
    })()`);
    await until(() => evalJs(`window.musicPlayAttached && document.querySelector(${codeInput})`),
        'The source editor was unavailable for the keyboard completion test').catch(error => {
        throw Error(error.message + ': ' + pageErrors.slice(-5).join('\n'));
    });
    await evalJs(`document.querySelector(${codeInput}).focus()`);
    assert.equal(await evalJs(`document.activeElement.matches(${codeInput})`), true);
    for (const [key, code, keyCode, modifiers] of [['End', 'End', 35, 0], [' ', 'Space', 32, 2]]) {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
    }
    await until(() => evalJs('document.querySelector(".suggest-widget.visible")?.textContent.includes("track.noteLength")'),
        'Ctrl+Space did not offer the canonical default note length');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await until(() => evalJs(`localStorage.getItem(${storageKey}) === 'track.noteLength = 1/4;'`),
        'Completing a qualified property did not replace the full name');
    const panelWidth = () => evalJs('Number(document.querySelector("#song-panel-divider").getAttribute("aria-valuenow"))');
    const panelPixels = () => evalJs(`['#song-visual', '#song-code'].map(id => document.querySelector(id).clientWidth)`);
    const dividerPoint = () => evalJs(`(() => {
        const divider = document.querySelector('#song-panel-divider');
        divider.scrollIntoView({block:'start'});
        const { x, y, width } = divider.getBoundingClientRect();
        return { x: x + width / 2, y: y + 24 };
    })()`);
    const originalWidth = await panelWidth();
    const [leftBefore, rightBefore] = await panelPixels();
    const dividerStart = await dividerPoint();
    await mouse('mousePressed', dividerStart);
    await mouse('mouseMoved', { ...dividerStart, x: dividerStart.x + 100 });
    const [leftDuring, rightDuring] = await panelPixels();
    assert.ok(leftDuring > leftBefore && rightDuring < rightBefore, 'Dragging must resize both panels before release');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mouse('mouseReleased', { ...dividerStart, x: dividerStart.x + 100 });
    assert.equal(await panelWidth(), originalWidth, 'Escape must roll back a resize');

    await mouse('mousePressed', dividerStart);
    await mouse('mouseMoved', { ...dividerStart, x: dividerStart.x - 100 });
    await mouse('mouseReleased', { ...dividerStart, x: dividerStart.x - 100 });
    const pointerWidth = await panelWidth();
    assert.ok(pointerWidth < originalWidth, 'Dropping must keep the new split');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    assert.equal(await panelWidth(), pointerWidth + 1);

    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?tracker-test' });
    await until(() => evalJs('window.musicPlayAttached'), 'The editor did not initialize for Tracker entry');
    assert.equal(await evalJs('document.querySelector("#song-advanced").checked'), true,
        'The advanced preference must survive reload');

    await evalJs(`(() => {
        const view = document.querySelector('#song-view');
        view.value = 'tracker';
        view.dispatchEvent(new Event('change'));
        const step = document.querySelector('#tracker-step');
        step.value = '0';
        document.querySelector('#tracker-edit').click();
    })()`);
    assert.deepEqual(await evalJs(`[...document.querySelectorAll('#tracker-grid th[data-instrument]')].map(el => el.textContent)`), ['bass / bassline()', 'keys / lead()']);
    const cellText = () => evalJs(`document.querySelector('#tracker-grid tbody td[data-instrument="const:bass"]')?.textContent`);
    assert.match(await cellText(), /C3.*G3/);
    const trackerKeys = async (type, key, code, keyCode) =>
        send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode });
    await trackerKeys('rawKeyDown', 'q', 'KeyQ', 81);
    assert.match(await cellText(), /C3.*G3/, 'A held note must leave the old chord until release');
    await trackerKeys('keyUp', 'q', 'KeyQ', 81);
    await until(async () => /C4/.test(await cellText()) && !(await cellText()).includes('G3'), 'One note did not replace the old chord');
    await trackerKeys('rawKeyDown', 'q', 'KeyQ', 81);
    await trackerKeys('rawKeyDown', 'e', 'KeyE', 69);
    await trackerKeys('keyUp', 'q', 'KeyQ', 81);
    await trackerKeys('keyUp', 'e', 'KeyE', 69);
    await until(async () => (await cellText()).includes(' + '), 'Two overlapping keys did not enter one chord');
    assert.equal(await evalJs(`document.querySelector('#tracker-grid tbody td[data-instrument="const:keys"]')?.textContent.includes('C5')`), true);
    await evalJs('document.querySelector("#song-selection-tools").open = true; document.querySelector("#tracker-cell-details").open = true');
    await until(() => evalJs('document.querySelector("#tracker-cell-note").options.length === 2'), 'Chord details did not list each note');
    await evalJs('document.querySelector("#song-undo").click()');
    await until(async () => !(await cellText()).includes(' + '), 'One undo did not restore single-note entry');
    await evalJs(`(() => {
        const port = {id: 'step', name: 'Step controller', state: 'connected', type: 'input'};
        Object.defineProperty(navigator, 'requestMIDIAccess', {value: async () => ({inputs: new Map([['step', port]])})});
        window.sendStepMidi = data => port.onmidimessage({data, timeStamp: performance.now()});
        document.querySelector('#song-midi-connect').click();
    })()`);
    await until(() => evalJs('Boolean(document.querySelector("#song-midi-input option[value=step]"))'), 'MIDI step input did not connect');
    await evalJs(`document.querySelector('#song-midi-input').value = 'step';
        const midiMode = document.querySelector('#song-midi-mode');
        midiMode.value = 'replace'; midiMode.dispatchEvent(new Event('change'));
        window.sendStepMidi([144, 61, 90]); window.sendStepMidi([144, 66, 102]);
        window.sendStepMidi([128, 61, 0]); window.sendStepMidi([128, 66, 0]);`);
    await until(async () => /C#4.*F#4/.test(await cellText()), 'MIDI chord did not replace the complete selected cell');
    console.log('Chrome verified instrument columns, whole-cell replacement, keyboard and MIDI chords, details, and Undo.');

    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?kit-tracker-test' });
    await until(() => evalJs('window.musicPlayAttached'), 'The named kit fixture did not load');
    await evalJs(`const view = document.querySelector('#song-view');
        view.value = 'tracker'; view.dispatchEvent(new Event('change'));`);
    assert.match(await evalJs('document.querySelector("#tracker-grid tbody td").textContent'), /kick.*hat/);
    await evalJs('document.querySelector("#tracker-grid button[data-kit-group]").click()');
    assert.equal(await evalJs('document.activeElement.matches("#tracker-grid button[aria-expanded=true]")'), true);
    assert.deepEqual(await evalJs(`[...document.querySelectorAll('#tracker-grid th[data-instrument]')].map(el => el.textContent)`),
        ['kit / beat() / kick', 'kit / beat() / hat', 'kit / beat() / Other notes']);
    await evalJs(`[...document.querySelectorAll('#tracker-grid tbody tr:first-child td')][1].click();
        document.querySelector('#tracker-edit').click();`);
    await trackerKeys('rawKeyDown', 'q', 'KeyQ', 81);
    await trackerKeys('keyUp', 'q', 'KeyQ', 81);
    await until(() => evalJs(`localStorage.getItem(${storageKey}).includes('hat*100@0.25')`),
        'Keyboard entry did not use the expanded hat voice');
    assert.match(await evalJs(`localStorage.getItem(${storageKey})`), /kick\*87@0.5/);
    await evalJs(`document.querySelector('#tab-instruments').click();
        document.querySelector('#song-kit-aliases').open = true;
        const alias = [...document.querySelectorAll('#song-kit-rows input')].find(input => input.value === 'hat');
        alias.value = 'h';
        document.querySelector('#song-kit-save').click();`);
    await until(() => evalJs(`localStorage.getItem(${storageKey}).includes('h*100@0.25')`),
        'Saving a shorter alias did not update the named notes');
    await click('tab-editor');
    await evalJs(`document.querySelector('#song-view').value = 'tracker'; document.querySelector('#song-view').dispatchEvent(new Event('change'));
        document.querySelector('#tracker-grid button[data-kit-group]').click();`);
    assert.match(await evalJs('document.querySelector("#tracker-grid tbody td").textContent'), /kick.*h/);
    console.log('Chrome verified collapsed kit names, expanded voice entry, alias rename, and collapse focus.');

    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?overlapping-tracker-test' });
    await until(() => evalJs('window.musicPlayAttached'), 'The overlap fixture did not load');
    await evalJs(`const view = document.querySelector('#song-view');
        view.value = 'tracker'; view.dispatchEvent(new Event('change'));
        document.querySelector('#tracker-step').value = '0';`);
    await evalJs(`[...document.querySelectorAll('td[data-track="verse"][aria-label^="Beat 5,"]')][1].click();
        document.querySelector('#song-note-source').click();`);
    await trackerKeys('rawKeyDown', 'ArrowDown', 'ArrowDown', 40);
    await trackerKeys('keyUp', 'ArrowDown', 'ArrowDown', 40);
    await until(() => evalJs(`document.querySelector('#tracker-grid td[data-code-cursor]')?.getAttribute('aria-label').includes('Beat 6, pad / verse() · 2')`),
        'The shared Code caret lost the selected nested call');
    const overlapCells = 'td[data-track="verse"][aria-label^="Beat 7,"]';
    assert.deepEqual(await evalJs(`[...document.querySelectorAll(${JSON.stringify(overlapCells)})].map(cell => cell.getAttribute('aria-label'))`), [
        'Beat 7, pad / verse() · 1, call starts at beat 1, empty',
        'Beat 7, pad / verse() · 2, call starts at beat 5, empty',
    ]);
    await evalJs(`document.querySelector(${JSON.stringify(overlapCells)}).click();`);
    await trackerKeys('rawKeyDown', 'ArrowRight', 'ArrowRight', 39);
    await trackerKeys('keyUp', 'ArrowRight', 'ArrowRight', 39);
    const focusedName = 'Beat 7, pad / verse() · 2, call starts at beat 5, empty';
    assert.equal(await evalJs('document.activeElement.getAttribute("aria-label")'), focusedName);
    const dom = await send('DOM.getDocument');
    const focusedCell = await send('DOM.querySelector', { nodeId: dom.root.nodeId, selector: '#tracker-grid td[tabindex="0"]' });
    const axCell = await send('Accessibility.getPartialAXTree', { nodeId: focusedCell.nodeId, fetchRelatives: false });
    assert.equal(axCell.nodes[0].role.value, 'gridcell');
    assert.equal(axCell.nodes[0].name.value, focusedName);
    const focusedTrackerBounds = await evalJs(`(() => {
        const cell = document.activeElement;
        const scroll = document.getElementById('tracker-scroll');
        const rowHeader = cell.parentElement.querySelector('th').getBoundingClientRect();
        const focused = cell.getBoundingClientRect();
        const viewport = scroll.getBoundingClientRect();
        return { horizontalScroll: scroll.scrollLeft, labelRight: rowHeader.right, cellLeft: focused.left,
            cellRight: focused.right, viewportRight: viewport.left + scroll.clientLeft + scroll.clientWidth };
    })()`);
    assert.ok(focusedTrackerBounds.horizontalScroll > 0 && focusedTrackerBounds.labelRight <= focusedTrackerBounds.cellLeft + 1 &&
        focusedTrackerBounds.cellRight <= focusedTrackerBounds.viewportRight + 1,
        'Keyboard focus should scroll past the sticky beat label ' + JSON.stringify(focusedTrackerBounds));
    await evalJs('document.querySelector("#tracker-edit").click()');
    await trackerKeys('rawKeyDown', 'e', 'KeyE', 69);
    await trackerKeys('keyUp', 'e', 'KeyE', 69);
    await until(() => evalJs(`[...document.querySelectorAll(${JSON.stringify(overlapCells)})][1].textContent.includes('D4')`),
        'Step entry did not reach the later overlapping call');
    assert.equal(await evalJs(`document.querySelector(${JSON.stringify(overlapCells)}).textContent`), '···');
    assert.match(await evalJs(`document.querySelector('td[data-track="verse"][aria-label^="Beat 3,"]').textContent`), /D4/,
        'Editing the shared callback should also play the note two beats into the first call');
    await evalJs('document.querySelector("#song-undo").click()');
    await until(() => evalJs(`[...document.querySelectorAll(${JSON.stringify(overlapCells)})][1].textContent === '···'`),
        'Undo did not restore the blank overlapping cell');
    await evalJs(`const seek = document.querySelector('#song-seek'); seek.value = '6';
        const record = document.querySelector('#song-record');
        record.focus(); record.click();`);
    await until(() => evalJs('document.querySelector("#song-record-status").textContent.startsWith("Recording into")'),
        'Recording did not arm the later overlapping call');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87, text: 'w' });
    await until(() => evalJs(`document.querySelector('.tracker-recorded-note')?.parentElement.getAttribute('aria-label').includes('call starts at beat 5')`),
        'Recording preview did not stay in the later call column').catch(async error => {
        const details = await evalJs(`JSON.stringify({
            preview: document.querySelector('.tracker-recorded-note')?.parentElement.getAttribute('aria-label'),
            position: document.querySelector('#song-seek').value, focused: document.activeElement.id,
            recordStatus: document.querySelector('#song-record-status').textContent
        })`);
        throw Error(error.message + ': ' + details);
    });
    await trackerKeys('keyUp', 'w', 'KeyW', 87);
    await evalJs(`document.querySelector('#stop-btn').click(); document.querySelector('#song-record-apply').click();`);
    await until(() => evalJs('document.querySelector("#song-record-status").textContent.startsWith("Added")'),
        'The recording did not apply to the shared callback');
    console.log('Chrome verified blank overlap editing, visible keyboard focus, and recording into the chosen call.');

    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?recording-test' });
    await until(() => evalJs('window.musicPlayAttached'), 'The editor did not initialize for recording');
    assert.equal(await tabsAboveTransport(), true, 'Workspace tabs must appear above playback on desktop');
    await evalJs(`document.querySelector('#tab-editor').focus()`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-instruments');
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-help');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-chat');
    assert.equal(await evalJs('document.querySelector("#tab-help").getAttribute("aria-selected")'), 'true');
    assert.equal(await evalJs('document.querySelector("#panel-chat").hidden'), true);
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-commands');
    assert.equal(await evalJs('document.activeElement.getAttribute("aria-selected")'), 'true');
    assert.equal(await evalJs('document.querySelectorAll(".workspace-navigation [role=tab]").length'), 8);
    assert.ok(await evalJs('document.querySelector("#tab-player").matches("[aria-controls=panel-player]")'));
    assert.equal(await evalJs('document.querySelector("#song-midi-settings")'), null);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(() => evalJs('!document.querySelector("#panel-commands").hidden && document.activeElement.id === "song-command-query"'),
        'Enter on Commands should focus search');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(() => evalJs('document.querySelector("#panel-commands").hidden && document.activeElement.id === "tab-help"'),
        'Escape should return to the previous workspace');
    for (const id of ['full-window-btn', 'play-btn']) {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        assert.equal(await evalJs('document.activeElement.id'), id, 'Studio tab order should reach ' + id);
    }
    await evalJs(`document.querySelector('#tab-editor').click();
        const view = document.querySelector('#song-view');
        view.value = 'tracker'; view.dispatchEvent(new Event('change'));
        document.querySelector('#song-record').click();`);
    await until(() => evalJs('document.querySelector("#song-record-status").textContent.startsWith("Recording into")'), 'Record did not arm the track');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87, text: 'w' });
    await until(() => evalJs(`localStorage.getItem(${storageKey}).includes('verse_recorded')`), 'Live keyboard input did not update Code');
    assert.equal(await evalJs('document.querySelector("#song-undo").disabled'), true, 'Manual Undo must wait until Stop');
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87 });
    await evalJs('document.querySelector("#stop-btn").click()');
    await until(() => evalJs(`localStorage.getItem(${storageKey}).includes('verse_recorded')`),
        'Stop did not merge the keyboard recording into the active song');
    assert.match(await evalJs(`localStorage.getItem(${storageKey})`), /C4@1 4 E4@1 4/);
    await evalJs('document.querySelector("#song-undo").click()');
    assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), recordingSong, 'Undo should remove one completed recording');
    await evalJs(`const input = document.querySelector('#song-volume');
        input.value = 37; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change'));`);
    assert.equal(await evalJs(`localStorage.getItem(${storageKey})`), recordingSong, 'Listening volume must leave the source untouched');
    await evalJs(`(() => {
        const port = {id: 'fixture', name: 'Test controller', state: 'connected', type: 'input'};
        Object.defineProperty(navigator, 'requestMIDIAccess', {value: async () => ({inputs: new Map([['fixture', port]])})});
        window.sendTestMidi = data => port.onmidimessage({data, timeStamp: performance.now()});
        document.querySelector('#tab-settings').click();
        document.querySelector('#song-midi-connect').click();
    })()`);
    await until(() => evalJs('document.querySelector("#song-midi-input").value === "fixture"'), 'The MIDI controller was not selectable');
    await evalJs(`document.querySelector('#tab-editor').click(); document.querySelector('#song-record').click()`);
    await until(() => evalJs('document.querySelector("#song-record-status").textContent.startsWith("Recording into")'), 'MIDI recording did not start').catch(async error => {
        throw Error(error.message + ': ' + await evalJs(`['song-record-status', 'song-edit-status', 'status-errors'].map(id => document.getElementById(id).textContent).join(' | ')`));
    });
    await evalJs(`window.sendTestMidi([0x90, 65, 72]); window.sendTestMidi([0x90, 69, 93]);
        window.sendTestMidi([0xb0, 64, 127]); window.sendTestMidi([0x80, 65, 0]); window.sendTestMidi([0x90, 69, 0]);`);
    assert.match(await evalJs(`localStorage.getItem(${storageKey})`), /F4\*72@0\.125/, 'A sustained note should be visible before release');
    const beforePedalRelease = await evalJs('Number(document.querySelector("#song-seek").value)');
    await until(() => evalJs('Number(document.querySelector("#song-seek").value) >= ' + (beforePedalRelease + 0.25)),
        'Playback did not advance while the sustain pedal was held');
    await evalJs(`window.sendTestMidi([0xb0, 64, 0]); document.querySelector('#stop-btn').click()`);
    const midiSaved = await evalJs(`localStorage.getItem(${storageKey})`);
    assert.match(midiSaved, /F4\*72@0\.[1-9]/);
    assert.match(midiSaved, /A4\*93@0\.[1-9]/);
    console.log('Chrome verified synthetic MIDI input selection, a held chord, sustain and velocity.');
    console.log('Chrome verified workspace tabs, live computer-key recording into the selected track, one-step undo, and listening volume isolation.');
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?audition-test' });
    await until(() => evalJs('window.musicPlayAttached'), 'The editor did not initialize for track playback');
    assert.equal(await panelWidth(), pointerWidth + 1, 'The resize must persist across page loads');
    await evalJs(`const view = document.querySelector('#song-view');
        view.value = 'arrange'; view.dispatchEvent(new Event('change'));
        document.querySelector('[data-placement="2"]').click();`);
    assert.equal(await evalJs('window.audioChunks.length'), 0, 'Focusing a placed track must be silent');
    assert.equal(await evalJs('document.querySelector("#song-audition").disabled'), false);
    await evalJs('document.querySelector("#song-selection-tools > summary").click(); document.querySelector("#song-audition").focus()');
    assert.equal(await evalJs('document.activeElement.id'), 'song-audition');
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:' ', code:'Space', windowsVirtualKeyCode:32, text:' ' });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:' ', code:'Space', windowsVirtualKeyCode:32 });
    try {
        await until(() => evalJs('document.querySelector("#status").textContent.startsWith("▶ 2.")'),
            'Audition did not start where the verse first enters');
    } catch (error) {
        throw Error(error.message + ': ' + await evalJs(`JSON.stringify({
            state: document.querySelector('#status').textContent,
            monitor: document.querySelector('#song-monitor-status').textContent,
            errors: document.querySelector('#status-errors').textContent,
            warnings: document.querySelector('#status-warnings').textContent,
            active: document.activeElement.id
        })`));
    }
    await evalJs('document.querySelector("#stop-btn").click(); document.querySelector("#song-add").click()');
    await until(() => evalJs('document.querySelector("#song-edit-status").textContent.includes("Note added")'), 'Adding a note did not update the song');
    const stoppedChunks = await evalJs('window.audioChunks.length');
    await evalJs('document.querySelector("#song-loop-call").click()');
    await until(() => evalJs(`window.audioChunks.length > ${stoppedChunks} && document.querySelector("#song-loop-call").getAttribute("aria-pressed") === "true"`),
        'The selected call did not loop');
    assert.match(await evalJs('document.querySelector("#song-monitor-status").textContent'), /Loop · verse · beats 7/);
    await click('tab-instruments');
    await evalJs(`document.querySelector('.instrument-rack-row button[aria-pressed]').focus();`);
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:' ', code:'Space', windowsVirtualKeyCode:32, text:' ' });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:' ', code:'Space', windowsVirtualKeyCode:32 });
    assert.equal(await evalJs('document.querySelector(".instrument-rack-row button[aria-pressed]").getAttribute("aria-pressed")'), 'true');
    const beforeLoopEdit = await evalJs(`localStorage.getItem(${storageKey})`);
    await click('tab-editor');
    await evalJs('document.querySelector("#song-view").value = "arrange"; document.querySelector("#song-view").dispatchEvent(new Event("change"))');
    await evalJs('document.querySelector("#song-add").click()');
    await until(() => evalJs(`localStorage.getItem(${storageKey}) !== ${JSON.stringify(beforeLoopEdit)} &&
        document.querySelector('#song-loop-call').getAttribute('aria-pressed') === 'true' &&
        document.querySelector('#status').textContent.startsWith('▶')`),
        'The active call loop did not pick up a committed note edit');
    await evalJs('document.querySelector("#stop-btn").click()');
    console.log('Chrome verified track focus, keyboard audition at the first call, looping a later call, and instrument mute.');
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?drag-test' });
    await until(() => evalJs('window.musicPlayAttached'), 'The long score did not initialize');
    const late = await evalJs(`(() => {
        const view = document.querySelector('#song-view');
        view.value = 'arrange'; view.dispatchEvent(new Event('change'));
        document.querySelector('[data-placement="359"]').click();
        const start = performance.now();
        document.querySelector('#song-loop-call').click();
        return start;
    })()`);
    await until(() => evalJs('document.querySelector("#status").textContent.startsWith("▶ 143")'),
        'The final call on a 360-placement score could not start');
    console.log('Chrome measured a loop starting at beat 1437:', Math.round(await evalJs('performance.now()') - late), 'ms');
    const trackerTimings = await evalJs(`(() => {
        const view = document.querySelector('#song-view');
        const started = performance.now();
        view.value = 'tracker'; view.dispatchEvent(new Event('change'));
        const rendered = performance.now();
        const cell = document.querySelector('#tracker-grid td[tabindex="0"]');
        cell.focus();
        const steps = [];
        for (let index = 0; index < 20; index++) {
            const before = performance.now();
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
            steps.push(performance.now() - before);
        }
        view.value = 'arrange'; view.dispatchEvent(new Event('change'));
        return { render: rendered - started, p95: steps.sort((a,b) => a-b)[18] };
    })()`);
    console.log('Dense Tracker input timings:', trackerTimings);
    assert.ok(trackerTimings.p95 < 16.7, 'Tracker cursor updates exceeded one frame on the reference browser');
    await evalJs('document.querySelector("#stop-btn").click()');
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/' });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector(".monaco-editor")'), 'Songwalker editor did not load');
    assert.equal(await evalJs(`document.querySelector("h1 img")?.alt ?? document.querySelector("h1").textContent.trim()`),
        isSnesology ? 'SNESology' : 'SongWalker');
    assert.equal(await evalJs('document.querySelector("link[rel=canonical]").href'),
        isSnesology ? 'https://snesology.org/' : 'https://songwalker.net/');
    console.log('Cold editor timing:', await evalJs(`JSON.stringify({
        editorReadyMs: Math.round(performance.now()),
        firstContentfulPaintMs: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0),
        sameOriginBytes: performance.getEntriesByType('resource')
            .filter(entry => new URL(entry.name).origin === location.origin)
            .reduce((sum, entry) => sum + entry.encodedBodySize, 0)
    })`));
    if (sampleCatalog || process.env.SONGWALKER_TEST_PACKAGED_CATALOG === '1') {
        assert.equal(await evalJs('document.querySelector("#song-select option[value=\'432hz-meditation\']").textContent.trim()'), '432 Hz Meditation');
    }
    assert.equal(await evalJs('document.querySelector(".preset-browser").hidden'), true);
    await evalJs(`(() => {
        const trigger = document.querySelector('#preset-btn');
        document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
        document.querySelector('.song-file-tools > summary').click();
        trigger.click();
    })()`);
    assert.equal(await evalJs('!document.querySelector("#song-rack-browser").hidden && document.activeElement.matches("#song-rack-browser input[type=search]")'), true);
    await evalJs('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))');
    assert.equal(await evalJs('document.querySelector("#song-rack-browser").hidden && document.activeElement.id === "song-rack-browse"'), true);
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('window.audioChunks?.length >= 5 || document.querySelector("#status-errors").textContent'), 'The browser did not generate audio blocks');
    assert.equal(await evalJs('document.querySelector("#status-errors").textContent.trim()'), '');
    assert.equal(await evalJs('window.audioChunks.every(count => count > 0 && count <= 4096)'), true);
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('document.querySelector("#song-play-label").textContent === "Resume"'),
        'The shared transport button did not pause');
    const pausedBeat = await evalJs('document.querySelector("#song-seek").valueAsNumber');
    await sleep(160);
    assert.equal(await evalJs('document.querySelector("#song-seek").valueAsNumber'), pausedBeat);
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('document.querySelector("#song-play-label").textContent === "Pause"'),
        'The shared transport button did not resume');

    await evalJs('document.querySelector("#stop-btn").click()');
    const count = await evalJs('window.audioChunks.length');
    await sleep(330);
    assert.equal(await evalJs('window.audioChunks.length'), count);
    await until(() => evalJs('document.querySelectorAll("#song-grid button").length > 0'), 'Piano Roll stayed empty');
    assert.equal(await evalJs('!document.querySelector("#song-code").hidden && !document.querySelector("#song-visual").hidden'), true);
    await evalJs(`(() => {
        const editor = document.querySelector('#song-grid');
        editor.querySelector('button').click();
        const pitch = document.querySelector('#song-pitch');
        pitch.value = Number(pitch.value) + 1;
        document.querySelector('#song-note-apply').click();
    })()`);
    const changed = await evalJs(`localStorage.getItem(${storageKey})`);
    assert.notEqual(changed, source, 'A note edit should write into the Monaco source');
    assert.match(changed, /\[A3, D4/);
    await evalJs('document.querySelector("#song-undo").click()');
    await until(() => evalJs(`localStorage.getItem(${storageKey}) === ${JSON.stringify(source)}`), 'Undo did not restore the code');
    await evalJs(`(() => {
        const view = document.querySelector('#song-view');
        view.value = 'tracker';
        view.dispatchEvent(new Event('change'));
    })()`);
    assert.ok(await evalJs('Number(document.querySelector("#tracker-grid").getAttribute("aria-rowcount")) > 32 && document.querySelector("#tracker-grid [data-tracker-row]")'));
    assert.ok(await evalJs('document.querySelector("#tracker-grid").textContent.includes("A3")'));
    await evalJs(`(() => {
        const view = document.querySelector('#song-view');
        view.value = 'arrange';
        view.dispatchEvent(new Event('change'));
        document.querySelector('#song-arrange li button').click();
    })()`);
    await until(() => evalJs('!document.querySelector("#song-unique").disabled'), 'Make Unique did not become available');
    await evalJs('document.querySelector("#song-unique").click()');
    assert.match(await evalJs(`localStorage.getItem(${storageKey})`), /tone_copy\(/);
    await evalJs('document.querySelector("#tab-editor").click()');
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    await until(() => evalJs('document.querySelector("#song-code").hidden'), 'Narrow mode did not hide Code');
    assert.equal(await evalJs(`document.querySelector('#workspace-menu-toggle').getBoundingClientRect().bottom <=
        document.querySelector('.toolbar').getBoundingClientRect().top`), true, 'The workspace menu belongs above playback');
    await click('workspace-menu-toggle');
    await evalJs('document.querySelector("#tab-editor").focus()');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-help');
    const tabFocus = await evalJs(`(() => {
        const bounds = document.querySelector('.workspace-menu-items').getBoundingClientRect();
        const focused = document.activeElement.getBoundingClientRect();
        return focused.left >= bounds.left && focused.right <= bounds.right &&
            focused.top >= bounds.top && focused.bottom <= bounds.bottom;
    })()`);
    assert.equal(tabFocus, true, 'Keyboard focus must reveal the last tab inside the narrow menu');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-player');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-editor');
    await click('tab-editor');
    assert.equal(await evalJs('document.querySelector("#song-panel-divider").hidden'), true);
    assert.equal(await evalJs('document.querySelector("#song-panel-width-label").hidden'), true);
    await evalJs('document.querySelector("#song-code-toggle").click()');
    assert.equal(await evalJs('!document.querySelector("#song-code").hidden && document.querySelector("#song-visual").hidden'), true);
    await evalJs('document.querySelector("#song-code-toggle").click()');
    await evalJs(`document.querySelector('#song-view').value = 'tracker';
        document.querySelector('#song-view').dispatchEvent(new Event('change'));
        const cell = document.querySelector('#tracker-grid td[aria-label*="length"]');
        cell.click(); document.querySelector('#song-selection-tools > summary').click();
        document.querySelector('#song-note-source').focus();`);
    assert.ok(await evalJs('document.activeElement.id === "song-note-source" && document.querySelector("#song-selection-tools").open && document.documentElement.scrollWidth <= innerWidth + 1'),
        'The touch-width selection panel must expose note tools on demand');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.ok(await evalJs('!document.querySelector("#song-selection-tools").open && document.activeElement.matches("#song-selection-tools > summary")'),
        'Closing selection tools must restore focus to the trigger');
    await evalJs('document.querySelector("#new-btn").click()');
    await until(() => evalJs('document.querySelector("#song-track option[value=melody]") && !document.querySelector("#song-add").disabled'), 'New Song did not show an editable phrase');
    await evalJs('document.querySelector("#song-add").click()');
    assert.match(await evalJs(`localStorage.getItem(${storageKey})`), /C4@0.5/);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth + 1'), true, 'Workspace must reflow without page-wide horizontal scrolling');
    await evalJs(`(() => {
        document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
        document.querySelector('#song-project-save').click();
    })()`);
    await until(() => evalJs('!document.querySelector("#song-project-open").disabled'), 'The plain project was not saved');
    await evalJs('document.querySelector("#song-project-open").click();');
    assert.match(await evalJs(`localStorage.getItem(${storageKey})`), /C4@0.5/, 'Saved song should reopen');
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?tv' });
    await until(() => evalJs('document.documentElement.classList.contains("tv-controls")'), 'TV mode did not initialize');
    assert.equal(await tabsAboveTransport(), true, 'Workspace tabs must appear above playback in TV mode');
    assert.equal(await evalJs('document.querySelector("#song-code").hidden'), true);
    await evalJs('document.querySelector("#play-btn").focus()');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    assert.notEqual(await evalJs('document.activeElement.id'), 'play-btn', 'A TV remote arrow must move focus');
    for (const width of [360, 1280]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 780, deviceScaleFactor: 1, mobile: width === 360 });
        await evalJs('document.querySelector("#play-btn").focus()');
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
        assert.equal(await evalJs('document.activeElement.id'), width === 360 ? 'workspace-menu-toggle' : 'tab-editor',
            `Up from Play must reach workspace navigation at ${width}px`);
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
        assert.equal(await evalJs('document.activeElement.id'), 'play-btn', `Down from Editor must return to Play at ${width}px`);
    }
    const homepage = 'http://127.0.0.1:' + server.address().port + '/?sample-test';
    await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 860, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: homepage });
    await until(() => evalJs('window.musicPlayAttached && document.querySelectorAll("#song-grid button").length > 0'), 'The homepage example did not compile');
    assert.ok(choirRequests.every(path => path.endsWith('.json')),
        'Opening the editor can read piano mapping metadata but should defer sample audio until playback');
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('window.audioChunks?.length >= 2 || document.querySelector("#status-errors").textContent'), 'The choir did not play');
    assert.equal(await evalJs('document.querySelector("#status-errors").textContent'), '');
    assert.equal(await evalJs('document.querySelector("#status-warnings").textContent'), '');
    assert.deepEqual(choirRequests, ['/songwalker-samples/index.json', '/songwalker-samples/choir.json', '/songwalker-samples/a3.wav']);
    await sleep(350);
    assert.equal(choirRequests.length, 3, 'Playback must not fetch another asset');

    suppressChoirSample = true;
    await send('Page.navigate', { url: homepage });
    await until(() => evalJs('window.musicPlayAttached && document.querySelectorAll("#song-grid button").length > 0'), 'The homepage did not reload');
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('window.audioChunks?.length >= 2'), 'An unavailable choir did not use the prepared fallback');
    assert.match(await evalJs('document.querySelector("#status-warnings[role=status]").textContent'), /fallback for Evening\/Soft Choir/);
    assert.equal(await evalJs('document.querySelector("#status-errors").textContent'), '');
    await evalJs(`(() => {
        const setting = document.querySelector('#sample-fallback');
        document.querySelector('#tab-settings').click();
        setting.focus();
        setting.value = 'sine';
        setting.dispatchEvent(new Event('change'));
    })()`);
    assert.equal(await evalJs('document.activeElement.id'), 'sample-fallback');
    assert.equal(await evalJs('localStorage.getItem("songwalker_sample_fallback")'), 'sine');
    console.log('Chrome passed choir preload, cold cache, unavailable-sample fallback, and Settings persistence.');
    const dragUrl = 'http://127.0.0.1:' + server.address().port + '/?drag-test';
    await send('Page.navigate', { url: dragUrl });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector("#song-grid button")'), 'Dense song did not open');
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('window.audioChunks?.length >= 2'), 'Dense song did not start playback');
    const notePoint = () => evalJs(`(() => {
        const note = [...document.querySelectorAll('#song-grid button')].find(el => el.textContent === 'A4');
        if (!note) throw Error('Could not find the source note');
        note.scrollIntoView({block:'nearest'});
        const box = note.getBoundingClientRect();
        const x = box.x + 7, y = box.y + 10;
        if (document.elementFromPoint(x, y) !== note) throw Error('Source note is obscured');
        return {x,y};
    })()`);
    const ghost = () => evalJs('document.querySelector(".piano-roll-note-ghost")?.textContent || ""');
    const saved = () => evalJs(`localStorage.getItem(${storageKey})`);
    let point = await notePoint();
    await mouse('mousePressed', point);
    await mouse('mouseMoved', { x: point.x + 30, y: point.y - 28 });
    await until(() => ghost(), 'The note did not preview before drop');
    assert.equal(await ghost(), 'A#4');
    assert.equal(await saved(), denseSong);
    assert.equal(await evalJs('window.songSaves'), 0);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mouse('mouseReleased', { x: point.x + 30, y: point.y - 28 });
    assert.equal(await ghost(), '');
    assert.equal(await saved(), denseSong);
    assert.equal(await evalJs('document.querySelector("#song-code-preview").hidden'), true);

    point = await notePoint();
    await evalJs(`(() => {
        window.dragMetrics = { preview: [] };
        let mark;
        const pane = document.querySelector('#song-code-preview pre');
        new MutationObserver(() => {
            if (mark !== undefined && !document.querySelector('#song-code-preview').hidden) {
                window.dragMetrics.preview.push(performance.now() - mark);
            }
        }).observe(pane, { childList: true });
        window.addEventListener('pointermove', () => { mark = performance.now(); }, true);
        let up;
        window.addEventListener('pointerup', () => { up = performance.now(); }, true);
        window.addEventListener('pointerup', () => {
            const handled = performance.now() - up;
            requestAnimationFrame(() => {
                window.dragMetrics.commitHandler = handled;
                window.dragMetrics.commitFrame = performance.now() - up;
            });
        });
    })()`);
    const audioBefore = await evalJs('window.audioChunks.length');
    await mouse('mousePressed', point);
    for (const dx of [18, 36, 54, 72, 108, 54, 72, 108]) {
        await mouse('mouseMoved', {x:point.x+dx, y:point.y-28});
        await sleep(32);
    }
    const rendered = await evalJs('document.querySelector("#song-code-preview pre").textContent');
    assert.match(rendered, /\n\s+1\n\s+A#4@0\.4 0/, 'The visible preview must snap at the legal beat');
    assert.equal(await evalJs('document.querySelector("#song-code-preview").hidden'), false);
    assert.equal(await saved(), denseSong);
    const dragAudioDeadline = performance.now() + 1500;
    while (await evalJs('window.audioChunks.length') <= audioBefore && performance.now() < dragAudioDeadline) {
        await sleep(40);
    }
    assert.ok(await evalJs('window.audioChunks.length') > audioBefore, 'Playback should keep queueing audio during a drag');
    await mouse('mouseReleased', { x: point.x + 108, y: point.y - 28 });
    const committed = await saved();
    assert.ok(committed.includes(rendered), 'The committed source must contain the exact visible preview');
    assert.equal(await evalJs('window.songSaves'), 1);
    assert.equal(await ghost(), '');
    assert.match(await evalJs('document.querySelector("#song-edit-status").textContent'), /moved to A#4 at beat 2/);
    await evalJs('document.querySelector("#song-undo").click()');
    await until(async () => await saved() === denseSong && evalJs('!!document.querySelector("#song-grid button[aria-label^=A4]") && !document.querySelector("#song-add").disabled'), 'One Undo did not recover the original song');
    await evalJs('document.querySelector("#song-redo").click()');
    assert.equal(await saved(), committed);
    const metrics = await evalJs('window.dragMetrics');
    console.log('Dense drag timing sample', JSON.stringify(metrics));

    await evalJs('document.querySelector("#song-undo").click()');
    await until(async () => await saved() === denseSong && evalJs('!!document.querySelector("#song-grid button[aria-label^=A4]") && !document.querySelector("#song-add").disabled'), 'Undo before touch did not finish');
    await evalJs(`(() => {
        document.querySelector('#song-grid button[aria-label^=A4]').click();
        document.querySelector('#song-beat').value = '1.5';
        document.querySelector('#song-selection-tools').open = true;
        document.querySelector('#song-note-apply').focus();
    })()`);
    assert.equal(await evalJs('document.activeElement.id'), 'song-note-apply');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    assert.match((await saved()).slice(-180), /\n\s+0\.5\n\s+A4@0\.4 0\.5/,
        await evalJs('document.querySelector("#song-edit-status").textContent'));
    assert.equal(await evalJs('document.activeElement.id'), 'song-note-apply');
    await evalJs('document.querySelector("#song-undo").click()');
    await until(async () => await saved() === denseSong && evalJs('!!document.querySelector("#song-grid button[aria-label^=A4]") && !document.querySelector("#song-add").disabled'), 'Undo before touch did not restore the keyboard edit');
    await send('Emulation.setDeviceMetricsOverride', { width: 480, height: 820, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await until(() => evalJs('document.querySelector("#song-code").hidden'), 'Touch layout did not initialize');
    await evalJs('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
    point = await notePoint();
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{x:point.x+36, y:point.y-28}] });
    await until(() => ghost(), 'Touch did not show its drag preview');
    await send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await until(async () => await ghost() === '', 'Touch cancel left a preview open');
    assert.equal(await saved(), denseSong);
    console.log('Chrome passed drag preview, snapping, exact commit, one-step undo, audio during drag, Escape, keyboard commit, and touch cancellation.');

    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 860, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?arrange-test' });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector("#song-view").value === "piano"'), 'Homepage did not open Piano Roll');
    await evalJs(`const view = document.querySelector('#song-view'); view.value = 'arrange'; view.dispatchEvent(new Event('change'));`);
    await until(() => evalJs('document.querySelectorAll(".arrange-clip").length === 8'), 'The homepage example did not expose its nested arrangement');
    assert.equal(await evalJs('document.querySelector(".arrange-disclosure").getAttribute("aria-expanded")'), 'true');
    await evalJs('document.querySelector(".arrange-disclosure").click()');
    assert.equal(await evalJs('document.querySelector(".arrange-disclosure").getAttribute("aria-expanded")'), 'false');
    await evalJs('document.querySelector(".arrange-disclosure").click()');
    await evalJs(`[...document.querySelectorAll('.arrange-clip')].find(clip => clip.textContent === 'percussion').click()`);
    await evalJs('document.querySelector("#song-clip-instrument").click()');
    assert.match(await evalJs('document.querySelector("#song-instrument-status").textContent'), /Workshop Kit/);
    await evalJs('document.querySelector("#song-preset-details summary").click()');
    await until(() => evalJs('document.querySelector("#song-preset-graph").textContent.includes("oneShot")'), 'Pinned drum preset details did not load');
    await click('tab-editor');
    await evalJs('document.querySelector("#song-view").value = "arrange"; document.querySelector("#song-view").dispatchEvent(new Event("change"))');
    assert.equal(await evalJs('document.querySelector("#panel-editor").hidden'), false);
    await evalJs(`[...document.querySelectorAll('.arrange-clip')].find(clip => clip.textContent === 'melody').click()`);
    await evalJs('document.querySelector("#song-clip-notes").click()');
    assert.equal(await evalJs('document.querySelector("#song-view").value'), 'piano');
    assert.equal(await evalJs('document.querySelector("#song-track").value'), 'melody');
    assert.equal(await evalJs('document.activeElement.id'), 'song-grid-scroll');

    await evalJs('document.querySelector("#tab-instruments").click()');
    await until(() => evalJs('document.querySelector("#song-instrument-status").textContent.includes("glassLead")'), 'The inspector did not resolve the nested lead binding');
    await evalJs(`(() => {
        const gain = [...document.querySelectorAll('#song-oscillator-controls label')].find(label => label.textContent.startsWith('Gain')).querySelector('input');
        gain.value = '0.32';
        gain.dispatchEvent(new Event('change'));
    })()`);
    assert.match(await saved(), /const glassLead = Oscillator\(\{[^}]*gain: 0\.32\b/);
    assert.doesNotMatch(await saved(), /const glassLead_copy\b/);
    await evalJs('document.querySelector("#tab-editor").click(); document.querySelector("#song-fold-settings").click()');
    await until(() => evalJs('!!document.querySelector(".codicon-folding-collapsed")'), 'Configuration did not fold');
    const sharedSource = await saved();
    await evalJs('document.querySelector("#song-expand-settings").click()');
    assert.equal(await saved(), sharedSource, 'Folding must not save a source edit');

    await evalJs('document.querySelector("#tab-instruments").click(); document.querySelector("#song-instrument-copy").click()');
    assert.match(await saved(), /const glassLead_copy = Oscillator/);
    assert.match(await saved(), /track melody\(\)\s*\{\s*track\.instrument = glassLead_copy/);
    await evalJs('document.querySelector("#song-undo").click()');
    await until(() => evalJs(`!document.querySelector('#song-effect-fields').disabled && !localStorage.getItem(${storageKey}).includes('glassLead_copy')`), 'Undo did not restore the shared lead');
    await evalJs(`(() => {
        document.querySelector('#sound-tab-effects').click();
        const room = [...document.querySelectorAll('#song-effect-controls label')].find(label => label.textContent.startsWith('Room mix')).querySelector('input');
        room.value = '0.24';
        room.dispatchEvent(new Event('change'));
    })()`);
    assert.match(await saved(), /^song\.roomMix = 0\.24\b/m);
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('window.audioChunks?.length >= 2 || document.querySelector("#status-errors").textContent'), 'First Groove did not start');
    assert.equal(await evalJs('document.querySelector("#status-errors").textContent'), '');
    assert.equal(await evalJs('document.querySelector("#status-warnings").textContent'), '');
    console.log('Chrome passed the nested track timeline, sound inspector, shared edits, explicit copy, effects, configuration folding, and First Groove playback.');
    console.log('Chrome passed live audio, shared source edits and undo, Tracker, Make Unique, D-pad focus, and narrow-screen editing.');
    drumRequests.length = 0;
    archiveRequests.length = 0;
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?example=first-groove' });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector("#save-btn").textContent === "Download .swa"'),
        'The published archive did not open in the editor');
    const firstGrooveArchive = await readFile(join(root, 'songs/first-groove.swa'));
    assert.deepEqual(archiveRequests, [archivePath('first-groove', firstGrooveArchive)],
        'The editor must skip the stale unversioned First Groove archive');
    assert.equal(await saved(), source, 'Opening the archive must leave the plain draft intact');
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('window.audioChunks.length >= 3 || document.querySelector("#status-errors").textContent'),
        'The published archive did not start');
    assert.equal(await evalJs('document.querySelector("#status-errors").textContent'), '');
    assert.equal(await evalJs('document.querySelector("#status-warnings").textContent'), '');
    assert.deepEqual(drumRequests, [], 'Embedded drums must play without separate HTTP requests');
    console.log('Chrome opened a published .swa, preserved the plain draft, and played its embedded drums.');
    await evalJs('document.querySelector("#stop-btn").click()');
    await evalJs(`(() => {
        const view = document.querySelector('#song-view');
        view.value = 'arrange';
        view.dispatchEvent(new Event('change'));
        const disclosure = document.querySelector('.arrange-disclosure');
        if (disclosure?.getAttribute('aria-expanded') === 'false') disclosure.click();
    })()`);
    await until(() => evalJs(`[...document.querySelectorAll('.arrange-clip')].filter(clip => clip.textContent === 'melody').length === 2`),
        'The two demo lead calls were not visible');
    await evalJs(`[...document.querySelectorAll('.arrange-clip')].filter(clip => clip.textContent === 'melody')[1].click();
        document.querySelector('#song-clip-notes').click();
        document.querySelector('.piano-roll-note').click();
        document.querySelector('#song-note-source').click();`);
    const seekBeforeCaret = await evalJs('document.querySelector("#song-seek").value');
    for (const [key, keyCode] of [['ArrowLeft', 37], ['ArrowRight', 39]]) {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: keyCode });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: keyCode });
    }
    assert.equal(await evalJs(`document.activeElement.matches(${codeInput})`), true);
    assert.match(await evalJs('document.querySelector(".piano-roll-note[data-code-cursor]")?.getAttribute("aria-label")'), /F4, beat 9.5/);
    assert.equal(await evalJs('document.querySelector("#song-seek").value'), seekBeforeCaret);
    await evalJs(`const mode = document.querySelector('#song-view'); mode.value = 'tracker'; mode.dispatchEvent(new Event('change'));`);
    assert.match(await evalJs('document.querySelector("#tracker-grid td[data-code-cursor]")?.getAttribute("aria-label")'), /Beat 9.5, glassLead \/ melody\(\), call starts at beat 9, F4/);
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    assert.equal(await evalJs('document.querySelector("#tracker-grid [data-code-cursor]") === null'), true);
    console.log('Chrome kept the Code caret, Piano Roll and Tracker on the same repeated track call.');
    await evalJs('document.querySelector("#new-btn").click()');
    await until(() => evalJs('document.querySelector("#save-btn").textContent === "Export .sw"'),
        'New Song did not open the plain starter');
    assert.match(await saved(), /track melody\(\)/);
    await evalJs(`(() => {
        const example = document.querySelector('#song-select');
        example.value = 'first-groove';
        example.dispatchEvent(new Event('change'));
        document.querySelector('#song-example-open').click();
    })()`);
    await until(() => evalJs('document.querySelector("#save-btn").textContent === "Download .swa"'),
        'Examples did not reopen the archive');
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?sample-new' });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector("#save-btn").textContent === "Download .swa" && document.querySelector("#song-view").value === "piano"'), 'First visit did not load the packaged demo in Piano Roll');
    await evalJs(`const view = document.querySelector('#song-view'); view.value = 'arrange'; view.dispatchEvent(new Event('change'));`);
    await until(() => evalJs('document.querySelectorAll(".arrange-clip").length === 8'), 'The packaged demo did not expose its arrangement');
    const samplePath = join(root, 'songwalker-drums', 'kick.wav');
    await evalJs(`[...document.querySelectorAll('.arrange-clip')].find(clip => clip.textContent === 'percussion').click();
        document.querySelector('#song-clip-instrument').click();`);
    await until(() => evalJs('!document.querySelector("#song-sample-drop").hidden'), 'The Workshop kit was not offered as a target');
    await evalJs('document.querySelector("#sound-tab-samples").click()');
    const { root: { nodeId } } = await send('DOM.getDocument');
    const input = await send('DOM.querySelector', { nodeId, selector: '#song-sample-file' });
    await send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [samplePath] });
    await until(() => evalJs('!document.querySelector("#song-sample-staged").hidden'), 'Import did not open a tuning draft');
    await evalJs('document.querySelector("#song-sample-confirm").click()');
    await until(() => evalJs('document.querySelector("#song-sample-status").textContent.includes("Created kick")'),
        'Local sample import did not create an instrument');
    assert.equal(await evalJs('document.querySelector("#song-sample-instruments").value'), 'ProjectSamples/kick');
    assert.equal(await evalJs('document.querySelector("#song-instrument-status").textContent.includes("Workshop Kit")'), true);
    const previewBefore = await evalJs('window.audioChunks.length');
    await evalJs('document.querySelector("#song-sample-preview").click()');
    await until(() => evalJs(`window.audioChunks.length > ${previewBefore}`), 'The imported sample could not be previewed');
    await evalJs('document.querySelector("#song-sample-append").click()');
    await until(() => evalJs('!document.querySelector("#song-sample-staged").hidden'), 'Add selected sample did not show a proposed mapping');
    assert.match(await evalJs('document.querySelector("#song-sample-mapping").textContent'), /Workshop Kit.*MIDI 37/);
    await evalJs('document.querySelector("#song-sample-cancel").click()');
    assert.equal(await evalJs('document.querySelector("#song-sample-staged").hidden'), true);
    await evalJs(`(() => {
        const rate = 22000;
        const bytes = new ArrayBuffer(44 + rate * 2);
        const view = new DataView(bytes);
        const tag = (offset, name) => [...name].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
        tag(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true);
        tag(8, 'WAVE'); tag(12, 'fmt '); view.setUint32(16, 16, true);
        view.setUint16(20, 1, true); view.setUint16(22, 1, true);
        view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
        view.setUint16(32, 2, true); view.setUint16(34, 16, true);
        tag(36, 'data'); view.setUint32(40, rate * 2, true);
        for (let i = 0; i < rate; i++) view.setInt16(44 + i * 2, Math.sin(i * 2 * Math.PI * 437.2 / rate) * 10000, true);
        const picker = document.querySelector('#song-sample-file');
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], 'Detuned lead.wav', {type:'audio/wav'}));
        picker.files = transfer.files;
        picker.dispatchEvent(new Event('change'));
    })()`);
    await until(() => evalJs('document.querySelector("[data-sample=analysis]").textContent.includes("Hz")'), 'The worker did not detect a steady imported tone');
    assert.equal(await evalJs('document.querySelector("[data-sample=root]").valueAsNumber'), 69);
    assert.ok(Math.abs((await evalJs('document.querySelector("[data-sample=cents]").valueAsNumber')) + 11) < 3);
    const pitchedPreviewBefore = await evalJs('window.audioChunks.length');
    await evalJs('document.querySelector("#song-sample-draft-preview").focus()');
    for (const type of ["rawKeyDown", "keyUp"]) {
        await send("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    }
    await until(() => evalJs(`window.audioChunks.length > ${pitchedPreviewBefore}
        && document.querySelector('#song-sample-status').textContent.includes('A4 = 440 Hz.')`),
        'The pitched sample draft did not preview with the song tuning');
    await evalJs(`const low = document.querySelector('[data-sample=low]');
        const high = document.querySelector('[data-sample=high]');
        high.value = 40; low.value = 60; low.dispatchEvent(new Event('input'));`);
    assert.equal(await evalJs('document.querySelector("#song-sample-confirm").disabled'), true);
    assert.match(await evalJs('document.querySelector("#song-sample-error").textContent'), /first note/);
    await evalJs(`document.querySelector('[data-sample=low]').value = '0';
        document.querySelector('[data-sample=high]').value = '127';
        const base = document.querySelector('[data-sample=root]');
        base.value = '57';
        base.dispatchEvent(new Event('input'));
        document.querySelector('#song-sample-confirm').click();`);
    await until(() => evalJs('document.querySelector("#song-sample-instruments").value === "ProjectSamples/Detuned lead"'), 'The manual root was not committed');
    await evalJs('document.querySelector("#song-sample-edit").click(); document.querySelector("[data-sample=detect]").click()');
    await until(() => evalJs('document.querySelector("[data-sample=detected]").textContent.includes("check the octave") || document.querySelector("[data-sample=detected]").textContent.includes("Check the octave")'), 'The tuner did not flag an octave disagreement');
    assert.equal(await evalJs('document.querySelector("[data-sample=use-pitch]").hidden'), true);
    assert.equal(await evalJs('document.querySelector("[data-sample=root]").valueAsNumber'), 57);
    await evalJs(`document.querySelector('#song-sample-cancel').click();
        const list = document.querySelector('#song-sample-instruments');
        list.value = 'ProjectSamples/kick';
        list.dispatchEvent(new Event('change'));`);
    const dropBytes = Array.from(await readFile(samplePath));
    await evalJs(`(() => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array(${JSON.stringify(dropBytes)})], 'Dropped beat.wav', {type:'audio/wav'}));
        document.querySelector('#song-instrument-fields').dispatchEvent(new DragEvent('drop', {bubbles:true,cancelable:true,dataTransfer:transfer}));
    })()`);
    await until(() => evalJs('document.querySelector("#song-sample-mapping").textContent.includes("Dropped beat") && !document.querySelector("#song-sample-staged").hidden'),
        'File drop did not offer a sample mapping');
    await evalJs(`document.querySelector('[data-sample=low]').value = '36';
        document.querySelector('[data-sample=low]').dispatchEvent(new Event('input'));`);
    assert.equal(await evalJs('document.querySelector("#song-sample-confirm").disabled'), true);
    assert.match(await evalJs('document.querySelector("#song-sample-error").textContent'), /both cover C2/);
    await evalJs(`document.querySelector('[data-sample=low]').value = '37';
        document.querySelector('[data-sample=low]').dispatchEvent(new Event('input'));`);
    assert.equal(await evalJs('document.querySelector("#song-sample-confirm").disabled'), false);
    await evalJs('document.querySelector("#song-sample-confirm").focus()');
    assert.equal(await evalJs('document.activeElement.id'), 'song-sample-confirm');
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:' ', code:'Space', windowsVirtualKeyCode:32, text:' ' });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:' ', code:'Space', windowsVirtualKeyCode:32 });
    try {
        await until(() => evalJs('document.querySelector("#song-sample-status").textContent.includes("Added Dropped beat")'),
            'Keyboard confirm did not apply the kit edit');
    } catch (error) {
        throw Error(error.message + ': ' + await evalJs('document.querySelector("#song-sample-status").textContent'));
    }
    await evalJs('document.querySelector("#song-sample-append").click()');
    try {
        await until(() => evalJs('document.querySelector("#song-sample-mapping").textContent.includes("MIDI 39")'),
            'Adding a sample did not reserve the previous note in the kit');
    } catch (error) {
        throw Error(error.message + ': ' + JSON.stringify(await evalJs(`({
            mapping:document.querySelector('#song-sample-mapping').textContent,
            status:document.querySelector('#song-sample-status').textContent,
            selected:document.querySelector('#song-sample-instruments').value,
            disabled:document.querySelector('#song-sample-append').disabled,
            kit:document.querySelector('#song-instrument-status').textContent,
            hidden:document.querySelector('#song-sample-drop').hidden,
            editor:document.querySelector('#song-edit-status').textContent
        })`)));
    }
    await evalJs('document.querySelector("#song-sample-cancel").click()');
    await evalJs('document.querySelector("#song-undo").click()');
    await until(() => evalJs('!document.querySelector("#song-sample-drop").hidden'), 'Undo did not restore the sampler');
    await evalJs('document.querySelector("#song-sample-append").click()');
    await until(() => evalJs('document.querySelector("#song-sample-mapping").textContent.includes("MIDI 37")'),
        'Undo did not restore the previous archive assets');
    await evalJs('document.querySelector("#song-sample-cancel").click(); document.querySelector("#song-redo").click();');
    await evalJs(`document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
        document.querySelector('#song-project-name').value = 'Offline archive';
        document.querySelector('#song-project-save').click();`);
    await until(() => evalJs('document.querySelector("#song-project-status").textContent.includes("Saved Offline archive")'),
        'The complete archive was not saved to My Songs');
    const archiveOfflineScript = await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `const realFetch = window.fetch;
          window.fetch = (url, ...args) => {
            if (/songwalker-drums|first-groove(?:-[a-f0-9]{16})?\.swa/.test(String(url))) throw new Error('Archive network is disabled for this test');
            return realFetch.call(window, url, ...args);
          };`
    });
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?reopen-archive' });
    await until(() => evalJs('window.musicPlayAttached'), 'The saved-project test could not reload the editor');
    await evalJs(`localStorage.setItem('songwalker.projects.v1', JSON.stringify([{
        id:'legacy-song',name:'Legacy text song',source:'song.beatsPerMinute = 104;'
    }]));
    document.querySelector("#tab-editor").click(); document.querySelector("#song-file-drawer").open = true`);
    await until(() => evalJs('[...document.querySelector("#song-projects").options].some(option => option.text === "Offline archive")'),
        'The saved archive was unavailable after reload');
    await evalJs(`const menu = document.querySelector('#song-projects');
        menu.value = [...menu.options].find(option => option.text === 'Offline archive').value;
        menu.dispatchEvent(new Event('change'));
        document.querySelector('#song-project-open').click();`);
    await until(() => evalJs('document.querySelector("#save-btn").textContent === "Download .swa"'), 'The saved archive did not reopen');
    await until(() => evalJs('[...document.querySelector("#song-projects").options].some(option => option.text === "Legacy text song")'),
        'Opening Song files did not import the legacy project');
    await evalJs(`window.showSaveFilePicker = async options => ({
        async createWritable() { return {
            async write(data) { window.savedArchiveBytes = [...new Uint8Array(data)]; window.savedArchiveName = options.suggestedName },
            async close() {}
        } }
    });
    document.querySelector('#tab-editor').click(); document.querySelector('#song-file-drawer').open = true;
    document.querySelector('#save-btn').click();`);
    await until(() => evalJs('window.savedArchiveName === "song.swa" && window.savedArchiveBytes.length > 1000'),
        'Download did not write the archive to the file picker');
    assert.deepEqual(await evalJs('window.savedArchiveBytes.slice(0,4)'), [83, 87, 65, 1]);
    await click('stop-btn');
    await click('new-btn');
    await until(() => evalJs('document.querySelector("#save-btn").textContent === "Export .sw"'), 'New Song did not leave the archive');
    await evalJs(`window.showOpenFilePicker = async () => [{async getFile() {
            return new File([new Uint8Array(window.savedArchiveBytes)], window.savedArchiveName);
        }}];
        document.querySelector('#open-btn').click();`);
    await until(() => evalJs('document.querySelector("#save-btn").textContent === "Download .swa"'),
        'The downloaded archive could not be reopened');

    assert.ok(await evalJs('[...document.querySelector("#song-sample-instruments").options].some(option => option.text === "kick")'));
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('window.audioChunks.length >= 2 || document.querySelector("#status-errors").textContent'),
        'The restored archive did not play without sample network requests');
    assert.equal(await evalJs('document.querySelector("#status-errors").textContent'), '');
    assert.equal(await evalJs('document.querySelector("#status-warnings").textContent'), '');
    await until(() => evalJs('Boolean(navigator.serviceWorker.controller)'), 'The editor did not become available offline');
    await evalJs("fetch('/editor-icons.svg').then(response => response.text())");
    await send('Network.enable');
    await send('Network.emulateNetworkConditions', { offline:true, latency:0, downloadThroughput:0, uploadThroughput:0 });
    await send('Page.reload', { ignoreCache:false });
    await until(() => evalJs('window.musicPlayAttached && !navigator.onLine'), 'The editor could not reload while disconnected');
    assert.match(await evalJs("fetch('/editor-icons.svg').then(response => response.text())"), /symbol id="play"/,
        'Playback icons must remain available offline');
    await evalJs('document.querySelector("#tab-editor").click(); document.querySelector("#song-file-drawer").open = true');
    await until(() => evalJs('[...document.querySelector("#song-projects").options].some(option => option.text === "Offline archive")'),
        'My Songs could not reopen while disconnected');
    await evalJs(`(() => {
        const picker = document.querySelector('#song-projects');
        picker.value = [...picker.options].find(option => option.text === 'Offline archive').value;
        picker.dispatchEvent(new Event('change'));
        document.querySelector('#song-project-open').click();
    })()`);
    await until(() => evalJs('window.audioChunks.length >= 2 || document.querySelector("#status-errors").textContent'),
        'The offline project did not play');
    assert.equal(await evalJs('document.querySelector("#status-errors").textContent'), '');
    assert.equal(await evalJs('document.querySelector("#status-warnings").textContent'), '');
    console.log('Chrome verified sample import, preview, mapping by file drop and keyboard, undo and redo, and saving and reopening the offline archive.');

    const activeArchive = await evalJs('document.querySelector("#save-btn").textContent');
    await evalJs(`window.showOpenFilePicker = async () => [{ getFile: async () =>
        new File(['song.timing = "explicit";'], 'retired.sw') }];
        document.querySelector('#open-btn').click();`);
    await until(() => evalJs('document.querySelector("#status-errors").textContent.includes("Remove song.timing")'),
        'Retired source must report its error');
    assert.equal(await evalJs('document.querySelector("#save-btn").textContent'), activeArchive,
        'A rejected source file must leave the current archive open');

    if (process.env.SONGWALKER_TEST_VOICE === '1') {
        const source = 'const voice = Voice({ preset: "soft" });\nphrase();\n' +
            'track phrase() { track.instrument = voice; "Hel-"^G4@1 1 "lo"^A4@1 1 }';
        await evalJs(`window.showOpenFilePicker = async () => [{getFile: async () =>
            new File([${JSON.stringify(source)}], 'Voice check.sw')}]; document.querySelector('#open-btn').click();`);
        await until(() => evalJs('!document.querySelector("#voice-archive-btn").hidden'), 'The editable Voice song did not open');
        await evalJs(`(() => {
            document.querySelector('#tab-editor').click();
            const mode = document.querySelector('#song-view');
            mode.value = 'arrange';
            mode.dispatchEvent(new Event('change'));
            document.querySelector('.arrange-clip').click();
            document.querySelector('#song-clip-instrument').click();
            document.querySelector('#song-edit-voice').focus();
        })()`);
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        await until(() => evalJs('document.activeElement.id === "configuration-title" && document.activeElement.textContent.includes("voice")'),
            'Keyboard access did not open the Voice configuration');
        assert.equal(await evalJs(`(() => {
            const hint = document.querySelector('#configuration-starter-voice-hint');
            const preset = document.querySelector('select[aria-describedby="configuration-starter-voice-hint"]');
            return Boolean(preset?.labels[0]?.textContent.startsWith('Starter voice') &&
                hint?.textContent.includes('built-in defaults') && hint.textContent.includes('may change'));
        })()`), true, 'Starter voice description must identify the defaults and their upgrade behavior');
        const prior = await evalJs('window.audioChunks.length');
        await send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await evalJs(`(() => {
            const form = document.querySelector('.configuration-form');
            form.querySelector('select').value = 'robot';
            [...form.querySelectorAll('button')].find(button => button.textContent === 'Preview voice').click();
        })()`);
        await until(() => evalJs(`window.audioChunks.length > ${prior} &&
            document.querySelector('.configuration-form [role=status]').textContent.includes('Playing')`),
            'The staged voice preview did not render');
        await send('Emulation.setCPUThrottlingRate', { rate: 1 });
        assert.equal(await saved(), source);
        await evalJs(`[...document.querySelectorAll('.configuration-form button')].find(button => button.textContent === 'Apply').click()`);
        await until(async () => (await saved()).includes('preset: "robot"'), 'Voice settings did not update the source');
        await evalJs(`window.showSaveFilePicker = async () => ({createWritable: async () => ({
            async write(data) { window.voiceArchiveBytes = Array.from(new Uint8Array(data)); },
            async close() {}
        })}); document.querySelector('#voice-archive-btn').click();`);
        const bytes = Buffer.from(await until(() => evalJs('window.voiceArchiveBytes'), 'Voice archive export did not finish')
            .catch(async error => { throw Error(error.message + ': ' + await evalJs('document.querySelector("#status-errors").textContent')); }));
        const manifest = JSON.parse(bytes.subarray(8, 8 + bytes.readUInt32LE(4)));
        assert.ok(manifest.files.every(file => 'embedded' in file.storage));
        assert.equal(manifest.entry, 'song.sw');
        await evalJs(`window.showOpenFilePicker = async () => [{getFile: async () =>
            new File([new Uint8Array(${JSON.stringify([...bytes])})], 'Voice roundtrip.swa')}]; document.querySelector('#open-btn').click();`);
        await until(() => evalJs('document.querySelector("#save-btn").textContent === "Download .swa"'), 'Voice archive did not reopen');
        assert.match(await saved(), /preset: "robot"/);
        console.log('Chrome verified keyboard-accessible voice settings, draft preview, Apply and an offline .swa round trip.');
    }

    if (sampleCatalog || process.env.SONGWALKER_TEST_PACKAGED_CATALOG === '1') {
        suppressChoirSample = false;
        await evalJs('localStorage.removeItem("songwalker_fold_configuration")');
        await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: archiveOfflineScript.identifier });
        await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        const examples = await evalJs(`[...document.querySelector('#song-select').options].map(option => option.value).filter(Boolean)`);
        assert.ok(examples.length > 0);
        const songs = await readdir(join(root, 'songs'));
        const publishedArchives = songs.filter(name => name.endsWith('.swa'));
        assert.equal(publishedArchives.length, examples.length * 2, 'Each example has a versioned archive and a stable alias');
        assert.ok(songs.every(name => !name.endsWith('.sw')));
        const separateAssets = ['*/songwalker-drums/*', '*/songwalker-rhythm/*', '*/songwalker-electro/*', '*/songwalker-samples/*',
            '*/songwalker-example-catalog/*', '*/snesology-retro/*', '*/sound-bank/*', '*/test-catalog/*',
            '*songwalker-library/*', '*snesology-daa154.gitlab.io/*'];
        const offline = isOffline => send('Network.emulateNetworkConditions', {
            offline: isOffline, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
        });
        const metrics = [];
        const configurationDemos = {
            'first-groove': ['roundedBass oscillator', 'glassLead oscillator', 'kit kit aliases'],
            'sleep-choir': ['pad oscillator'],
            'synth-waves': ['lead oscillator', 'pad oscillator', 'drums kit aliases'],
            'chiptune-march': ['square oscillator', 'pulse oscillator', 'kit kit aliases'],
            'rock-beat': ['bass oscillator', 'rhythm oscillator', 'drums kit aliases'],
            'jazz-cafe': ['drums kit aliases'],
            'funk-slap': ['drums kit aliases'],
            'latin-groove': ['drums kit aliases'],
            '432hz-meditation': ['pad oscillator'],
            'composite-demo': ['sine oscillator'],
            'modern-groove': ['drums kit aliases'],
        };
        await send('Network.enable');
        await send('Network.setCacheDisabled', { cacheDisabled: true });
        await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Network.setBlockedURLs', { urls: separateAssets });
        for (const slug of examples) {
            const archive = await readFile(join(root, 'songs', slug + '.swa'));
            const path = archivePath(slug, archive);
            assert.deepEqual(await readFile(join(root, path)), archive, slug);
            assert.ok(archive.length < 5_000_000, slug);
            const manifest = JSON.parse(archive.subarray(8, 8 + archive.readUInt32LE(4)));
            assert.ok(manifest.files.every(file => 'embedded' in file.storage), slug);
            if (['first-groove', 'modern-groove', 'synth-waves', 'rock-beat', 'jazz-cafe', 'funk-slap', 'latin-groove'].includes(slug)) {
                assert.ok(manifest.files.some(file => /songwalker-(drums|rhythm|electro)\/.+\.wav/.test(file.path)), slug);
            }
            if (slug === 'chiptune-march') {
                const files = manifest.files.map(file => file.path);
                for (const wave of ['kick', 'snare', 'hat', 'tom']) {
                    assert.ok(files.includes(`snesology-retro/v1/${wave}.wav`), wave);
                }
            }
            const songRequests = networkRequests.length;
            const archiveCount = archiveRequests.length;
            const page = 'http://127.0.0.1:' + server.address().port + '/?example=' + encodeURIComponent(slug);
            await send('Page.navigate', { url: page });
            const readyMs = await until(() => evalJs(`window.musicPlayAttached && location.href === ${JSON.stringify(page)} &&
                document.querySelector('#save-btn').textContent === 'Download .swa' &&
                document.querySelector('#status').hasAttribute('data-example-ready') && performance.now()`), slug + ' did not prepare')
                .catch(async error => {
                    const state = await evalJs(`({ url: location.href, save: document.querySelector('#save-btn')?.textContent,
                        status: document.querySelector('#status')?.textContent, error: document.querySelector('#status-errors')?.textContent })`);
                    throw new Error(error.message + ': ' + JSON.stringify(state));
                });
            const configurations = configurationDemos[slug];
            if (configurations) await until(() => evalJs(`
                ${JSON.stringify(configurations)}.every(label => document.querySelector(
                    '[aria-label="Source for ' + label + '"]')?.getAttribute('aria-expanded') === 'false')`),
            slug + ' should open with its instrument configurations folded');
            await until(() => evalJs(`(async () => {
                const player = document.querySelector('ct-music');
                if (!player?.musicReady) return false;
                await player.musicReady;
                return true;
            })()`), slug + ' Player assets were not ready');
            await offline(true);
            const click = await evalJs(`window.audioChunks.length = 0;
                const at = performance.now(); document.querySelector('#play-btn').click(); at`);
            await until(() => evalJs(`window.audioChunks.length >= 2 || document.querySelector('#status-errors').textContent`),
                slug + ' did not play offline');
            assert.equal(await evalJs(`document.querySelector('#status-errors').textContent`), '', slug);
            assert.equal(await evalJs(`document.querySelector('#status-warnings').textContent`), '', slug);
            assert.ok(await evalJs('window.audioChunks.every(count => count > 0 && count <= 4096)'), slug);
            const playMs = await evalJs('window.firstAudioChunkAt') - click;
            await evalJs(`document.querySelector('#stop-btn').click()`);
            const observed = networkRequests.slice(songRequests).map(value => new URL(value).pathname);
            assert.deepEqual(observed.filter(path => path.startsWith('/songs/')), [path], slug);
            assert.deepEqual(observed.filter(value => /^\/(songwalker-(drums|rhythm|electro|samples|example-catalog)|sound-bank|test-catalog)\//.test(value)), [], slug);
            assert.deepEqual(archiveRequests.slice(archiveCount), [path], slug);
            metrics.push({ slug, bytes: archive.length, readyMs: Math.round(readyMs), playMs: Math.round(playMs) });
            await offline(false);
        }
        console.log('Chrome played all ' + examples.length + ' examples offline with one archive download each and no instrument substitutions.');
        console.log('Archive timing samples (navigation to ready, prepared Play to first buffer)', JSON.stringify(metrics));
    }

} finally {
    socket?.close();
    chrome.kill();
    if (chrome.exitCode === null && chrome.signalCode === null) await once(chrome, 'exit').catch(() => {});
    server.closeAllConnections();
    server.close();
    await rm(profile, { recursive: true, force: true });
}
