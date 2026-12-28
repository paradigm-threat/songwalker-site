import { beatText, midiPitch, pitchName, type PlottedNote } from './song-edit';
import { trackerPitch, trackerTranspose, type TrackerProfile } from './tracker-keys';
import type { TimedNote } from './song-recording-edit';
import { impliedTrackerGates } from './tracker-edit';
import { trackerCallAt, trackerCellContext, trackerVoiceMatches, type TrackerColumn } from './tracker-columns';

type Cell = { row: number; column: number };
type Lane = TrackerColumn;
type Host = {
    page: (change: number) => void;
    select: (note: PlottedNote, goToSource: boolean) => void;
    focusCall: (placement: number | undefined) => void;
    toggleKit: (group: string) => void;
    insert: (lane: Lane, notes: TimedNote[]) => boolean;
    edit: (notes: PlottedNote[], change: 'delete' | number | { velocity: number }) => void;
    history: (redo: boolean) => void;
    notice: (message: string) => void;
};

const preference = 'songwalker.tracker-profile';

export function mountTrackerGrid(host: Host) {
    const table = document.querySelector<HTMLTableElement>('#tracker-grid')!;
    const scroll = document.querySelector<HTMLElement>('#tracker-scroll')!;
    const profile = document.querySelector<HTMLSelectElement>('#tracker-profile')!;
    const entry = document.querySelector<HTMLButtonElement>('#tracker-edit')!;
    const octave = document.querySelector<HTMLInputElement>('#tracker-octave')!;
    const step = document.querySelector<HTMLInputElement>('#tracker-step')!;
    const resolution = document.querySelector<HTMLSelectElement>('#tracker-resolution')!;
    const reference = document.getElementById('tracker-shortcuts')!;
    const details = document.querySelector<HTMLDetailsElement>('#tracker-cell-details')!;
    const picker = document.querySelector<HTMLSelectElement>('#tracker-cell-note')!;
    const detailText = document.getElementById('tracker-cell-context')!;
    let draft: { cell: Cell; beat: number; notes: Map<number, TimedNote>; held: Set<string> } | undefined;
    let current: Cell = { row: 0, column: 0 };
    let anchor: Cell | undefined;
    let recording = false;
    let playing: HTMLTableRowElement | undefined;
    let codeCell: HTMLTableCellElement | undefined;
    let soundingCells: Array<{ cell: HTMLTableCellElement; notes: PlottedNote[] }> = [];
    let notesByCell: Map<string, PlottedNote[]>;
    let lanes: Lane[] = [];
    let times: number[] = [];
    let pasted: { notes: TimedNote[]; laneCount: number } | undefined;
    let rendered = { start: 0, end: 8, notes: [] as PlottedNote[], lanes, focused: '', position: 0, lookup: (_note: PlottedNote) => '' };
    let highlightedPosition = -1;
    let returnKitFocus: string | undefined;

    try { if (localStorage.getItem(preference) === 'impulse') profile.value = 'impulse'; } catch { /* Session only. */ }
    const currentProfile = () => profile.value as TrackerProfile;
    const entered = () => entry.getAttribute('aria-pressed') === 'true';
    const keyPitch = (code: string) => trackerPitch(currentProfile(), code, Math.max(0, Math.min(8, octave.valueAsNumber || 0)));
    const laneAt = (column: number) => lanes[column];
    const notesAt = ({ row, column }: Cell) => notesByCell?.get(`${row}:${column}`) ?? [];
    const cellAt = ({ row, column }: Cell) => table.tBodies[0]?.rows[row]?.cells[column + 1];
    const activeNotes = () => {
        let first = current, last = current;
        if (anchor) {
            first = { row: Math.min(anchor.row, current.row), column: Math.min(anchor.column, current.column) };
            last = { row: Math.max(anchor.row, current.row), column: Math.max(anchor.column, current.column) };
        }
        const notes = new Set<PlottedNote>();
        for (let row = first.row; row <= last.row; row++) {
            for (let column = first.column; column <= last.column; column += 1) {
                notesAt({ row, column }).forEach(note => notes.add(note));
            }
        }
        return [...notes];
    };
    function showReference() {
        const heading = document.createElement('h3');
        heading.textContent = currentProfile() === 'openmpt' ? 'ModPlug / OpenMPT shortcuts' : 'Impulse Tracker shortcuts';
        const list = document.createElement('ul');
        const commands = [
            ['Arrows, Home, End, Page Up / Down', 'Move the edit cursor'],
            ['Shift + arrows', 'Extend the selection'],
            ['Tab / Shift + Tab', 'Change Tracker column in step entry. Escape restores normal Tab navigation.'],
            ['Note keys', currentProfile() === 'openmpt' ? 'Q, A and Z rows enter successive octaves in step entry.' : 'Z and Q rows with black keys enter two octaves in step entry.'],
            [currentProfile() === 'openmpt' ? 'Ctrl / Cmd + Q or A' : 'Alt + Q or A', 'Transpose up or down. Add Shift for an octave.'],
            [currentProfile() === 'openmpt' ? 'Enter, Space' : 'Enter, Space', 'Quick copy and paste in ModPlug. In Impulse Tracker mode, Enter goes to source and Space repeats the last copied notes.'],
            ['Ctrl / Cmd + C or V', 'Copy or paste notes in the Tracker. Source text keeps its own clipboard.'],
            ['Delete, Ctrl / Cmd + Z', 'Clear selected notes or undo. Add Shift to redo.'],
            ['F2', 'Go to the selected note in Code.'],
            ['Shift + Enter', "Open the current cell's note details."],
        ];
        for (const [key, description] of commands) {
            const li = document.createElement('li');
            const kbd = document.createElement('kbd');
            kbd.textContent = key;
            li.append(kbd, ' — ' + description);
            list.append(li);
        }
        reference.replaceChildren(heading, list);
    }
    profile.onchange = () => {
        try { localStorage.setItem(preference, profile.value); } catch { /* Session only. */ }
        showReference();
    };
    showReference();
    function setEntry(value: boolean) {
        entry.setAttribute('aria-pressed', String(value));
        if (!value) draft = undefined;
    }
    entry.onclick = () => {
        setEntry(!entered());
        if (entered()) focusCell();
    };
    resolution.onchange = () => draw(rendered);
    table.addEventListener('focusout', event => {
        if (event.relatedTarget instanceof Node && !table.contains(event.relatedTarget)) setEntry(false);
    });

    function paintSelection() {
        const fromRow = Math.min(anchor?.row ?? current.row, current.row);
        const toRow = Math.max(anchor?.row ?? current.row, current.row);
        const fromColumn = Math.min(anchor?.column ?? current.column, current.column);
        const toColumn = Math.max(anchor?.column ?? current.column, current.column);
        for (const cell of table.querySelectorAll<HTMLTableCellElement>('[data-row]')) {
            const row = Number(cell.dataset.row), column = Number(cell.dataset.column);
            const focus = row === current.row && column === current.column ? 0 : -1;
            const selected = String(row >= fromRow && row <= toRow && column >= fromColumn && column <= toColumn);
            if (cell.tabIndex !== focus) cell.tabIndex = focus;
            if (cell.getAttribute('aria-selected') !== selected) cell.setAttribute('aria-selected', selected);
        }
    }

    function updateDetails() {
        const notes = notesAt(current);
        const lane = laneAt(current.column);
        const options = notes.map((note, i) => new Option(
            `${note.pitch} · ${beatText(note.gate)} beats · velocity ${beatText(note.velocity)} · ${note.track || 'Song'}`, String(i)));
        picker.replaceChildren(...options);
        picker.disabled = !notes.length;
        detailText.textContent = lane && times[current.row] !== undefined
            ? `${trackerCellContext(lane, times[current.row])} · beat ${beatText(times[current.row] + 1)}${notes.length ? '' : ' · empty'}` : '';
    }
    picker.onchange = () => {
        const note = notesAt(current)[picker.selectedIndex];
        if (note) host.select(note, false);
    };
    details.ontoggle = () => {
        if (!details.open) return;
        updateDetails();
        const note = notesAt(current)[0];
        if (note) host.select(note, false);
    };

    function revealCell(cell: HTMLTableCellElement) {
        const bounds = scroll.getBoundingClientRect(), target = cell.getBoundingClientRect();
        const header = table.tHead?.getBoundingClientRect();
        const rowHeader = cell.parentElement?.querySelector('th')?.getBoundingClientRect();
        const top = Math.max(bounds.top, header?.bottom ?? bounds.top);
        const left = cell.cellIndex > 0 ? Math.max(bounds.left, rowHeader?.right ?? bounds.left) : bounds.left;
        if (target.top < top) scroll.scrollTop += target.top - top;
        else if (target.bottom > bounds.top + scroll.clientHeight) scroll.scrollTop += target.bottom - bounds.top - scroll.clientHeight;
        if (cell.cellIndex === 0) return;
        const right = bounds.left + scroll.clientWidth;
        if (target.left < left || target.width > right - left) scroll.scrollLeft += target.left - left;
        else if (target.right > right) scroll.scrollLeft += target.right - right;
    }

    function focusCell() {
        const cell = cellAt(current);
        cell?.focus({ preventScroll: true });
        if (cell) revealCell(cell);
    }

    function move(row: number, column: number, extend = false) {
        draft = undefined;
        if (extend) anchor ??= current;
        else anchor = undefined;
        current = { row: Math.max(0, Math.min(times.length - 1, row)),
            column: Math.max(0, Math.min(lanes.length - 1, column)) };
        paintSelection();
        if (details.open) updateDetails();
        focusCell();
        const lane = laneAt(current.column);
        if (lane) host.focusCall(trackerCallAt(lane, times[current.row], true)?.index);
    }
    function playhead(beat: number) {
        highlightedPosition = beat;
        let active = -1;
        if (beat >= rendered.start && beat < rendered.end) {
            for (let index = 0; index < times.length && times[index] <= beat + 0.000001; index++) active = index;
        }
        for (const { cell, notes } of soundingCells) {
            cell.toggleAttribute('data-sounding', notes.some(note => beat >= note.time && beat < note.time + note.gate));
        }
        const row = table.tBodies[0]?.rows[active];
        if (row === playing) return;
        if (playing) delete playing.dataset.playing;
        playing = row;
        if (row) row.dataset.playing = '';
    }

    function draw(next: typeof rendered, reset = false) {
        draft = undefined;
        const restoreFocus = table.contains(document.activeElement);
        const previousTime = reset ? next.position : times[current.row];
        const previousColumn = laneAt(current.column);
        const previousInstrument = previousColumn?.instrument.key;
        const previousLane = reset ? next.focused : previousColumn?.key;
        const previousCall = !reset && previousColumn && previousTime !== undefined
            ? trackerCallAt(previousColumn, previousTime, true)?.key : undefined;
        rendered = next;
        lanes = next.lanes;
        const subdivision = Number(resolution.value) || 4;
        const beats = new Set<number>();
        for (let index = 0; index < (next.end - next.start) * subdivision; index++) {
            beats.add(Number(beatText(next.start + index / subdivision)));
        }
        if (next.position >= next.start && next.position < next.end) beats.add(Number(beatText(next.position)));
        const visible = next.notes.filter(note => note.time >= next.start && note.time < next.end);
        for (const note of visible) beats.add(Number(beatText(note.time)));
        times = [...beats].sort((a, b) => a - b);
        const timeIndex = new Map(times.map((beat, index) => [beat, index]));
        const laneIndex = new Map(lanes.map((lane, index) => [lane.key, index]));
        const implied = impliedTrackerGates(next.notes, next.lookup);
        notesByCell = new Map();
        for (const note of visible) {
            const row = timeIndex.get(Number(beatText(note.time)));
            const lane = laneIndex.get(next.lookup(note));
            if (row === undefined || lane === undefined) continue;
            const key = `${row}:${lane}`;
            const events = notesByCell.get(key) ?? [];
            events.push(note);
            notesByCell.set(key, events);
        }
        const nextRow = times.findIndex(time => time >= (previousTime ?? next.start) - .000001);
        const nextCallColumn = previousCall ? lanes.findIndex(lane => lane.instrument.key === previousInstrument &&
            lane.voice === previousColumn?.voice && lane.calls.some(call => call.key === previousCall)) : -1;
        const sameGroup = previousColumn?.kitGroup ? lanes.findIndex(lane => lane.kitGroup === previousColumn.kitGroup) : -1;
        const nextColumn = nextCallColumn >= 0 ? nextCallColumn :
            laneIndex.get(previousLane ?? '') ?? (sameGroup >= 0 ? sameGroup : lanes.findIndex(lane => lane.instrument.key === previousInstrument));
        current = { row: nextRow < 0 ? 0 : nextRow, column: Math.max(0, nextColumn) };
        anchor = undefined;
        table.replaceChildren();
        playing = undefined;
        codeCell = undefined;
        soundingCells = [];
        const title = table.createCaption();
        title.textContent = `Song timeline · beats ${beatText(next.start + 1)}–${beatText(next.end)}`;
        const header = table.createTHead();
        const trackRow = header.insertRow();
        const corner = document.createElement('th');
        corner.scope = 'col';
        corner.textContent = 'Row / Beat';
        trackRow.append(corner);
        for (const lane of lanes) {
            const th = document.createElement('th');
            th.scope = 'col';
            if (lane.kitGroup && lane.kitToggle) {
                const button = document.createElement('button');
                const group = lane.kitGroup;
                const isExpanded = lane.kitToggle === 'collapse';
                button.type = 'button';
                button.textContent = lane.label;
                button.dataset.kitGroup = group;
                button.setAttribute('aria-label', lane.label + (isExpanded ? ', collapse kit' : ', expand kit'));
                button.setAttribute('aria-expanded', String(isExpanded));
                button.onclick = () => {
                    returnKitFocus = group;
                    host.toggleKit(group);
                };
                th.append(button);
            } else th.textContent = lane.label;
            th.dataset.instrument = lane.instrument.key;
            th.dataset.track = lane.track ?? '';
            trackRow.append(th);
        }
        const body = table.createTBody();
        times.forEach((beat, rowNumber) => {
            const row = body.insertRow();
            if (Number.isInteger(beat)) row.className = 'tracker-beat';
            const label = document.createElement('th');
            label.scope = 'row';
            const slot = (beat - next.start) * subdivision;
            const snapped = Math.abs(slot - Math.round(slot)) < .00001;
            label.textContent = `${snapped ? Math.round(slot).toString(16).toUpperCase().padStart(2, '0') : '··'} / ${beatText(beat + 1)}`;
            row.append(label);
            lanes.forEach((lane, channel) => {
                const notes = notesByCell.get(`${rowNumber}:${channel}`) ?? [];
                const cell = row.insertCell();
                if (notes.length) soundingCells.push({ cell, notes });
                cell.dataset.row = String(rowNumber);
                cell.dataset.column = String(channel);
                cell.dataset.instrument = lane.instrument.key;
                cell.dataset.track = lane.track ?? '';
                if (!snapped) cell.dataset.offgrid = '';
                if (next.focused === lane.key) cell.dataset.trackFocus = '';
                const pitches = notes.slice(0, 3).map(note => {
                    const name = note.origin.alias ?? (note.pitch.includes('#') ? note.pitch : note.pitch.replace(/(?=\d+$)/, '-'));
                    return implied.has(note.index) ? name : name + '(' + beatText(note.gate) + ')';
                }).join(' + ');
                const more = notes.length > 3 ? ' +' + (notes.length - 3) : '';
                cell.textContent = pitches ? pitches + more : '···';
                cell.setAttribute('aria-label', `Beat ${beatText(beat + 1)}, ${trackerCellContext(lane, beat)}, ` +
                    (notes.map(note => `${note.pitch}, length ${beatText(note.gate)} beats`).join('; ') || 'empty'));
            });
        });
        paintSelection();
        playhead(highlightedPosition);
        if (details.open) updateDetails();
        if (returnKitFocus) {
            const button = [...table.querySelectorAll<HTMLButtonElement>('button[data-kit-group]')]
                .find(element => element.dataset.kitGroup === returnKitFocus);
            returnKitFocus = undefined;
            button?.focus();
        } else if (restoreFocus) focusCell();
        else if (reset) {
            const cell = cellAt(current);
            if (cell) revealCell(cell);
        }
    }

    function codeCursor(beat?: number, lane?: string) {
        if (codeCell) delete codeCell.dataset.codeCursor;
        codeCell = undefined;
        if (beat === undefined || beat < rendered.start || beat >= rendered.end) return;
        const time = Number(beatText(beat));
        let index = times.indexOf(time);
        if (index < 0) {
            draw({ ...rendered, position: beat });
            index = times.indexOf(time);
        }
        const channel = lanes.findIndex(item => item.key === lane);
        const row = table.tBodies[0]?.rows[index];
        const cell = row?.cells[channel < 0 ? 0 : channel + 1];
        if (!cell) return;
        codeCell = cell;
        cell.dataset.codeCursor = '';
        revealCell(cell);
    }

    table.onclick = event => {
        const cell = (event.target as HTMLElement).closest<HTMLTableCellElement>('[data-row][data-column]');
        if (!cell) return;
        move(Number(cell.dataset.row), Number(cell.dataset.column), event.shiftKey);
        const note = notesAt(current)[0];
        if (note) host.select(note, false);
    };

    function copy() {
        const notes = activeNotes();
        const first = Math.min(...notes.map(note => note.time));
        pasted = { laneCount: new Set(notes.map(note => rendered.lookup(note))).size, notes: notes.map(note => ({
            beat: note.time - first, pitch: midiPitch(note.pitch), velocity: note.velocity, length: note.gate, alias: note.origin.alias,
        })) };
        host.notice(notes.length ? `Copied ${notes.length} notes.` : 'No notes selected.');
    }
    function paste() {
        const lane = laneAt(current.column);
        if (!pasted?.notes.length || !lane) return;
        if (pasted.laneCount > 1) { host.notice('Copy notes from one Tracker column at a time.'); return; }
        host.insert(lane, pasted.notes.map(note => ({ ...note, pitch: lane.voice ?? note.pitch,
            beat: times[current.row] + note.beat })));
    }

    table.onkeydown = event => {
        if (event.defaultPrevented || recording || !(event.target as HTMLElement).matches('[data-row][data-column]')) return;
        const note = notesAt(current)[0];
        const mod = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        const amount = trackerTranspose(currentProfile(), event);
        if (event.key === 'Enter' && event.shiftKey) {
            details.open = true;
            details.querySelector('summary')?.focus();
        } else if (amount !== undefined) host.edit(activeNotes(), amount);
        else if (mod && key === 'c' || event.key === 'Enter' && currentProfile() === 'openmpt' && !event.shiftKey) copy();
        else if (mod && key === 'v' || event.key === ' ') paste();
        else if (mod && key === 'z') host.history(event.shiftKey);
        else if (mod && key === 'y') host.history(true);
        else if (event.key === 'Delete') host.edit(activeNotes(), 'delete');
        else if (event.key === 'F2' || event.key === 'Enter') { if (note) host.select(note, true); }
        else if (event.key === 'Escape' && entered()) { setEntry(false); entry.focus(); }
        else if (event.key === 'Tab' && entered()) {
            move(current.row, current.column + (event.shiftKey ? -1 : 1));
        } else if (event.key === 'ArrowDown') move(current.row + 1, current.column, event.shiftKey);
        else if (event.key === 'ArrowUp') move(current.row - 1, current.column, event.shiftKey);
        else if (event.key === 'ArrowRight') move(current.row, current.column + 1, event.shiftKey);
        else if (event.key === 'ArrowLeft') move(current.row, current.column - 1, event.shiftKey);
        else if (event.key === 'Home') move(mod ? 0 : current.row, mod ? current.column : 0, event.shiftKey);
        else if (event.key === 'End') move(mod ? times.length - 1 : current.row, mod ? current.column : lanes.length - 1, event.shiftKey);
        else if (event.key === 'PageUp' || event.key === 'PageDown') {
            const advance = event.key === 'PageUp' ? -16 : 16;
            if (mod) host.page(Math.sign(advance));
            else move(current.row + advance, current.column, event.shiftKey);
        } else if (entered() && !mod && !event.altKey && !event.repeat) {
            const pitch = keyPitch(event.code);
            if (pitch === undefined) return;
            chordInput('key:' + event.code, pitch, 100, true);
        } else return;
        event.preventDefault();
        event.stopPropagation();
    };

    function chordInput(key: string, pitch: number, velocity: number, on: boolean): boolean {
        if (!entered() || recording || !table.contains(document.activeElement)) return false;
        if (on) {
            const beat = times[current.row];
            const lane = laneAt(current.column);
            if (beat === undefined || !lane) return false;
            if (key.startsWith('key:')) pitch = lane.voice ?? pitch;
            if (!trackerVoiceMatches(lane, pitch)) return true;
            draft ??= { cell: { ...current }, beat, notes: new Map(), held: new Set() };
            draft.held.add(key);
            draft.notes.set(pitch, { beat, pitch, velocity, length: 1 / Number(resolution.value) });
        } else if (draft?.held.delete(key) && !draft.held.size) {
            const chord = draft;
            draft = undefined;
            const lane = laneAt(chord.cell.column);
            if (lane && host.insert(lane, [...chord.notes.values()])) {
                move(current.row + (step.valueAsNumber || 0), current.column);
            }
        }
        return true;
    }

    table.onkeyup = event => {
        const pitch = keyPitch(event.code);
        if (pitch !== undefined && chordInput('key:' + event.code, pitch, 0, false)) event.preventDefault();
    };
    table.addEventListener('focusout', event => {
        if (!table.contains(event.relatedTarget as Node | null)) draft = undefined;
    });

    function preview(columnAt: (note: TimedNote) => string | undefined, take: TimedNote[]) {
        table.querySelectorAll('.tracker-recorded-note').forEach(note => note.remove());
        for (const note of take) {
            const column = columnAt(note);
            const lane = lanes.findIndex(item => item.key === column);
            if (lane < 0) continue;
            if (note.beat < rendered.start || note.beat >= rendered.end) continue;
            const next = times.findIndex(time => time > note.beat + .000001);
            const row = next < 0 ? times.length - 1 : Math.max(0, next - 1);
            const marker = document.createElement('span');
            marker.className = 'tracker-recorded-note';
            marker.textContent = note.alias ?? pitchName(note.pitch);
            marker.setAttribute('aria-hidden', 'true');
            cellAt({ row, column: lane })?.append(marker);
        }
    }

    return { draw, playhead, codeCursor, preview, keyPitch, chordInput, setRecording: (value: boolean) => { recording = value; draft = undefined; },
        activeLane: () => laneAt(current.column) };
}
