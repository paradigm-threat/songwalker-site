import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const main = await readFile(new URL('../src/main.ts', import.meta.url), 'utf8');
const tabs = await readFile(new URL('../src/workspace-tabs.ts', import.meta.url), 'utf8');

function playProjectBody(source) {
    const start = source.indexOf('async function playProject(');
    const end = source.indexOf('function listQueueSongs(', start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    return source.slice(start, end);
}

test('playing a SongWalker project does not switch to the Editor tab', () => {
    const body = playProjectBody(main);
    assert.match(body, /await compileAndPlay\(\)/);
    assert.doesNotMatch(body, /showTab\('editor'/);
});

test('loading an example link does not switch to the Editor tab', () => {
    assert.match(main, /loadExampleSong\(linkedExample\)/);
    assert.doesNotMatch(main, /if \(opened\) showTab\('editor'\)/);
    assert.doesNotMatch(tabs, /query\.has\('example'\)/);
});

test('New, Open, and import stay on the current tab', () => {
    assert.doesNotMatch(main, /replaceSource\(DEFAULT_SONG, \{ name: 'Untitled song' \}\);\n\s*showTab\('editor'/);
    assert.doesNotMatch(main, /finish: \(\) => showTab\('editor'/);
    const open = main.slice(main.indexOf("openBtn.addEventListener('click'"), main.indexOf('exportMidiBtn.addEventListener'));
    assert.doesNotMatch(open, /showTab\('editor'/);
});

test('the Edit shortcut still opens the Editor tab', () => {
    assert.match(main, /editCurrent: \(\) => showTab\('editor', true\)/);
});
