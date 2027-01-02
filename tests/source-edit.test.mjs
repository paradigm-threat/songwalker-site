import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homepageExamples, homepageExamplesPlugin } from '../scripts/homepage-choir.mjs';
import { addVocalExamples } from '../scripts/vocal-examples.mjs';
import { bundledExamples } from '../scripts/example-list.mjs';
import { addSampleInstrument, changeSampleMappings, changeSampleZones, copySampleInstrument, mappingError, sampleZones, unusedProjectRecordings, writeArchive } from '../src/archive-samples.ts';
import { availableSampleRange } from '../src/sample-key-map.ts';
import { addReleaseSampleCatalog } from '../scripts/release-sample-catalog.mjs';
import { configurationFoldDelimiters, inlineInstrumentFold, SoundSource } from '../src/sound-edit.ts';
import { arrangeLanes } from '../src/arrangement.ts';
import { editArrangement, readArrangement } from '../src/arrangement-edit.ts';
import { playbackOptions, trackCalls } from '../src/track-playback.ts';
import test from 'node:test';
import { automationSource, midiSignal, simplifyCurve, targetValue } from '../src/midi-automation.ts';
import {
    applyEdits, codeLocationAt, DEFAULT_SONG, displayBeat, displayNoteName, makeUnique, midiPitch, movePlacement, noteEdit, plottedNotes, removeNote, sourceOffsets, tuningForSamplePreview,
} from '../src/song-edit.ts';

import { recordedNoteStart, recordedTrackNames, recordNotes, validateOverdub } from '../src/song-recording-edit.ts';
import { impliedTrackerGates, planTrackerEdit, validateTrackerEdit } from '../src/tracker-edit.ts';
import { instrumentKey, trackerCallAt, trackerColumns } from '../src/tracker-columns.ts';
import { trackerRows } from '../src/tracker-rows.ts';

const engine = process.env.SONGWALKER_JS_DIST
    ? pathToFileURL(resolve(process.env.SONGWALKER_JS_DIST, 'index.js'))
    : new URL('../node_modules/songwalker-js/dist/index.js', import.meta.url);
const sdk = await import(engine);
const { inspect_song, initWasm, SongDocument, SongStream, PresetLoader, SongPresetPreparation, openSongArchive } = sdk;
await initWasm({ module_or_path: await readFile(new URL('wasm/songwalker_core_bg.wasm', engine)) });

test('a sampler replacement and removal preserve the recording used by another zone', async t => {
    const { assets } = homepageExamples();
    const oldWave = new Uint8Array(assets.get('songwalker-drums/kick.wav')[1]);
    const newWave = new Uint8Array(assets.get('songwalker-drums/snare.wav')[1]);
    const originalSound = { label: 'Original', bytes: oldWave, rate: 22050 };
    const replacementSound = { label: 'Replacement', bytes: newWave, rate: 22050 };
    const mapping = { low: 52, high: 52, root: 57, cents: 0, fixedPitch: false };
    const opened = [];
    t.after(() => opened.forEach(archive => archive.free()));
    const reopen = change => {
        const archive = openSongArchive(change.bytes);
        opened.push(archive);
        const { libraries } = inspect_song(archive.playbackSource());
        return { archive, libraries, zones: sampleZones(archive, libraries, change.reference) };
    };
    const created = await addSampleInstrument('C4 1', undefined, [], originalSound, mapping);
    const first = reopen(created);
    const shared = await changeSampleZones(created.source, first.archive, first.libraries, created.reference, [
        { original: 0, mapping },
        { sample: originalSound, mapping: { ...mapping, low: 53, high: 53 }, velocity: { low: 0, high: 63 } },
        { sample: originalSound, mapping: { ...mapping, low: 53, high: 53 }, velocity: { low: 64, high: 127 } },
    ]);
    const before = reopen(shared);
    assert.equal(before.zones[1].asset, before.zones[2].asset);
    const edited = await changeSampleZones(shared.source, before.archive, before.libraries, created.reference, [
        { original: 1, mapping: before.zones[1].mapping, velocity: before.zones[1].velocity, sample: replacementSound },
        { original: 2, mapping: before.zones[2].mapping, velocity: before.zones[2].velocity },
    ]);
    const after = reopen(edited);
    assert.deepEqual(after.zones.map(zone => zone.mapping.root), [57, 57]);
    assert.deepEqual(after.zones.map(zone => zone.velocity), [{ low: 0, high: 63 }, { low: 64, high: 127 }]);
    assert.deepEqual(after.zones[0].sample().bytes, newWave);
    assert.deepEqual(after.zones[1].sample().bytes, oldWave);
    assert.deepEqual(before.zones[1].sample().bytes, oldWave);
});

test('optional sampler cleanup removes only provably unused project WAV files', async t => {
    const { assets } = homepageExamples();
    const sample = { label: 'Recording', bytes: new Uint8Array(assets.get('songwalker-drums/kick.wav')[1]), rate: 22050 };
    const mapping = { low: 52, high: 52, root: 52, cents: 0, fixedPitch: false };
    const opened = [];
    t.after(() => opened.forEach(archive => archive.free()));
    const open = bytes => {
        const archive = openSongArchive(bytes);
        opened.push(archive);
        return { archive, libraries: inspect_song(archive.playbackSource()).libraries };
    };
    const created = await addSampleInstrument('C4 1', undefined, [], sample, mapping);
    const original = open(created.bytes);
    const [zone] = sampleZones(original.archive, original.libraries, created.reference);
    const existingPath = zone.asset;
    const cleanup = ({ archive, libraries }, source = created.source, edits = []) =>
        changeSampleZones(source, archive, libraries, created.reference, edits, undefined, true);
    const contains = (archive, path) => archive.manifest.files.some(file => file.path === path);
    const defaultEdit = await changeSampleZones(created.source, original.archive, original.libraries, created.reference, []);
    assert.equal(contains(open(defaultEdit.bytes).archive, existingPath), true);
    assert.equal(defaultEdit.removedRecordings, undefined);
    assert.deepEqual(unusedProjectRecordings(created.source, original.archive, original.libraries, created.reference, [])
        .map(recording => recording.notes), [['E3']]);

    const optIn = await cleanup(original);
    const cleaned = open(optIn.bytes);
    assert.equal(optIn.removedRecordings, 1);
    assert.equal(contains(cleaned.archive, existingPath), false);
    const index = JSON.parse(new TextDecoder().decode(cleaned.archive.embeddedFile('project-samples/index.json')));
    assert.equal(existingPath.split('/').at(-1) in index.integrity, false);
    assert.deepEqual(sampleZones(cleaned.archive, cleaned.libraries, created.reference), []);
    assert.deepEqual(original.archive.embeddedFile(existingPath), sample.bytes);

    const shared = await changeSampleZones(created.source, original.archive, original.libraries, created.reference, [
        { original: 0, mapping },
        { sample, mapping: { ...mapping, low: 53, high: 53 } },
        { sample, mapping: { ...mapping, low: 54, high: 54 } },
    ]);
    const sharedProject = open(shared.bytes);
    const sharedZones = sampleZones(sharedProject.archive, sharedProject.libraries, created.reference);
    assert.equal(sharedZones[1].asset, sharedZones[2].asset);
    const remaining = await cleanup(sharedProject, shared.source, [
        { original: 0, mapping }, { original: 2, mapping: sharedZones[2].mapping },
    ]);
    assert.equal(remaining.removedRecordings, undefined);
    const reopened = open(remaining.bytes);
    assert.deepEqual(sampleZones(reopened.archive, reopened.libraries, created.reference)[1].sample().bytes, sample.bytes);

    const encoded = '/' + existingPath.replace(/([a-f])(?=[0-9a-f-]+[.]wav$)/, match => '%' + match.charCodeAt(0).toString(16));
    const otherUsers = [
        { path: 'other-voice.json', content: JSON.stringify({ nested: { audio: { url: encoded } } }) },
        { path: 'included.sw', content: '// Load independently: ' + existingPath },
        { path: 'opaque.dat', content: 'unrecognized project attachment' },
    ];
    for (const { path, content } of otherUsers) {
        const withReference = open(writeArchive(created.source, original.archive, [
            { path, reference: './' + path, bytes: new TextEncoder().encode(content) },
        ]));
        const result = await cleanup(withReference);
        assert.equal(result.removedRecordings, undefined, path);
        assert.equal(contains(open(result.bytes).archive, existingPath), true, path);
    }

    const remap = await cleanup(original, created.source, [{ original: 0, mapping: { ...mapping, root: 60 } }]);
    assert.equal(remap.removedRecordings, undefined);
    assert.equal(contains(open(remap.bytes).archive, existingPath), true);
});

test('Fill gap honors occupied keys and leaves unrelated velocity layers alone', () => {
    const zones = [
        { label: 'Left', low: 48, high: 51, root: 50 },
        { label: 'New', low: 52, high: 52, root: 57, velocity: { low: 0, high: 63 } },
        { label: 'Loud', low: 52, high: 59, root: 57, velocity: { low: 64, high: 127 } },
        { label: 'Right', low: 60, high: 72, root: 64 },
    ];
    assert.deepEqual(availableSampleRange(zones, 1), { low: 52, high: 59 });
    assert.equal(availableSampleRange(zones.map(zone => ({ ...zone, velocity: undefined })), 1), null);
});

test('sample mapping detects an inclusive overlap and preserves packed sample bytes across retuning', async t => {
    const voice = {low:55, high:60, root:57, cents:-11, fixedPitch:false};
    const adjacent = {low:60, high:72, root:69, cents:0, fixedPitch:false};
    assert.match(mappingError([voice, adjacent]), /Zones 1 and 2 both cover C4/);
    assert.equal(mappingError([voice, adjacent], [{ low: 1, high: 63 }, { low: 64, high: 127 }]), '');
    assert.match(mappingError([voice, adjacent], [{ low: 1, high: 64 }, { low: 64, high: 127 }]), /both cover C4/);
    assert.equal(mappingError([voice, {...adjacent, low:61}]), '');
    assert.match(mappingError([{...voice, high:54}]), /first note/);
    const examples = homepageExamples();
    const [type, wave] = examples.assets.get('songwalker-drums/kick.wav');
    assert.equal(type, 'audio/wav');
    const fresh = await addSampleInstrument('phrase(); track phrase() { C4 1 }', undefined, [], {label:'Hit', bytes:wave, rate:22000}, voice);
    const archive = openSongArchive(fresh.bytes);
    t.after(() => archive.free());
    const libraries = inspect_song(archive.playbackSource()).libraries;
    assert.deepEqual(sampleZones(archive, libraries, fresh.reference)[0].mapping, voice);
    const mapping = {low:38, high:38, root:38, cents:0, fixedPitch:true};
    const changed = await changeSampleMappings(fresh.source, archive, libraries, fresh.reference, [mapping]);
    assert.notEqual(changed.source, fresh.source);
    const reopened = openSongArchive(changed.bytes);
    t.after(() => reopened.free());
    const edited = sampleZones(reopened, inspect_song(reopened.playbackSource()).libraries, fresh.reference)[0];
    assert.deepEqual(edited.mapping, mapping);
    assert.deepEqual(Buffer.from(edited.sample().bytes), wave);
    const pcm = Float32Array.from({length:2200}, (_, i) => Math.sin(i / 8) * 0.25);
    const preset = { name:'Lead', category:'sampler', tags:[], metadata:{ author:'Test' } };
    const node = {type:'sampler', config:{zones:[{
        keyRange:{low:48,high:84}, pitch:{rootNote:69,fineTuneCents:-11}, sampleRate:11000,
        loop:{start:100,end:580}, audio:{type:'external',url:'fixture.wav',codec:'wav'},
    }]}};
    const audio = [{sampleRate:22000, length:pcm.length, numberOfChannels:1, getChannelData:() => pcm}];
    const copied = await copySampleInstrument(changed.source, reopened, inspect_song(reopened.playbackSource()).libraries,
        {preset,node,audio});
    const local = openSongArchive(copied.bytes);
    t.after(() => local.free());
    const [zone] = sampleZones(local, inspect_song(local.playbackSource()).libraries, copied.reference);
    assert.deepEqual(zone.mapping, {low:48,high:84,root:69,cents:-11,fixedPitch:false});
    const file = local.manifest.files.find(file => file.path.endsWith('-0.wav'));
    assert.ok('embedded' in file.storage);
    assert.equal(zone.sample().bytes.length, 44 + 2*pcm.length);

});

test('sample preview follows the focused note, then the selected call, then the song tuning', () => {
    const song = inspect_song(`
        song.tuningPitch = 440;
        wrapper();
        track wrapper() { low(); high(); }
        track low() { track.tuningPitch = 432; A3 1; track.tuningPitch = 434; B3 1 }
        track high() { track.tuningPitch = 444; E4 1 }
    `);
    const notes = plottedNotes(song);
    const selected = notes.find(note => note.pitch === 'B3');
    assert.ok(selected);
    assert.equal(tuningForSamplePreview(song, notes, selected), 434);
    assert.equal(tuningForSamplePreview(song, notes, undefined, song.placements.findIndex(call => call.track === 'wrapper')), 432);
    assert.equal(tuningForSamplePreview(song, notes, undefined, song.placements.findIndex(call => call.track === 'high')), 444);
    assert.equal(tuningForSamplePreview(song, notes), 440);
});

test('beat and pitch labels use fractions and standard note names without changing the score', () => {
    assert.deepEqual([9, 9.25, 9.5, 9.75, 9 + 1 / 3].map(displayBeat), ['9', '9¼', '9½', '9¾', '9⅓']);
    assert.equal(displayBeat(9 + 1 / 16), '9 1⁄16');
    assert.equal(displayBeat(9.333333), '9⅓');
    assert.equal(displayBeat(9.333334), '9.333334');
    assert.equal(displayBeat(9.1791), '9.1791');
    const notes = plottedNotes(inspect_song('part(); track part() { D2@0.5 0.25 F#2@0.5 1 C-1@1 1 }'));
    assert.deepEqual(notes.map(displayNoteName), ['D2', 'F#2', 'C-1']);
    assert.deepEqual(notes.map(note => note.time), [0, 0.25, 1.25]);
});

test('continuous Tracker rows address regular and off-grid beats across the old page boundary', () => {
    const rows = trackerRows(16, 4, [0.19, 7.91, 7.91, 8, 8.125, -1, 16]);
    assert.equal(rows.length, 67);
    assert.equal(rows.rowAtOrAfter(8), 34);
    assert.equal(rows.beatAt(33), 7.91);
    assert.equal(rows.beatAt(35), 8.125);
    assert.equal(rows.rowAtOrAfter(8.13), 36);
    assert.equal(rows.beatAt(rows.length - 1), 15.75);
    const triplets = trackerRows(16, 12, [1 / 12, 8 + 1 / 12]);
    assert.equal(triplets.length, 192);
    assert.equal(triplets.rowAtOrAfter(8 + 1 / 12), 97);
    const long = trackerRows(1_000_000, 16, [1234.187505]);
    assert.equal(long.length, 16_000_001);
    assert.equal(long.beatAt(long.length - 1), 999999.9375);
});

test('release examples pin only their verified sampler files and reject changed bytes', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'songwalker-release-catalog-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const songs = join(directory, 'songs');
    const catalog = join(directory, 'catalog');
    const library = join(catalog, 'TestKit');
    await mkdir(songs);
    await mkdir(library, { recursive: true });
    const source = 'const kit = loadPreset("TestKit/Hit");\nbeat();\ntrack beat() { track.instrument = kit; C2 1 }\n';
    const sha = bytes => createHash('sha256').update(bytes).digest('hex');
    const wave = homepageExamples().assets.get('songwalker-drums/kick.wav')[1];
    await writeFile(join(songs, 'example.sw'), source);
    await writeFile(join(library, 'sample.wav'), wave);
    await writeFile(join(library, 'index.json'), JSON.stringify({ name: 'TestKit', entries: [
        { type: 'preset', name: 'Hit', path: 'hit.json' },
        { type: 'preset', name: 'Unused', path: 'absent.json' },
    ] }));
    const preset = JSON.stringify({ name: 'Hit', node: { type: 'sampler', config: { zones: [
        { audio: { type: 'external', path: 'sample.wav', codec: 'wav', sha256: sha(wave) } },
    ] } } });
    await writeFile(join(library, 'hit.json'), preset);
    const assets = new Map();
    const sdkDirectory = fileURLToPath(new URL('.', engine));
    await addReleaseSampleCatalog({ assets }, catalog, songs, sdkDirectory);
    const sourceOutput = assets.get('songs/example.sw')[1].toString();
    const [pin] = inspect_song(sourceOutput).libraries;
    assert.deepEqual(assets.get(pin.index.slice(2).replace('index.json', 'sample.wav'))[1], wave);
    const index = assets.get(pin.index.slice(2))[1];
    assert.equal(sha(index), pin.sha256);
    assert.deepEqual(JSON.parse(index).integrity, { 'hit.json': sha(preset), 'sample.wav': sha(wave) });
    assert.deepEqual(plottedNotes(inspect_song(sourceOutput)).map(note => [note.time, note.pitch]), [[0, 'C2']]);
    await writeFile(join(library, 'sample.wav'), 'changed');
    await assert.rejects(addReleaseSampleCatalog({ assets: new Map() }, catalog, songs, sdkDirectory), /SHA-256 differs/);
});

function withMove(source, index, action) {
    const document = new SongDocument(source);
    try {
        const move = document.note_move(index);
        try { return action(move); }
        finally { move.free(); }
    } finally { document.free(); }
}

const original = `// Intro 🎵
pulse() 4;
pulse() 4;

track pulse() {
    track.instrument = Oscillator({ type: "sine" });
    [C♯4, E4]@0.5 1  // keep this comment
    G4@0.4 2
}
`;

test('the source cursor resolves chord members, shared invocations and whole calls', () => {
    const source = `// 🎵 before all source locations
section() 8;
section() 8;
track section() { pulse() 0; }
track pulse() { [C♯4, E4]@0.5 1; G4 1 }
`;
    const score = inspect_song(source);
    const notes = plottedNotes(score);
    const location = (text, occurrence, within = 0) => codeLocationAt(
        source, sourceOffsets(source), score, notes, source.indexOf(text) + within, occurrence);
    const e = location('E4', 2);
    assert.equal(e.beat, 8);
    assert.deepEqual(e.notes.map(index => notes.find(note => note.index === index).pitch), ['E4']);
    assert.equal(location('C♯4').beat, 0);
    assert.equal(location('[C♯4', 2).notes.length, 2);
    assert.equal(location('pulse() 0', 2).beat, 8);
    assert.equal(location('before', 2), undefined);
});

test('a shared chord member changes without rewriting comments, gate, step, or the first tone', () => {
    const inspection = inspect_song(original);
    const notes = plottedNotes(inspection);
    const e = notes.find(note => note.pitch === 'E4');
    const edited = applyEdits(original, [noteEdit(original, sourceOffsets(original), e, { pitch: 65 })]);
    assert.equal(edited, original.replace('E4]', 'F4]'));
    const updated = plottedNotes(inspect_song(edited));
    assert.equal(updated.filter(note => note.pitch === 'F4').length, 2);
    assert.deepEqual(updated.map(note => [note.time, note.gate]), notes.map(note => [note.time, note.gate]));
});

test('Make Unique keeps the original phrase and changes only the selected call', () => {
    const model = inspect_song(original);
    const edited = applyEdits(original, makeUnique(original, model, sourceOffsets(original), model.placements[1]));
    assert.ok(edited.includes('pulse() 4;\npulse_copy() 4;'));
    const next = inspect_song(edited);
    assert.equal(next.placements.length, 2);
    assert.deepEqual(next.placements.map(clip => clip.beat), [0, 4]);
    assert.equal(next.placements[1].track, 'pulse_copy');
});

test('looped notes retain one shared source location and direct edits to Code', () => {
    const source = `pulse();
track pulse() {
    track.instrument = Oscillator({ type: "sine", gain: 0.2 });
    for (let i=0; i<2; i++) { C4*64@2 1 }
}`;
    const model = inspect_song(source);
    const notes = plottedNotes(model);
    assert.equal(notes.length, 2);
    assert.ok(notes.every(note => note.origin.generated));
    assert.throws(() => noteEdit(source, sourceOffsets(source), notes[0], { pitch: 65 }), /Go to source/);
    assert.equal(notes[0].source_start, notes[1].source_start);
    const updated = source.replace('C4*64', 'F4*64');
    assert.deepEqual(plottedNotes(inspect_song(updated)).map(note => note.pitch), ['F4', 'F4']);
});

test('a note can move or be deleted while its neighbors keep their beat positions', () => {
    const source = `part();
track part() {
    track.instrument = Oscillator();
    C4 1
    E4 1
    G4 1
}`;
    const notes = plottedNotes(inspect_song(source));
    const updated = applyEdits(source, withMove(source, notes[1].index, move => move.exact(-0.25, 64).edits));
    assert.deepEqual(plottedNotes(inspect_song(updated)).map(note => note.time), [0, .75, 2]);
    const deleted = applyEdits(source, [removeNote(source, sourceOffsets(source), notes[1])]);
    assert.deepEqual(plottedNotes(inspect_song(deleted)).map(note => note.time), [0, 2]);
});

test('arrangement move preserves placement positions and a new instrument replaces the current default', () => {
    const first = applyEdits(original, makeUnique(original, inspect_song(original), sourceOffsets(original), inspect_song(original).placements[1]));
    const inspection = inspect_song(first);
    const moved = applyEdits(first, movePlacement(first, inspection, sourceOffsets(first), inspection.placements[1], -1));
    assert.deepEqual(inspect_song(moved).placements.map(placement => [placement.track, placement.beat]), [['pulse_copy', 0], ['pulse', 4]]);
    const notes = plottedNotes(inspection);
    const sounds = new SoundSource(first, inspection, notes);
    const withInstrument = applyEdits(first, sounds.changeInstrument(sounds.binding(notes[0]), 'type', 'square'));
    assert.equal(plottedNotes(inspect_song(withInstrument))[0].instrument.waveform, 'square');
});


test('Arrange moves a whole section while keeping overlap, arguments, and neighbors', t => {
    const source = `const lead = Oscillator({type: "sine"});
intro();
bass() 4;
chorus*86@3(lead)^D4 4; // 🎵 section
outro();
track intro() { C4 4 }
track bass() { C2 8 }
track chorus(inst) { melody(inst); }
track melody(inst) { track.instrument = inst; E4 2; G4 2 }
track outro() { C5 4 }`;
    const document = new SongDocument(source);
    t.after(() => document.free());
    const chorus = readArrangement(document).placements.find(clip => clip.name === 'chorus');
    const change = editArrangement(document, chorus.id, 6);
    assert.equal(applyEdits(source, change.edits), change.source);
    assert.match(change.source, /chorus\*86@3\(lead\)\^D4/);
    assert.match(change.source, /\/\/ 🎵 section/);
    assert.deepEqual(inspect_song(change.source).placements.map(clip => [clip.track, clip.beat]),
        [['intro', 0], ['bass', 0], ['chorus', 6], ['melody', 6], ['outro', 8]]);
});

test('Arrange can place an existing section or move the first call using a quiet wait', t => {
    const source = 'verse() 4; breakPart(); track verse() { C4 4 } track breakPart() { G4 4 } track spare() { E4 2 }';
    const document = new SongDocument(source);
    t.after(() => document.free());
    const spare = readArrangement(document).phrases.find(phrase => phrase.name === 'spare');
    const add = editArrangement(document, spare, 2);
    assert.deepEqual(inspect_song(add.source).placements.map(clip => [clip.track, clip.beat]),
        [['verse', 0], ['spare', 2], ['breakPart', 4]]);
    const move = editArrangement(document, 0, 2.5);
    assert.ok(move.source.includes('track arrange_wait()'));
    const moved = new SongDocument(move.source);
    t.after(() => moved.free());
    assert.deepEqual(readArrangement(moved).placements.map(clip => [clip.name, clip.beat]), [['verse', 2.5], ['breakPart', 4]]);
    assert.deepEqual(editArrangement(moved, move.placement, 2.5).edits, []);
});

test('Arrange keeps tempo changes and refuses moving a section across a root scheduling boundary', t => {
    const source = 'song.beatsPerMinute = 100; intro() 4; song.beatsPerMinute = 80; verse() 4; outro(); ' +
        'track intro() { C4 4 } track verse() { E4 4 } track outro() { G4 4 }';
    const document = new SongDocument(source);
    t.after(() => document.free());
    const timeline = readArrangement(document);
    assert.throws(() => editArrangement(document, 0, 8), /scheduling block/);
    const edit = editArrangement(document, 1, 5);
    const after = inspect_song(edit.source);
    assert.equal(after.placements[edit.placement].beat, 5);
    assert.equal(after.placements.find(clip => clip.track === 'outro').beat, timeline.placements[2].beat);
});

test('Arrange selects the new occurrence when a phrase is placed on the same beat', t => {
    const source = 'verse(); track verse() { C4 4 }';
    const document = new SongDocument(source);
    t.after(() => document.free());
    const verse = readArrangement(document).phrases.find(phrase => phrase.name === 'verse');
    const edited = editArrangement(document, verse, 0);
    assert.equal(edited.placement, 1);
    const after = inspect_song(edited.source);
    assert.equal(after.placements.length, 2);
    assert.deepEqual(after.placements.map(clip => [clip.track, clip.beat]), [['verse', 0], ['verse', 0]]);
});

test('full-mix loop playback maps a range without taking over clip isolation', () => {
    const song = inspect_song('part(); track part() { C4 8 }');
    assert.deepEqual(playbackOptions(song, { mode: 'song', startBeat: 0, loop: { start: 2, end: 5 } }, new Set(), false),
        { startBeat: 0, range: { start: 2, end: 5, repeat: true }, mix: { mutedInstruments: [] } });
});

test('visual inspection and audio share one Rust document revision', () => {
    const document = new SongDocument(original);
    const snapshot = document.inspection();
    const editedSource = original.replace('E4]', 'F4]');
    const edited = new SongDocument(editedSource);
    const sameRevision = document.stream(44100, '[]');
    const sourceStream = new SongStream(original, 44100, '[]');
    const changedStream = edited.stream(44100, '[]');
    try {
        assert.equal(plottedNotes(snapshot).find(note => note.pitch === 'E4').time, 0);
        assert.equal(plottedNotes(edited.inspection()).find(note => note.pitch === 'F4').time, 0);
        assert.equal(sameRevision.frames, sourceStream.frames);
        const pcm = sameRevision.next_stereo(4096);
        assert.deepEqual(pcm, sourceStream.next_stereo(4096));
        assert.notDeepEqual(pcm, changedStream.next_stereo(4096));
    } finally {
        changedStream.free();
        sourceStream.free();
        sameRevision.free();
        edited.free();
        document.free();
    }
});

test('all published examples use individual notes and named instruments in playable tracks', async () => {
    const folder = new URL('../src/examples/', import.meta.url);
    const generated = homepageExamples().assets;
    await addVocalExamples(generated, sdk, fileURLToPath(new URL('../public/', import.meta.url)));
    const sources = await Promise.all(bundledExamples.map(async ([slug]) => {
        const name = slug + '.sw';
        const generatedSource = generated.get('songs/' + name)?.[1];
        return [name, generatedSource ? generatedSource.toString('utf8') : await readFile(new URL(name, folder), 'utf8')];
    }));
    for (const [name, source] of sources) {
        // Release builds replace these template values after analyzing the bundled samples.
        const materialized = source.replaceAll(/@[A-Z_]+_SHA256@/g, '0'.repeat(64))
            .replaceAll(/@(TAKE|TAIL)_SECONDS@/g, '2');
        const inspection = inspect_song(materialized);
        const notes = plottedNotes(inspection);
        assert.ok(notes.length > 0, name);
        assert.ok(notes.every(note => instrumentKey(inspection, note).startsWith('const:')), name);
        assert.ok(!inspection.program.statements.some(stmt => stmt.Assignment?.target === 'track.instrument'), name);
        for (const stmt of inspection.program.statements) {
            const track = stmt.TrackDef;
            if (!track) continue;
            assert.deepEqual(track.params, [], name + ' · ' + track.name);
            assert.ok(!track.body.some(item => item.Chord), name + ' · ' + track.name);
            const settings = track.body.find(item => item.Assignment?.target === 'track.instrument');
            if (settings && notes.some(note => note.track === track.name)) {
                assert.equal(settings, track.body.find(item => !('Comment' in item)), name + ' · ' + track.name);
                assert.ok(settings.Assignment.value.Identifier, name + ' · ' + track.name);
            }
        }
    }
});

test('Voice Greeting renders a held glide up and a retriggered glide down', async () => {
    const source = await readFile(new URL('../src/examples/voice-greeting.sw', import.meta.url), 'utf8');
    const document = new SongDocument(source);
    const rate = 24000;
    const stream = document.stream(rate, '[]');
    try {
        const song = document.inspection();
        const beatSeconds = 60 / stream.bpm;
        const pcm = new Float32Array(stream.frames);
        while (stream.position < stream.frames) {
            const start = stream.position;
            const block = stream.next_stereo(4096);
            for (let i = 0; i < block.length / 2; i++) pcm[start + i] = block[2 * i];
        }
        const cues = plottedNotes(song).filter(note => note.instrument.voice_cue);
        const spoken = cues.filter(note => !note.instrument.voice_cue.pitched);
        assert.deepEqual(spoken.map(note => note.instrument.voice_cue.text), ['See you next time.']);
        const notes = cues.filter(note => note.instrument.voice_cue.pitched);
        assert.equal(notes.length, 8);
        const hz = note => note.state.tuning_pitch * 2 ** ((midiPitch(note.pitch) - 69) / 12);
        const measurePitch = (beat, low, high) => {
            const center = Math.round(beat * beatSeconds * rate);
            const half = Math.round(rate * 0.018);
            let bestLag = 0;
            let bestScore = -Infinity;
            for (let lag = Math.floor(rate / high); lag <= Math.ceil(rate / low); lag++) {
                let cross = 0;
                let energyA = 0;
                let energyB = 0;
                for (let i = center - half; i < center + half; i++) {
                    const a = pcm[i];
                    const b = pcm[i + lag];
                    cross += a * b;
                    energyA += a * a;
                    energyB += b * b;
                }
                const score = cross / Math.sqrt(energyA * energyB);
                if (score > bestScore) { bestLag = lag; bestScore = score; }
            }
            assert.ok(bestScore > 0.7, `No stable voiced pitch at beat ${beat}`);
            return rate / bestLag;
        };
        for (const [track, mode, direction] of [['held', 'hold', 1], ['retriggered', 'retrigger', -1]]) {
            const [from, to] = notes.filter(note => note.track === track);
            assert.equal(to.instrument.voice.overlap, mode);
            const overlap = from.time + from.gate - to.time;
            assert.ok(Math.abs(overlap - 0.33) < 1e-6, track + ' needs an audible bend between syllables');
            const begin = hz(from);
            const end = hz(to);
            const pitches = [0.36, 0.78, 1.42].map(fraction => {
                const measured = measurePitch(to.time + fraction * overlap,
                    Math.min(begin, end) * 0.96, Math.max(begin, end) * 1.04);
                const expected = begin * (end / begin) ** Math.min(1, fraction);
                assert.ok(Math.abs(1200 * Math.log2(measured / expected)) < 55,
                    `${mode} at ${fraction} beats: ${measured} Hz, expected about ${expected} Hz`);
                return measured;
            });
            assert.ok(direction * (pitches[1] - pitches[0]) > 25, mode + ' should audibly glide');
        }
    } finally {
        stream.free();
        document.free();
    }
});

test('configuration folds keep outer delimiters and omit hidden nested pairs', () => {
    const folded = (source, kind) => configurationFoldDelimiters(source,
        { start: 0, end: source.length, kind, label: 'configuration' }, source.indexOf('\n'));
    assert.deepEqual(folded('kit.noteNames = {\n    kick: { note: "C2" }\n}', 'kit'),
        { opening: '', closing: '}' });
    assert.deepEqual(folded('const bass = Oscillator({\n    gain: 0.24\n})', 'oscillator'),
        { opening: '', closing: '})' });
    assert.deepEqual(folded('const bass = Oscillator(\n    { gain: 0.24 }\n)', 'oscillator'),
        { opening: '{', closing: '})' });
    assert.deepEqual(folded('const kit = loadPreset("Drums/Kit", {\n    gain: 0.24\n})', 'preset'),
        { opening: '', closing: '})' });
    assert.deepEqual(folded('library(\n    "Kit", "index.json"\n)', 'library'),
        { opening: '', closing: ')' });
});

test('inline instrument folds cover only the object contents', () => {
    const fields = (source, kind) => {
        const range = inlineInstrumentFold(source, { start: 0, end: source.length, kind, label: 'instrument' });
        return range && source.slice(range.start, range.end);
    };
    assert.equal(fields('const pad = Oscillator({type: "additive", partials: [1, 0.4]});', 'oscillator'),
        'type: "additive", partials: [1, 0.4]');
    assert.equal(fields('const kit = loadPreset("Drums/Kit", {meta: {name: "}"}, gain: 0.5});', 'preset'),
        'meta: {name: "}"}, gain: 0.5');
    assert.equal(fields('const kit = loadPreset("Drums/Kit");', 'preset'), undefined);
    assert.equal(fields('const pad = Oscillator({});', 'oscillator'), undefined);
    assert.equal(fields('const chip = Chip({file: "tone.nsf"});', 'chip'), 'file: "tone.nsf"');
});

test('Chip controls update only the selected options and keep computed settings in Code', () => {
    const text = `const subtune = 1;
const synth = Chip({
    file: "tone.nsf",
    "track": subtune, // keep this expression
    mute: ["Noise"],
    echo: true,
});
play(); track play() { track.instrument = synth; C4@1 1 }`;
    const song = inspect_song(text);
    const source = new SoundSource(text, song, plottedNotes(song, text));
    const site = source.configurations().find(item => item.kind === 'chip');
    assert.ok(site);
    assert.throws(() => source.chipEdits(site, { track: 2 }), /computed track/);
    const edited = applyEdits(text, source.chipEdits(site, {
        mute: ['Square 1', 'DMC'], mode: 'sample', sample: 'DMC',
    }));
    assert.match(edited, /"track": subtune, \/\/ keep this expression/);
    assert.match(edited, /echo: true/);
    const chip = inspect_song(edited).score.events.find(event => event.kind.Note).kind.Note.instrument.chip;
    assert.equal(chip.mode, 'sample');
    assert.equal(chip.sample, 'DMC');
    assert.deepEqual(chip.mute, ['Square 1', 'DMC']);
    const withoutTrack = text.replace(/    "track":[^\n]*\n/, '');
    const otherSong = inspect_song(withoutTrack);
    const other = new SoundSource(withoutTrack, otherSong, plottedNotes(otherSong, withoutTrack));
    const added = applyEdits(withoutTrack, other.chipEdits(other.configurations()[0], { track: 2 }));
    assert.match(added, /"track": 2/);
    assert.equal(inspect_song(added).score.events.find(event => event.kind.Note).kind.Note.instrument.chip.track, 2);
});

test('configuration edits target declarations and preserve comments, computed fields, and unused instruments', () => {
    const source = `// 🎵 source positions are Unicode-aware
const volume = 0.42;
const spare = Oscillator({
    gain: volume, // keep this expression
    release: 0.3, // keep this comment
    type: 'triangle',
});
song();
track song() { track.instrument = "sine"; C4 1 }
`;
    const score = inspect_song(source);
    const form = new SoundSource(source, score, plottedNotes(score));
    const target = form.configurations().find(site => site.label === 'spare oscillator');
    assert.ok(target);
    assert.ok(!form.oscillatorFields(target.binding).has('mixer'));
    assert.throws(() => form.configureOscillator(target.binding, new Map([['mixer', 0.1]])), /computed/);
    const changed = applyEdits(source, form.configureOscillator(target.binding, new Map([
        ['release', 0.85], ['attack', 0.2], ['decay', 0.35],
    ])));
    assert.match(changed, /gain: volume, \/\/ keep this expression/);
    assert.match(changed, /release: 0.85, \/\/ keep this comment/);
    assert.match(changed, /attack: 0.2,[\s\S]+decay: 0.35/);
    assert.deepEqual(plottedNotes(inspect_song(changed)), plottedNotes(score).map(note => ({
        ...note,
        source_start: note.source_start + changed.length - source.length,
        source_end: note.source_end + changed.length - source.length,
    })));
});

test('library alias and preset edits preserve the literal source around each call', () => {
    const digest = 'a'.repeat(64);
    const source = '' +
        'library("Kit", // primary index\n  "./index.json", "' + digest + '", "./mirror.json");\n' +
        'const drums = loadPreset(// comment stays\n  "Kit/Drums");\n' +
        '// loadPreset("Kit/Fake")\n';
    const score = inspect_song(source);
    const form = new SoundSource(source, score, plottedNotes(score));
    const library = form.configurations().find(site => site.kind === 'library');
    const preset = form.configurations().find(site => site.kind === 'preset');
    assert.ok(library && preset);
    const renamed = applyEdits(source, form.changeLibrary(library, { ...library.library, alias: 'House', mirrors: [] }));
    assert.match(renamed, /library\("House", \/\/ primary index/);
    assert.match(renamed, /loadPreset\(\/\/ comment stays\n  "House\/Drums"\)/);
    assert.match(renamed, /\/\/ loadPreset\("Kit\/Fake"\)/);
    assert.equal(inspect_song(renamed).libraries[0].mirrors, undefined);
    assert.match(applyEdits(source, form.changePresetReference(preset, 'Kit/Toms')), /comment stays\n  "Kit\/Toms"/);
});

test('the New Song starter binds its named instrument inside the melody track', () => {
    const song = inspect_song(DEFAULT_SONG);
    const track = song.program.statements.find(item => item.TrackDef)?.TrackDef;
    assert.deepEqual(song.instruments.map(item => item.key), ['default', 'const:melodyTone']);
    assert.equal(track?.body[0].Assignment?.value.Identifier, 'melodyTone');
});

test('audition follows the selected lane and a call loop uses its own compiled extent', () => {
    const song = inspect_song(`
        const shared = Oscillator({type: 'sine'});
        verse(shared) 4;
        verse(shared) 8;
        chorus(shared);
        track verse(inst) { melody(inst) }
        track chorus(inst) { melody(inst) }
        track melody(inst) { track.instrument = inst; A4@1.5 2 }
    `);
    const calls = trackCalls(song.placements);
    const verse = calls[3];
    const audition = playbackOptions(song, { mode: 'audition', lane: verse.lane }, new Set(['const:shared']), true);
    assert.deepEqual(audition, { startBeat: 0, mix: { placements: [1, 3], mutedInstruments: [1], backing: 0.25 } });
    const loop = playbackOptions(song, { mode: 'loop', call: verse, audition: false }, new Set(), false);
    assert.deepEqual(loop.range, { start: 4, end: 6, repeat: true });
    assert.deepEqual(loop.mix, { mutedInstruments: [] });
    assert.throws(() => playbackOptions(song, { mode: 'loop', call: { ...verse, count: 1 }, audition: false }, new Set(), false),
        /no longer has a playable range/);
});

test('first-call playback includes child tracks and skips muted onsets and overlapping calls', () => {
    const source = `
        const bass = Oscillator({type: 'sine'});
        const leadTone = Oscillator({type: 'triangle'});
        const mutedTone = Muted(Oscillator({type: 'square'}));
        song.solo = [bass];
        2
        verse() 1;
        verse();
        other();
        track verse() { lead(); low(); muted(); }
        track lead() { track.instrument = leadTone; track.beatsPerMinute = 240; 0.25 E5@1 2 }
        track low() { track.instrument = bass; 0.5 C3@1 2 }
        track muted() { track.instrument = mutedTone; C6@1 2 }
        track other() { track.instrument = bass; C7@1 2 }
    `;
    const document = new SongDocument(source);
    const audition = document.without_instrument_solo();
    try {
        const score = document.inspection();
        const first = { mode: 'first', lane: 'verse', repeat: false };
        const once = playbackOptions(score, first, new Set(), true);
        assert.deepEqual(once.range, { start: 2.5, end: 4.5, repeat: false, ringOut: true });
        assert.deepEqual(once.mix.placements.map(id => score.placements[id].track), ['verse', 'lead', 'low', 'muted']);
        assert.ok(once.mix.placements.every(id => score.placements[id].beat < 3));
        assert.equal(once.mix.backing, undefined);
        const loop = playbackOptions(audition.inspection(), { ...first, repeat: true }, new Set(), false);
        assert.deepEqual(loop.range, { start: 2.125, end: 4.5, repeat: true, ringOut: false });
        assert.deepEqual(loop.mix, once.mix);
        assert.throws(() => playbackOptions(audition.inspection(), { ...first, lane: 'verse/muted' }, new Set(), false),
            /no audible calls/);
        assert.equal(playbackOptions(document.inspection(), first, new Set(), false).range.start, 2.5);
    } finally {
        audition.free();
        document.free();
    }
});

test('a drag snaps at both timing boundaries and keeps preview text identical to the applied patch', () => {
    const source = `// Unicode before byte spans 🎵
phrase() 4;
phrase() 4;
track phrase() { track.instrument = 'sine'; G4@0.4 1 A♯4*57@0.6 0.75 B4@0.4 1 }`;
    const note = plottedNotes(inspect_song(source)).find(note => note.pitch === 'A#4');
    withMove(source, note.index, move => {
        const after = move.preview(10, 71);
        assert.equal(after.beat, note.time + .75);
        assert.equal(after.delta, .75);
        const changed = applyEdits(source, after.edits);
        assert.match(changed, /\n\s+0\.75\n\s+B4\*57@0\.6 0/);
        assert.equal(changed.slice(after.sourceOffset, after.sourceOffset + 2), 'B4');
        assert.equal(plottedNotes(inspect_song(changed)).filter(item => item.pitch === 'B4' && item.velocity === 57).length, 2);
        const before = move.preview(-10, 69);
        assert.equal(before.beat, 0);
        assert.match(applyEdits(source, before.edits), /G4@0\.4 0 A4\*57@0\.6 1\.75/);
        assert.throws(() => move.exact(10, 71), /available space/);
    });
});

test('pitch-only chord edits keep timing and generated notes stay protected', () => {
    const source = `clip(); track clip() {
        track.instrument = 'sine';
        [G4, B♭4]@0.5 1
        for (let i = 0; i < 2; i++) { D4 1 }
    }`;
    const notes = plottedNotes(inspect_song(source));
    const member = notes[1];
    const preview = withMove(source, member.index, move => move.preview(3, 69));
    assert.equal(preview.delta, 0);
    assert.match(applyEdits(source, preview.edits), /\[G4, A4\]/);
    const generated = notes.find(note => note.origin.generated);
    assert.throws(() => withMove(source, generated.index, () => undefined), /Go to source|editable copy/);
});

test('a second drag can move back through the rest created by the first move', () => {
    let source = "notes(); track notes() { track.instrument = 'sine'; G4@0.5 1 A4@0.5 1 B4@0.5 1 }";
    const note = () => plottedNotes(inspect_song(source)).find(note => note.pitch === 'A4');
    const second = note();
    source = applyEdits(source, withMove(source, second.index, move => move.preview(0.5, 69).edits));
    assert.equal(note().time, 1.5);
    const preview = withMove(source, note().index, move => move.preview(-0.5, 69));
    source = applyEdits(source, preview.edits);
    assert.equal(note().time, 1);
    assert.equal(plottedNotes(inspect_song(source)).find(note => note.pitch === 'B4').time, 2);
});

test('snap chooses a fractional step endpoint when it is closer than the quarter-beat grid', () => {
    const source = "part(); track part() { track.instrument = 'sine'; A4@0.3 0.9 B4@0.4 1 }";
    const first = plottedNotes(inspect_song(source))[0];
    withMove(source, first.index, move => {
        assert.equal(move.snapped_delta(0.87), 0.9);
        assert.equal(move.snapped_delta(0.78), 0.75);
        const preview = move.preview(0.87, 69);
        assert.equal(preview.delta, 0.9);
        assert.equal(plottedNotes(inspect_song(applyEdits(source, preview.edits)))[1].time, 0.9);
    });
});

test('a phrase’s first note can move back through its leading rest', () => {
    let source = "notes(); track notes() { track.instrument = 'sine'; A4@0.5 1 B4@0.5 1 }";
    const first = () => plottedNotes(inspect_song(source))[0];
    source = applyEdits(source, withMove(source, first().index, move => move.preview(0.5, 69).edits));
    assert.equal(first().time, 0.5);
    source = applyEdits(source, withMove(source, first().index, move => move.preview(-0.5, 69).edits));
    assert.equal(first().time, 0);
    assert.equal(plottedNotes(inspect_song(source))[1].time, 1);
});

test('an inline standalone fraction is available for moving the next note earlier', () => {
    const source = "part(); track part() { track.instrument = 'sine'; C4@0.5 1; 1/2 A4@0.4 1 B4 }";
    const note = plottedNotes(inspect_song(source)).find(note => note.pitch === 'A4');
    const moved = applyEdits(source, withMove(source, note.index, move => move.preview(-0.25, 69).edits));
    assert.deepEqual(plottedNotes(inspect_song(moved)).map(note => [note.pitch, note.time]),
        [['C4', 0], ['A4', 1.25], ['B4', 2.5]]);
});

test('First Groove uses explicit nested sibling parts and preserves each part on the second placement', () => {
    const { source } = homepageExamples();
    const song = inspect_song(source);
    const placements = song.placements;
    const roots = placements.filter(clip => clip.parent === undefined);
    assert.deepEqual(roots.map(clip => [clip.track, clip.beat]), [['section', 0], ['section', 8]]);
    assert.deepEqual(roots.map(root => placements.filter(clip => clip.parent === placements.indexOf(root))
        .map(clip => [clip.track, clip.beat])), [
        [['percussion', 0], ['bassline', 0], ['melody', 0]],
        [['percussion', 8], ['bassline', 8], ['melody', 8]],
    ]);
    const [lane] = arrangeLanes(placements);
    assert.equal(lane.clips.length, 2);
    assert.deepEqual([...lane.children.values()].map(child => [child.label, child.clips.length]), [
        ['percussion', 2], ['bassline', 2], ['melody', 2],
    ]);
    assert.ok(plottedNotes(song).every(note => !note.origin.generated));
});

function exampleSampleLoader() {
    const loader = new PresetLoader('https://songwalker.test');
    loader.setAudioContext({
        async decodeAudioData(input) {
            const wav = new DataView(input);
            const channel = new Float32Array(wav.getUint32(40, true) / 2);
            for (let i = 0; i < channel.length; i++) channel[i] = wav.getInt16(44 + i * 2, true) / 32768;
            return { sampleRate: wav.getUint32(24, true), length: channel.length, numberOfChannels: 1,
                getChannelData: () => channel };
        },
    });
    return loader;
}

test('Talking Choir plays the five published phonemes offline and survives a receiver seek', async t => {
    const examples = homepageExamples();
    assert.ok(!examples.assets.has('songs/vowel-choir.sw'));
    await homepageExamplesPlugin(examples, fileURLToPath(new URL('.', engine)), false, ['talking-choir']);
    const bytes = examples.assets.get('songs/talking-choir.swa')[1];
    const original = openSongArchive(bytes);
    t.after(() => original.free());
    const archive = openSongArchive(original.save(original.source()));
    t.after(() => archive.free());
    assert.ok(bytes.length < 5_000_000);
    assert.ok(archive.manifest.files.every(file => 'embedded' in file.storage));
    const names = ['ah', 'mmm', 'oh', 'ooh', 'rrr'];
    const bank = 'songwalker-vowels/v2/';
    assert.deepEqual(archive.manifest.files.filter(file => file.path.endsWith('.wav')).map(file => file.path).sort(),
        names.map(name => bank + name + '.wav'));
    for (const name of names) {
        const preset = JSON.parse(new TextDecoder().decode(archive.embeddedFile(bank + name + '.json')));
        const zone = preset.node.config.zones[0];
        assert.ok(preset.metadata.license && preset.metadata.source);
        const data = archive.embeddedFile(bank + name + '.wav');
        const wav = new DataView(data.buffer, data.byteOffset, data.byteLength);
        assert.equal(wav.getInt16(44, true), wav.getInt16(44 + zone.loop.end * 2, true));
        if (name === 'ooh') assert.equal(zone.pitch.rootNote, 45);
    }

    const doc = new SongDocument(archive.playbackSource());
    t.after(() => doc.free());
    const song = doc.inspection();
    const notes = plottedNotes(song);
    const announced = notes.filter(note => note.instrument.voice_cue);
    assert.deepEqual(announced.map(note => note.instrument.voice_cue.text), [
        'Are you sleeping?', 'Are', 'you', 'sleep-', 'ing',
    ]);
    assert.deepEqual(announced.map(note => note.instrument.voice_cue.pitched), [false, true, true, true, true]);
    assert.deepEqual(announced.slice(1).map(note => note.pitch), ['C4', 'D4', 'E4', 'C4']);

    const choir = notes.filter(note => note.origin.choir_vowel);
    const starts = choir.filter(note => note.time === 8 || note.time === 16);
    assert.deepEqual(starts.map(note => note.origin.choir_vowel).sort(), ['Ah', 'Ah', 'Oh', 'Ooh', 'Ooh']);
    assert.ok(choir.filter(note => note.origin.choir_vowel === 'Ooh').every(note => midiPitch(note.pitch) <= 48));
    assert.deepEqual([...new Set(choir.map(note => note.instrument.preset_ref))].sort(), [
        'Vowels/Ah', 'Vowels/Mmm', 'Vowels/Oh', 'Vowels/Ooh', 'Vowels/Rrr',
    ]);

    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('External choir sample fetch'); });
    const pack = doc.package_bytes();
    const prepared = await new SongPresetPreparation(exampleSampleLoader()).preparePackage(pack,
        { ...archive.assetOptions(), fallback: 'error' });
    assert.deepEqual(prepared.substitutions, []);
    const stream = doc.stream(12000, prepared.json);
    t.after(() => stream.free());
    for (const beat of [0.5, 3.5, 8.5, 16.5, 24.25, 49.45, 50.6]) {
        stream.seek(Math.round(beat * 60 / 88 * 12000));
        const peak = stream.next_stereo(1024).reduce((max, value) => Math.max(max, Math.abs(value)), 0);
        assert.ok(peak > 0.01 && peak < 1, `Beat ${beat} must produce clean audio`);
    }
    const host = doc.stream(12000, prepared.json);
    const receiver = SongStream.from_package(pack, 12000, prepared.json);
    t.after(() => { host.free(); receiver.free(); });
    const target = Math.round(16.5 * 60 / 88 * 12000);
    while (host.position < target) host.next_stereo(Math.min(4096, target - host.position));
    receiver.seek(target);
    assert.deepEqual(receiver.next_stereo(1024), host.next_stereo(1024));
    assert.equal(fetch.mock.calls.length, 0);
});

test('First Groove prepares its pinned original drums and each lead, bass, and percussion part sounds', async t => {
    const examples = homepageExamples();
    const { source, assets } = examples;
    await homepageExamplesPlugin(examples, fileURLToPath(new URL('.', engine)), false);
    const bytes = assets.get('songs/first-groove.swa')[1];
    assert.ok(bytes.length < 5_000_000);
    const archive = openSongArchive(bytes);
    t.after(() => archive.free());
    assert.equal(archive.source(), source);
    assert.deepEqual(archive.manifest.files.map(file => file.path).sort(), [
        'first-groove.sw', 'songwalker-drums/hat.wav', 'songwalker-drums/index.json',
        'songwalker-drums/kick.wav', 'songwalker-drums/kit.json', 'songwalker-drums/snare.wav',
    ]);
    for (const file of archive.manifest.files) {
        assert.ok('embedded' in file.storage);
        assert.equal(createHash('sha256').update(archive.embeddedFile(file.path)).digest('hex'), file.sha256);
    }
    const reopened = openSongArchive(archive.save(source));
    t.after(() => reopened.free());
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('The archive must resolve all drum assets internally'); });
    const app = new SongPresetPreparation(exampleSampleLoader());
    const doc = new SongDocument(reopened.playbackSource());
    t.after(() => doc.free());
    const ready = await app.preparePackage(doc.package_bytes(), { ...reopened.assetOptions(), fallback: 'error' });
    assert.deepEqual(ready.substitutions, []);
    assert.equal(fetch.mock.calls.length, 0);
    const plays = ['percussion()', 'bassline()', 'melody()'];
    for (const invocation of plays) {
        const solo = source.replace(/section\(\) 8;\nsection\(\) 8;/,
            invocation + ';');
        const stream = new SongStream(solo, 8000, ready.json);
        // The slow lead enters after the first render block.
        const peak = [stream.next_stereo(4096), stream.next_stereo(4096)]
            .reduce((previous, block) => block.reduce((level, sample) => Math.max(level, Math.abs(sample)), previous), 0);
        assert.ok(peak > 0.01 && peak < 0.9, invocation + ' must produce clean audio');
        stream.free();
    }
    for (const pitch of ['C2', 'D2', 'F#2']) {
        const drum = source.replace(/section\(\) 8;\nsection\(\) 8;/,
            `hit(); track hit() { track.instrument = kit; ${pitch}*80@1 1 }`);
        const stream = new SongStream(drum, 8000, ready.json);
        try {
            const peak = stream.next_stereo(4096).reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
            assert.ok(peak > 0.005 && peak < 0.9, pitch + ' must trigger its sampled drum');
        } finally {
            stream.free();
        }
    }
});

test('Chiptune March has a slower four-bar arrangement with four embedded retro drum voices', async t => {
    const examples = homepageExamples();
    await homepageExamplesPlugin(examples, fileURLToPath(new URL('.', engine)), false, ['chiptune-march']);
    const bytes = examples.assets.get('songs/chiptune-march.swa')[1];
    const archive = openSongArchive(bytes);
    t.after(() => archive.free());
    const inspection = inspect_song(archive.playbackSource());
    const notes = plottedNotes(inspection);
    assert.equal(inspection.score.total_beats, 16);
    assert.equal(notes[0].state.beats_per_minute, 92);
    assert.deepEqual(inspection.required_presets, ['Retro/Retro Kit']);
    assert.deepEqual(inspection.kit_bindings.map(voice => voice.voice_id).sort(), ['hat.closed', 'kick', 'snare', 'tom.low']);
    assert.deepEqual(notes.filter(note => note.origin.alias === 'snare').map(note => note.time), [1, 3, 5, 7, 9, 11, 13]);
    assert.ok(bytes.length < 5_000_000);
    assert.ok(archive.manifest.files.every(file => 'embedded' in file.storage));
    for (const hit of ['hat', 'kick', 'snare', 'tom']) {
        const path = `snesology-retro/v1/${hit}.wav`;
        const bytes = archive.embeddedFile(path);
        assert.equal(Buffer.from(bytes.subarray(0, 4)).toString(), 'RIFF');
        assert.ok(bytes.length > 1000, hit);
    }
});

test('Synth Waves reuses one in-key chord and routes real effects only to the synth tracks', () => {
    const source = homepageExamples().assets.get('songs/synth-waves.sw')[1].toString('utf8');
    const song = inspect_song(source);
    assert.equal(song.score.total_beats, 16);
    assert.equal(song.score.end_mode, 'Tail');
    const settings = new Map(song.score.events.filter(event => event.kind.SetProperty)
        .map(event => [event.kind.SetProperty.target, event.kind.SetProperty.value]));
    assert.equal(settings.get('song.beatsPerMinute'), '82');
    assert.equal(settings.get('song.delayMix'), undefined);
    assert.equal(settings.get('song.roomMix'), undefined);
    const effects = new Map(song.score.events.flatMap(({kind}) => kind.EffectRoute
        ? [[kind.EffectRoute.id, kind.EffectRoute.effects]] : []));
    const routedNotes = plottedNotes(song).filter(note => effects.has(note.state?.effect_route));
    assert.deepEqual([...new Set(routedNotes.map(note => note.track))].sort(), ['leadPhrase', 'warmChord']);
    for (const note of routedNotes) {
        const chain = effects.get(note.state.effect_route);
        const lead = note.track === 'leadPhrase';
        assert.equal(chain.length, lead ? 3 : 2);
        if (lead) assert.equal(chain[0].Compressor.ratio, 2);
        assert.ok(chain.at(-2).Delay.mix > 0 && chain.at(-1).Reverb.mix > 0);
    }
    assert.deepEqual(song.required_presets, ['Electro/Electro Kit']);
    assert.deepEqual(song.kit_bindings.map(voice => voice.voice_id).sort(), ['clap', 'hat.closed', 'hat.open', 'kick']);
    const notes = plottedNotes(song);
    const chords = notes.filter(note => note.track === 'warmChord');
    assert.deepEqual(chords.map(note => [note.time, note.pitch]), [
        [0, 'C4'], [0, 'E4'], [0, 'G4'],
        [4, 'F4'], [4, 'A4'], [4, 'C5'],
        [8, 'G4'], [8, 'B4'], [8, 'D5'],
        [12, 'C4'], [12, 'E4'], [12, 'G4'],
    ]);
    assert.equal(new Set(chords.map(note => note.source_start)).size, 3);
    const lead = notes.filter(note => note.track === 'leadPhrase');
    assert.deepEqual(lead.map(note => note.time), [0, 2, 4, 6, 8, 10, 12, 14]);
    assert.ok(notes.filter(note => note.track !== 'percussion').every(note =>
        [0, 2, 4, 5, 7, 9, 11].includes(midiPitch(note.pitch) % 12)));
});

test('the editor writes the source pitch for the selected transposed call', () => {
    const source = `motif()^C4 2; motif()^F4 2;
        track motif() { A4@0.5 1 E5@0.5 1 }`;
    const inspection = inspect_song(source);
    const notes = plottedNotes(inspection);
    assert.deepEqual(notes.map(note => note.pitch), ['C4', 'G4', 'F4', 'C5']);
    const picked = notes[2];
    const changed = applyEdits(source, [noteEdit(source, sourceOffsets(source), picked, { pitch: 67 })]);
    assert.match(changed, /track motif\(\) \{ B4@0\.5/);
    assert.deepEqual(plottedNotes(inspect_song(changed)).map(note => note.pitch), ['D4', 'G4', 'G4', 'C5']);
    const document = new SongDocument(source);
    const move = document.note_move(picked.index);
    try {
        const preview = move.exact(0, 67);
        assert.equal(preview.pitch, 'G4');
        assert.equal(applyEdits(source, preview.edits), changed);
    } finally {
        move.free();
        document.free();
    }
});

test('Tracker replaces a note in a transposed call without shifting its written pitch twice', () => {
    const source = `const tone = Oscillator();
        motif()^C4 2; motif()^F4 2; track motif() { track.instrument = tone; A4@0.5 1 }`;
    const song = inspect_song(source);
    const [column] = trackerLayout(source, song).columns;
    const edit = planTrackerEdit(source, song, column, [{ beat: 2, pitch: 67, velocity: 90, length: 0.5 }]);
    const after = inspect_song(edit.editedSource);
    validateTrackerEdit(song, after, edit);
    assert.deepEqual(plottedNotes(after).map(note => note.pitch), ['D4', 'G4']);
});

test('the packaged renderer produces feedback echoes and a stereo room tail, including after seeking', () => {
    const rate = 8000;
    const pulse = `song.beatsPerMinute = 82; song.endMode = "tail";
        const tone = Oscillator({type: 'sine', attack: 0.001, release: 0.01});
        hit(); track hit() { track.instrument = tone; A4@0.125 2 }`;
    const render = (effects, checkSeek = false) => {
        const document = new SongDocument(effects + pulse);
        const stream = SongStream.from_package(document.package_bytes(), rate, '[]');
        try {
            const samples = new Float32Array(stream.frames * 2);
            for (let frame = 0; frame < stream.frames; frame += 4096) {
                samples.set(stream.next_stereo(4096), frame * 2);
            }
            if (checkSeek) {
                const firstEchoFrame = Math.floor(0.75 * 60 / 82 * rate);
                stream.seek(firstEchoFrame);
                assert.deepEqual(stream.next_stereo(256), samples.slice(firstEchoFrame * 2, (firstEchoFrame + 256) * 2));
            }
            return samples;
        } finally {
            stream.free();
            document.free();
        }
    };
    const dry = render('');
    const delay = render('song.delayMix = 0.17; song.delayBeats = 0.75; song.delayFeedback = 0.32;', true);
    const room = render('song.roomMix = 0.12;');
    const peak = (samples, start, end) => samples.subarray(Math.floor(start * rate) * 2, Math.floor(end * rate) * 2)
        .reduce((level, value) => Math.max(level, Math.abs(value)), 0);
    const interval = 0.75 * 60 / 82;
    assert.equal(peak(dry, 0.2, 0.5), 0);
    assert.equal(peak(delay, 0.2, 0.5), 0);
    const echo = peak(delay, interval, interval + 0.1);
    const feedback = peak(delay, interval * 2, interval * 2 + 0.1);
    assert.ok(echo > 0.005, 'delay must repeat a note after it ends');
    assert.ok(Math.abs(feedback / echo - 0.32) < 0.01, 'the second repeat must decay by the configured feedback');
    assert.ok(peak(room, 0.2, 0.35) > 0.0001, 'room reflections must persist after the dry note ends');
    assert.ok(room.some((value, index) => index % 2 === 0 && Math.abs(value - room[index + 1]) > 0.0001),
        'room reflections must create a stereo difference');
});

test('editing a named sound updates every use; explicit duplication rebinds only the selected track call', () => {
    const source = `const tone = Oscillator({
    type: 'sine',
    mixer: 0.23,
    // Preserve this explanation.
    release: 0.4
});
group(tone) 4;
bass(tone);
track group(shared) { bass(shared) 0; lead(shared) 0; }
track bass(inst) { track.instrument = inst; C3 1 }
track lead(inst) { track.instrument = inst; C5 1 }`;
    const song = inspect_song(source);
    const notes = plottedNotes(song);
    const sounds = new SoundSource(source, song, notes);
    const bass = sounds.binding(notes.find(note => note.track === 'bass'));
    assert.equal(bass.name, 'tone');
    assert.deepEqual(sounds.usedBy(bass), ['bass', 'lead']);
    const changed = applyEdits(source, sounds.changeInstrument(bass, 'mixer', 0.51));
    assert.match(changed, /mixer: 0\.51,[\s\S]*Preserve this explanation/);
    assert.ok(plottedNotes(inspect_song(changed)).every(note => note.instrument.mixer === 0.51));

    const copied = applyEdits(source, sounds.duplicate(bass));
    assert.match(copied, /track group\(shared\) \{ bass\(tone_copy\) 0; lead\(shared\) 0; \}/);
    const copySong = inspect_song(copied);
    const copyNotes = plottedNotes(copySong);
    const copySounds = new SoundSource(copied, copySong, copyNotes);
    const copyBinding = copySounds.binding(copyNotes.find(note => note.track === 'bass'));
    const editedCopy = applyEdits(copied, copySounds.changeInstrument(copyBinding, 'mixer', 0.7));
    assert.deepEqual(plottedNotes(inspect_song(editedCopy)).map(note => note.instrument.mixer), [0.7, 0.23, 0.23]);
});

test('a copy made from a nested clip clones the selected call chain without duplicating instruments', () => {
    const { source } = homepageExamples();
    const song = inspect_song(source);
    const leaf = song.placements.find(clip => clip.track === 'melody');
    const result = applyEdits(source, makeUnique(source, song, sourceOffsets(source), leaf));
    const updated = inspect_song(result);
    assert.deepEqual(updated.placements.filter(clip => clip.parent === undefined).map(clip => clip.track), ['section_copy','section']);
    assert.deepEqual(updated.placements.filter(clip => clip.track.startsWith('melody')).map(clip => clip.track), ['melody_copy','melody']);
    assert.deepEqual(updated.required_presets, song.required_presets);
});

test('song effect edits patch source fields and remove the optional compressor cleanly', () => {
    const { source } = homepageExamples();
    const song = inspect_song(source);
    const sounds = new SoundSource(source, song, plottedNotes(song));
    assert.equal(sounds.effectsValue('song.roomMix'), 0.1);
    const changed = applyEdits(source, sounds.changeEffect('song.roomMix', 0.27));
    const withCompressor = applyEdits(changed,
        new SoundSource(changed, inspect_song(changed), []).changeEffect('song.compressorThreshold', -24));
    assert.equal(new SoundSource(withCompressor, inspect_song(withCompressor), []).effectsValue('song.compressorThreshold'), -24);
    const removed = applyEdits(withCompressor,
        new SoundSource(withCompressor, inspect_song(withCompressor), []).changeEffect('song.compressorThreshold', undefined));
    assert.equal(new SoundSource(removed, inspect_song(removed), []).effectsValue('song.compressorThreshold'), undefined);
    assert.match(removed, /song.roomMix = 0\.27/);
});

test('a child inherits and edits the parent sound until an explicit duplicate adds its own binding', () => {
    const source = `const warm = Oscillator({type: 'triangle', mixer: 0.2});
song.instrument = warm;
outer();
track outer() { first() 0; second() 0; }
track first() { C4 1 }
track second() { E4 1 }`;
    const song = inspect_song(source);
    const notes = plottedNotes(song);
    const sound = new SoundSource(source, song, notes);
    const child = sound.binding(notes.find(note => note.track === 'first'));
    assert.equal(child.name, 'warm');
    assert.deepEqual(sound.usedBy(child), ['first', 'second']);
    const shared = applyEdits(source, sound.changeInstrument(child, 'mixer', .48));
    assert.ok(plottedNotes(inspect_song(shared)).every(note => note.instrument.mixer === 0.48));
    const copy = applyEdits(source, sound.duplicate(child));
    assert.match(copy, /track first\(\) \{\s*track.instrument = warm_copy;/);
    assert.match(copy, /track second\(\) \{ E4 1 \}/);
});

test('recording merges a timed chord into a shared callable track without moving existing notes', () => {
    const source = 'verse() 4; verse(); track verse() { track.instrument = "sine"; C4@0.5 1 F4@0.5 1 }';
    const before = inspect_song(source);
    const target = { track: 'verse', placement: 1 };
    const take = [{ beat: 4.25, pitch: 62, velocity: 77, length: .375 }, { beat: 4.25, pitch: 65, velocity: 91, length: .125 }];
    const updated = applyEdits(source, recordNotes(source, before, sourceOffsets(source), target, take));
    const after = inspect_song(updated);
    validateOverdub(before, after, target, take);
    assert.deepEqual(plottedNotes(after).map(note => [note.time, note.pitch]),
        [[0, 'C4'], [.25, 'D4'], [.25, 'F4'], [1, 'F4'], [4, 'C4'], [4.25, 'D4'], [4.25, 'F4'], [5, 'F4']]);
});

test('recording validates that a gated call can contain the notes without silently clipping them', () => {
    const source = 'call@1(); track call() { track.instrument = "sine"; C4@0.5 1 }';
    const before = inspect_song(source);
    const target = { track: 'call', placement: 0 };
    const take = [{ beat: .875, pitch: 62, velocity: 77, length: .5 }];
    const after = inspect_song(applyEdits(source, recordNotes(source, before, sourceOffsets(source), target, take)));
    assert.throws(() => validateOverdub(before, after, target, take), /recorded times|fit within/);
});

test('successive recordings merge into the same parallel function and preserve previous notes', () => {
    const source = 'verse(); track verse() { track.instrument = "sine"; C4@0.5 1 E4@0.5 1 }';
    const before = inspect_song(source);
    const target = { track: 'verse', placement: 0 };
    const first = [{ beat: .25, pitch: 62, velocity: 77, length: .375 }];
    const second = [{ beat: .75, pitch: 65, velocity: 91, length: .125 }];
    const edited = applyEdits(source, recordNotes(source, before, sourceOffsets(source), target, first));
    const next = inspect_song(edited);
    const merged = applyEdits(edited, recordNotes(edited, next, sourceOffsets(edited), target, second));
    validateOverdub(next, inspect_song(merged), target, second);
    assert.equal((merged.match(/track verse_recorded/g) ?? []).length, 1);
    assert.deepEqual(plottedNotes(inspect_song(merged)).map(note => [note.time, note.pitch]),
        [[0, 'C4'], [.25, 'D4'], [.75, 'F4'], [1, 'E4']]);
});

function trackerLayout(source, song = inspect_song(source)) {
    const recorded = recordedTrackNames(song, source, sourceOffsets(source));
    const owners = song.placements.map(call => recorded.has(call.track) ? call.parent : undefined);
    return trackerColumns(song, plottedNotes(song), owners);
}

function trackerChange(source, label, entered) {
    const before = inspect_song(source);
    const column = trackerLayout(source, before).columns.find(item => item.label === label);
    assert.ok(column, 'Missing Tracker column ' + label);
    const plan = planTrackerEdit(source, before, column, entered);
    const edited = applyEdits(source, plan.edits);
    const after = inspect_song(edited);
    validateTrackerEdit(before, after, plan);
    return { edited, after, notes: plottedNotes(after) };
}

const stepNote = (beat, pitch, length = 0.25) => ({ beat, pitch, length, velocity: 100 });

test('Tracker groups the resolved instrument and callback and infers gates within each column', () => {
    const source = 'const pad = Oscillator(); const other = Oscillator(); a(pad); b(pad); c(other);\n' +
        'track a(i) { track.instrument = i; [C4@1, E4@2] 1; G4@1 1 }\n' +
        'track b(i) { track.instrument = i; G3@1 1 }\n' +
        'track c(i) { track.instrument = i; C5@1 1 }';
    const song = inspect_song(source);
    const notes = plottedNotes(song);
    const layout = trackerLayout(source, song);
    assert.deepEqual(layout.columns.map(column => column.label), ['pad / a()', 'pad / b()', 'other / c()']);
    const implied = impliedTrackerGates(notes, layout.lookup);
    assert.deepEqual(notes.filter(note => implied.has(note.index)).map(note => note.pitch), ['C4']);
    assert.notEqual(layout.lookup(notes.find(note => note.pitch === 'G3')), layout.lookup(notes.find(note => note.pitch === 'G4')));
});

test('Tracker replaces all source statements in a cell and updates shared calls without copying tracks', () => {
    const source = 'const tone = Oscillator(); a() 4; a() 4; b();\n' +
        'track a() { track.instrument = tone; [C4, E4]@0.5 1; G4@0.5 1 }\n' +
        'track b() { track.instrument = tone; B4@0.5 1; C5@0.5 1 }';
    const { edited, notes } = trackerChange(source, 'tone / a()', [stepNote(4, 62), stepNote(4, 65)]);
    assert.deepEqual(notes.filter(note => note.time <= 4).map(note => [note.time, note.pitch]), [
        [0, 'D4'], [0, 'F4'], [1, 'G4'], [4, 'D4'], [4, 'F4'],
    ]);
    assert.equal((edited.match(/track a\(/g) ?? []).length, 1);
    const single = trackerChange(edited, 'tone / a()', [stepNote(4, 67)]);
    assert.deepEqual(single.notes.filter(note => note.time === 4).map(note => note.pitch), ['G4']);
});

test('Tracker starts unused named instruments at song start and waits to the first note', () => {
    const source = 'const bass = Oscillator(); intro() 8;\ntrack intro() { C4@1 1 }';
    const { edited, after, notes } = trackerChange(source, 'bass', [stepNote(3, 43)]);
    assert.match(edited, /track bass_part\(\)/);
    assert.equal(after.placements.find(call => call.track === 'bass_part').beat, 0);
    assert.deepEqual(notes.map(note => [note.time, note.pitch]), [[0, 'C4'], [3, 'G2']]);
});

test('Tracker extends a delayed track earlier and preserves every existing onset', () => {
    const source = 'const bass = Oscillator(); intro() 8; bassline@3() 4; outro();\n' +
        'track intro() { C4@1 1 } track bassline() { track.instrument = bass; C2@1 1 } track outro() { G4@1 1 }';
    const { after, notes } = trackerChange(source, 'bass / bassline()', [stepNote(2, 43)]);
    assert.equal(after.placements.find(call => call.track === 'bassline').beat, 2);
    assert.deepEqual(notes.map(note => [note.time, note.pitch]), [[0, 'C4'], [2, 'G2'], [8, 'C2'], [12, 'G4']]);
});

test('Tracker extends a gate and restores the instrument of existing notes after a source switch', () => {
    const source = 'const bass = Oscillator(); const lead = Oscillator({ type: "triangle" }); group@2() 2;\n' +
        'track group() { track.instrument = bass; C2@0.5 1; track.instrument = lead; E4@0.5 1 }';
    const { after, notes } = trackerChange(source, 'bass / group()', [stepNote(2.5, 43)]);
    assert.deepEqual(notes.map(note => [note.time, note.pitch, instrumentKey(after, note)]), [
        [0, 'C2', 'const:bass'], [1, 'E4', 'const:lead'], [2.5, 'G2', 'const:bass'],
    ]);
});

test('Tracker extends only the callback selected for a shared instrument', () => {
    const source = 'const tone = Oscillator(); a(); b();\n' +
        'track a() { track.instrument = tone; C4@0.5 4 } track b() { track.instrument = tone; 1; E4@0.5 1 }';
    const first = trackerChange(source, 'tone / b()', [stepNote(1.5, 65)]);
    assert.ok(first.after.placements.some(call => call.track === 'b_notes' && first.after.placements[call.parent].track === 'b'));
    const second = trackerChange(first.edited, 'tone / b()', [stepNote(1.75, 67)]);
    assert.equal((second.edited.match(/track b_notes\(/g) ?? []).length, 1);
    assert.ok(second.notes.some(note => note.time === 1.75 && note.pitch === 'G4'));
});

test('an unused inline sound becomes a single named instrument on first Tracker entry', () => {
    const source = 'melody(); track melody() { track.instrument = Oscillator({type:"triangle"}); }';
    const { edited, after, notes } = trackerChange(source, 'triangle', [stepNote(3, 67)]);
    assert.equal((edited.match(/Oscillator\(/g) ?? []).length, 1);
    assert.deepEqual(notes.map(note => [note.time, note.pitch, instrumentKey(after, note)]), [[3, 'G4', 'const:melody_instrument']]);
});

test('Tracker splits a leading wait in the existing source and leaves later notes in place', () => {
    const source = 'const bass = Oscillator(); bassline(); track bassline() { track.instrument = bass; 8; C2@0.5 1 }';
    const { edited, notes } = trackerChange(source, 'bass / bassline()', [stepNote(2, 43)]);
    assert.equal((edited.match(/track bassline/g) ?? []).length, 1);
    assert.deepEqual(notes.map(note => [note.time, note.pitch]), [[2, 'G2'], [8, 'C2']]);
});

test('Tracker refuses to extend a gate if it would expose an existing hidden note', () => {
    const source = 'const bass = Oscillator(); bassline@2(); track bassline() { track.instrument = bass; C2@0.5 3; E2@0.5 1 }';
    assert.throws(() => trackerChange(source, 'bass / bassline()', [stepNote(4, 43)]), /would expose another note/);
});

test('Tracker replaces the selected chord and leaves other callbacks on the instrument alone', () => {
    const source = 'const bass = Oscillator(); left(); right();\n' +
        'track left() { track.instrument = bass; [C2, G2]@0.5 1; D2@0.5 1 }\n' +
        'track right() { track.instrument = bass; A2@0.5 1; E2@0.5 1 }';
    const { notes } = trackerChange(source, 'bass / left()', [stepNote(0, 43)]);
    assert.deepEqual(notes.map(note => [note.time, note.pitch]), [[0, 'G2'], [0, 'A2'], [1, 'D2'], [1, 'E2']]);
});

test('Tracker extends repeated top-level calls earlier while preserving their previous notes and the rest of the song', () => {
    const source = 'const bass = Oscillator(); intro() 8; bassline() 8; bassline() 8; outro();\n' +
        'track intro() { C4@1 1 } track bassline() { track.instrument = bass; C2@1 1 } track outro() { G4@1 1 }';
    const { notes } = trackerChange(source, 'bass / bassline()', [stepNote(2, 43)]);
    assert.deepEqual(notes.map(note => [note.time, note.pitch]), [[0, 'C4'], [2, 'G2'], [8, 'C2'], [10, 'G2'], [16, 'C2'], [24, 'G4']]);
});

test('Tracker assigns overlapping calls to separate columns even on blank rows', () => {
    const source = 'const pad = Oscillator(); verse() 4; verse() 8; verse();\n' +
        'track verse() { track.instrument = pad; C4@0.5 8 }';
    const layout = trackerLayout(source);
    assert.deepEqual(layout.columns.map(i => i.label), ['pad / verse() · 1', 'pad / verse() · 2']);
    assert.deepEqual(layout.columns.map(i => i.calls.map(call => call.start)), [[0, 12], [4]]);
    assert.equal(trackerCallAt(layout.columns[0], 6).start, 0);
    assert.equal(trackerCallAt(layout.columns[1], 6).start, 4);
    const one = trackerChange(source, 'pad / verse() · 1', [stepNote(6, 67)]);
    const two = trackerChange(source, 'pad / verse() · 2', [stepNote(6, 67)]);
    const entered = result => result.notes.filter(note => note.pitch === 'G4').map(note => note.time);
    assert.deepEqual(entered(one), [6, 10, 18]);
    assert.deepEqual(entered(two), [2, 6, 14]);
    assert.deepEqual(trackerLayout(two.edited, two.after).columns.map(i => i.label),
        ['pad / verse() · 1', 'pad / verse() · 2']);
});

test('Tracker reuses a column across a shared boundary and keeps named empty calls addressable', () => {
    const source = 'const pad = Oscillator(); verse() 4; verse() 4; blank();\n' +
        'track verse() { track.instrument = pad; C4@0.5 4 } track blank() { track.instrument = pad; }';
    const { columns } = trackerLayout(source);
    assert.deepEqual(columns.map(i => i.label), ['pad / verse()', 'pad / blank()']);
    assert.equal(trackerCallAt(columns[0], 4).index, 1);
    assert.equal(trackerCallAt(columns[1], 8).index, 2);
    const { edited, notes } = trackerChange(source, 'pad / blank()', [stepNote(8, 67)]);
    assert.doesNotMatch(edited, /track pad_part/);
    assert.ok(notes.some(note => note.time === 8 && note.pitch === 'G4'));
});

test('Tracker uses sounding bindings and resolves aliases in an empty called track', () => {
    const source = 'const pad = Oscillator(); const soft = pad; const bass = Oscillator();\n' +
        'blank(); verse(); track blank() { track.noteLength = 1; track.instrument = soft; }\n' +
        'track verse() { track.instrument = pad; track.instrument = bass; C4@0.5 1 }';
    const { columns } = trackerLayout(source);
    assert.deepEqual(columns.map(column => column.label), ['pad / blank()', 'bass / verse()']);
    const { notes } = trackerChange(source, 'pad / blank()', [stepNote(0, 67)]);
    assert.deepEqual(notes.map(note => note.pitch).sort(), ['C4', 'G4']);
});

test('Tracker uses compiled nested gates and instrument switches when building columns', () => {
    const source = 'const pad = Oscillator(); const bass = Oscillator(); section@4() 4; section();\n' +
        'track section() { verse() }\n' +
        'track verse() { track.instrument = pad; C4@0.5 2; track.instrument = bass; E4@0.5 6 }';
    const { columns, lookup } = trackerLayout(source);
    assert.deepEqual(columns.map(i => i.label), ['pad / verse()', 'bass / verse()']);
    assert.deepEqual(columns[0].calls.map(({ start, end }) => [start, end]), [[0, 4], [4, 12]]);
    const notes = plottedNotes(inspect_song(source));
    assert.deepEqual(notes.map(lookup), [columns[0].key, columns[1].key, columns[0].key, columns[1].key]);
});

test('Tracker separates callbacks that inherit a song-level instrument', () => {
    const source = 'const pad = Oscillator(); song.instrument = pad; verse(); fill();\n' +
        'track verse() { C4@0.5 1 } track fill() { E4@0.5 1 }';
    const { columns } = trackerLayout(source);
    assert.deepEqual(columns.map(column => column.label), ['pad / verse()', 'pad / fill()']);
    const { notes } = trackerChange(source, 'pad / verse()', [stepNote(0, 67)]);
    assert.deepEqual(notes.map(note => note.pitch).sort(), ['E4', 'G4']);
});

test('Tracker recording uses the selected overlap and Make Unique can isolate a nested call', () => {
    const source = 'const pad = Oscillator(); section(); track section() { verse() 4; verse() }\n' +
        'track verse() { track.instrument = pad; C4@0.5 8 }';
    const song = inspect_song(source);
    const second = trackerLayout(source, song).columns[1];
    const call = trackerCallAt(second, 6);
    assert.equal(song.placements[call.index].parent, 0);
    const target = { track: 'verse', placement: call.index, instrument: 'const:pad' };
    const take = [stepNote(6, 67)];
    const edited = applyEdits(source, recordNotes(source, song, sourceOffsets(source), target, take, { instrument: 'pad' }));
    const after = inspect_song(edited);
    validateOverdub(song, after, target, take);
    assert.deepEqual(plottedNotes(after).filter(note => note.pitch === 'G4').map(note => note.time), [2, 6]);
    const independent = applyEdits(source, makeUnique(source, song, sourceOffsets(source), song.placements[call.index]));
    const layout = trackerLayout(independent);
    const unique = layout.columns.find(column => column.track.startsWith('verse_copy'));
    assert.equal(trackerCallAt(unique, 6).start, 4);
    const { notes } = trackerChange(independent, unique.label, take);
    assert.deepEqual(notes.filter(note => note.pitch === 'G4').map(note => note.time), [6]);
});

test('Tracker paste maps rows from disjoint calls to one shared callback', () => {
    const source = 'const pad = Oscillator(); verse() 4; verse();\n' +
        'track verse() { track.instrument = pad; C4@0.5 4 }';
    const { notes } = trackerChange(source, 'pad / verse()', [stepNote(1, 65), stepNote(6, 67)]);
    assert.deepEqual(notes.map(note => [note.time, note.pitch]), [
        [0, 'C4'], [1, 'F4'], [2, 'G4'], [4, 'C4'], [5, 'F4'], [6, 'G4'],
    ]);
});

const namedKitSource = [
    'const kit = Oscillator();',
    'kit.noteNames = { kick: "C2", hat: "F#2", hh: "F#2" };',
    'beat() 2; beat();',
    'track beat() { track.instrument = kit; [kick*87@0.5 hat*55@0.25]',
    '    4',
    '}',
].join('\n');

test('expanding named hits preserves overlapping calls and replaces only the selected voice', () => {
    const before = inspect_song(namedKitSource);
    const notes = plottedNotes(before);
    const grouped = trackerColumns(before, notes);
    assert.equal(grouped.columns.length, 2);
    const group = grouped.columns[0].key;
    const expanded = trackerColumns(before, notes, [], new Set([group]));
    const hat = expanded.columns.find(item => item.voice === 42);
    assert.ok(hat);
    assert.equal(expanded.columns.filter(item => item.voice === 42).length, 1, 'Aliases for the same key share one voice');
    assert.equal(trackerCallAt(hat, 0).start, 0);
    const plan = planTrackerEdit(namedKitSource, before, hat, [{ ...stepNote(0, 42), velocity: 71 }]);
    const edited = applyEdits(namedKitSource, plan.edits);
    const after = inspect_song(edited);
    validateTrackerEdit(before, after, plan);
    assert.match(edited, /hat\*71@0.25 \[kick\*87@0.5\]/);
    assert.deepEqual(plottedNotes(after).map(note => [note.time, note.pitch, note.velocity]).sort(),
        [[0,'C2',87],[0,'F#2',71],[2,'C2',87],[2,'F#2',71]]);
});

test('the explicit Tracker writes a simultaneous cell as independent source notes', () => {
    const result = trackerChange(namedKitSource, 'kit / beat() · 1', [
        { ...stepNote(0, 36), velocity: 80 },
        { ...stepNote(0, 42), velocity: 61 },
    ]);
    assert.match(result.edited, /kick\*80@0.25 hat\*61@0.25\n    4/);
    assert.deepEqual(result.notes.map(note => note.time), [0,0,2,2]);
});

test('moving one explicit note through the next wait leaves simultaneous notes in place', () => {
    const source = 'phrase(); track phrase() { C4@0.5 E4@0.5\n    1\n    G4@0.5\n    1\n}';
    const result = withMove(source, 0, plan => plan.exact(.5, 60));
    assert.deepEqual(plottedNotes(inspect_song(applyEdits(source, result.edits))).map(note => [note.pitch, note.time]),
        [['E4',0],['C4',.5],['G4',1]]);
});

test('renaming a song alias preserves every compiled trigger', () => {
    const inspection = inspect_song(namedKitSource);
    const notes = plottedNotes(inspection);
    const sound = new SoundSource(namedKitSource, inspection, notes);
    const binding = sound.binding(notes[0]);
    const aliases = { ...sound.kitAliases(binding) };
    aliases.k = aliases.kick;
    delete aliases.kick;
    const edited = applyEdits(namedKitSource, sound.changeKitAliases(binding, aliases, new Map([['kick','k']])));
    const live = plottedNotes(inspect_song(edited));
    assert.deepEqual(live.map(note => [note.pitch,note.time,note.velocity]), notes.map(note => [note.pitch,note.time,note.velocity]));
    assert.equal(live[0].origin.alias,'k');
});

test('included source members use the same timing rules and preserve embedded assets', async () => {
    const { SongArchiveBuilder } = await import(engine);
    const builder = new SongArchiveBuilder('song.sw');
    try {
        builder.append('song.sw', new TextEncoder().encode('include("part.sw"); beat();'));
        builder.append('part.sw', new TextEncoder().encode('track beat() { C4 E4; 1/2; G4 }'));
        const sample = new Uint8Array([12, 34, 56]);
        builder.append('assets/test.wav', sample, './assets/test.wav');
        const archive = openSongArchive(builder.finish());
        try {
            assert.deepEqual(archive.embeddedFile('assets/test.wav'), sample);
            assert.deepEqual(plottedNotes(inspect_song(archive.playbackSource())).map(note => note.time), [0, 0, .5]);
        } finally { archive.free(); }
    } finally { builder.free(); }
});

test('the explicit kit version update preserves alias text and pins the new trigger', () => {
    const original = namedKitSource.replace('const kit = Oscillator();',
        'library("Old", "https://example.test/kit/v1/index.json", "' + '1'.repeat(64) + '");\nconst kit = loadPreset("Old/Workshop");');
    const before = inspect_song(original);
    const notes = plottedNotes(before);
    const sound = new SoundSource(original, before, notes);
    const binding = sound.binding(notes[0]);
    const aliases = { ...sound.kitAliases(binding), kick: { midi: 38, note: 'D2', voice_id: 'kick.main' } };
    const edits = sound.upgradeKit(binding, {
        alias: 'New', index: 'https://example.test/kit/v2/index.json', sha256: '2'.repeat(64),
    }, 'Workshop', aliases);
    const after = inspect_song(applyEdits(original, edits));
    assert.equal(after.libraries[1].alias, 'Old');
    assert.equal(after.libraries[0].sha256, '2'.repeat(64));
    assert.deepEqual(plottedNotes(after).map(note => [note.origin.alias, note.pitch, note.time]), [
        ['kick','D2',0],['hat','F#2',0],['kick','D2',2],['hat','F#2',2],
    ]);
    assert.deepEqual(after.kit_bindings, [{preset:'New/Workshop',voice_id:'kick.main',midi:38}]);
});

test('duplicating an inline voice preserves harmonics, filters and modulation', () => {
    const source = `phrase();
track phrase() {
    track.instrument = Oscillator({type: 'additive', partials: [1, 0.4], brightness: 0.8,
        lowpass: 1500, highpass: 30, tremoloRate: 0.75, tremoloDepth: 0.12,
        vibratoDepth: 16, filterMotion: 0.6});
    A4@1 1
}`;
    const original = inspect_song(source);
    const notes = plottedNotes(original);
    const sounds = new SoundSource(source, original, notes);
    const copied = applyEdits(source, sounds.duplicate(sounds.binding(notes[0])));
    assert.match(copied, /track.instrument = instrument_copy;/);
    assert.deepEqual(plottedNotes(inspect_song(copied))[0].instrument, notes[0].instrument);
});


test('the example build rejects a missing drum sample instead of shipping a linked archive', async () => {
    const examples = homepageExamples();
    examples.assets.delete('songwalker-drums/kick.wav');
    await assert.rejects(
        homepageExamplesPlugin(examples, fileURLToPath(new URL('.', engine)), false),
        /Cannot package first-groove: Missing or invalid embedded asset songwalker-drums\/kick.wav/,
    );
});

test('Rock Beat holds a steady sampled 4/4 backbeat at 88 BPM', async () => {
    const source = await readFile(new URL('../src/examples/rock-beat.sw', import.meta.url), 'utf8');
    const { score } = inspect_song(source);
    const tempo = score.events.find(event => event.kind.SetProperty?.target === 'song.beatsPerMinute');
    assert.equal(tempo?.kind.SetProperty.value, '88');
    assert.equal(score.total_beats, 16);
    const hits = score.events.filter(event => event.kind.Note?.instrument.preset_ref === 'Rhythm/Rhythm Kit');
    const times = pitch => hits.filter(event => event.kind.Note.pitch === pitch).map(event => event.time);
    assert.deepEqual(times('C2'), [0, 2, 4, 6, 8, 10, 12, 14]);
    assert.deepEqual(times('D2'), [1, 3, 5, 7, 9, 11, 13, 15]);
    assert.deepEqual(times('F#2'), Array.from({ length: 16 }, (_, i) => i * 0.5));
    assert.deepEqual(times('Eb3'), [8, 9, 10, 11, 12, 13, 14, 15]);
});

test('recording quantization snaps only when enabled and never predates the take', () => {
    assert.equal(recordedNoteStart(2.13, 2, false), 2.13);
    assert.equal(recordedNoteStart(2.13, 2, true), 2.25);
    assert.equal(recordedNoteStart(2.08, 2.05, true), 2.05);
});

test('MIDI values retain channel, per-note pressure and full pitch bend', () => {
    assert.deepEqual(midiSignal(Uint8Array.of(0xa2, 38, 127)), {
        channel: 2, kind: 'poly', number: 38, value: 1,
    });
    assert.equal(targetValue(midiSignal(Uint8Array.of(0xe3, 127, 127)), 'pitchBend', 12), 12);
    assert.equal(targetValue(midiSignal(Uint8Array.of(0xe3, 0, 64)), 'pitchBend', 12), 0);
    assert.equal(targetValue(midiSignal(Uint8Array.of(0xe3, 0, 0)), 'pitchBend', 12), -12);
    assert.equal(midiSignal(Uint8Array.of(0xb3, 64, 127)), undefined);
    assert.deepEqual(simplifyCurve([[0, 0], [1, 1], [2, 2], [3, 0]], 0.001), [[0, 0], [2, 2], [3, 0]]);
});

test('automation source isolates the selected call and supports editing its curve', () => {
    const original = 'part() 4; part() 4; track part() { C4@3 4 }';
    const take = { cutoff: [[0, 24], [1, 72]] };
    const inspect = text => {
        const doc = new SongDocument(text);
        try { return doc.inspection(); } finally { doc.free(); }
    };
    const saved = automationSource(original, inspect(original), 1, take, inspect);
    const compiled = inspect(saved);
    assert.equal(compiled.placements[0].track, 'part');
    assert.notEqual(compiled.placements[1].track, 'part');
    assert.deepEqual(compiled.score.events.filter(event => event.kind.TrackAutomation).map(event => event.time), [4]);
    const revised = automationSource(saved, compiled, 1, { expression: [[0, 0.5]] }, inspect);
    const curve = inspect(revised).score.events.find(event => event.kind.TrackAutomation).kind.TrackAutomation;
    assert.deepEqual(curve.curves.map(lane => lane.parameter), ['cutoff', 'expression']);
});

test('MIDI Edit replaces a root chord independently of overlapping track notes and keeps its wait', async () => {
    const { codeMidiDestination, planMidiChord, validateMidiChord } = await import('../src/midi-edit.ts');
    const source = 'part() 2\n// première\n[C5,E5]@1 2;\nG5@1;\ntrack part() {\n2;\nA3@1;\n}\n';
    const before = inspect_song(source);
    const target = codeMidiDestination(source, before, source.indexOf('C5'));
    assert.equal(target.beat, 2);
    assert.equal(target.track, undefined);
    const notes = [{ beat: 2, pitch: 62, velocity: 85, length: .37 }, { beat: 2, pitch: 65, velocity: 90, length: .52 }];
    const after = inspect_song(applyEdits(source, planMidiChord(source, before, target, notes)));
    validateMidiChord(before, after, target, notes);
    assert.deepEqual(plottedNotes(after).map(note => [note.pitch, note.time, note.gate, note.track]).sort(), [
        ['A3', 2, 1, 'part'], ['D4', 2, .37, ''], ['F4', 2, .52, ''], ['G5', 4, 1, ''],
    ]);
});

test('MIDI Edit honors Code scope, occurrence, UTF-8 offsets, and visual shared-source guard', async () => {
    const { codeMidiDestination, visualMidiDestination, planMidiChord, validateMidiChord } = await import('../src/midi-edit.ts');
    const source = 'const sound = Oscillator({type:"sine"});\npart() 4; part() 4;\ntrack part() {\n// été\ntrack.instrument = sound;\nC4@1 2;\n\nD4@1 1;\n}\n';
    const before = inspect_song(source);
    assert.equal(codeMidiDestination(source, before, 0).beat, 0);
    assert.equal(codeMidiDestination(source, before, source.length).beat, 8);
    assert.equal(codeMidiDestination(source, before, source.indexOf('track part')).beat, 0);
    assert.equal(codeMidiDestination(source, before, source.lastIndexOf('}')).beat, 3);
    const target = codeMidiDestination(source, before, source.indexOf('\n\nD4') + 1, 1);
    assert.equal(target.beat, 6);
    assert.equal(target.shared, 2);
    assert.match(visualMidiDestination(source, before, 6, 1).blocked, /Make Unique/);
    const notes = [{ beat: 6, pitch: 67, velocity: 100, length: .5 }];
    const after = inspect_song(applyEdits(source, planMidiChord(source, before, target, notes)));
    validateMidiChord(before, after, target, notes);
    assert.deepEqual(plottedNotes(after).filter(note => note.pitch === 'G4').map(note => note.time), [2, 6]);
});

test('MIDI Edit splits visual waits, edits uncalled tracks and quantizes physical holds independently', async () => {
    const { codeMidiDestination, visualMidiDestination, planMidiChord, validateMidiChord, midiHoldLength } = await import('../src/midi-edit.ts');
    const source = 'song.beatsPerMinute = 90;\nC4@1 2;\nG4@1;\ntrack unused() { C3@1 2;\nD3@1; }\n';
    const before = inspect_song(source);
    const destination = visualMidiDestination(source, before, 1);
    const notes = [{ beat: 1, pitch: 62, velocity: 80, length: midiHoldLength(10, 210, 90, 0) }];
    const after = inspect_song(applyEdits(source, planMidiChord(source, before, destination, notes)));
    validateMidiChord(before, after, destination, notes);
    assert.deepEqual(plottedNotes(after).map(note => [note.pitch, note.time, note.gate]), [['C4', 0, 1], ['D4', 1, .3], ['G4', 2, 1]]);
    assert.equal(midiHoldLength(10, 210, 90, .25), .25);
    assert.equal(midiHoldLength(10, 10, 90, .125), .125);
    const uncalled = codeMidiDestination(source, before, source.indexOf('C3'));
    const edited = applyEdits(source, planMidiChord(source, before, uncalled, notes));
    assert.doesNotMatch(edited, /C3/);
    assert.match(edited, /unused\(\) \{ D4\*80@0\.3;\n2;/);
    assert.equal(uncalled.beat, 0);
});


test('MIDI Edit cursor advancement uses its own grid and can append beyond a root note', async () => {
    const { nextMidiBeat, visualMidiDestination, planMidiChord, validateMidiChord } = await import('../src/midi-edit.ts');
    assert.equal(nextMidiBeat(2, { mode: 'stay', grid: .5 }, 1), undefined);
    assert.equal(nextMidiBeat(2.1, { mode: 'grid', grid: .5 }, 1), 2.5);
    assert.equal(nextMidiBeat(2.1, { mode: 'length', grid: .5 }, 1), 3.5);
    assert.equal(nextMidiBeat(2, { mode: 'length', grid: .5 }, .5), 2.5);
    const source = 'C4@1';
    const song = inspect_song(source);
    const target = visualMidiDestination(source, song, .5, undefined, { fromCode: true });
    const chord = [{ beat: .5, pitch: 62, velocity: 85, length: .25 }];
    const after = inspect_song(applyEdits(source, planMidiChord(source, song, target, chord)));
    validateMidiChord(song, after, target, chord);
    assert.deepEqual(plottedNotes(after).map(note => [note.pitch, note.time, note.gate]), [['C4', 0, 1], ['D4', .5, .25]]);
});

