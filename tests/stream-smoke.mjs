import { midiFixture } from './midi-file-fixture.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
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
const archivePath = (slug, bytes) => `/songs/${slug}-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.swa`;

const server = createServer(async (req, res) => {
    try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const name = url.pathname;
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
        const path = resolve(root + (name === '/' ? '/index.html' : name));
        if (!path.startsWith(root + '/')) return res.writeHead(404).end();
        const file = await readFile(path);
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
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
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
          window.workspaceNavigation = Math.random();
          try {
              // Existing editing fixtures start inside Studio. The shell and workspace fixtures
              // exercise the real Player default and restore their own session state.
              if (!['?shell-test', '?workspace-persistence'].includes(location.search) &&
                  !sessionStorage.getItem(${storageKey} + '_workspace_tab_session')) {
                  sessionStorage.setItem(${storageKey} + '_workspace_tab_session', JSON.stringify({ mode: 'studio' }));
              }
              if (location.search !== '?midi-connection') localStorage.removeItem(${storageKey} + '_midi_input');
              if (location.search !== '?workspace-persistence' && !new URLSearchParams(location.search).has('full-window-test')) {
                  localStorage.removeItem(${storageKey} + '_workspace_tab');
                  localStorage.removeItem(${storageKey} + '_workspace_view');
              }
              if (location.search === '?sample-test') localStorage.setItem(${storageKey}, ${JSON.stringify(homepageChoir().source)});
              else if (location.search === '?arrange-controls') localStorage.setItem(${storageKey}, ${JSON.stringify(arrangedSong)});
              else if (location.search === '?arrange-test') localStorage.setItem(${storageKey}, ${JSON.stringify(homepageExamples().source)});
              else if (location.search === '?chip-editor') localStorage.setItem(${storageKey}, ${JSON.stringify(chipSource)});
              else if (location.search === '?configuration-test') localStorage.setItem(${storageKey}, ${JSON.stringify(configurationExample)});
              else if (location.search === '?mastering-test') localStorage.setItem(${storageKey}, 'song.beatsPerMinute = 120; C4@2 2; E4@2 2;');
              else if (location.search === '?isolated-effects-test') localStorage.setItem(${storageKey}, ${JSON.stringify(isolatedExample)});
              else if (location.search === '?sample-new') localStorage.removeItem(${storageKey});
              else if (location.search === '?drag-test') localStorage.setItem(${storageKey}, ${JSON.stringify(denseSong)});
              else if (location.search === '?completion-test') localStorage.setItem(${storageKey}, 'track.no');
              else if (location.search === '?pitch-target-test') localStorage.setItem(${storageKey}, ${JSON.stringify(pitchedSong)});
              else if (location.search === '?tracker-test') localStorage.setItem(${storageKey}, ${JSON.stringify(trackerSong)});
              else if (location.search === '?tracker-scroll-test') localStorage.setItem(${storageKey}, ${JSON.stringify(continuousTrackerSong)});
              else if (location.search === '?kit-tracker-test') localStorage.setItem(${storageKey}, ${JSON.stringify(kitTrackerSong)});
              else if (location.search === '?overlapping-tracker-test') localStorage.setItem(${storageKey}, ${JSON.stringify(overlappingTrackerSong)});
              else if (location.search === '?recording-test') localStorage.setItem(${storageKey}, ${JSON.stringify(recordingSong)});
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
    if (process.env.SONGWALKER_SHELL_ONLY === '1') {
        await send('Page.enable');
        const base = 'http://127.0.0.1:' + server.address().port + '/';
        await send('Page.navigate', { url: base + '?shell-test' });
        await until(() => evalJs('window.musicPlayAttached'), 'SongWalker did not initialize');
        assert.equal(await evalJs('document.querySelector("#tab-player").ariaSelected'), 'true');
        assert.equal(await evalJs('document.querySelector("#panel-studio").hidden'), true);
        assert.equal(await evalJs('document.querySelector("#preset-btn").hidden'), true);
        await evalJs('document.querySelector("#song-player-studio").click()');
        assert.equal(await evalJs('document.activeElement.id'), 'tab-studio');
        assert.equal(await evalJs('document.querySelector("#panel-studio").hidden'), false);
        await evalJs('document.querySelector("#tab-settings").click()');
        const loaded = new Promise(resolve => {
            const original = socket.onmessage;
            socket.onmessage = event => {
                original(event);
                if (JSON.parse(event.data).method === 'Page.loadEventFired') resolve();
            };
        });
        await send('Page.reload');
        await loaded;
        await until(() => evalJs('window.musicPlayAttached'), 'SongWalker did not restore after reload');
        assert.equal(await evalJs('document.querySelector("#tab-studio").ariaSelected'), 'true');
        assert.equal(await evalJs('document.querySelector("#tab-settings").ariaSelected'), 'true');
        await evalJs('document.querySelector("#tab-library").click()');
        assert.equal(await evalJs('document.querySelector("#preset-btn").hidden'), false);
        await evalJs('document.querySelector("#tab-player").click(); document.querySelector("#tab-library").click()');
        assert.equal(await evalJs('document.querySelector("#preset-btn").hidden'), true);
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        await evalJs('document.querySelector("#tab-studio").focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
        }
        assert.equal(await evalJs('document.activeElement.id'), 'tab-library');
        assert.equal(await evalJs(`[...document.querySelectorAll('.workspace-navigation button')].every(button =>
            button.getBoundingClientRect().right <= innerWidth)`), true);
        console.log('Chrome verified Player-first launch, Studio tab restore, preset exposure, and narrow keyboard navigation.');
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
    if (process.env.SONGWALKER_MIDI_FILE_ONLY === '1') {
        const address = 'http://127.0.0.1:' + server.address().port + '/?midi-file#song-editor';
        await send('Page.navigate', { url: address });
        await until(() => evalJs('window.musicPlayAttached'), 'MIDI file fixture did not initialize');
        const bytes = JSON.stringify([...midiFixture()]);
        await evalJs(`window.showOpenFilePicker = async () => [{ async getFile() {
            return new File([Uint8Array.from(${bytes})], "tempo-change.mid", {type: 'audio/midi'});
        }}];
        document.querySelector('#tab-library').click();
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
        document.querySelector('#tab-library').click(); document.querySelector('#export-midi-btn').click();`);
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
        document.querySelector('#tab-library').click();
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
        await evalJs('document.querySelector("#tab-studio").click(); document.querySelector("#tab-editor").focus()');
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
        await evalJs('document.querySelector("#tab-studio").click(); document.querySelector("#tab-editor").click(); document.querySelector("#song-view").value = "instruments";'
            + 'document.querySelector("#song-view").dispatchEvent(new Event("change"));');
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
            document.querySelector('#tab-library').click();
            document.querySelector('.song-file-tools').open = true;
            document.querySelector('#export-btn').click();
        })()`);
        await until(() => evalJs('window.wavBlobs.length === 1'), 'No WAV exported with the listening limiter off');
        await evalJs(`(() => {
            document.querySelector('#tab-settings').click();
            document.querySelector('#song-listening-limiter').click();
            document.querySelector('#tab-library').click();
            document.querySelector('.song-file-tools').open = true;
            document.querySelector('#export-btn').click();
        })()`);
        await until(() => evalJs('window.wavBlobs.length === 2'), 'No WAV exported with the listening limiter on');
        const equalWaves = await evalJs(`(async () => {
            const [off, on] = await Promise.all(window.wavBlobs.map(async blob => new Uint8Array(await blob.arrayBuffer())));
            return off.length === on.length && off.every((byte, index) => byte === on[index]);
        })()`);
        assert.equal(equalWaves, true, 'Listening protection must stay outside the WAV export');
        const monitored = await evalJs(`(async () => {
            async function peak(enabled) {
                const audio = new OfflineAudioContext(2, 4800, 48000);
                await audio.audioWorklet.addModule('/listening-limiter.js');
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
        assert.ok(monitored[0] < 0.8 && monitored[0] > 0.78);
        assert.ok(monitored[1] > 1.39);
        console.log('Chrome verified keyboard operation, saved gain, and combined listening protection with the limiter on and off.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_FULL_WINDOW_ONLY === '1') {
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?full-window-test&fixture=other#song-editor' });
        await until(() => evalJs('window.musicPlayAttached'), 'Full-window fixture did not initialize');
        const button = 'document.querySelector("#full-window-btn")';
        const footer = expanded => evalJs(`(() => {
            const bar = document.querySelector('.editor-statusbar').getBoundingClientRect();
            const scroll = document.querySelector('.workspace-scroll').getBoundingClientRect();
            const site = document.querySelector('.footer').getBoundingClientRect();
            const bottom = ${expanded} ? innerHeight : site.top;
            return bar.height > 0 && bar.top >= scroll.bottom - 1 && Math.abs(bar.bottom - bottom) <= 2;
        })()`);
        assert.equal(await footer(false), true, 'The status bar must sit above the page footer');
        await evalJs(`document.querySelector('#tab-settings').click(); ${button}.focus();`);
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        await until(() => evalJs(button + '.textContent === "Exit full window"'), 'Full-window mode did not activate');
        assert.equal(await evalJs('document.fullscreenElement'), null, 'Full-window mode must leave browser chrome alone');
        assert.equal(await footer(true), true, 'The status bar must reach the full-window viewport bottom');
        const previous = await evalJs('window.workspaceNavigation');
        await send('Page.reload', {});
        await until(() => evalJs(`window.musicPlayAttached && window.workspaceNavigation !== ${previous}
            && ${button}.textContent === "Exit full window"`), 'Full-window mode did not restore after refresh');
        assert.equal(await evalJs('document.querySelector("#tab-settings").getAttribute("aria-selected")'), 'true');
        assert.equal(await evalJs('new URLSearchParams(location.search).get("fixture")'), 'other');
        assert.equal(await evalJs('location.hash'), '#song-editor');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 580, deviceScaleFactor: 1, mobile: true });
        const scrollTop = await evalJs(`(() => {
            const scroll = document.querySelector('.workspace-scroll');
            scroll.scrollTop = scroll.scrollHeight;
            return scroll.scrollTop;
        })()`);
        assert.ok(scrollTop > 0, 'The narrow Settings pane must still scroll independently');
        assert.equal(await footer(true), true, 'The narrow status bar must stay visible while Settings scrolls');
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        assert.equal(await evalJs('new URLSearchParams(location.search).has("full-window")'), false);
        assert.equal(await evalJs(button + '.textContent'), 'Full window');
        assert.equal(await footer(false), true);
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified full-window reload, query and tab preservation, Escape, and status visibility while a narrow pane scrolls.');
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
        await evalJs(`(() => { const view = document.querySelector('#song-view'); view.value = 'instruments';
            view.dispatchEvent(new Event('change')); })()`);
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
                const tabs = [...document.querySelectorAll('#panel-studio > [role="tablist"] [role="tab"]')];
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
        await evalJs('document.querySelector("#tab-studio").click()');
        await check('editor', 'piano');
        await evalJs(`const view = document.querySelector('#song-view');
            view.value = 'tracker'; view.dispatchEvent(new Event('change'));
            document.querySelector('#tab-editor').focus();`);
        async function key(key, code, windowsVirtualKeyCode) {
            for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode });
        }
        await key('End', 'End', 35);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-commands');
        await key('ArrowLeft', 'ArrowLeft', 37);
        assert.equal(await evalJs('document.activeElement.id'), 'tab-settings');
        await reload();
        await check('settings', 'tracker');
        assert.equal(await evalJs('document.activeElement === document.body'), true);
        await evalJs(`document.querySelector('#tab-settings').focus()`);
        await key('Home', 'Home', 36);
        await check('editor', 'tracker');
        assert.equal(await evalJs(`document.querySelector('#tracker-grid').closest('[hidden]') === null`), true);
        await evalJs('document.querySelector("#tab-library").click()');
        await reload();
        assert.equal(await evalJs('document.querySelector("#tab-library").ariaSelected'), 'true');
        await evalJs('document.querySelector("#tab-studio").click()');
        await check('editor', 'tracker');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        assert.equal(await evalJs(`(() => {
            const top = [...document.querySelectorAll('#song-editor > .workspace-navigation button')];
            const heights = new Set(top.map(button => button.getBoundingClientRect().height));
            return top.length === 4 && heights.size === 1 &&
                top.every(button => button.getBoundingClientRect().right <= innerWidth);
        })()`), true, 'All four controls must have the same height and fit at a narrow width');
        await evalJs(`sessionStorage.setItem(${storageKey} + '_workspace_tab_session', '{"mode":"studio","studioTab":"removed-tab"}');
            localStorage.setItem(${storageKey} + '_workspace_view', 'removed-view');`);
        await reload();
        await check('editor', 'piano');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified workspace reload, neutral focus, accessible keyboard navigation, narrow tabs and invalid preference fallback.');
        break browserSuite;
    }
    if (process.env.SONGWALKER_VISUALIZER_ONLY === '1') {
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
        const strip = 'document.querySelector("#song-visualizer-strip")';
        const toggle = 'document.querySelector("#song-visualizer-toggle")';
        await until(() => evalJs('!' + strip + '.hidden && ' + toggle + '.getAttribute("aria-expanded") === "true"'),
            'The compact visualizer was missing from the default Editor view');
        await evalJs(toggle + '.focus()');
        for (const type of ['rawKeyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        }
        assert.equal(await evalJs(strip + '.hidden'), true);
        assert.equal(await evalJs(toggle + ' === document.activeElement'), true);
        const firstNavigation = await evalJs('window.workspaceNavigation');
        await send('Page.reload', {});
        await until(() => evalJs('window.musicPlayAttached && window.workspaceNavigation !== ' + firstNavigation +
            ' && ' + toggle + '.getAttribute("aria-expanded") === "false"'), 'Hidden strip setting did not survive reload');
        const showVisualizer = '(() => { const view = document.querySelector("#song-view"); view.value = "visualizer"; ' +
            'view.dispatchEvent(new Event("change")); })();';
        await evalJs(toggle + '.click(); ' + showVisualizer + ' document.querySelector("#play-btn").click();');
        await until(() => evalJs('window.audioChunks.length > 0'), 'The synthetic SPC did not play');
        await until(() => evalJs(`(() => {
            const levels = [...document.querySelectorAll('#panel-visualizer meter')];
            return levels.length === 8 && levels[0].value > 0 && levels[1].value > 0 &&
                levels.slice(2).every(meter => meter.value === 0);
        })()`), 'The visualizer did not expose eight measured SPC voices');
        assert.equal(await evalJs(strip + '.hidden'), true, 'The full view displayed a duplicate strip');
        assert.equal(await evalJs(toggle + '.hidden'), true);
        assert.equal(await evalJs(`typeof window.ClevertreeVisualizerSignal?.drawBars`), 'function');
        await evalJs(`(() => {
            const view = document.querySelector('#song-view');
            view.value = 'instruments';
            view.dispatchEvent(new Event('change'));
            document.querySelector('#song-preview-midi').click();
        })()`);
        await until(() => evalJs(`document.querySelector('#song-visualizer-strip p').textContent === 'Song + Audition'`),
            'The compact visualizer did not show the song and audition together');
        await evalJs('window.ClevertreeVisualizerSignal = undefined');
        await until(() => evalJs(`(() => {
            const canvas = document.querySelector('#song-visualizer-strip canvas');
            const alpha = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height - 2).data;
            return !canvas.closest('[hidden]') && alpha.some((value, index) => index % 4 === 3 && value > 0);
        })()`), 'The compact spectrum did not render with the shared renderer unavailable');
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        assert.equal(await evalJs(strip + '.scrollHeight <= ' + strip + '.clientHeight + 1'), true);
        assert.equal(await evalJs(strip + '.scrollWidth <= ' + strip + '.clientWidth + 1'), true);
        await evalJs('document.querySelector("#tab-settings").click()');
        assert.equal(await evalJs(strip + '.hidden'), true, 'The strip remained visible in Settings');
        await evalJs(showVisualizer);
        await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
        assert.equal(await evalJs(`document.querySelector('#panel-visualizer').scrollWidth <= document.querySelector('#panel-visualizer').clientWidth + 1`), true);
        await evalJs(`document.querySelector('#panel-visualizer button').click()`);
        assert.equal(await evalJs(`document.querySelector('#song-visualizer-strip button').textContent`), 'Resume visualizer');
        assert.deepEqual(pageErrors, []);
        console.log('Chrome verified the default strip, persisted keyboard toggle, mixed audio, fallback spectrum, measured SPC voices and narrow layout.');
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
        await evalJs(`(() => {
            document.querySelector('#tab-editor').click();
            const view = document.querySelector('#song-view');
            view.value = 'instruments'; view.dispatchEvent(new Event('change'));
        })()`);
        const pointFor = name => evalJs(`(() => {
            const list = document.querySelector('#song-preview-instrument');
            const option = [...list.options].find(item => item.textContent === ${JSON.stringify(name)});
            const rect = option?.getBoundingClientRect();
            const box = list.getBoundingClientRect();
            return rect?.width && rect.top >= box.top && rect.bottom <= box.bottom ?
                { x: rect.left + rect.width / 2, y: (rect.top + rect.bottom) / 2 } : null;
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
        await until(() => evalJs(`Boolean(document.querySelector('[aria-label="Edit roundedBass oscillator"]'))`),
            'The code oscillator inspector is unavailable');
        await evalJs(`document.querySelector('[aria-label="Edit roundedBass oscillator"]').click()`);
        await until(() => evalJs('Boolean(document.querySelector("#panel-instruments .configuration-form"))'),
            'The oscillator configuration did not open');
        const bassInEditor = await until(() => pointFor('roundedBass'), 'Opening the oscillator editor hid the named instrument list');
        await mouse('mousePressed', bassInEditor);
        await mouse('mouseReleased', bassInEditor);
        assert.equal(await value(), 'project:roundedBass', 'The open sound editor prevented switching the preview instrument');
        await audition('roundedBass with an instrument editor open');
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
        await until(async () => await archiveStatus() === 'Unsaved archive changes' && await selectedGain() === '0.42',
            'Applying the selected instrument draft did not update the archive source');
        await evalJs(`document.querySelector('#song-undo').click()`);
        await until(async () => await selectedGain() === initialGain, 'One Undo did not restore the original Gain');
        assert.equal(await evalJs('document.querySelector("#song-draft-status").textContent'), '');
        const selectInstrument = name => evalJs(`(() => {
            const picker = document.querySelector('#song-preview-instrument');
            const option = [...picker.options].find(item => item.textContent === ${JSON.stringify(name)});
            if (!option) return false;
            picker.value = option.value;
            picker.dispatchEvent(new Event('change'));
            return true;
        })()`);
        const fieldAvailable = name => evalJs(`Boolean(document.querySelector('${inspector} [data-instrument-field="${name}"]'))`);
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
            await evalJs(`(() => {
                document.querySelector('#tab-editor').click();
                const view = document.querySelector('#song-view');
                view.value = 'instruments';
                view.dispatchEvent(new Event('change'));
            })()`);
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
        console.log('Chrome selected roundedBass and glassLead in First Groove and auditioned both over simulated MIDI, including with the sound editor open. Draft audition, Cancel, Apply and one Undo passed.');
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
        ` });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?example=synth-audition' });
        await until(() => evalJs(`window.musicPlayAttached && document.querySelector('#status').hasAttribute('data-example-ready')`),
            'Synth Audition archive did not open');
        await chooseCommand('Connect MIDI device');
        await evalJs(`document.querySelector('#tab-editor').click();
            const view = document.querySelector('#song-view');
            view.value = 'instruments'; view.dispatchEvent(new Event('change'));`);
        await until(() => evalJs('document.querySelector("#song-midi-input").value === "audition-fixture"'), 'MIDI fixture did not connect');
        const select = name => evalJs(`(() => { const picker = document.querySelector('#song-preview-instrument');
            picker.value = 'project:' + ${JSON.stringify(name)};
            picker.dispatchEvent(new Event('change')); return picker.value; })()`);
        const count = () => evalJs('window.audioChunks.length');
        const before = await evalJs(`localStorage.getItem(${storageKey})`);
        for (const name of ['warmPad', 'resonantKeys', 'pluckedHybrid', 'softChoirHybrid']) {
            assert.equal(await select(name), 'project:' + name);
            await evalJs(`window.checkChoirSignal = true; window.choirPeak = 0;
                window.auditionMidi([0x90,60,80]); window.auditionMidi([0x90,64,72]);`);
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
        assert.deepEqual(pageErrors, []);
        console.log('Chrome played all four patches, sustained and released the hybrid, and verified keyboard audition from the archive.');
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
        await evalJs(`(() => { const view = document.querySelector('#song-view'); view.value = 'instruments';
            view.dispatchEvent(new Event('change')); })()`);
        await evalJs(picker + '.selectedIndex = -1; ' + picker + '.dispatchEvent(new Event("change"))');
        assert.equal(await evalJs(picker + '.value'), 'project:firstSound', 'Clearing the picker did not restore the first instrument');
        await connect('empty-audition');
        await until(() => evalJs(picker + '.value === "fallback:sine"'), 'An empty song did not select the sine fallback');
        await play('The fallback from the Editor');
        await evalJs(`(() => { const view = document.querySelector('#song-view'); view.value = 'instruments';
            view.dispatchEvent(new Event('change')); })()`);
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
        await evalJs(`const view = document.querySelector('#song-view'); view.value='instruments'; view.dispatchEvent(new Event('change'));`);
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
            const select = document.querySelector('#song-view');
            select.value = ${JSON.stringify(value)};
            select.dispatchEvent(new Event('change'));
        })()`);
        const persistedSource = () => evalJs(`localStorage.getItem(${storageKey})`);
        await setSongView('instruments');
        assert.equal(await evalJs('document.querySelector("#tab-instruments")'), null);
        assert.equal(await evalJs('document.querySelector("#panel-instruments").hidden'), false);
        assert.equal(await evalJs('document.querySelector("#song-code").hidden'), false);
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
            const r = document.querySelector('#song-preview-instrument').getBoundingClientRect();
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
        await setSongView('instruments');
        const beforePreview = await persistedSource();
        await evalJs('window.testMidi([0x80, 67, 0]); window.testMidi([0x90, 73, 99]); window.testMidi([0x80, 73, 0]);');
        assert.equal(await persistedSource(), beforePreview, 'Audition wrote notes into the active take');
        assert.equal(await evalJs('document.querySelector("#song-record").hasAttribute("data-recording")'), true);
        await setSongView('arrange');
        await evalJs('window.testMidi([0x90, 69, 91]); window.testMidi([0x80, 69, 0]);');
        assert.match(await persistedSource(), /A4\*91/, 'Recording did not resume in Arrange');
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
        await evalJs(`document.querySelector('#song-view').value = 'instruments'; document.querySelector('#song-view').dispatchEvent(new Event('change'));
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
        await evalJs(`document.querySelector('#song-view').value = 'instruments'; document.querySelector('#song-view').dispatchEvent(new Event('change'));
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
        Boolean(document.querySelector('#panel-instruments .configuration-form') && document.querySelector('#song-workspace > #song-code')?.getBoundingClientRect().width)`), 'Keyboard edit did not open beside Code')
        .catch(async error => { throw Error(error.message + ': ' + JSON.stringify(await evalJs(`({
            focus: document.activeElement.outerHTML.slice(0, 160), title: document.querySelector('#configuration-title')?.textContent,
            layout: document.querySelector('.configuration-layout')?.className, selected: document.querySelector('[role=tab][aria-selected=true]')?.id
        })`)) + '\n' + pageErrors.join('\n')); });
    await evalJs(`document.querySelector('#song-oscillator-controls label:nth-of-type(2) input').value = '0.42';
        document.querySelector('#song-oscillator-controls label:nth-of-type(3) input').value = '0.12';`);
    assert.equal(await draft(), originalConfiguration);
    await send('Emulation.setDeviceMetricsOverride', { width: 540, height: 860, deviceScaleFactor: 1, mobile: false });
    await until(() => evalJs('document.querySelector("#song-code").hidden && document.querySelector("#panel-instruments .configuration-form")'),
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
        await until(() => evalJs('window.musicPlayAttached && !document.querySelector("#song-code-outline").hidden'),
            'The isolated demo did not load its Code outline');
        await evalJs('document.querySelector("#song-code-outline summary").focus()');
        assert.ok(await evalJs('document.activeElement.matches("#song-code-outline summary")'));
        await pressSpace();
        await until(() => evalJs('document.querySelector("#song-code-outline").open'), 'Space must open the Code outline');
        await evalJs(`[...document.querySelectorAll('#song-code-outline-items button')]
            .find(button => button.textContent === 'melody()').focus()`);
        assert.ok(await evalJs('document.activeElement.matches("#song-code-outline-items button")'));
        await pressSpace();
        await until(() => evalJs(`document.querySelector("#song-code").contains(document.activeElement) &&
            !document.querySelector("#song-code-outline").open`), 'The outline jump must focus Code');
        await evalJs(`const view = document.querySelector('#song-view');
            view.value = 'arrange'; view.dispatchEvent(new Event('change'));
            [...document.querySelectorAll('.arrange-clip')].find(clip => clip.textContent === 'melody').click();`);
        assert.equal(await evalJs('document.querySelector("#song-function-source").disabled'), false);
        await evalJs('document.querySelector("#song-view").value = "instruments"; document.querySelector("#song-view").dispatchEvent(new Event("change")); document.querySelector("#sound-tab-effects").click()');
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
        const tabs = document.querySelector('.workspace-tabs').getBoundingClientRect();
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
    await evalJs(`document.querySelector('#song-view').value = 'instruments'; document.querySelector('#song-view').dispatchEvent(new Event('change'));
        document.querySelector('#song-kit-aliases').open = true;
        const alias = [...document.querySelectorAll('#song-kit-rows input')].find(input => input.value === 'hat');
        alias.value = 'h';
        document.querySelector('#song-kit-save').click();`);
    await until(() => evalJs(`localStorage.getItem(${storageKey}).includes('h*100@0.25')`),
        'Saving a shorter alias did not update the named notes');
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
    assert.equal(await evalJs('document.activeElement.id'), 'tab-library');
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-commands');
    assert.equal(await evalJs('document.activeElement.getAttribute("aria-selected")'), 'true');
    assert.equal(await evalJs('document.querySelector(".workspace-navigation").querySelectorAll("button").length'), 5);
    assert.equal(await evalJs('document.querySelector("#song-midi-settings")'), null);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(() => evalJs('!document.querySelector("#panel-commands").hidden && document.activeElement.id === "song-command-query"'),
        'Enter on Commands should focus search');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(() => evalJs('document.querySelector("#panel-commands").hidden && document.activeElement.id === "tab-library"'),
        'Escape should return to the previous workspace');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.equal(await evalJs('document.activeElement.id'), 'full-window-btn', 'Tab should move from the workspace tabs to Full window');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.equal(await evalJs('document.activeElement.id'), 'play-btn', 'Tab should move from Full window to playback');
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
    await evalJs(`const mutes = document.querySelector('#song-monitor-instruments');
        document.querySelector('#song-view').value = 'instruments'; document.querySelector('#song-view').dispatchEvent(new Event('change'));
        mutes.querySelector('input').focus();`);
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:' ', code:'Space', windowsVirtualKeyCode:32, text:' ' });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:' ', code:'Space', windowsVirtualKeyCode:32 });
    assert.equal(await evalJs('document.querySelector("#song-monitor-instruments input").checked'), true);
    const beforeLoopEdit = await evalJs(`localStorage.getItem(${storageKey})`);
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
    assert.equal(await evalJs('document.querySelector("h1").textContent.trim()'), isSnesology ? 'SNESology' : 'Songwalker');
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
        document.querySelector('#tab-library').click();
        document.querySelector('.song-file-tools > summary').click();
        trigger.click();
    })()`);
    assert.equal(await evalJs('!document.querySelector(".preset-browser").hidden && document.activeElement.classList.contains("pb-search")'), true);
    await evalJs('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))');
    assert.equal(await evalJs('document.querySelector(".preset-browser").hidden && document.activeElement.id === "preset-btn"'), true);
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
    assert.equal(await tabsAboveTransport(), true, 'Workspace tabs must appear above playback on narrow screens');
    await evalJs('document.querySelector("#tab-editor").focus()');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-commands');
    assert.equal(await evalJs(`(() => {
        const tabs = document.querySelector('.workspace-tabs').getBoundingClientRect();
        const focusedTab = document.activeElement.getBoundingClientRect();
        return focusedTab.left >= tabs.left && focusedTab.right <= tabs.right;
    })()`), true, 'Keyboard focus must reveal the last tab on narrow screens');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
    assert.equal(await evalJs('document.activeElement.id'), 'tab-editor');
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
        document.querySelector('#tab-library').click();
        document.querySelector('#song-project-save').click();
    })()`);
    await until(() => evalJs('!document.querySelector("#song-project-open").disabled'), 'The plain project was not saved');
    await evalJs('document.querySelector("#new-btn").click(); document.querySelector("#song-project-open").click();');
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
        assert.equal(await evalJs('document.activeElement.id'), 'tab-editor', `Up from Play must reach the workspace tabs at ${width}px`);
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
        assert.equal(await evalJs('document.activeElement.id'), 'play-btn', `Down from Editor must return to Play at ${width}px`);
    }
    const homepage = 'http://127.0.0.1:' + server.address().port + '/?sample-test';
    await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 860, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: homepage });
    await until(() => evalJs('window.musicPlayAttached && document.querySelectorAll("#song-grid button").length > 0'), 'The homepage example did not compile');
    assert.equal(choirRequests.length, 0, 'Opening the editor should not fetch instrument data');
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
    await until(() => evalJs('window.musicPlayAttached && document.querySelector("#song-view").value === "arrange" && document.querySelectorAll(".arrange-clip").length === 8'), 'Homepage did not open the nested arrangement');
    assert.equal(await evalJs('document.querySelector(".arrange-disclosure").getAttribute("aria-expanded")'), 'true');
    await evalJs('document.querySelector(".arrange-disclosure").click()');
    assert.equal(await evalJs('document.querySelector(".arrange-disclosure").getAttribute("aria-expanded")'), 'false');
    await evalJs('document.querySelector(".arrange-disclosure").click()');
    await evalJs(`[...document.querySelectorAll('.arrange-clip')].find(clip => clip.textContent === 'percussion').click()`);
    await evalJs('document.querySelector("#song-clip-instrument").click()');
    assert.match(await evalJs('document.querySelector("#song-instrument-status").textContent'), /Workshop Kit/);
    await evalJs('document.querySelector("#song-preset-details summary").click()');
    await until(() => evalJs('document.querySelector("#song-preset-graph").textContent.includes("oneShot")'), 'Pinned drum preset details did not load');
    await evalJs('document.querySelector("#song-view").value = "arrange"; document.querySelector("#song-view").dispatchEvent(new Event("change"))');
    assert.equal(await evalJs('document.querySelector("#panel-editor").hidden'), false);
    await evalJs(`[...document.querySelectorAll('.arrange-clip')].find(clip => clip.textContent === 'melody').click()`);
    await evalJs('document.querySelector("#song-clip-notes").click()');
    assert.equal(await evalJs('document.querySelector("#song-view").value'), 'piano');
    assert.equal(await evalJs('document.querySelector("#song-track").value'), 'melody');
    assert.equal(await evalJs('document.activeElement.id'), 'song-grid-scroll');

    await evalJs('document.querySelector("#song-view").value = "instruments"; document.querySelector("#song-view").dispatchEvent(new Event("change"))');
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

    await evalJs('document.querySelector("#song-view").value = "instruments"; document.querySelector("#song-view").dispatchEvent(new Event("change")); document.querySelector("#song-instrument-copy").click()');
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
    })()`);
    await until(() => evalJs('document.querySelector("#save-btn").textContent === "Download .swa"'),
        'Examples did not reopen the archive');
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?sample-new' });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector("#save-btn").textContent === "Download .swa" && document.querySelectorAll(".arrange-clip").length === 8'), 'First visit did not load the packaged demo in Arrange');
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
    await evalJs(`document.querySelector('#tab-library').click();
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
    document.querySelector("#tab-library").click()`);
    await until(() => evalJs('[...document.querySelector("#song-projects").options].some(option => option.text === "Offline archive")'),
        'The saved archive was unavailable after reload');
    await evalJs(`const menu = document.querySelector('#song-projects');
        menu.value = [...menu.options].find(option => option.text === 'Offline archive').value;
        menu.dispatchEvent(new Event('change'));
        document.querySelector('#song-project-open').click();`);
    assert.equal(await evalJs('document.querySelector("#save-btn").textContent'), 'Download .swa');
    assert.ok(await evalJs('[...document.querySelector("#song-projects").options].some(option => option.text === "Legacy text song")'));
    await evalJs(`window.showSaveFilePicker = async options => ({
        async createWritable() { return {
            async write(data) { window.savedArchiveBytes = [...new Uint8Array(data)]; window.savedArchiveName = options.suggestedName },
            async close() {}
        } }
    });
    document.querySelector('#tab-library').click();
    document.querySelector('#save-btn').click();`);
    await until(() => evalJs('window.savedArchiveName === "song.swa" && window.savedArchiveBytes.length > 1000'),
        'Download did not write the archive to the file picker');
    assert.deepEqual(await evalJs('window.savedArchiveBytes.slice(0,4)'), [83, 87, 65, 1]);
    await evalJs(`document.querySelector('#new-btn').click();
        window.showOpenFilePicker = async () => [{async getFile() {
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
    await evalJs('document.querySelector("#tab-library").click()');
    await until(() => evalJs('[...document.querySelector("#song-projects").options].some(option => option.text === "Offline archive")'),
        'My Songs could not reopen while disconnected');
    await evalJs(`(() => {
        const picker = document.querySelector('#song-projects');
        picker.value = [...picker.options].find(option => option.text === 'Offline archive').value;
        picker.dispatchEvent(new Event('change'));
        document.querySelector('#song-project-open').click();
        document.querySelector('#play-btn').click();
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
