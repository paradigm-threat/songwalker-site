import assert from 'node:assert/strict';
import test from 'node:test';

const handlers = new Map();
const calls = [];
let sequence = 0;
const fakeWindow = Object.assign(new EventTarget(), {
    setInterval: () => 1,
    clearInterval: () => {},
    __TAURI__: {
        core: {
            Channel: class { onmessage = () => {}; },
            invoke: async (command, args, options) => {
                calls.push({ command, args, options });
                return handlers.get(command)?.(args);
            },
        },
    },
});
globalThis.window = fakeWindow;
const { desktopMidi, openDesktopSong, saveDesktopSong } = await import('../src/desktop-host.ts');

test('native file commands transfer binary archives and preserve the visible filename', async () => {
    const name = new TextEncoder().encode('Étage.swa');
    const bytes = new Uint8Array([80, 75, 0, 255]);
    const record = new Uint8Array(4 + name.length + bytes.length);
    new DataView(record.buffer).setUint32(0, name.length, true);
    record.set(name, 4);
    record.set(bytes, 4 + name.length);
    handlers.set('songwalker_open', () => record.buffer);
    handlers.set('songwalker_save', () => true);
    const opened = await openDesktopSong();
    assert.equal(opened.name, 'Étage.swa');
    assert.deepEqual(new Uint8Array(await opened.arrayBuffer()), bytes);
    assert.equal(await saveDesktopSong(bytes.buffer, 'session.swa'), true);
    assert.equal(calls.at(-1).options.headers['songwalker-filename'], 'session.swa');
    assert.deepEqual(calls.at(-1).args, bytes);
    handlers.set('songwalker_open', () => new ArrayBuffer(0));
    assert.equal(await openDesktopSong(), null);
});

test('switching native MIDI inputs ignores retired ports and releases the active connection', async () => {
    const ports = [{ id: 'usb-a', name: 'Controller' }, { id: 'usb-b', name: 'Controller' }];
    const messages = [];
    const disconnected = [];
    const channels = [];
    handlers.set('songwalker_midi_ports', () => ports);
    handlers.set('songwalker_midi_connect', ({ messages }) => {
        channels.push(messages);
        return ++sequence;
    });
    handlers.set('songwalker_midi_disconnect', ({ generation }) => disconnected.push(generation));

    const midi = desktopMidi(() => {}, (port, bytes) => messages.push([port.id, [...bytes]]));
    assert.deepEqual(await midi.start(), ports);
    await midi.select('usb-a');
    channels[0].onmessage([144, 60, 127]);
    await midi.select('usb-b');
    channels[0].onmessage([128, 60, 0]);
    channels[1].onmessage([144, 64, 100]);
    await midi.select('');
    assert.equal(midi.selected, '');
    assert.deepEqual(messages, [['usb-a', [144, 60, 127]], ['usb-b', [144, 64, 100]]]);
    assert.deepEqual(disconnected, [1, 2]);
});
