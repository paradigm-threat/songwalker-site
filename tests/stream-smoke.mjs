import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const root = resolve(process.env.SONGWALKER_BUNDLE || 'dist');
const types = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.wasm':'application/wasm' };
const server = createServer(async (req, res) => {
    try {
        const name = new URL(req.url, 'http://127.0.0.1').pathname;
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
    '--headless', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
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
try {
    const port = await until(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0],
        'Chrome did not start');
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open');
    const pending = new Map();
    let next = 0;
    socket.onmessage = ({ data }) => {
        const reply = JSON.parse(data);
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
    const source = `const swell = 0.3;
      track.beatsPerMinute = 40;
      track.tuningPitch = 432;
      tone(Oscillator({type: 'sine', attack: swell, release: 2, gain: 0.5}));
      track tone(inst) { track.instrument = inst; [A3, C#4]*6@4 4 }`;
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `window.audioChunks = [];
          try { localStorage.setItem('songwalker_source', ${JSON.stringify(source)}); } catch {}
          const add = EventTarget.prototype.addEventListener;
          EventTarget.prototype.addEventListener = function (type, ...args) {
            if (type === 'click' && this.id === 'play-btn') window.musicPlayAttached = true;
            return add.call(this, type, ...args);
          };
          const start = AudioBufferSourceNode.prototype.start;
          AudioBufferSourceNode.prototype.start = function (...args) {
            window.audioChunks.push(this.buffer?.length || 0);
            return start.apply(this, args);
          };`,
    });
    await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 860, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/' });
    await until(() => evalJs('window.musicPlayAttached && document.querySelector(".monaco-editor")'), 'Songwalker editor did not load');
    assert.equal(await evalJs('document.querySelector("#song-select option[value=\'432hz-meditation\']").textContent.trim()'), '432 Hz Meditation');
    assert.equal(await evalJs('document.querySelector(".preset-browser").hidden'), true);
    await evalJs(`(() => {
        const trigger = document.querySelector('#preset-btn');
        trigger.closest('details').open = true;
        trigger.click();
    })()`);
    assert.equal(await evalJs('!document.querySelector(".preset-browser").hidden && document.activeElement.classList.contains("pb-search")'), true);
    await evalJs('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))');
    assert.equal(await evalJs('document.querySelector(".preset-browser").hidden && document.activeElement.id === "preset-btn"'), true);
    await evalJs('document.querySelector("#play-btn").click()');
    await until(() => evalJs('window.audioChunks?.length >= 5 || document.querySelector("#status-errors").textContent'), 'The browser did not generate audio blocks');
    assert.equal(await evalJs('document.querySelector("#status-errors").textContent.trim()'), '');
    assert.equal(await evalJs('window.audioChunks.every(count => count > 0 && count <= 4096)'), true);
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
    const changed = await evalJs('localStorage.getItem("songwalker_source")');
    assert.notEqual(changed, source, 'A note edit should write into the Monaco source');
    assert.match(changed, /\[A3, D4/);
    await evalJs('document.querySelector("#song-undo").click()');
    await until(() => evalJs('localStorage.getItem("songwalker_source") === ' + JSON.stringify(source)), 'Undo did not restore the code');
    await evalJs(`(() => {
        const view = document.querySelector('#song-view');
        view.value = 'tracker';
        view.dispatchEvent(new Event('change'));
    })()`);
    assert.equal(await evalJs('document.querySelectorAll("#song-tracker tbody tr").length'), 2);
    await evalJs(`(() => {
        const view = document.querySelector('#song-view');
        view.value = 'arrange';
        view.dispatchEvent(new Event('change'));
        document.querySelector('#song-arrange li button').click();
    })()`);
    await until(() => evalJs('!document.querySelector("#song-unique").disabled'), 'Make Unique did not become available');
    await evalJs('document.querySelector("#song-unique").click()');
    assert.match(await evalJs('localStorage.getItem("songwalker_source")'), /tone_copy\(/);
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    await until(() => evalJs('document.querySelector("#song-code").hidden'), 'Narrow mode did not hide Code');
    await evalJs('document.querySelector("#song-code-toggle").click()');
    assert.equal(await evalJs('!document.querySelector("#song-code").hidden && document.querySelector("#song-visual").hidden'), true);
    await evalJs('document.querySelector("#song-code-toggle").click()');
    await evalJs('document.querySelector("#new-btn").click()');
    await until(() => evalJs('document.querySelector("#song-track option[value=melody]") && !document.querySelector("#song-add").disabled'), 'New Song did not show an editable phrase');
    await evalJs('document.querySelector("#song-add").click()');
    assert.match(await evalJs('localStorage.getItem("songwalker_source")'), /C4@0.5/);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth + 1'), true, 'Workspace must reflow without page-wide horizontal scrolling');
    await evalJs(`(() => {
        document.querySelector('#song-library').open = true;
        document.querySelector('#song-project-save').click();
        document.querySelector('#new-btn').click();
        document.querySelector('#song-project-open').click();
    })()`);
    assert.match(await evalJs('localStorage.getItem("songwalker_source")'), /C4@0.5/, 'Saved song should reopen');
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?tv' });
    await until(() => evalJs('document.documentElement.classList.contains("tv-controls")'), 'TV mode did not initialize');
    assert.equal(await evalJs('document.querySelector("#song-code").hidden'), true);
    await evalJs('document.querySelector("#play-btn").focus()');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    assert.notEqual(await evalJs('document.activeElement.id'), 'play-btn', 'A TV remote arrow must move focus');
    console.log('Chrome passed live audio, shared source edits and undo, Tracker, Make Unique, D-pad focus, and narrow-screen editing.');
} finally {
    socket?.close();
    chrome.kill();
    if (chrome.exitCode === null && chrome.signalCode === null) await once(chrome, 'exit').catch(() => {});
    server.closeAllConnections();
    server.close();
    await rm(profile, { recursive: true, force: true });
}
