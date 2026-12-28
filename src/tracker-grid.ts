import { beatText, midiPitch, pitchName, type PlottedNote } from './song-edit';
import { trackerPitch, trackerTranspose, type TrackerProfile } from './tracker-keys';
import type { TimedNote } from './song-recording-edit';

type Cell = { row: number; column: number };
type Lane = { label: string; track: string; path?: string };
type Host = {
    page: (change: number) => void;
    select: (note: PlottedNote, goToSource: boolean) => void;
    insert: (lane: Lane, notes: TimedNote[]) => boolean;
    edit: (notes: PlottedNote[], change: 'delete' | number | { velocity: number }) => void;
    history: (redo: boolean) => void;
    notice: (message: string) => void;
};

const fields = ['Note', 'Inst', 'Vel', 'Gate'];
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

    try { if (localStorage.getItem(preference) === 'impulse') profile.value = 'impulse'; } catch { /* Session only. */ }
    const currentProfile = () => profile.value as TrackerProfile;
    const entered = () => entry.getAttribute('aria-pressed') === 'true';
    const keyPitch = (code: string) => trackerPitch(currentProfile(), code, Math.max(0, Math.min(8, octave.valueAsNumber || 0)));
    const laneAt = (column: number) => lanes[Math.floor(column / fields.length)];
    const notesAt = ({ row, column }: Cell) => notesByCell?.get(`${row}:${Math.floor(column / fields.length)}`) ?? [];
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
            ['Tab / Shift + Tab', 'Change track in step entry. Escape restores normal Tab navigation.'],
            ['Note keys', currentProfile() === 'openmpt' ? 'Q, A and Z rows enter successive octaves in step entry.' : 'Z and Q rows with black keys enter two octaves in step entry.'],
            [currentProfile() === 'openmpt' ? 'Ctrl / Cmd + Q or A' : 'Alt + Q or A', 'Transpose up or down. Add Shift for an octave.'],
            [currentProfile() === 'openmpt' ? 'Enter, Space' : 'Enter, Space', 'Quick copy and paste in ModPlug. In Impulse Tracker mode, Enter goes to source and Space repeats the last copied notes.'],
            ['Ctrl / Cmd + C or V', 'Copy or paste notes in the Tracker. Source text keeps its own clipboard.'],
            ['Delete, Ctrl / Cmd + Z', 'Clear selected notes or undo. Add Shift to redo.'],
            ['F2', 'Go to the selected note in Code.'],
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
    function setEntry(value: boolean) { entry.setAttribute('aria-pressed', String(value)); }
    entry.onclick = () => {
        setEntry(!entered());
        if (entered()) cellAt(current)?.focus();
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

    function move(row: number, column: number, extend = false) {
        if (extend) anchor ??= current;
        else anchor = undefined;
        current = { row: Math.max(0, Math.min(times.length - 1, row)),
            column: Math.max(0, Math.min(lanes.length * fields.length - 1, column)) };
        paintSelection();
        cellAt(current)?.focus();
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
        const restoreFocus = table.contains(document.activeElement);
        const previousTime = reset ? next.position : times[current.row];
        const previousLane = reset ? next.focused : laneAt(current.column)?.label;
        const subcolumn = reset ? 0 : current.column % fields.length;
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
        const laneIndex = new Map(lanes.map((lane, index) => [lane.label, index]));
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
        current = { row: nextRow < 0 ? 0 : nextRow, column: (laneIndex.get(previousLane ?? '') ?? 0) * fields.length + subcolumn };
        anchor = undefined;
        table.replaceChildren();
        playing = undefined;
        codeCell = undefined;
        soundingCells = [];
        const title = table.createCaption();
        title.textContent = `Song timeline · beats ${beatText(next.start + 1)}–${beatText(next.end)}`;
        const header = table.createTHead();
        const trackRow = header.insertRow();
        const fieldRow = header.insertRow();
        const corner = document.createElement('th');
        corner.rowSpan = 2;
        corner.textContent = 'Row / Beat';
        trackRow.append(corner);
        for (const lane of lanes) {
            const th = document.createElement('th');
            th.scope = 'colgroup';
            th.colSpan = fields.length;
            th.textContent = lane.label;
            trackRow.append(th);
            for (const field of fields) {
                const subhead = document.createElement('th');
                subhead.scope = 'col';
                subhead.textContent = field;
                fieldRow.append(subhead);
            }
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
                const values = [
                    notes.map(note => note.pitch.includes('#') ? note.pitch : note.pitch.replace(/(?=\d+$)/, '-')).join(' + '),
                    notes.map(note => note.instrument.preset_ref ?? note.instrument.waveform).filter((value, index, all) => all.indexOf(value) === index).join(' + '),
                    notes.map(note => beatText(note.velocity)).join(' + '),
                    notes.map(note => beatText(note.gate)).join(' + '),
                ];
                fields.forEach((field, index) => {
                    const column = channel * fields.length + index;
                    const cell = row.insertCell();
                    if (index === 0 && notes.length) soundingCells.push({ cell, notes });
                    cell.dataset.row = String(rowNumber);
                    cell.dataset.column = String(column);
                    if (!snapped) cell.dataset.offgrid = '';
                    if (next.focused === lane.label) cell.dataset.trackFocus = '';
                    cell.textContent = values[index] || '···';
                    cell.setAttribute('aria-label', `Beat ${beatText(beat + 1)}, ${lane.label}, ${field}, ${values[index] || 'empty'}`);
                });
            });
        });
        paintSelection();
        playhead(highlightedPosition);
        if (restoreFocus) cellAt(current)?.focus({ preventScroll: true });
        if (reset) scroll.scrollTop = cellAt(current)?.parentElement?.offsetTop ?? 0;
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
        const channel = lanes.findIndex(item => item.label === lane);
        const row = table.tBodies[0]?.rows[index];
        const cell = row?.cells[channel < 0 ? 0 : channel * fields.length + 1];
        if (!cell) return;
        codeCell = cell;
        cell.dataset.codeCursor = '';
        const bounds = scroll.getBoundingClientRect();
        const target = cell.getBoundingClientRect();
        const header = table.tHead?.getBoundingClientRect();
        const top = Math.max(bounds.top, header?.bottom ?? bounds.top);
        if (target.top < top) scroll.scrollTop += target.top - top;
        else if (target.bottom > bounds.bottom) scroll.scrollTop += target.bottom - bounds.bottom;
        if (target.right > bounds.right) scroll.scrollLeft += target.right - bounds.right;
        else if (target.left < bounds.left) scroll.scrollLeft += target.left - bounds.left;
    }

    table.onclick = event => {
        const cell = (event.target as HTMLElement).closest<HTMLTableCellElement>('[data-row][data-column]');
        if (!cell) return;
        move(Number(cell.dataset.row), Number(cell.dataset.column), event.shiftKey);
        const note = notesAt(current)[0];
        if (note) host.select(note, note.origin.generated);
    };

    function copy() {
        const notes = activeNotes();
        const first = Math.min(...notes.map(note => note.time));
        pasted = { laneCount: new Set(notes.map(note => rendered.lookup(note))).size, notes: notes.map(note => ({
            beat: note.time - first, pitch: midiPitch(note.pitch), velocity: note.velocity, length: note.gate,
        })) };
        host.notice(notes.length ? `Copied ${notes.length} notes.` : 'No notes selected.');
    }
    function paste() {
        const lane = laneAt(current.column);
        if (!pasted?.notes.length || !lane) return;
        if (pasted.laneCount > 1) { host.notice('Copy notes from one track at a time.'); return; }
        host.insert(lane, pasted.notes.map(note => ({ ...note, beat: times[current.row] + note.beat })));
    }

    table.onkeydown = event => {
        if (event.defaultPrevented || recording) return;
        const note = notesAt(current)[0];
        const mod = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        const amount = trackerTranspose(currentProfile(), event);
        if (amount !== undefined) host.edit(activeNotes(), amount);
        else if (mod && key === 'c' || event.key === 'Enter' && currentProfile() === 'openmpt' && !event.shiftKey) copy();
        else if (mod && key === 'v' || event.key === ' ') paste();
        else if (mod && key === 'z') host.history(event.shiftKey);
        else if (mod && key === 'y') host.history(true);
        else if (event.key === 'Delete') host.edit(activeNotes(), 'delete');
        else if (event.key === 'F2' || event.key === 'Enter') { if (note) host.select(note, true); }
        else if (event.key === 'Escape' && entered()) { setEntry(false); entry.focus(); }
        else if (event.key === 'Tab' && entered()) {
            move(current.row, current.column + (event.shiftKey ? -fields.length : fields.length));
        } else if (event.key === 'ArrowDown') move(current.row + 1, current.column, event.shiftKey);
        else if (event.key === 'ArrowUp') move(current.row - 1, current.column, event.shiftKey);
        else if (event.key === 'ArrowRight') move(current.row, current.column + 1, event.shiftKey);
        else if (event.key === 'ArrowLeft') move(current.row, current.column - 1, event.shiftKey);
        else if (event.key === 'Home') move(mod ? 0 : current.row, mod ? current.column : 0, event.shiftKey);
        else if (event.key === 'End') move(mod ? times.length - 1 : current.row, mod ? current.column : lanes.length * fields.length - 1, event.shiftKey);
        else if (event.key === 'PageUp' || event.key === 'PageDown') {
            const advance = event.key === 'PageUp' ? -16 : 16;
            if (mod) host.page(Math.sign(advance));
            else move(current.row + advance, current.column, event.shiftKey);
        } else if (entered() && !mod && !event.altKey && !event.repeat) {
            const field = current.column % fields.length;
            const pitch = keyPitch(event.code);
            if (field === 2 && note && /^\d$/.test(event.key)) {
                host.edit([note], { velocity: Math.min(127, (Math.trunc(note.velocity) % 10) * 10 + Number(event.key)) });
            } else if (field === 0 && pitch !== undefined) {
                const lane = laneAt(current.column);
                const inserted = lane && host.insert(lane, [{ beat: times[current.row], pitch, velocity: 100, length: 1 / Number(resolution.value) }]);
                if (inserted) move(current.row + (step.valueAsNumber || 0), current.column);
            } else return;
        } else return;
        event.preventDefault();
        event.stopPropagation();
    };

    function preview(path: string | undefined, take: TimedNote[]) {
        table.querySelectorAll('.tracker-recorded-note').forEach(note => note.remove());
        const lane = lanes.findIndex(item => item.path === path);
        if (lane < 0) return;
        for (const note of take) {
            if (note.beat < rendered.start || note.beat >= rendered.end) continue;
            const next = times.findIndex(time => time > note.beat + .000001);
            const row = next < 0 ? times.length - 1 : Math.max(0, next - 1);
            const marker = document.createElement('span');
            marker.className = 'tracker-recorded-note';
            marker.textContent = pitchName(note.pitch);
            marker.setAttribute('aria-hidden', 'true');
            cellAt({ row, column: lane * fields.length })?.append(marker);
        }
    }

    return { draw, playhead, codeCursor, preview, keyPitch, setRecording: (value: boolean) => { recording = value; },
        activeLane: () => laneAt(current.column) };
}
