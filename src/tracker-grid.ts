import { beatText, displayBeat, displayNoteName, midiPitch, pitchName, quotedCue, type PlottedNote } from './song-edit';
import { trackerPitch, trackerTranspose, type TrackerProfile } from './tracker-keys';
import type { TimedNote } from './song-recording-edit';
import { impliedTrackerGates } from './tracker-edit';
import { trackerCallAt, trackerCellContext, trackerVoiceMatches, type TrackerColumn } from './tracker-columns';
import { trackerRows } from './tracker-rows';

type Cell = { row: number; column: number };
type Lane = TrackerColumn;
type Host = {
    page: (change: number) => void;
    browse: () => void;
    range: (firstBeat: number, lastBeat: number) => void;
    select: (note: PlottedNote, goToSource: boolean) => void;
    focusCall: (placement: number | undefined) => void;
    toggleKit: (group: string) => void;
    insert: (lane: Lane, notes: TimedNote[], midiStep?: boolean) => boolean;
    replace: (lane: Lane, notes: TimedNote[], previous: PlottedNote[]) => boolean;
    edit: (notes: PlottedNote[], change: 'delete' | number | { velocity: number }) => void;
    history: (redo: boolean) => void;
    notice: (message: string) => void;
};

const preference = 'songwalker.tracker-profile';
const overscan = 12;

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
    let replacement: { lane: string; beats: number[]; index: number } | undefined;
    let current: Cell = { row: 0, column: 0 };
    let anchor: Cell | undefined;
    let recording = false;
    let playing: HTMLTableRowElement | undefined;
    let codeCell: HTMLTableCellElement | undefined;
    let soundingCells: Array<{ cell: HTMLTableCellElement; notes: PlottedNote[] }> = [];
    let notesByCell = new Map<string, PlottedNote[]>();
    let lanes: Lane[] = [];
    let rows = trackerRows(0, 4);
    let implied = new Set<number>();
    let renderedRows = new Map<number, HTMLTableRowElement>();
    let windowStart = -1;
    let windowEnd = -1;
    let windowRowHeight = 0;
    let lastScrollTop = 0;
    let programmaticTop: number | undefined;
    let frame = 0;
    let codePosition: { beat: number; lane?: string } | undefined;
    let recordingPreview: { columnAt: (note: TimedNote) => string | undefined; take: TimedNote[] } | undefined;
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
    const cellAt = ({ row, column }: Cell) => renderedRows.get(row)?.cells[column + 1];
    const activeNotes = () => {
        if (!anchor) return notesAt(current);
        const firstRow = Math.min(anchor.row, current.row), lastRow = Math.max(anchor.row, current.row);
        const firstColumn = Math.min(anchor.column, current.column), lastColumn = Math.max(anchor.column, current.column);
        return [...notesByCell].flatMap(([key, notes]) => {
            const [row, column] = key.split(':').map(Number);
            return row >= firstRow && row <= lastRow && column >= firstColumn && column <= lastColumn ? notes : [];
        });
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
        table.tabIndex = cellAt(current) ? -1 : 0;
    }

    function updateDetails() {
        const notes = notesAt(current);
        const lane = laneAt(current.column);
        const options = notes.map((note, i) => new Option(
            `${displayNoteName(note)} · ${displayBeat(note.gate)} beats · velocity ${beatText(note.velocity)} · ${note.track || 'Song'}`, String(i)));
        picker.replaceChildren(...options);
        picker.disabled = !notes.length;
        const beat = rows.beatAt(current.row);
        detailText.textContent = lane && Number.isFinite(beat)
            ? `${trackerCellContext(lane, beat)} · beat ${beatText(beat + 1)}${notes.length ? '' : ' · empty'}` : '';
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

    function revealColumn(cell: HTMLTableCellElement) {
        const bounds = scroll.getBoundingClientRect(), target = cell.getBoundingClientRect();
        const rowHeader = cell.parentElement?.querySelector('th')?.getBoundingClientRect();
        const viewportLeft = bounds.left + scroll.clientLeft;
        const left = Math.max(viewportLeft, rowHeader?.right ?? viewportLeft);
        if (cell.cellIndex === 0) return;
        const right = viewportLeft + scroll.clientWidth;
        if (target.left < left || target.width > right - left) scroll.scrollLeft += Math.floor(target.left - left);
        else if (target.right > right) scroll.scrollLeft += Math.ceil(target.right - right);
    }

    function focusCell() {
        scrollToRow(current.row);
        const cell = cellAt(current);
        cell?.focus({ preventScroll: true });
        if (cell) revealColumn(cell);
    }

    function move(row: number, column: number, extend = false) {
        draft = undefined;
        if (extend) anchor ??= current;
        else anchor = undefined;
        current = { row: Math.max(0, Math.min(rows.length - 1, row)),
            column: Math.max(0, Math.min(lanes.length - 1, column)) };
        if (!isRowVisible(current.row)) host.browse();
        paintSelection();
        if (details.open) updateDetails();
        focusCell();
        const lane = laneAt(current.column);
        if (lane) host.focusCall(trackerCallAt(lane, rows.beatAt(current.row), true)?.index);
    }
    function playhead(beat: number, follow = false) {
        highlightedPosition = beat;
        const active = beat >= 0 && beat < rendered.end ? rowAtBeat(beat) : -1;
        if (follow && active >= 0 && !isRowVisible(active)) scrollToRow(active);
        paintPlayhead(active);
    }

    function rowAtBeat(beat: number) {
        const after = rows.rowAtOrAfter(beat);
        return rows.beatAt(after) <= beat + .000001 ? after : Math.max(0, after - 1);
    }

    function paintPlayhead(active = highlightedPosition >= 0 && highlightedPosition < rendered.end ? rowAtBeat(highlightedPosition) : -1) {
        for (const { cell, notes } of soundingCells) {
            cell.toggleAttribute('data-sounding', notes.some(note => highlightedPosition >= note.time && highlightedPosition < note.time + note.gate));
        }
        const row = renderedRows.get(active);
        if (row === playing) return;
        if (playing) delete playing.dataset.playing;
        playing = row;
        if (row) row.dataset.playing = '';
    }

    function draw(next: typeof rendered, reset = false) {
        draft = undefined;
        const restoreFocus = table.contains(document.activeElement);
        const focusWasCell = document.activeElement instanceof HTMLTableCellElement;
        const previousViewport = rows.beatAt(visibleRows().first);
        const previousTime = reset ? next.position : rows.beatAt(current.row);
        const previousColumn = laneAt(current.column);
        const previousInstrument = previousColumn?.instrument.key;
        const previousLane = reset ? next.focused : previousColumn?.key;
        const previousCall = !reset && previousColumn && Number.isFinite(previousTime)
            ? trackerCallAt(previousColumn, previousTime, true)?.key : undefined;
        rendered = next;
        lanes = next.lanes;
        rows = trackerRows(next.end, Number(resolution.value) || 4, [next.position, ...next.notes.map(note => note.time)]);
        const laneIndex = new Map(lanes.map((lane, index) => [lane.key, index]));
        implied = impliedTrackerGates(next.notes, next.lookup);
        notesByCell = new Map();
        for (const note of next.notes) {
            const row = rows.rowAtOrAfter(note.time);
            const lane = laneIndex.get(next.lookup(note));
            if (row >= rows.length || lane === undefined) continue;
            const key = `${row}:${lane}`;
            const events = notesByCell.get(key) ?? [];
            events.push(note);
            notesByCell.set(key, events);
        }
        const nextRow = rows.rowAtOrAfter(Number.isFinite(previousTime) ? previousTime : 0);
        const nextCallColumn = previousCall ? lanes.findIndex(lane => lane.instrument.key === previousInstrument &&
            lane.voice === previousColumn?.voice && lane.calls.some(call => call.key === previousCall)) : -1;
        const sameGroup = previousColumn?.kitGroup ? lanes.findIndex(lane => lane.kitGroup === previousColumn.kitGroup) : -1;
        const nextColumn = nextCallColumn >= 0 ? nextCallColumn :
            laneIndex.get(previousLane ?? '') ?? (sameGroup >= 0 ? sameGroup : lanes.findIndex(lane => lane.instrument.key === previousInstrument));
        current = { row: Math.max(0, Math.min(rows.length - 1, nextRow)), column: Math.max(0, nextColumn) };
        anchor = undefined;
        if (restoreFocus) table.focus({ preventScroll: true });
        table.replaceChildren();
        table.setAttribute('aria-rowcount', String(rows.length + 1));
        table.setAttribute('aria-colcount', String(lanes.length + 1));
        const beatWidth = Math.max(8, Math.ceil(next.end + 1).toString().length + 7);
        const widths = [beatWidth, ...lanes.map(lane => Math.min(48, Math.max(12, lane.label.length + 3)))];
        for (const [key, notes] of notesByCell) {
            const col = Number(key.split(':')[1]) + 1;
            widths[col] = Math.min(48, Math.max(widths[col], displayNotes(notes).length + 3));
        }
        const columns = document.createElement('colgroup');
        for (const [index, width] of widths.entries()) {
            const column = document.createElement('col');
            // The last instrument fills spare width and keeps the sticky Beat column compact.
            if (!lanes.length || index < widths.length - 1) column.style.inlineSize = width + 'ch';
            columns.append(column);
        }
        table.append(columns);
        const tableWidth = widths.reduce((total, width) => total + width, 0) + 'ch';
        table.style.inlineSize = lanes.length ? `max(100%, ${tableWidth})` : tableWidth;
        playing = undefined;
        codeCell = undefined;
        soundingCells = [];
        const title = table.createCaption();
        title.textContent = 'Song timeline';
        const header = table.createTHead();
        const trackRow = header.insertRow();
        trackRow.setAttribute('aria-rowindex', '1');
        const corner = document.createElement('th');
        corner.scope = 'col';
        corner.textContent = 'Beat';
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
        table.createTBody();
        windowStart = windowEnd = -1;
        renderWindow();
        if (reset || Number.isFinite(previousViewport)) {
            scrollToRow(reset ? current.row : rowAtBeat(previousViewport), true);
        }
        if (details.open) updateDetails();
        if (returnKitFocus) {
            const button = [...table.querySelectorAll<HTMLButtonElement>('button[data-kit-group]')]
                .find(element => element.dataset.kitGroup === returnKitFocus);
            returnKitFocus = undefined;
            button?.focus({ preventScroll: true });
        } else if (restoreFocus && focusWasCell) {
            (cellAt(current) ?? table).focus({ preventScroll: true });
        }
    }

    function displayNotes(notes: PlottedNote[]): string {
        const pitches = notes.slice(0, 3).map(note => {
            const name = displayNoteName(note);
            return implied.has(note.index) ? name : name + '(' + displayBeat(note.gate) + ')';
        }).join(' + ');
        return pitches + (notes.length > 3 ? ' +' + (notes.length - 3) : '');
    }

    function viewportGeometry() {
        const body = table.tBodies[0];
        const row = renderedRows.values().next().value;
        const height = row?.getBoundingClientRect().height ||
            parseFloat(getComputedStyle(document.documentElement).fontSize) *
            (parseFloat(getComputedStyle(table).getPropertyValue('--tracker-row-rem')) || 1.875);
        const offset = body ? body.getBoundingClientRect().top - scroll.getBoundingClientRect().top
            - scroll.clientTop + scroll.scrollTop : 0;
        return { offset, height, header: table.tHead?.offsetHeight ?? 0 };
    }

    function visibleRows() {
        const { offset, height, header } = viewportGeometry();
        const first = Math.max(0, Math.min(rows.length - 1, Math.floor((scroll.scrollTop + header - offset) / height)));
        const last = Math.min(rows.length - 1, Math.max(first, Math.ceil((scroll.scrollTop + scroll.clientHeight - offset) / height) - 1));
        return { first, last, height };
    }

    function isRowVisible(index: number) {
        const { offset, height, header } = viewportGeometry();
        const top = offset + index * height;
        return top >= scroll.scrollTop + header - .5 && top + height <= scroll.scrollTop + scroll.clientHeight + .5;
    }

    function scrollToRow(index: number, atTop = false) {
        if (!table.tBodies.length || index < 0 || !scroll.clientHeight) return;
        const { offset, height, header } = viewportGeometry();
        const top = offset + index * height;
        const target = atTop || top < scroll.scrollTop + header ? top - header :
            Math.max(scroll.scrollTop, top + height - scroll.clientHeight);
        setScrollTop(target);
        renderWindow();
    }

    function setScrollTop(top: number) {
        const prior = scroll.scrollTop;
        scroll.scrollTop = top;
        if (scroll.scrollTop !== prior) programmaticTop = scroll.scrollTop;
    }

    function renderWindow() {
        const body = table.tBodies[0];
        if (!body) return;
        const { first, last, height } = visibleRows();
        const start = Math.max(0, first - overscan);
        const end = Math.min(rows.length, last + 1 + overscan);
        if (last >= 0) host.range(rows.beatAt(first), rows.beatAt(last));
        if (start === windowStart && end === windowEnd && height === windowRowHeight) return;
        windowStart = start;
        windowEnd = end;
        windowRowHeight = height;
        const focused = body.contains(document.activeElement) || document.activeElement === table;
        if (body.contains(document.activeElement)) table.focus({ preventScroll: true });
        const fragment = document.createDocumentFragment();
        renderedRows = new Map();
        soundingCells = [];
        playing = undefined;
        codeCell = undefined;
        function spacer(count: number) {
            if (!count) return;
            const row = document.createElement('tr');
            row.className = 'tracker-spacer';
            row.setAttribute('aria-hidden', 'true');
            const cell = row.insertCell();
            cell.colSpan = lanes.length + 1;
            cell.style.blockSize = count * height + 'px';
            fragment.append(row);
        }
        spacer(start);
        for (let rowNumber = start; rowNumber < end; rowNumber++) {
            const beat = rows.beatAt(rowNumber);
            const row = document.createElement('tr');
            row.dataset.trackerRow = String(rowNumber);
            row.setAttribute('aria-rowindex', String(rowNumber + 2));
            renderedRows.set(rowNumber, row);
            if (Number.isInteger(beat)) row.className = 'tracker-beat';
            const label = document.createElement('th');
            label.scope = 'row';
            const slot = beat * rows.subdivision;
            const snapped = Math.abs(slot - Math.round(slot)) < .00001;
            label.textContent = displayBeat(beat + 1);
            label.title = 'Beat ' + beatText(beat + 1);
            label.setAttribute('aria-label', label.title);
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
                if (rendered.focused === lane.key) cell.dataset.trackFocus = '';
                cell.textContent = displayNotes(notes) || '···';
                cell.setAttribute('aria-label', `Beat ${beatText(beat + 1)}, ${trackerCellContext(lane, beat)}, ` +
                    (notes.map(note => `${displayNoteName(note)}, length ${beatText(note.gate)} beats`).join('; ') || 'empty'));
            });
            fragment.append(row);
        }
        spacer(rows.length - end);
        body.replaceChildren(fragment);
        paintSelection();
        paintPlayhead();
        paintCodeCursor();
        paintRecording();
        if (focused && current.row >= first && current.row <= last) cellAt(current)?.focus({ preventScroll: true });
    }

    function paintCodeCursor() {
        if (codeCell) delete codeCell.dataset.codeCursor;
        codeCell = undefined;
        if (!codePosition) return;
        const index = rows.rowAtOrAfter(codePosition.beat);
        const channel = lanes.findIndex(item => item.key === codePosition?.lane);
        const row = renderedRows.get(index);
        const cell = row?.cells[channel < 0 ? 0 : channel + 1];
        if (!cell) return;
        codeCell = cell;
        cell.dataset.codeCursor = '';
    }

    function codeCursor(beat?: number, lane?: string) {
        if (beat === undefined || beat < 0 || beat >= rendered.end) {
            codePosition = undefined;
            paintCodeCursor();
            return;
        }
        const changed = codePosition?.beat !== beat || codePosition.lane !== lane;
        codePosition = { beat, lane };
        if (changed) {
            const index = rows.rowAtOrAfter(beat);
            if (rows.beatAt(index) !== Number(beatText(beat))) draw({ ...rendered, position: beat });
            scrollToRow(rows.rowAtOrAfter(beat));
        }
        paintCodeCursor();
        if (changed && codeCell) revealColumn(codeCell);
    }

    function jump(beats: number) {
        const from = rows.beatAt(visibleRows().first);
        if (Number.isFinite(from)) scrollToRow(Math.min(rows.length - 1, rows.rowAtOrAfter(from + beats)), true);
    }

    function queueWindow() {
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            if (scroll.clientHeight) renderWindow();
        });
    }
    scroll.addEventListener('scroll', () => {
        const top = scroll.scrollTop;
        if (top !== lastScrollTop && top !== programmaticTop && scroll.clientHeight) host.browse();
        lastScrollTop = top;
        programmaticTop = undefined;
        queueWindow();
    }, { passive: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(queueWindow).observe(scroll);

    table.onclick = event => {
        const cell = (event.target as HTMLElement).closest<HTMLTableCellElement>('[data-row][data-column]');
        if (!cell) return;
        move(Number(cell.dataset.row), Number(cell.dataset.column), event.shiftKey);
        const note = notesAt(current)[0];
        if (note) host.select(note, false);
    };

    function copy() {
        const notes = activeNotes();
        if (notes.some(note => quotedCue(note))) {
            pasted = undefined;
            host.notice('Copy quoted voice cues in Code.');
            return;
        }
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
            beat: rows.beatAt(current.row) + note.beat })));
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
        else if (event.key === 'End') move(mod ? rows.length - 1 : current.row, mod ? current.column : lanes.length - 1, event.shiftKey);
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

    function chordInput(key: string, pitch: number, velocity: number, on: boolean, mode?: 'step' | 'replace'): boolean {
        if (recording || (!mode && (!entered() || !table.contains(document.activeElement)))) return false;
        if (mode === 'replace' && !replacement) return true;
        if (on) {
            const column = mode === 'replace' ? lanes.findIndex(lane => lane.key === replacement!.lane) : current.column;
            const replaceBeat = mode === 'replace' ? replacement!.beats[replacement!.index] : undefined;
            const beat = replaceBeat ?? rows.beatAt(current.row);
            const lane = laneAt(column);
            if (!Number.isFinite(beat) || !lane) return false;
            if (key.startsWith('key:')) pitch = lane.voice ?? pitch;
            if (!trackerVoiceMatches(lane, pitch)) return true;
            draft ??= { cell: { row: rowAtBeat(beat), column }, beat, notes: new Map(), held: new Set() };
            draft.held.add(key);
            draft.notes.set(pitch, { beat, pitch, velocity, length: 1 / Number(resolution.value) });
        } else if (draft?.held.delete(key) && !draft.held.size) {
            const chord = draft;
            draft = undefined;
            const lane = laneAt(chord.cell.column);
            if (lane && mode === 'replace' && replacement) {
                const previous = notesAt(chord.cell).filter(note => beatText(note.time) === beatText(chord.beat));
                if (!previous.length) {
                    resetMidi();
                    host.notice('The selected note changed. Select the positions again.');
                    return true;
                }
                const length = previous[0].gate;
                if (host.replace(lane, [...chord.notes.values()].map(note => ({ ...note, length })), previous)) {
                    const next = replacement.beats[++replacement.index];
                    if (next === undefined) {
                        replacement = undefined;
                        host.notice('All selected positions replaced.');
                    } else {
                        move(rowAtBeat(next), chord.cell.column);
                        host.notice('Next replacement at beat ' + displayBeat(next + 1) + '.');
                    }
                }
            } else if (lane && host.insert(lane, [...chord.notes.values()], mode === 'step')) {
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
        recordingPreview = take.length ? { columnAt, take } : undefined;
        paintRecording();
    }

    function paintRecording() {
        table.querySelectorAll('.tracker-recorded-note').forEach(note => note.remove());
        if (!recordingPreview) return;
        const { columnAt, take } = recordingPreview;
        for (const note of take) {
            const column = columnAt(note);
            const lane = lanes.findIndex(item => item.key === column);
            if (lane < 0) continue;
            if (note.beat < rendered.start || note.beat >= rendered.end) continue;
            const row = rowAtBeat(note.beat);
            const marker = document.createElement('span');
            marker.className = 'tracker-recorded-note';
            marker.textContent = note.alias ?? pitchName(note.pitch);
            marker.setAttribute('aria-hidden', 'true');
            cellAt({ row, column: lane })?.append(marker);
        }
    }

    function resetMidi() {
        draft = undefined;
        replacement = undefined;
    }

    function armReplacement() {
        resetMidi();
        const selected = activeNotes();
        const lane = laneAt(current.column);
        if (!lane || !selected.length || selected.some(note => rendered.lookup(note) !== lane.key)) {
            host.notice('Select notes in one Tracker column before arming Replace.');
            return;
        }
        const beats = [...new Set(selected.map(note => note.time))].sort((a, b) => a - b);
        replacement = { lane: lane.key, beats, index: 0 };
        move(rowAtBeat(beats[0]), current.column);
        host.notice('Replace armed for ' + beats.length + ' selected positions.');
    }

    return { draw, playhead, codeCursor, preview, jump, keyPitch, chordInput, resetMidi, armReplacement, setRecording: (value: boolean) => { recording = value; draft = undefined; },
        activeLane: () => laneAt(current.column),
        currentBeat: () => rows.beatAt(current.row),
        currentNote: () => notesAt(current)[0] };
}
