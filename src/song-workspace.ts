import type { editor as monacoEditor } from 'monaco-editor';
import { isRemoteEditor } from './tv-navigation';
import { SongDocument } from 'songwalker-js';
import {
    addNote, applyEdits, beatText, capturePhrase, insertPhrase, makeUnique, midiPitch, moveNote, movePlacement, noteEdit,
    pitchName, pitchSpan, plottedNotes, removeNote, rootPlacement, setInstrument, sourceOffsets, tracksOf,
    type Edit, type Inspection, type PlottedNote,
} from './song-edit';

const beatsPerPage = 8;
const beatWidth = 72;
const rowHeight = 28;
const pitchesPerPage = 13;
const noPosition = -1;

function required<T extends HTMLElement>(id: string): T {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing editor control: ' + id);
    return element as T;
}
const button = (label: string, action: () => void) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    el.onclick = action;
    return el;
};

interface Snapshot {
    document: SongDocument;
    song: Inspection;
    source: string;
}

function compile(source: string): Snapshot {
    const document = new SongDocument(source);
    try {
        return { document, song: document.inspection(), source };
    } catch (error) {
        document.free();
        throw error;
    }
}

export function mountSongWorkspace(editor: monacoEditor.IStandaloneCodeEditor) {
    const model = editor.getModel()!;
    const shell = required('song-workspace');
    const code = required('song-code');
    const stage = required('song-visual');
    const toggle = required<HTMLButtonElement>('song-code-toggle');
    const trackList = required<HTMLSelectElement>('song-track');
    const view = required<HTMLSelectElement>('song-view');
    const canvas = required('song-grid');
    const viewport = required('song-grid-scroll');
    const tracker = required('song-tracker');
    const arrangement = required('song-arrange');
    const status = required('song-edit-status');
    const selection = required('song-selection');
    const noteTools = required<HTMLFieldSetElement>('song-note-tools');
    const reference = required<HTMLButtonElement>('song-note-source');
    const beatField = required<HTMLInputElement>('song-beat');
    const pitchField = required<HTMLInputElement>('song-pitch');
    const gateField = required<HTMLInputElement>('song-gate');
    const velocityField = required<HTMLInputElement>('song-velocity');
    const unique = required<HTMLButtonElement>('song-unique');
    const capture = required<HTMLButtonElement>('song-capture');
    const sound = required<HTMLSelectElement>('song-instrument');
    const add = required<HTMLButtonElement>('song-add');
    const addPhrase = required<HTMLButtonElement>('song-new-phrase');
    const compact = matchMedia('(max-width: 760px), (pointer: coarse) and (hover: none)');
    const narrow = () => compact.matches || isRemoteEditor();

    let source = '';
    let revision = noPosition;
    let song: Inspection | undefined;
    let snapshot: Snapshot | undefined;
    let notes: PlottedNote[] = [];
    let selected = noPosition;
    let placement: number | undefined;
    let page = 0;
    let topPitch = 72;
    let head = noPosition;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let offset = sourceOffsets('');
    let fromVisual = false;
    let narrowCode = false;
    let followPitch = true;
    let drag: { event: number; revision: number; id: number; x: number; y: number } | undefined;

    function showCode() {
        const codeOnly = narrow() && narrowCode;
        toggle.hidden = !narrow();
        toggle.setAttribute('aria-pressed', String(codeOnly));
        toggle.textContent = codeOnly ? 'Show visual editor' : 'Show Code';
        code.hidden = narrow() && !codeOnly;
        stage.hidden = codeOnly;
        shell.classList.toggle('single-panel', narrow());
        if (!code.hidden) requestAnimationFrame(() => editor.layout());
    }
    toggle.onclick = () => { narrowCode = !narrowCode; showCode(); };
    compact.addEventListener('change', () => { narrowCode = false; showCode(); });

    function say(message: string) { status.textContent = message; }
    const currentNote = () => notes.find(note => note.index === selected);
    const activeNotes = () => notes.filter(note => trackList.value === '*' || note.track === trackList.value);
    const visibleRange = () => ({ start: page * beatsPerPage, end: (page + 1) * beatsPerPage });
    const editAllowed = () => song !== undefined && model.getVersionId() === revision;

    function refresh(message = '', prepared?: Snapshot) {
        clearTimeout(timer);
        const latest = model.getValue();
        try {
            const nextSnapshot = prepared ?? compile(latest);
            const next = nextSnapshot.song;
            snapshot?.document.free();
            snapshot = nextSnapshot;
            song = next;
            source = latest;
            offset = sourceOffsets(source);
            revision = model.getVersionId();
            notes = plottedNotes(next);
            const selectedTrack = trackList.value || '*';
            trackList.replaceChildren(new Option('All phrases', '*'));
            for (const track of tracksOf(next)) trackList.add(new Option(track.name, track.name));
            trackList.value = [...trackList.options].some(o => o.value === selectedTrack) ? selectedTrack : '*';
            if (!currentNote()) selected = noPosition;
            if (placement !== undefined && !next.placements[placement]) placement = undefined;
            page = Math.min(page, Math.max(0, Math.floor(next.score.total_beats / beatsPerPage)));
            render();
            say(message);
        } catch (error) {
            drag = undefined;
            renderControls();
            say(song ? 'Showing the last valid notes. ' + String(error) : String(error));
        }
    }

    function run(operation: (score: Inspection) => Edit[], message: string, afterEdit?: () => void) {
        if (!song || !editAllowed()) {
            say('Resolve the source error before making visual edits.');
            return;
        }
        let prepared: Snapshot | undefined;
        try {
            const edits = operation(song);
            if (!edits.length) return;
            const next = applyEdits(source, edits);
            if (next === source) return;
            prepared = compile(next);
            const focus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
            const noteFocus = focus?.dataset.noteIndex;
            editor.pushUndoStop();
            fromVisual = true;
            const applied = editor.executeEdits('songwalker-visual', edits.map(edit => {
                const start = model.getPositionAt(edit.start), end = model.getPositionAt(edit.end);
                return { range: {
                    startLineNumber: start.lineNumber, startColumn: start.column,
                    endLineNumber: end.lineNumber, endColumn: end.column,
                }, text: edit.text };
            }));
            fromVisual = false;
            if (!applied || model.getValue() !== next) throw Error('The edit could not be applied.');
            editor.pushUndoStop();
            const committed = prepared;
            prepared = undefined;
            refresh(message, committed);
            afterEdit?.();
            if (noteFocus !== undefined) {
                (stage.querySelector<HTMLElement>('[data-note-index="' + noteFocus + '"]') ?? selection).focus({ preventScroll: true });
            }
        } catch (error) {
            prepared?.document.free();
            fromVisual = false;
            say(String(error));
        }
    }

    function selectNote(note: PlottedNote, jump = false) {
        selected = note.index;
        if (song) placement = rootPlacement(song, note.origin.placement);
        for (const item of stage.querySelectorAll<HTMLElement>('[data-note-index]')) {
            item.setAttribute('aria-pressed', String(Number(item.dataset.noteIndex) === selected));
        }
        renderControls();
        if (!editAllowed()) return;
        try {
            const [start, end] = pitchSpan(source, offset, note);
            if (jump && narrow()) { narrowCode = true; showCode(); }
            const a = model.getPositionAt(start), b = model.getPositionAt(end);
            fromVisual = true;
            editor.setSelection({ startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column });
            editor.revealPositionInCenterIfOutsideViewport(a);
            if (jump) editor.focus();
        } finally { fromVisual = false; }
    }

    function renderControls() {
        const note = currentNote();
        const canEdit = editAllowed();
        noteTools.disabled = !canEdit || !note || note.origin.generated;
        reference.disabled = !note || !canEdit;
        selection.textContent = note ? note.pitch + ' · beat ' + beatText(note.time + 1) +
            (note.origin.generated ? ' · generated' : '') : 'Select a note';
        if (note) {
            pitchField.value = String(midiPitch(note.pitch));
            beatField.value = beatText(note.time + 1);
            gateField.value = beatText(note.gate);
            velocityField.value = beatText(note.velocity);
        }
        const clip = placement === undefined ? undefined : song?.placements[placement];
        unique.disabled = !canEdit || !clip || clip.generated;
        for (const id of ['song-clip-earlier', 'song-clip-later']) {
            required<HTMLButtonElement>(id).disabled = !canEdit || !clip || clip.generated;
        }
        capture.disabled = !canEdit || !notes.length;
        addPhrase.disabled = !canEdit;
        add.disabled = !canEdit || !song || !findTrack(song);
        sound.disabled = add.disabled;
        if (note?.instrument.waveform && [...sound.options].some(o => o.value === note.instrument.waveform)) {
            sound.value = note.instrument.waveform;
        }
        required('song-page-label').textContent = 'Beats ' + (page * beatsPerPage + 1) + '–' + ((page + 1) * beatsPerPage);
    }

    function noteButton(note: PlottedNote, graphical = false) {
        const el = button(note.pitch, () => selectNote(note));
        el.dataset.noteIndex = String(note.index);
        el.setAttribute('aria-label', note.pitch + ', beat ' + beatText(note.time + 1) + ', length ' +
            beatText(note.gate) + (note.origin.generated ? ', generated' : ''));
        el.setAttribute('aria-pressed', String(note.index === selected));
        if (!graphical) return el;
        const { start, end } = visibleRange();
        el.className = 'piano-roll-note';
        el.classList.toggle('generated', note.origin.generated);
        el.style.left = Math.max(0, note.time - start) * beatWidth + 'px';
        el.style.top = (topPitch - midiPitch(note.pitch)) * rowHeight + 'px';
        el.style.width = Math.max(24, (Math.min(end, note.time + note.gate) - Math.max(start, note.time)) * beatWidth) + 'px';
        el.onpointerdown = event => {
            if (event.button !== 0 || note.origin.generated || !editAllowed()) return;
            el.setPointerCapture(event.pointerId);
            drag = { event: note.index, revision, id: event.pointerId, x: event.clientX, y: event.clientY };
        };
        el.onpointercancel = () => { drag = undefined; };
        el.onpointerup = event => {
            const start = drag;
            drag = undefined;
            if (!start || start.id !== event.pointerId || start.event !== note.index || start.revision !== model.getVersionId()) return;
            const dx = event.clientX - start.x, dy = event.clientY - start.y;
            if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
            selected = note.index;
            const pitch = Math.max(0, Math.min(127, midiPitch(note.pitch) - Math.round(dy / rowHeight)));
            run(() => moveNote(source, offset, note, activeNotes(), Math.round(dx / beatWidth * 4) / 4, pitch),
                pitchName(pitch) + ' moved.');
        };
        return el;
    }

    function render() {
        const { start, end } = visibleRange();
        const displayed = activeNotes().filter(note => note.time < end && note.time + Math.max(note.gate, .01) > start);
        if (followPitch && displayed.length && !displayed.some(note => {
            const midi = midiPitch(note.pitch);
            return midi <= topPitch && midi > topPitch - pitchesPerPage;
        })) {
            const midi = midiPitch(displayed[0].pitch);
            if (Number.isFinite(midi)) topPitch = Math.max(pitchesPerPage - 1, Math.min(127, midi + 5));
        }
        const plotted = displayed.filter(note => {
            const midi = midiPitch(note.pitch);
            return midi <= topPitch && midi > topPitch - pitchesPerPage;
        });
        const visual = view.value;
        viewport.hidden = visual !== 'piano';
        tracker.hidden = visual !== 'tracker';
        arrangement.hidden = visual !== 'arrange';
        const ruler = required('song-ruler');
        ruler.replaceChildren();
        for (let beat = start; beat < end; beat++) {
            const label = document.createElement('span');
            label.textContent = String(beat + 1);
            ruler.append(label);
        }
        canvas.replaceChildren();
        for (let i = 0; i < pitchesPerPage; i++) {
            const label = document.createElement('span');
            label.className = 'piano-roll-label';
            label.style.top = i * rowHeight + 'px';
            label.textContent = pitchName(topPitch - i);
            label.setAttribute('aria-hidden', 'true');
            canvas.append(label);
        }
        for (const note of plotted.slice(0, 300)) canvas.append(noteButton(note, true));
        const pointer = document.createElement('span');
        pointer.className = 'editor-playhead';
        pointer.setAttribute('aria-hidden', 'true');
        canvas.append(pointer);
        setPlayhead(head);

        const table = tracker.querySelector('tbody')!;
        table.replaceChildren();
        for (const note of displayed.slice(0, 300)) {
            const row = table.insertRow();
            row.insertCell().textContent = beatText(note.time + 1);
            row.insertCell().append(noteButton(note));
            row.insertCell().textContent = beatText(note.gate);
            row.insertCell().textContent = beatText(note.velocity);
            row.insertCell().textContent = note.track || 'Song';
        }

        const clips = arrangement.querySelector('ol')!;
        clips.replaceChildren();
        if (song) {
            song.placements.forEach((clip, index) => {
                if (clip.parent !== undefined) return;
                const item = document.createElement('li');
                const control = button(clip.track + ' · beats ' + beatText(clip.beat + 1) + '–' + beatText(clip.end_beat + 1), () => {
                    placement = index;
                    trackList.value = clip.track;
                    page = Math.floor(clip.beat / beatsPerPage);
                    for (const item of clips.querySelectorAll<HTMLButtonElement>('button')) {
                        item.setAttribute('aria-pressed', String(item === control));
                    }
                    renderControls();
                });
                control.setAttribute('aria-pressed', String(index === placement));
                item.append(control);
                clips.append(item);
            });
        }
        renderControls();
    }

    function findTrack(score: Inspection) {
        const tracks = tracksOf(score);
        return tracks.find(track => track.name === (trackList.value === '*' ? currentNote()?.track : trackList.value)) ?? tracks[0];
    }

    function changePage(amount: number) {
        const end = Math.max(0, Math.floor((song?.score.total_beats ?? 0) / beatsPerPage));
        page = Math.max(0, Math.min(end, page + amount));
        render();
    }
    function changeOctave(amount: number) {
        followPitch = false;
        topPitch = Math.max(pitchesPerPage - 1, Math.min(127, topPitch + amount));
        render();
    }
    function setPlayhead(beat: number) {
        head = beat;
        const pointer = canvas.querySelector<HTMLElement>('.editor-playhead');
        const range = visibleRange();
        if (pointer) {
            pointer.hidden = beat < range.start || beat >= range.end;
            pointer.style.left = (beat - range.start) * beatWidth + 'px';
        }
    }

    reference.onclick = () => { const note = currentNote(); if (note) selectNote(note, true); };
    required<HTMLButtonElement>('song-prev').onclick = () => changePage(-1);
    required<HTMLButtonElement>('song-next').onclick = () => changePage(1);
    required<HTMLButtonElement>('song-lower').onclick = () => changeOctave(-12);
    required<HTMLButtonElement>('song-higher').onclick = () => changeOctave(12);
    trackList.onchange = () => { selected = noPosition; followPitch = true; render(); };
    view.onchange = () => render();
    required<HTMLButtonElement>('song-note-apply').onclick = () => {
        const note = currentNote();
        if (!note || ![pitchField, beatField, gateField, velocityField].every(field => field.reportValidity())) return;
        const pitch = pitchField.valueAsNumber;
        const delta = beatField.valueAsNumber - 1 - note.time;
        const gate = gateField.valueAsNumber, velocity = velocityField.valueAsNumber;
        run(() => {
            if (Math.abs(delta) > 0.000001) {
                if (Math.abs(gate - note.gate) > 0.000001 || Math.abs(velocity - note.velocity) > 0.000001) {
                    throw Error('Apply the beat move first, then change length or velocity.');
                }
                return moveNote(source, offset, note, activeNotes(), delta, pitch);
            }
            return [noteEdit(source, offset, note, {
                pitch: pitch !== midiPitch(note.pitch) ? pitch : undefined,
                gate: Math.abs(gate - note.gate) > 0.000001 ? gate : undefined,
                velocity: Math.abs(velocity - note.velocity) > 0.000001 ? velocity : undefined,
            })];
        }, 'Note updated.');
    };
    required<HTMLButtonElement>('song-note-delete').onclick = () => {
        const note = currentNote();
        if (note) run(() => [removeNote(source, offset, note)], 'Note deleted.');
    };
    add.onclick = () => run(score => [addNote(offset, findTrack(score)!, currentNote() ? midiPitch(currentNote()!.pitch) : 60)], 'Note added to the phrase.');
    sound.onchange = () => run(score => [setInstrument(source, offset, findTrack(score)!, sound.value)], 'Instrument updated.');
    function selectPhrase(name: string, beat?: number) {
        if (!name) return;
        trackList.value = name;
        selected = noPosition;
        followPitch = true;
        if (beat !== undefined) page = Math.floor(beat / beatsPerPage);
        render();
    }

    addPhrase.onclick = () => {
        let name = '';
        run(score => {
            const names = new Set(tracksOf(score).map(t => t.name));
            let i = 1;
            while (names.has('phrase_' + i)) i++;
            name = 'phrase_' + i;
            return [insertPhrase(source, score, name)];
        }, 'Phrase added.', () => selectPhrase(name, song?.placements.find(clip => clip.track === name)?.beat));
    };
    function nudgePlacement(direction: -1 | 1) {
        if (placement === undefined) return;
        run(score => movePlacement(source, score, offset, score.placements[placement!], direction), 'Phrase moved.');
    }
    required<HTMLButtonElement>('song-clip-earlier').onclick = () => nudgePlacement(-1);
    required<HTMLButtonElement>('song-clip-later').onclick = () => nudgePlacement(1);
    unique.onclick = () => {
        const index = placement;
        if (index === undefined) return;
        run(score => makeUnique(source, score, offset, score.placements[index]), 'This placement has its own phrase.', () => {
            const clip = song?.placements[index];
            if (clip) selectPhrase(clip.track, clip.beat);
        });
    };
    capture.onclick = () => {
        let name = '';
        run(score => {
            const begin = required<HTMLInputElement>('song-capture-start'), end = required<HTMLInputElement>('song-capture-end');
            if (!begin.reportValidity() || !end.reportValidity()) return [];
            const copy = capturePhrase(source, score, activeNotes(), begin.valueAsNumber - 1, end.valueAsNumber - 1);
            name = copy.name;
            return [copy.edit];
        }, 'Editable copy added after the original song.', () => selectPhrase(name, song?.placements.find(clip => clip.track === name)?.beat));
    };
    required<HTMLButtonElement>('song-undo').onclick = () => editor.trigger('songwalker-visual', 'undo', null);
    required<HTMLButtonElement>('song-redo').onclick = () => editor.trigger('songwalker-visual', 'redo', null);
    editor.onDidChangeModelContent(() => {
        clearTimeout(timer);
        if (!fromVisual) {
            renderControls();
            timer = setTimeout(() => refresh(), 130);
        }
    });
    editor.onDidChangeCursorPosition(event => {
        if (fromVisual || !editAllowed() || !editor.hasTextFocus()) return;
        const position = model.getOffsetAt(event.position);
        const next = activeNotes().find(note => offset(note.source_start) <= position && position < offset(note.source_end));
        if (next && next.index !== selected) {
            selected = next.index;
            page = Math.floor(next.time / beatsPerPage);
            const pitch = midiPitch(next.pitch);
            if (pitch > topPitch || pitch <= topPitch - pitchesPerPage) topPitch = Math.min(127, pitch + 5);
            render();
        }
    });
    function playbackSnapshot() {
        if (!editAllowed()) refresh();
        if (!editAllowed() || !snapshot) throw Error('Resolve the source error before playing.');
        return snapshot;
    }

    function isCurrent(entry: Snapshot) { return editAllowed() && entry === snapshot; }
    showCode();
    refresh();
    editor.onDidDispose(() => {
        clearTimeout(timer);
        snapshot?.document.free();
    });
    return { setPlayhead, playbackSnapshot, isCurrent };
}
