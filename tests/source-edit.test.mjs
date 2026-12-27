import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    applyEdits, capturePhrase, makeUnique, moveNote, movePlacement, noteEdit, plottedNotes, removeNote, setInstrument, sourceOffsets,
} from '../src/song-edit.ts';

const engine = process.env.SONGWALKER_JS_DIST
    ? pathToFileURL(resolve(process.env.SONGWALKER_JS_DIST, 'index.js'))
    : new URL('../node_modules/songwalker-js/dist/index.js', import.meta.url);
const { inspect_song, initWasm, SongDocument, SongStream } = await import(engine);
await initWasm({ module_or_path: await readFile(new URL('wasm/songwalker_core_bg.wasm', engine)) });

const original = `// Intro 🎵
pulse() 4;
pulse() 4;

track pulse() {
    track.instrument = Oscillator({ type: "sine" });
    [C♯4, E4]@0.5 1  // keep this comment
    G4@0.4 2
}
`;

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

test('generated notes retain source provenance and an editable copy, including sustained input at a range boundary', () => {
    const source = `pulse();
track pulse() {
    track.instrument = Oscillator({ type: "sine", gain: 0.2 });
    for (let i=0; i<2; i++) { C4*64@2 1 }
}`;
    const model = inspect_song(source);
    const notes = plottedNotes(model);
    assert.equal(notes.length, 2);
    assert.ok(notes.every(note => note.origin.generated));
    assert.throws(() => noteEdit(source, sourceOffsets(source), notes[0], { pitch: 65 }), /editable copy/);
    const copy = capturePhrase(source, model, notes, .5, 1.5);
    const updatedSource = applyEdits(source, [copy.edit]);
    assert.ok(updatedSource.startsWith(source));
    const captured = plottedNotes(inspect_song(updatedSource)).filter(note => note.track === copy.name);
    assert.deepEqual(captured.map(note => [note.time, note.gate, note.velocity, note.instrument.mixer]), [
        [3, 1, 64, 0.2], [3.5, 0.5, 64, 0.2],
    ]);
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
    const updated = applyEdits(source, moveNote(source, sourceOffsets(source), notes[1], notes, -0.25));
    assert.deepEqual(plottedNotes(inspect_song(updated)).map(note => note.time), [0, .75, 2]);
    const deleted = applyEdits(source, [removeNote(source, sourceOffsets(source), notes[1])]);
    assert.deepEqual(plottedNotes(inspect_song(deleted)).map(note => note.time), [0, 2]);
});

test('arrangement move preserves placement positions and a new instrument replaces the current default', () => {
    const first = applyEdits(original, makeUnique(original, inspect_song(original), sourceOffsets(original), inspect_song(original).placements[1]));
    const inspection = inspect_song(first);
    const moved = applyEdits(first, movePlacement(first, inspection, sourceOffsets(first), inspection.placements[1], -1));
    assert.deepEqual(inspect_song(moved).placements.map(placement => [placement.track, placement.beat]), [['pulse_copy', 0], ['pulse', 4]]);
    const track = inspection.program.statements.find(statement => statement.TrackDef).TrackDef;
    const withInstrument = applyEdits(first, [setInstrument(first, sourceOffsets(first), track, 'square')]);
    assert.equal(plottedNotes(inspect_song(withInstrument))[0].instrument.waveform, 'square');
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
