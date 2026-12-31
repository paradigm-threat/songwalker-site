import type { editor as monacoEditor } from 'monaco-editor';
import { isRemoteEditor } from './tv-navigation';
import { SongDocument, type IndexEntry, type NoteMove, type PresetDescriptor, type SampleLibrary } from 'songwalker-js';
import { renderArrangement } from './arrangement';
import { mountArrangementControls, type LoopRange } from './arrangement-controls';
import { planArrangementEdit, type Phrase } from './arrangement-edit';
import { trackCalls, type TrackCall } from './track-playback';
import { SoundSource, effectFields, type EffectKey } from './sound-edit';
import { mountSoundInspector } from './sound-inspector';
import { mountTrackEffects } from './track-effects';
import { mountConfigurationEditor } from './configuration-editor';
import { mountPanelResize } from './panel-resize';
import { readWorkspacePreference, saveWorkspacePreference } from './workspace-tabs';
import { mountTrackerGrid } from './tracker-grid';
import { codeMidiDestination, nextMidiBeat, planMidiChord, referenceTempo, validateMidiChord, visualMidiDestination, type MidiAdvance, type MidiEditTarget } from './midi-edit';
import { planTrackerEdit, validateTrackerEdit } from './tracker-edit';
import { automationSource, parameters, sourceDifference, type Curves, type Parameter, type Point } from './midi-automation';
import { instrumentKey, trackerAlias, trackerCallAt, trackerColumns, type TrackerColumn } from './tracker-columns';
import { noteToken, recordedTrackNames, recordNotes, validateOverdub, type RecordingTarget, type TimedNote } from './song-recording-edit';
import {
    addNote, applyEdits, beatText, codeLocationAt, displayBeat, displayNoteName, insertPhrase, makeUnique, midiPitch, movePlacement, noteEdit,
    pitchName, pitchSpan, plottedNotes, quotedCue, removeNote, rootPlacement, sourceOffsets, tracksOf, tuningForSamplePreview,
    type CodeLocation, type Edit, type Inspection, type Placement, type PlottedNote, type VoiceConfig,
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

export interface Snapshot {
    document: SongDocument;
    song: Inspection;
    source: string;
    playbackSource: string;
}

type MovePreview = {
    pitch: string;
    beat: number;
    delta: number;
    sourceOffset: number;
    edits: Edit[];
};

type MovedNote = { note: PlottedNote; preview: MovePreview };

type Drag = {
    note: PlottedNote;
    element: HTMLButtonElement;
    plan: NoteMove;
    revision: number;
    pointer: number;
    startX: number;
    startY: number;
    startScrollX: number;
    startScrollY: number;
    x: number;
    y: number;
    firstBeat: number;
    lastBeat: number;
    topPitch: number;
    frame?: number;
    ghost?: HTMLSpanElement;
    preview?: MovePreview;
    target?: string;
};

function compile(source: string, playbackSource = source): Snapshot {
    const document = new SongDocument(playbackSource);
    try {
        return { document, song: document.inspection(), source, playbackSource };
    } catch (error) {
        document.free();
        throw error;
    }
}

type WorkspaceOptions = {
    showTab: (tab: string, focus?: boolean) => void;
    arrangeSeek: (beat: number) => void;
    arrangeLoop: (range?: LoopRange) => void;
    playbackSource?: (source: string) => string;
    soundChanged?: () => void;
    midiSelectionChanged?: () => void;
    playbackChanged?: (song: Inspection | undefined, call: TrackCall | undefined) => void;
    revisionChanged?: (snapshot: Snapshot | undefined) => void;
    choosePreset: () => void;
    describePreset: (name: string, libraries?: SampleLibrary[], external?: boolean) => Promise<PresetDescriptor>;
    canUpgradeKit: () => boolean;
    listLibrary: (library: SampleLibrary, path: string[], editedIndex?: boolean) => Promise<IndexEntry[]>;
    browseCatalog: (choose: (name: string) => void) => void;
    closeCatalog: () => void;
    readChipFile: (path: string, signal: AbortSignal) => Promise<Uint8Array>;
    previewVoice: (settings: VoiceConfig, reference: number) => Promise<void>;
    stopVoice: () => void;
};

export function mountSongWorkspace(editor: monacoEditor.IStandaloneCodeEditor, options: WorkspaceOptions) {
    const model = editor.getModel()!;
    const shell = required('song-workspace');
    const code = required('song-code');
    const stage = required('song-visual');
    const toggle = required<HTMLButtonElement>('song-code-toggle');
    const setResizeVisible = mountPanelResize(shell, required('song-panel-divider'),
        required<HTMLInputElement>('song-panel-width'), required('song-panel-width-label'));
    const trackList = required<HTMLSelectElement>('song-track');
    const view = required<HTMLSelectElement>('song-view');
    const savedView = readWorkspacePreference('view');
    view.value = savedView && [...view.options].some(option => option.value === savedView) ? savedView : 'piano';
    const undo = required<HTMLButtonElement>('song-undo');
    const redo = required<HTMLButtonElement>('song-redo');
    const canvas = required('song-grid');
    const viewport = required('song-grid-scroll');
    const tracker = required('song-tracker');
    const trackerScroll = required('tracker-scroll');
    const trackerRangeHome = required('tracker-range-home');
    const rangeHome = required('song-range-home');
    const rangeTools = required('song-range-tools');
    const rangeLabel = required('song-page-label');
    const returnPlayhead = required<HTMLButtonElement>('tracker-return-playhead');
    const eventsList = required('song-events');
    const arrangement = required('song-arrange');
    const arrangeList = arrangement.querySelector<HTMLUListElement>('ul')!;
    const arrangeRuler = required('song-arrange-ruler');
    const clipNotes = required<HTMLButtonElement>('song-clip-notes');
    const clipSource = required<HTMLButtonElement>('song-clip-source');
    const copyCall = required<HTMLButtonElement>('song-copy-call');
    const clipInstrument = required<HTMLButtonElement>('song-clip-instrument');
    const collapsedLanes = new Set<string>();
    const arrange = mountArrangementControls(arrangement, arrangeRuler, {
        seek: seekArrangement, loop: options.arrangeLoop, edit: editArrangement,
    });
    const status = required('song-edit-status');
    const followPlayback = required<HTMLInputElement>('song-follow');
    const selection = required('song-selection');
    const selectionTools = required<HTMLDetailsElement>('song-selection-tools');
    const selectionSummary = selectionTools.querySelector('summary')!;
    const trackerCellDetails = required<HTMLDetailsElement>('tracker-cell-details');
    const functionSource = required<HTMLButtonElement>('song-function-source');
    const trackActions = required('song-track-actions');
    const arrangeActions = required('song-arrange-actions');
    const noteActions = required('song-note-actions');
    const previewPanel = required('song-code-preview');
    const previewText = previewPanel.querySelector('pre')!;
    const events = new AbortController();
    const noteTools = required<HTMLFieldSetElement>('song-note-tools');
    const reference = required<HTMLButtonElement>('song-note-source');
    const beatField = required<HTMLInputElement>('song-beat');
    const pitchField = required<HTMLInputElement>('song-pitch');
    const gateField = required<HTMLInputElement>('song-gate');
    const velocityField = required<HTMLInputElement>('song-velocity');
    const localTimingHelp = required('song-local-timing-help');
    const unique = required<HTMLButtonElement>('song-unique');
    const add = required<HTMLButtonElement>('song-add');
    const addPhrase = required<HTMLButtonElement>('song-new-phrase');
    const advancedToggle = required<HTMLInputElement>('song-advanced');
    const advancedSections = [...shell.querySelectorAll<HTMLElement>('[data-editor-advanced]')];
    const advancedPreference = 'songwalker.editor-advanced';
    let advanced = false;
    try { advanced = localStorage.getItem(advancedPreference) === 'true'; } catch { /* Session only. */ }

    function showAdvanced(enabled: boolean) {
        advanced = enabled;
        advancedToggle.checked = enabled;
        for (const section of advancedSections) {
            if (!enabled && section.contains(document.activeElement)) view.focus({ preventScroll: true });
            section.hidden = !enabled;
        }
    }

    showAdvanced(advanced);
    advancedToggle.onchange = () => {
        showAdvanced(advancedToggle.checked);
        try { localStorage.setItem(advancedPreference, String(advanced)); } catch { /* Session only. */ }
    };
    selectionTools.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !selectionTools.open) return;
        event.preventDefault();
        event.stopPropagation();
        selectionTools.open = false;
        selectionSummary.focus();
    });
    const compact = matchMedia('(max-width: 760px), (pointer: coarse) and (hover: none)');
    const narrow = () => compact.matches || isRemoteEditor();

    let recordingLocked = false;
    let liveTake: { source: string; song: Inspection; current: string; written: boolean; column?: TrackerColumn } | undefined;
    let source = '';
    let revision = noPosition;
    let song: Inspection | undefined;
    let snapshot: Snapshot | undefined;
    let notes: PlottedNote[] = [];
    let selected = noPosition;
    let placement: number | undefined;
    let calls: TrackCall[] = [];
    let laneScope: string | undefined;
    let sounds: SoundSource | undefined;
    let configuration: ReturnType<typeof mountConfigurationEditor> | undefined;
    let rackGesture = false;
    let page = 0;
    let topPitch = 72;
    let head = noPosition;
    let arrangeHead = 0;
    let midiOrigin: 'code' | 'visual' = 'visual';
    let midiCaret = 0;
    let midiAdvance: { beat: number; target: MidiEditTarget } | undefined;
    let pianoBeat = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let offset = sourceOffsets('');
    let fromVisual = false;
    let narrowCode = false;
    let followPitch = true;
    let drag: Drag | undefined;
    let playhead: HTMLSpanElement | undefined;
    let codeMarker: HTMLSpanElement | undefined;
    let codeLocation: CodeLocation | undefined;
    let pianoSounds: Array<{ note: PlottedNote; element: HTMLButtonElement }> = [];
    let recordingOwners: Array<number | undefined> = [];
    let trackerLayout: ReturnType<typeof trackerColumns> | undefined;
    const expandedKits = new Set<string>();
    let trackerPosition = 0;
    let trackerReset = true;
    let mixedTempos = false;
    let trackerFollowPaused = false;
    let recordingPreview: { target: RecordingTarget; take: TimedNote[] } | undefined;
    const curvePane = required<HTMLDetailsElement>('song-automation-lanes');
    const curvePicker = required<HTMLSelectElement>('song-automation-curve');
    const pointPicker = required<HTMLSelectElement>('song-automation-point');
    const curvePlot = required<HTMLCanvasElement>('song-automation-plot');
    const curveForm = required<HTMLFormElement>('song-automation-edit');
    const pointBeat = required<HTMLInputElement>('song-automation-beat');
    const pointValue = required<HTMLInputElement>('song-automation-value');
    const curveStatus = required('song-automation-status');
    const trackerGrid = mountTrackerGrid({
        page: changePage,
        browse: pauseTrackerFollow,
        range: (first, last) => {
            if (view.value === 'tracker') rangeLabel.textContent = 'Beats ' + displayBeat(first + 1) + '–' + displayBeat(last + 1);
        },
        select: selectNote,
        toggleKit: group => {
            if (!expandedKits.delete(group)) expandedKits.add(group);
            trackerLayout = undefined;
            render();
        },
        focusCall: index => {
            midiAdvance = undefined;
            midiOrigin = 'visual';
            selected = noPosition;
            placement = index;
            renderControls();
        },
        insert: (column, take, midiStep) => {
            if (!midiStep || !song) return applyTrackerEdit(column, take);
            if (!checkMidiOccurrence(column, take[0].beat)) return false;
            const added = new Set(take.map(note => note.pitch));
            const existing = notes.filter(note => beatText(note.time) === beatText(take[0].beat) &&
                trackerLayout?.lookup(note) === column.key && !added.has(midiPitch(note.pitch)));
            return applyTrackerEdit(column, [...existing.map(note => ({
                beat: note.time, pitch: midiPitch(note.pitch), velocity: note.velocity,
                length: note.gate, alias: note.origin.alias,
            })), ...take]);
        },
        replace: (column, take, previous) =>
            checkMidiOccurrence(column, take[0].beat) && applyTrackerEdit(column, take, previous),
        edit: editTrackerNotes,
        history: redo => !recordingLocked && editor.trigger('songwalker-tracker', redo ? 'redo' : 'undo', null),
        notice: say,
    });

    function showCode() {
        clearDrag();
        if (configuration?.currentSession()) {
            configuration.refreshLayout();
            return;
        }
        const focused = document.activeElement;
        const singlePanel = narrow();
        const codeOnly = singlePanel && narrowCode;
        toggle.hidden = !singlePanel;
        toggle.textContent = codeOnly ? 'Show visual editor' : 'Show Code';
        code.hidden = singlePanel && !codeOnly;
        stage.hidden = codeOnly;
        shell.classList.toggle('single-panel', singlePanel);
        setResizeVisible(!singlePanel);
        if (singlePanel && focused?.closest('[hidden]')) toggle.focus({ preventScroll: true });
        if (!code.hidden) requestAnimationFrame(() => editor.layout());
        document.dispatchEvent(new Event('workspacechange'));
    }
    toggle.onclick = () => { narrowCode = !narrowCode; showCode(); };
    compact.addEventListener('change', showCode);

    function say(message: string) { status.textContent = message; }
    const currentNote = () => notes.find(note => note.index === selected);
    const activeNotes = () => notes.filter(note => {
        if (laneScope !== undefined) {
            const lane = note.origin.placement === undefined ? undefined : calls[note.origin.placement]?.lane;
            return lane === laneScope || lane?.startsWith(laneScope + '/');
        }
        const owner = recordingOwners[note.origin.placement ?? -1];
        return trackList.value === '*' || (owner === undefined ? note.track : calls[owner]?.name) === trackList.value;
    });
    const visibleRange = () => ({ start: page * beatsPerPage, end: (page + 1) * beatsPerPage });
    const revisionIsCurrent = () => song !== undefined && model.getVersionId() === revision;
    const editAllowed = () => revisionIsCurrent() && snapshot?.source === snapshot?.playbackSource;
    const playbackCall = () => revisionIsCurrent()
        ? (placement === undefined ? calls.find(call => call.name === trackList.value) : calls[placement])
        : undefined;

    function refresh(message = '', prepared?: Snapshot, moved?: MovedNote) {
        clearTimeout(timer);
        const latest = model.getValue();
        try {
            const nextSnapshot = prepared ?? compile(latest, options.playbackSource?.(latest));
            const next = nextSnapshot.song;
            snapshot?.document.free();
            snapshot = nextSnapshot;
            song = next;
            calls = trackCalls(next.placements);
            if (laneScope && !calls.some(call => call.lane === laneScope)) laneScope = undefined;
            source = latest;
            offset = sourceOffsets(source);
            revision = model.getVersionId();
            notes = plottedNotes(next);
            const referenceBpm = Number(next.score.events.find(event =>
                event.kind.SetProperty?.target === 'song.beatsPerMinute')?.kind.SetProperty?.value ?? 120);
            mixedTempos = notes.some(note => note.state && note.state.beats_per_minute !== referenceBpm);
            const recorded = recordedTrackNames(next, source, offset);
            recordingOwners = next.placements.map(call => recorded.has(call.track) ? call.parent : undefined);
            trackerLayout = undefined;
            sounds = undefined;
            const selectedTrack = trackList.value || '*';
            trackList.replaceChildren(new Option('All tracks', '*'));
            for (const track of tracksOf(next)) if (!recorded.has(track.name)) trackList.add(new Option(track.name, track.name));
            trackList.value = [...trackList.options].some(o => o.value === selectedTrack) ? selectedTrack : '*';
            if (moved) {
                const { note, preview } = moved;
                const found = notes.find(candidate => candidate.origin.placement === note.origin.placement
                    && Math.abs(candidate.time - preview.beat) < 0.000002
                    && midiPitch(candidate.pitch) === midiPitch(preview.pitch)
                    && offset(candidate.source_start) <= preview.sourceOffset
                    && offset(candidate.source_end) > preview.sourceOffset);
                selected = found?.index ?? noPosition;
                if (found) {
                    page = Math.floor(found.time / beatsPerPage);
                    const midi = midiPitch(found.pitch);
                    if (midi > topPitch || midi <= topPitch - pitchesPerPage) topPitch = Math.min(127, midi + 5);
                }
            } else if (!currentNote()) selected = noPosition;
            if (placement !== undefined && !next.placements[placement]) placement = undefined;
            page = Math.min(page, lastPage());
            if (editor.hasTextFocus() && !moved) {
                const cursor = editor.getPosition();
                if (cursor) syncCodeCursor(model.getOffsetAt(cursor));
            }
            render();
            configuration?.refresh(configurationSource()?.source.configurations() ?? []);
            options.revisionChanged?.(nextSnapshot);
            say(message || (nextSnapshot.source === nextSnapshot.playbackSource ? '' :
                'This archive uses included tracks. Edit the entry source in Code.'));
        } catch (error) {
            clearDrag();
            renderControls();
            configuration?.refresh([]);
            options.revisionChanged?.(undefined);
            say(song ? 'Showing the last valid notes. ' + String(error) : String(error));
        }
    }

    function inspectAutomationSource(next: string) {
        const prepared = compile(next, options.playbackSource?.(next));
        try { return prepared.song; } finally { prepared.document.free(); }
    }

    function automationPlacement() {
        const note = currentNote();
        const index = placement ?? note?.origin.placement;
        const call = index === undefined ? undefined : song?.placements[index];
        return call && index !== undefined ? { track: call.track, placement: index } : undefined;
    }

    function activeCurves() {
        const target = automationPlacement();
        const curves: Curves = {};
        if (!target || !song) return { target, curves };
        const track = tracksOf(song).find(track => track.name === target.track);
        const automation = track?.body.find(statement => statement.Assignment?.target === 'track.automation')?.Assignment;
        for (const [name, expression] of automation?.value.ObjectLit ?? []) {
            if (!Object.hasOwn(parameters, name)) continue;
            const points = expression.Array?.map(item => item.Array?.map(entry => entry.Number));
            if (points?.length && points.every(point => point?.length === 2 && point.every(Number.isFinite))) {
                curves[name as Parameter] = points as Point[];
            }
        }
        return { target, curves };
    }

    function paintAutomationPoints() {
        const points = activeCurves().curves[curvePicker.value as Parameter] ?? [];
        const graph = curvePlot.getContext('2d');
        if (graph) {
            const { width, height } = curvePlot;
            graph.clearRect(0, 0, width, height);
            if (points.length) {
                const values = points.map(point => point[1]);
                const min = Math.min(...values), range = Math.max(...values) - min || 1;
                const length = points.at(-1)![0] || 1;
                graph.strokeStyle = getComputedStyle(curvePlot).color;
                graph.lineWidth = 2;
                graph.beginPath();
                points.forEach(([beat, value], index) => {
                    const x = 4 + beat / length * (width - 8);
                    const y = 4 + (1 - (value - min) / range) * (height - 8);
                    if (index === 0) graph.moveTo(x, y); else graph.lineTo(x, y);
                });
                graph.stroke();
            }
        }
        const index = pointPicker.selectedIndex;
        pointPicker.replaceChildren(...points.map(([beat], index) => new Option(beatText(beat), String(index))));
        if (index >= 0 && index < points.length) pointPicker.selectedIndex = index;
        showAutomationPoint();
    }

    function showAutomationPoint() {
        const point = activeCurves().curves[curvePicker.value as Parameter]?.[Number(pointPicker.value)];
        curveForm.hidden = !point;
        if (point) {
            pointBeat.value = String(point[0]);
            pointValue.value = String(point[1]);
        }
    }

    function refreshAutomationPane() {
        if (!curvePane.open) return;
        const curves = activeCurves().curves;
        const selected = curvePicker.value;
        const names = Object.keys(curves) as Parameter[];
        curvePicker.replaceChildren(...names.map(name => new Option(parameters[name], name)));
        if (names.includes(selected as Parameter)) curvePicker.value = selected;
        curvePicker.disabled = pointPicker.disabled = !names.length;
        curveStatus.textContent = names.length ? '' : 'No editable curves on the selected track occurrence.';
        paintAutomationPoints();
    }

    curvePane.ontoggle = refreshAutomationPane;
    curvePicker.onchange = paintAutomationPoints;
    pointPicker.onchange = showAutomationPoint;
    curveForm.onsubmit = event => {
        event.preventDefault();
        const name = curvePicker.value as Parameter;
        const { target, curves } = activeCurves();
        const points = curves[name];
        const point = Number(pointPicker.value);
        if (!target || !points?.[point]) return;
        const updated = points.map((value, index): Point => index === point
            ? [pointBeat.valueAsNumber, pointValue.valueAsNumber] : value);
        if (updated.some(([beat, value], index) => !Number.isFinite(beat) || !Number.isFinite(value) ||
            beat < 0 || index > 0 && updated[index - 1][0] >= beat)) {
            curveStatus.textContent = 'Times must increase and values must be numbers.';
            return;
        }
        run(score => [sourceDifference(source, automationSource(source, score, target.placement,
            { [name]: updated }, inspectAutomationSource))], 'Automation point updated.',
            () => { pointPicker.focus(); curveStatus.textContent = 'Automation point updated.'; }, undefined, undefined,
            message => { curveStatus.textContent = message; });
    };

    function run(operation: (score: Inspection) => Edit[], message: string, afterEdit?: () => void, moved?: MovedNote,
        validate?: (before: Inspection, after: Inspection) => void, onFailure?: (message: string) => void, group = false): boolean {
        if (recordingLocked) {
            (onFailure ?? say)('Stop recording to edit the song.');
            return false;
        }
        if (!song || !editAllowed()) {
            (onFailure ?? say)('Resolve the source error before making visual edits.');
            return false;
        }
        let prepared: Snapshot | undefined;
        try {
            const edits = operation(song);
            if (!edits.length) return false;
            const next = applyEdits(source, edits);
            if (next === source) return false;
            prepared = compile(next, options.playbackSource?.(next));
            validate?.(song, prepared.song);
            const focus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
            const noteFocus = focus?.dataset.noteIndex;
            if (!group || !rackGesture) editor.pushUndoStop();
            rackGesture = group;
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
            if (!group) editor.pushUndoStop();
            const committed = prepared;
            prepared = undefined;
            refresh(message, committed, moved);
            afterEdit?.();
            if (noteFocus !== undefined) {
                const focusIndex = moved ? selected : noteFocus;
                ((view.value === 'events' ? eventsList : canvas).querySelector<HTMLElement>('[data-note-index="' + focusIndex + '"]') ?? view).focus({ preventScroll: true });
            }
            return true;
        } catch (error) {
            prepared?.document.free();
            fromVisual = false;
            (onFailure ?? say)(String(error));
            return false;
        }
    }

    function selectNote(note: PlottedNote, jump = false) {
        midiAdvance = undefined;
        midiOrigin = 'visual';
        codeLocation = undefined;
        paintCodeCursor();
        selected = note.index;
        if (song) placement = recordingOwners[note.origin.placement ?? -1] ??
            (laneScope === undefined && view.value !== 'tracker' ? rootPlacement(song, note.origin.placement) : note.origin.placement);
        for (const item of stage.querySelectorAll<HTMLElement>('[data-note-index]')) {
            item.setAttribute('aria-pressed', String(Number(item.dataset.noteIndex) === selected));
        }
        renderControls();
        if (!editAllowed()) return;
        try {
            const [start, end] = quotedCue(note) || note.origin.generated && jump
                ? [offset(note.source_start), offset(note.source_end)]
                : pitchSpan(source, offset, note);
            if (jump && narrow()) { narrowCode = true; showCode(); }
            if (jump) { revealSource({ start, end }); return; }
            const a = model.getPositionAt(start), b = model.getPositionAt(end);
            fromVisual = true;
            editor.setSelection({ startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column });
            editor.revealPositionInCenterIfOutsideViewport(a);
        } finally { fromVisual = false; }
    }

    function renderControls() {
        refreshAutomationPane();
        const note = currentNote();
        const canEdit = editAllowed() && !recordingLocked;
        const clip = placement === undefined ? undefined : song?.placements[placement];
        const showCell = view.value === 'tracker' && Boolean(trackerLayout?.columns.length);
        const focused = document.activeElement;
        noteTools.hidden = !note || note.origin.generated || Boolean(quotedCue(note));
        noteTools.disabled = !canEdit || noteTools.hidden;
        reference.disabled = !note || !canEdit;
        noteActions.hidden = !note;
        trackActions.hidden = !clip;
        arrangeActions.hidden = !clip || view.value !== 'arrange';
        trackerCellDetails.hidden = !showCell;
        selectionTools.hidden = !note && !clip && !showCell && !selectionTools.open;
        if (focused && selectionTools.contains(focused) && focused.closest('[hidden]')) {
            (selectionTools.hidden ? view : selectionSummary).focus({ preventScroll: true });
        }
        selection.textContent = note
            ? displayNoteName(note) + ' · beat ' + displayBeat(note.time + 1) +
                (note.state ? ` · ${note.state.beats_per_minute} BPM · A4 ${note.state.tuning_pitch} Hz` : '') +
                (note.origin.generated ? ' · generated' : '')
            : clip ? clip.track + ' call · beat ' + displayBeat(clip.beat + 1) : '';
        if (note) {
            pitchField.value = String(midiPitch(note.pitch));
            beatField.value = beatText(note.time + 1);
            gateField.value = beatText(note.gate);
            velocityField.value = beatText(note.velocity);
        }
        beatField.disabled = gateField.disabled = mixedTempos;
        localTimingHelp.hidden = !note || !mixedTempos;
        let ancestor = clip;
        let generated = false;
        while (ancestor) {
            generated ||= ancestor.generated ?? false;
            ancestor = ancestor.parent === undefined ? undefined : song?.placements[ancestor.parent];
        }
        unique.disabled = !canEdit || !clip || generated;
        copyCall.disabled = !canEdit || !clip;
        for (const id of ['song-clip-earlier', 'song-clip-later']) {
            required<HTMLButtonElement>(id).disabled = !canEdit || !clip || clip.generated;
        }
        addPhrase.disabled = !canEdit;
        add.disabled = !canEdit || !song || !findTrack(song);
        const clipIndex = placement;
        const hasChildren = clipIndex !== undefined && song?.placements.some(item => item.parent === clipIndex);
        clipNotes.disabled = clipInstrument.disabled = !canEdit || !clip || Boolean(hasChildren);
        clipSource.disabled = !canEdit || !clip;
        functionSource.disabled = !canEdit || !clip;
        if (clip?.parent !== undefined) {
            required<HTMLButtonElement>('song-clip-earlier').disabled = true;
            required<HTMLButtonElement>('song-clip-later').disabled = true;
        }
        undo.disabled = redo.disabled = recordingLocked;
        if (view.value === 'arrange') arrange.setSelection(placement, canEdit);
        inspector.refresh();
        trackEffects.refresh();
        options.soundChanged?.();
        options.midiSelectionChanged?.();
        options.playbackChanged?.(revisionIsCurrent() ? song : undefined, playbackCall());
        if (view.value !== 'tracker') {
            rangeLabel.textContent = 'Beats ' + (page * beatsPerPage + 1) + '–' + ((page + 1) * beatsPerPage);
        }
        updateTrackerFollow();
    }

    function clearDrag(message?: string) {
        const active = drag;
        if (!active) return;
        drag = undefined;
        if (active.frame !== undefined) cancelAnimationFrame(active.frame);
        active.ghost?.remove();
        active.element.classList.remove('drag-original');
        if (active.element.hasPointerCapture(active.pointer)) active.element.releasePointerCapture(active.pointer);
        active.plan.free();
        previewPanel.hidden = true;
        previewText.textContent = '';
        if (message && active.ghost) say(message);
    }

    function showCodePreview(edits: Edit[]) {
        if (!edits.length) {
            previewPanel.hidden = true;
            return;
        }
        // Only copy the affected lines, including any preceding step that must change.
        const first = edits[0].start;
        const last = edits[edits.length - 1].end;
        const start = first === 0 ? 0 : source.lastIndexOf('\n', first - 1) + 1;
        const newline = source.indexOf('\n', last);
        const end = newline < 0 ? source.length : newline;
        const excerpt = applyEdits(source.slice(start, end), edits.map(edit => ({
            start: edit.start - start, end: edit.end - start, text: edit.text,
        })));
        previewText.textContent = excerpt;
        previewPanel.hidden = false;
    }

    function drawDrag(active: Drag) {
        if (drag !== active || model.getVersionId() !== active.revision) return;
        const dx = active.x - active.startX + viewport.scrollLeft - active.startScrollX;
        const dy = active.y - active.startY + viewport.scrollTop - active.startScrollY;
        if (!active.ghost && Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
        const pitch = Math.max(0, Math.min(127, midiPitch(active.note.pitch) - Math.round(dy / rowHeight)));
        const delta = active.plan.snapped_delta(dx / beatWidth);
        const target = delta + '/' + pitch;
        if (active.target === target) return;
        active.target = target;
        try {
            const preview = active.plan.exact(delta, pitch) as MovePreview;
            if (!active.ghost) {
                const ghost = document.createElement('span');
                ghost.className = 'piano-roll-note-ghost';
                ghost.setAttribute('aria-hidden', 'true');
                canvas.append(ghost);
                active.ghost = ghost;
                active.element.classList.add('drag-original');
                say(`Moving ${active.note.pitch} from beat ${beatText(active.note.time + 1)}.`);
            }
            if (active.preview?.beat === preview.beat && active.preview.pitch === preview.pitch) return;
            active.preview = preview;
            const left = Math.max(0, preview.beat - active.firstBeat) * beatWidth;
            const top = (active.topPitch - midiPitch(preview.pitch)) * rowHeight;
            const width = Math.max(24, (Math.min(active.lastBeat, preview.beat + active.note.gate)
                - Math.max(active.firstBeat, preview.beat)) * beatWidth);
            active.ghost.textContent = preview.pitch;
            active.ghost.style.transform = `translate3d(${left}px, ${top}px, 0)`;
            active.ghost.style.width = width + 'px';
            showCodePreview(preview.edits);
        } catch (error) {
            clearDrag();
            say(String(error));
        }
    }

    function noteButton(note: PlottedNote, graphical = false) {
        let suppressClick = false;
        const el = button(displayNoteName(note), () => selectNote(note));
        el.onclick = event => {
            if (suppressClick && event.detail !== 0) {
                suppressClick = false;
                return;
            }
            selectNote(note, note.origin.generated);
        };
        el.dataset.noteIndex = String(note.index);
        el.setAttribute('aria-label', displayNoteName(note) + ', beat ' + beatText(note.time + 1) + ', length ' +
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
            suppressClick = false;
            if (event.button !== 0 || !event.isPrimary || note.origin.generated || quotedCue(note) || !snapshot || !editAllowed()) return;
            clearDrag();
            try {
                el.setPointerCapture(event.pointerId);
                const plan = snapshot.document.note_move(note.index);
                drag = { note, element: el, plan, revision, pointer: event.pointerId,
                    startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
                    startScrollX: viewport.scrollLeft, startScrollY: viewport.scrollTop,
                    firstBeat: start, lastBeat: end, topPitch };
            } catch (error) {
                if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
                say(String(error));
            }
        };
        el.onpointermove = event => {
            const active = drag;
            if (!active || active.pointer !== event.pointerId || active.element !== el) return;
            active.x = event.clientX;
            active.y = event.clientY;
            if (active.frame === undefined) {
                active.frame = requestAnimationFrame(() => {
                    active.frame = undefined;
                    drawDrag(active);
                });
            }
        };
        const cancel = (event: PointerEvent) => {
            if (drag?.pointer === event.pointerId && drag.element === el) clearDrag('Move canceled.');
        };
        el.onpointercancel = cancel;
        el.onlostpointercapture = cancel;
        el.onpointerup = event => {
            const active = drag;
            if (!active || active.pointer !== event.pointerId || active.element !== el) return;
            active.x = event.clientX;
            active.y = event.clientY;
            drawDrag(active);
            suppressClick = Boolean(active.ghost);
            const preview = active.preview;
            const current = model.getVersionId() === active.revision && drag === active;
            clearDrag();
            if (!current || !preview?.edits.length) return;
            if (song) placement = recordingOwners[note.origin.placement ?? -1] ?? (laneScope === undefined ? rootPlacement(song, note.origin.placement) : note.origin.placement);
            run(() => preview.edits, `${note.pitch} at beat ${beatText(note.time + 1)} moved to ${preview.pitch} at beat ${beatText(preview.beat + 1)}.`,
                undefined, { note, preview });
        };
        return el;
    }

    function render() {
        clearDrag();
        const { start, end } = visibleRange();
        const visual = view.value;
        const displayed = activeNotes().filter(note =>
            note.time < end && note.time + Math.max(note.gate, .01) > start &&
            (visual !== 'piano' || quotedCue(note)?.pitched !== false));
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
        viewport.hidden = visual !== 'piano';
        tracker.hidden = visual !== 'tracker';
        eventsList.hidden = visual !== 'events';
        arrangement.hidden = visual !== 'arrange';
        const controlsHome = visual === 'tracker' ? trackerRangeHome : rangeHome;
        if (rangeTools.parentElement !== controlsHome) controlsHome.append(rangeTools);
        required('song-lower').hidden = required('song-higher').hidden = visual === 'tracker';
        if (visual === 'piano') {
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
            pianoSounds = plotted.map(note => ({ note, element: noteButton(note, true) }));
            canvas.append(...pianoSounds.map(({ element }) => element));
            playhead = document.createElement('span');
            playhead.className = 'editor-playhead';
            playhead.setAttribute('aria-hidden', 'true');
            canvas.append(playhead);
            codeMarker = document.createElement('span');
            codeMarker.className = 'editor-code-cursor';
            codeMarker.setAttribute('aria-hidden', 'true');
            canvas.append(codeMarker);
            setPlayhead(head);
            drawRecording();
        }

        if (visual === 'tracker' && song) {
            const layout = trackerLayout ??= trackerColumns(song, notes, recordingOwners, expandedKits);
            const focusedNote = currentNote() ?? notes.find(note => note.origin.placement === placement);
            const focused = focusedNote ? layout.lookup(focusedNote) : layout.columns.find(column =>
                column.calls.some(call => call.index === placement))?.key;
            const trackerEnd = (Math.floor(song.score.total_beats / beatsPerPage) + 2) * beatsPerPage;
            trackerGrid.draw({ start: 0, end: trackerEnd, notes, lanes: layout.columns, focused: focused ?? '',
                position: trackerPosition, lookup: layout.lookup }, trackerReset);
            trackerReset = false;
            drawRecording();
        }
        if (visual === 'events') {
            const table = eventsList.querySelector('tbody')!;
            table.replaceChildren();
            for (const note of displayed) {
                const row = table.insertRow();
                row.insertCell().textContent = displayBeat(note.time + 1);
                row.insertCell().append(noteButton(note));
                row.insertCell().textContent = displayBeat(note.gate);
                row.insertCell().textContent = beatText(note.velocity);
                row.insertCell().textContent = note.track || 'Song';
            }
        }
        if (visual === 'arrange' && song) {
            const focusClip = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.placement : undefined;
            renderArrangement(arrangeList, arrangeRuler, song, placement, collapsedLanes, index => {
                const clip = song?.placements[index];
                if (!clip) return;
                midiAdvance = undefined;
                midiOrigin = 'visual';
                codeLocation = undefined;
                placement = index;
                laneScope = calls[index]?.lane;
                selected = noPosition;
                trackList.value = clip.track;
                trackerPosition = clip.beat;
                page = Math.floor(clip.beat / beatsPerPage);
                trackerReset = true;
                renderControls();
            }, seekArrangement);
            arrange.refresh(snapshot?.playbackSource ?? source, song, placement, editAllowed() && !recordingLocked);
            arrange.setHead(head >= 0 ? head : arrangeHead, false);
            if (focusClip !== undefined) arrangeList.querySelector<HTMLElement>('[data-placement="' + focusClip + '"]')?.focus({ preventScroll: true });
        }
        paintCodeCursor();
        renderControls();
    }

    function paintCodeCursor() {
        if (view.value === 'tracker') {
            const note = notes.find(item => item.index === codeLocation?.notes[0]);
            const call = codeLocation?.placement;
            const lane = note ? trackerLayout?.lookup(note) : trackerLayout?.columns.find(column =>
                column.calls.some(item => item.index === call))?.key;
            trackerGrid.codeCursor(codeLocation?.beat, lane);
        }
        if (view.value !== 'piano' || !codeMarker) return;
        const { start, end } = visibleRange();
        const beat = codeLocation?.beat;
        codeMarker.hidden = beat === undefined || beat < start || beat >= end;
        if (beat !== undefined) codeMarker.style.left = (beat - start) * beatWidth + 'px';
        const indices = codeLocation?.notes ?? [];
        for (const { note, element } of pianoSounds) {
            element.toggleAttribute('data-code-cursor', indices.includes(note.index));
        }
    }

    function syncCodeCursor(character: number) {
        midiOrigin = 'code';
        midiCaret = character;
        const prior = codeLocation;
        const next = song && editAllowed() ? codeLocationAt(source, offset, song, notes, character, placement, selected) : undefined;
        if (!next) {
            if (prior?.notes.includes(selected)) selected = noPosition;
            codeLocation = undefined;
            return false;
        }
        codeLocation = next;
        const note = notes.find(item => item.index === next.notes[0]);
        const call = next.placement;
        const sourcePlacement = view.value === 'tracker' && call !== undefined ? recordingOwners[call] ?? call :
            song && rootPlacement(song, call);
        if (laneScope === undefined && call !== undefined) placement = sourcePlacement;
        const previousPage = page;
        page = Math.floor(next.beat / beatsPerPage);
        trackerPosition = next.beat;
        if (!note) {
            selected = noPosition;
            return page !== previousPage;
        }
        selected = note.index;
        const hiddenByTrack = !activeNotes().includes(note);
        if (hiddenByTrack) {
            laneScope = undefined;
            trackList.value = '*';
            placement = sourcePlacement;
        }
        const pitch = midiPitch(note.pitch);
        const hiddenByPitch = pitch > topPitch || pitch <= topPitch - pitchesPerPage;
        if (hiddenByPitch) topPitch = Math.max(pitchesPerPage - 1, Math.min(127, pitch + 5));
        return page !== previousPage || hiddenByTrack || hiddenByPitch;
    }

    function findTrack(score: Inspection) {
        const tracks = tracksOf(score);
        return tracks.find(track => track.name === (trackList.value === '*' ? currentNote()?.track : trackList.value)) ?? tracks[0];
    }

    function lastPage() {
        return Math.floor((song?.score.total_beats ?? 0) / beatsPerPage);
    }
    function changePage(amount: number) {
        if (view.value === 'tracker') {
            pauseTrackerFollow();
            trackerGrid.jump(amount * beatsPerPage);
            return;
        }
        page = Math.max(0, Math.min(lastPage(), page + amount));
        render();
    }
    function changeOctave(amount: number) {
        followPitch = false;
        topPitch = Math.max(pitchesPerPage - 1, Math.min(127, topPitch + amount));
        render();
    }
    function setPlayhead(beat: number) {
        const wasPlaying = head >= 0;
        head = beat;
        if (view.value === 'arrange') arrange.setHead(beat >= 0 ? beat : arrangeHead, false);
        if (view.value === 'tracker') {
            if (wasPlaying !== (beat >= 0)) updateTrackerFollow();
            trackerGrid.playhead(beat, followPlayback.checked && !trackerFollowPaused &&
                !trackerScroll.contains(document.activeElement) && !editor.hasTextFocus());
            return;
        }
        const livePage = Math.floor(beat / beatsPerPage);
        if (beat >= 0 && livePage !== page && view.value !== 'arrange' && followPlayback.checked &&
            !stage.contains(document.activeElement) && !editor.hasTextFocus() && !codeLocation && !drag) {
            page = livePage;
            render();
            return;
        }
        const range = visibleRange();
        if (playhead && view.value === 'piano') {
            for (const { note, element } of pianoSounds) {
                element.toggleAttribute('data-sounding', beat >= note.time && beat < note.time + note.gate);
            }
            playhead.hidden = beat < range.start || beat >= range.end;
            playhead.style.transform = `translateX(${(beat - range.start) * beatWidth}px)`;
        }
    }

    function updateTrackerFollow() {
        returnPlayhead.hidden = view.value !== 'tracker' || !followPlayback.checked || !trackerFollowPaused;
        returnPlayhead.disabled = head < 0;
    }

    function pauseTrackerFollow() {
        if (view.value !== 'tracker' || head < 0 || !followPlayback.checked || trackerFollowPaused) return;
        trackerFollowPaused = true;
        updateTrackerFollow();
    }

    function resumeTrackerFollow() {
        trackerFollowPaused = false;
        updateTrackerFollow();
        if (head >= 0) trackerGrid.playhead(head, true);
    }

    reference.onclick = () => { const note = currentNote(); if (note) selectNote(note, true); };
    required<HTMLButtonElement>('song-prev').onclick = () => changePage(-1);
    required<HTMLButtonElement>('song-next').onclick = () => changePage(1);
    required<HTMLButtonElement>('song-lower').onclick = () => changeOctave(-12);
    required<HTMLButtonElement>('song-higher').onclick = () => changeOctave(12);
    followPlayback.onchange = () => {
        if (view.value === 'tracker') {
            if (followPlayback.checked) resumeTrackerFollow();
            else updateTrackerFollow();
        } else if (followPlayback.checked) setPlayhead(head);
    };
    returnPlayhead.onclick = () => {
        followPlayback.focus({ preventScroll: true });
        resumeTrackerFollow();
    };
    trackList.onchange = () => { midiAdvance = undefined; midiOrigin = 'visual'; codeLocation = undefined; selected = noPosition; placement = undefined; laneScope = undefined; followPitch = true; render(); };
    let previousView = view.value;
    canvas.addEventListener('click', event => {
        if (event.target instanceof Element && event.target.closest('[data-note-index]')) return;
        midiAdvance = undefined;
        midiOrigin = 'visual';
        selected = noPosition;
        pianoBeat = visibleRange().start + Math.max(0, Math.round((event.clientX - canvas.getBoundingClientRect().left) / beatWidth * 4) / 4);
        renderControls();
    }, { signal: events.signal });
    view.onchange = () => {
        midiAdvance = undefined;
        midiOrigin = 'visual';
        if (!view.value) return;
        if (view.value !== previousView) saveWorkspacePreference('view', view.value);
        if (previousView !== 'tracker' && view.value === 'tracker' && trackerReset && !codeLocation && placement === undefined) {
            trackerPosition = page * beatsPerPage;
        }
        if (previousView === 'arrange' && view.value !== 'arrange') arrange.cancelDrag();
        previousView = view.value;
        render();
        document.dispatchEvent(new Event('workspacechange'));
    };
    function showView(name: string, focus = false) {
        options.showTab('editor');
        narrowCode = false;
        view.value = name;
        view.dispatchEvent(new Event('change'));
        showCode();
        if (focus) view.focus();
    }

    function showInstruments(focus = false) {
        options.showTab('instruments', focus);
    }

    function seekArrangement(beat: number) {
        midiAdvance = undefined;
        midiOrigin = 'visual';
        options.arrangeSeek(beat);
        options.midiSelectionChanged?.();
    }

    function focusCode() {
        options.showTab('editor');
        narrowCode = true;
        showCode();
        editor.layout();
        editor.focus();
    }

    function checkMidiOccurrence(column: TrackerColumn, beat: number) {
        if (!song) return false;
        const index = trackerCallAt(column, beat)?.index;
        if (index === undefined) return true;
        for (let call: Placement | undefined = song.placements[index]; call;
            call = call.parent === undefined ? undefined : song.placements[call.parent]) {
            if (call.generated || song.placements.filter(placement => placement.track === call!.track).length > 1) {
                say('Use Make Unique before changing this shared occurrence with MIDI.');
                return false;
            }
        }
        return true;
    }

    function applyTrackerEdit(column: TrackerColumn | undefined, take: TimedNote[], deleted: PlottedNote[] = []) {
        let plan: ReturnType<typeof planTrackerEdit>;
        return run(score => {
            plan = planTrackerEdit(source, score, column, take, deleted);
            return plan.edits;
        }, 'Tracker notes updated.', undefined, undefined, (before, after) => validateTrackerEdit(before, after, plan));
    }

    function editTrackerNotes(items: PlottedNote[], change: 'delete' | number | { velocity: number }) {
        if (!items.length) return;
        const voiceCue = items.find(note => quotedCue(note));
        if (voiceCue) {
            selectNote(voiceCue, true);
            say('Edit quoted voice cues in Code.');
            return;
        }
        if (change === 'delete' && view.value === 'tracker') {
            applyTrackerEdit(undefined, [], items);
            return;
        }
        if (items.some(note => note.origin.generated)) {
            selectNote(items.find(note => note.origin.generated)!, true);
            return;
        }
        run(() => {
            const changes = new Map<number, Edit>();
            for (const note of items) {
                const pitch = midiPitch(note.pitch);
                const edit = change === 'delete' ? removeNote(source, offset, note) :
                    noteEdit(source, offset, note, typeof change === 'number'
                        ? { pitch: Math.max(0, Math.min(127, pitch + change)) } : change);
                changes.set(edit.start, edit);
            }
            const edits = [...changes.values()].sort((a, b) => a.start - b.start);
            if (edits.some((edit, index) => index > 0 && edits[index - 1].end > edit.start)) {
                throw Error('Edit the selected chord together in Code.');
            }
            return edits;
        }, 'Notes updated.');
    }

    canvas.addEventListener('keydown', event => {
        if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete', 'F2'].includes(event.key)) return;
        const index = Number((event.target as HTMLElement).dataset.noteIndex);
        const note = notes.find(item => item.index === index);
        if (!note) return;
        event.preventDefault();
        if (quotedCue(note) || note.origin.generated || event.key === 'F2') { selectNote(note, true); return; }
        if (event.key === 'Delete') { editTrackerNotes([note], 'delete'); return; }
        const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
        const direction = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : -1;
        run(() => {
            const plan = snapshot!.document.note_move(note.index);
            try {
                const pitch = midiPitch(note.pitch) + (vertical ? direction * (event.shiftKey ? 12 : 1) : 0);
                return (plan.exact(plan.snapped_delta(vertical ? 0 : direction * .25), Math.max(0, Math.min(127, pitch))) as MovePreview).edits;
            } finally { plan.free(); }
        }, 'Note moved.');
    });

    function recordingTarget(beat: number): RecordingTarget | undefined {
        if (!revisionIsCurrent()) refresh();
        if (!song || !editAllowed() || !required('panel-instruments').hidden) return;
        if (view.value === 'tracker') {
            const column = trackerGrid.activeLane();
            const call = column && trackerCallAt(column, beat);
            if (call && !song.placements[call.index].generated) {
                return { track: song.placements[call.index].track, placement: call.index, instrument: column.instrument.key, voice: column.voice ?? undefined };
            }
            say('Set the play position inside an editable call in the selected Tracker column.');
            return;
        }
        const name = trackList.value !== '*' ? trackList.value : findTrack(song)?.name;
        const indexes = calls.map((call, index) => ({ call, index })).filter(({ call, index }) =>
            call.name === name && (!laneScope || call.lane === laneScope) && !song!.placements[index]?.generated);
        const selectedTarget = indexes.find(({ index }) => index === placement);
        const atTime = indexes.find(({ call }) => call.start <= beat && call.end > beat);
        const found = selectedTarget && selectedTarget.call.start <= beat && selectedTarget.call.end >= beat
            ? selectedTarget : atTime ?? (indexes.length === 1 ? indexes[0] : undefined);
        if (found && name) return { track: name, placement: found.index };
        say('Select an editable track call at the current position.');
    }

    function drawRecording() {
        canvas.querySelectorAll('.piano-recording-note').forEach(note => note.remove());
        const { start, end } = visibleRange();
        const target = recordingPreview?.target;
        const note = target && notes.find(event => event.origin.placement === target.placement);
        trackerGrid.preview(candidate => target?.instrument ? trackerLayout?.columnFor(target.instrument, target.placement, candidate.pitch) :
            note && trackerLayout?.lookup(note), recordingPreview?.take ?? []);
        if (!recordingPreview || view.value !== 'piano') return;
        for (const note of recordingPreview.take) {
            const row = topPitch - note.pitch;
            if (note.beat < start || note.beat >= end || row < 0 || row >= pitchesPerPage) continue;
            const marker = document.createElement('span');
            marker.className = 'piano-recording-note';
            marker.setAttribute('aria-hidden', 'true');
            marker.textContent = pitchName(note.pitch);
            marker.style.left = (note.beat - start) * beatWidth + 'px';
            marker.style.top = row * rowHeight + 'px';
            marker.style.width = Math.max(24, Math.min(note.length, end - note.beat) * beatWidth) + 'px';
            canvas.append(marker);
        }
    }
    function showRecording(target: RecordingTarget | undefined, take: TimedNote[]) {
        recordingPreview = target && take.length ? { target, take } : undefined;
        drawRecording();
    }

    function recordingInstrument(target?: RecordingTarget) {
        const score = song;
        const matchesInstrument = (event: PlottedNote) => !score || !target?.instrument || instrumentKey(score, event) === target.instrument;
        const note = target ? notes.find(event => {
            const index = event.origin.placement;
            return index !== undefined && (recordingOwners[index] ?? index) === target.placement && matchesInstrument(event);
        }) ?? (target.instrument ? notes.find(matchesInstrument) : undefined) : currentNote();
        return note?.instrument ?? soundContext()?.binding?.config ?? { waveform: 'triangle' };
    }
    function recordingColumn(target: RecordingTarget) {
        return trackerLayout?.columns.find(item => item.instrument.key === target.instrument &&
            item.calls.some(call => call.index === target.placement));
    }

    function planRecording(base: string, score: Inspection, target: RecordingTarget, take: TimedNote[],
        curves: Curves, allowShared: boolean, column?: TrackerColumn) {
        const automate = Object.keys(curves).length > 0;
        const next = automate ? automationSource(base, score, target.placement, curves, inspectAutomationSource) : base;
        if (!take.length) return { source: next, validate: (_after: Inspection) => {} };
        const destination = automate ? inspectAutomationSource(next) : score;
        const call = destination.placements[target.placement];
        if (!call) throw Error('The recording target is unavailable.');
        if (!automate && !allowShared && score.placements.filter(item => item.track === target.track).length > 1) {
            throw Error('The track function is shared. Choose Apply to shared function or Make Unique.');
        }
        const binding = !automate && target.instrument?.startsWith('const:')
            ? { instrument: target.instrument.slice(6) } : undefined;
        const namedTake = column ? take.map(note => ({ ...note, alias: trackerAlias(column, note.pitch) })) : take;
        const recordingTarget = { ...target, track: call.track };
        return {
            source: applyEdits(next, recordNotes(next, destination, sourceOffsets(next), recordingTarget, namedTake, binding)),
            validate: (after: Inspection) => validateOverdub(destination, after, recordingTarget, take),
        };
    }

    function commitRecording(target: RecordingTarget, take: TimedNote[], version: number, allowShared = false, curves: Curves = {}) {
        if (model.getVersionId() !== version) { say('The source changed. The recorded notes are still available for review.'); return false; }
        let plan: ReturnType<typeof planRecording>;
        const automate = Object.keys(curves).length > 0;
        return run(score => {
            plan = planRecording(source, score, target, take, curves, allowShared, recordingColumn(target));
            return [sourceDifference(source, plan.source)];
        }, automate ? 'Recorded automation saved.' : `Added ${take.length} notes to ${target.track}.`,
        automate ? restoreFolding : undefined, undefined, (_before, after) => plan.validate(after));
    }
    function setRecording(active: boolean) {
        if (active !== recordingLocked) {
            recordingLocked = active;
            editor.updateOptions({ readOnly: active });
            if (active) configuration?.close(false);
            renderControls();
        }
        trackerGrid.setRecording(active);
    }

    function beginLiveTake(target: RecordingTarget, version: number) {
        if (!song || !editAllowed() || model.getVersionId() !== version) return false;
        liveTake = { source, song, current: source, written: false, column: recordingColumn(target) };
        return true;
    }

    function writeLiveTake(target: RecordingTarget, take: TimedNote[], curves: Curves) {
        const session = liveTake;
        if (!session || model.getValue() !== session.current) return false;
        let prepared: Snapshot | undefined;
        try {
            const plan = planRecording(session.source, session.song, target, take, curves, false, session.column);
            const next = plan.source;
            if (next === session.current) return true;
            prepared = compile(next, options.playbackSource?.(next));
            plan.validate(prepared.song);
            const edit = sourceDifference(session.current, next);
            const { lineNumber: startLineNumber, column: startColumn } = model.getPositionAt(edit.start);
            const { lineNumber: endLineNumber, column: endColumn } = model.getPositionAt(edit.end);
            if (!session.written) model.pushStackElement();
            fromVisual = true;
            model.pushEditOperations(null, [{ range: { startLineNumber, startColumn, endLineNumber, endColumn }, text: edit.text }], () => null);
            session.written = true;
            session.current = next;
            const updated = prepared;
            prepared = undefined;
            refresh('', updated);
            return true;
        } catch (error) {
            prepared?.document.free();
            say(String(error));
            return false;
        } finally {
            fromVisual = false;
        }
    }

    function endLiveTake(keep: boolean) {
        const session = liveTake;
        if (!session) return;
        liveTake = undefined;
        if (model.getValue() !== session.current) return;
        if (session.written) {
            model.pushStackElement();
            if (!keep) void model.undo();
        }
        if (keep) options.revisionChanged?.(snapshot);
        return model.getVersionId();
    }

    required<HTMLButtonElement>('song-note-apply').onclick = () => {
        const note = currentNote();
        if (!note || ![pitchField, beatField, gateField, velocityField].every(field => field.reportValidity())) return;
        const pitch = pitchField.valueAsNumber;
        const delta = beatField.valueAsNumber - 1 - note.time;
        const gate = gateField.valueAsNumber, velocity = velocityField.valueAsNumber;
        if (Math.abs(delta) > 0.000001) {
            if (!snapshot || !editAllowed()) return;
            if (Math.abs(gate - note.gate) > 0.000001 || Math.abs(velocity - note.velocity) > 0.000001) {
                say('Apply the beat move first, then change length or velocity.');
                return;
            }
            let plan: NoteMove | undefined;
            try {
                plan = snapshot.document.note_move(note.index);
                const preview = plan.exact(delta, pitch) as MovePreview;
                run(() => preview.edits, 'Note updated.', undefined, { note, preview });
            } catch (error) {
                say(String(error));
            } finally {
                plan?.free();
            }
            return;
        }
        run(() => [noteEdit(source, offset, note, {
            pitch: pitch !== midiPitch(note.pitch) ? pitch : undefined,
            gate: Math.abs(gate - note.gate) > 0.000001 ? gate : undefined,
            velocity: Math.abs(velocity - note.velocity) > 0.000001 ? velocity : undefined,
        })], 'Note updated.');
    };
    required<HTMLButtonElement>('song-note-delete').onclick = () => {
        const note = currentNote();
        if (note) run(() => [removeNote(source, offset, note)], 'Note deleted.');
    };
    add.onclick = () => run(score => {
        const note = currentNote();
        const pitch = note ? midiPitch(note.pitch) - (note.origin.track_shift ?? 0) : 60;
        return [addNote(offset, findTrack(score)!, pitch)];
    }, 'Note added to the phrase.');
    function selectPhrase(name: string, beat?: number) {
        laneScope = undefined;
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
    function editArrangement(subject: number | Phrase, beat: number) {
        let plan: ReturnType<typeof planArrangementEdit>;
        const focusClip = document.activeElement instanceof HTMLElement && arrangeList.contains(document.activeElement);
        run(score => {
            plan = planArrangementEdit(source, score, subject, beat);
            if (!plan.edits.length) arrange.say(plan.phrase.name + ' is already at that position.');
            return plan.edits;
        }, '', () => {
            const hit = song?.placements.findIndex(clip => clip.parent === undefined &&
                clip.track === plan.phrase.name && Math.abs(clip.beat - beat) < 0.00002) ?? -1;
            if (hit >= 0) {
                const clip = arrangeList.querySelector<HTMLButtonElement>('[data-placement="' + hit + '"]');
                clip?.click();
                if (focusClip) clip?.focus({ preventScroll: true });
            }
            arrange.say(plan.phrase.name + (typeof subject === 'number' ? ' moved' : ' placed') + ' at beat ' + beatText(beat + 1) + '.');
        }, undefined, (_before, after) => plan.validate(after), arrange.say);
    }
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
    undo.onclick = () => { if (!recordingLocked) editor.trigger('songwalker-visual', 'undo', null); };
    redo.onclick = () => { if (!recordingLocked) editor.trigger('songwalker-visual', 'redo', null); };
    editor.onDidChangeModelContent(() => {
        midiAdvance = undefined;
        arrange.cancelDrag();
        clearDrag('Move canceled because the source changed.');
        clearTimeout(timer);
        if (codeLocation?.notes.includes(selected)) selected = noPosition;
        codeLocation = undefined;
        paintCodeCursor();
        if (!fromVisual) {
            configuration?.refresh([]);
            renderControls();
            timer = setTimeout(() => refresh(), 130);
        }
    });
    editor.onDidChangeCursorPosition(event => {
        if (fromVisual || !editor.hasTextFocus() && event.source !== 'mouse') return;
        midiAdvance = undefined;
        if (syncCodeCursor(model.getOffsetAt(event.position))) {
            render();
        } else {
            for (const item of stage.querySelectorAll<HTMLElement>('[data-note-index]')) {
                item.setAttribute('aria-pressed', String(Number(item.dataset.noteIndex) === selected));
            }
            paintCodeCursor();
            renderControls();
        }
    });
    editor.onDidFocusEditorText(() => {
        if (fromVisual) return;
        const cursor = editor.getPosition();
        if (cursor) {
            syncCodeCursor(model.getOffsetAt(cursor));
            renderControls();
        }
    });

    function midiEditTarget(refreshNow = false): MidiEditTarget | undefined {
        if (refreshNow && !recordingLocked && !revisionIsCurrent()) refresh();
        if (!song?.source_timing || !editAllowed() || recordingLocked) return;
        const fromCode = midiOrigin === 'code';
        let destination;
        if (midiAdvance) {
            const { beat, target } = midiAdvance;
            destination = visualMidiDestination(source, song, beat, target.placement, target);
        } else if (fromCode) {
            destination = codeMidiDestination(source, song, midiCaret, placement);
        } else if (view.value === 'tracker') {
            const lane = trackerGrid.activeLane();
            const beat = trackerGrid.currentBeat();
            const call = lane && trackerCallAt(lane, beat, true);
            destination = visualMidiDestination(source, song, beat, call?.index);
            if (!call && lane?.track !== '') destination.blocked = 'Choose a Tracker cell in a called track or the Song column.';
        } else if (view.value === 'arrange') {
            const clip = placement === undefined ? undefined : song.placements[placement];
            const beat = clip && (arrangeHead < clip.beat || arrangeHead > clip.end_beat) ? clip.beat : arrangeHead;
            destination = visualMidiDestination(source, song, beat, placement);
        } else if (view.value === 'piano' || view.value === 'events') {
            const note = currentNote();
            const beat = note?.time ?? Math.max(pianoBeat, visibleRange().start);
            const index = note ? note.origin.placement ?? undefined : placement;
            destination = visualMidiDestination(source, song, beat, index);
        } else return;
        return { ...destination, fromCode, version: revision };
    }

    function midiAuditionSelection() {
        if (!song || !revisionIsCurrent()) return;
        const note = midiOrigin === 'code' && !codeLocation?.notes.includes(selected) ? undefined :
            view.value === 'tracker' && midiOrigin === 'visual' ? trackerGrid.currentNote() : currentNote();
        const id = note?.origin.instrument;
        const trackerInstrument = view.value === 'tracker' && midiOrigin === 'visual' ? trackerGrid.activeLane()?.instrument : undefined;
        const sound = id === undefined ? trackerInstrument : song.instruments[id];
        const clip = placement === undefined ? undefined : song.placements[placement];
        const clipNote = clip && midiOrigin === 'visual' && view.value === 'arrange'
            ? notes.find(note => rootPlacement(song!, note.origin.placement) === rootPlacement(song!, placement)) : undefined;
        const clipSound = clipNote?.origin.instrument === undefined ? undefined : song.instruments[clipNote.origin.instrument];
        const binding = sound ?? clipSound;
        return { caret: midiOrigin === 'code' && editAllowed() ? midiCaret : undefined,
            name: binding?.name,
            config: binding?.key === 'default' ? undefined : binding?.config ?? note?.instrument ?? clipNote?.instrument,
            tuning: note?.state?.tuning_pitch ?? clipNote?.state?.tuning_pitch };
    }

    function editMidiChord(target: MidiEditTarget, chord: TimedNote[], advance: MidiAdvance, failure: (message: string) => void) {
        const current = midiEditTarget();
        if (!current || current.version !== target.version || current.fromCode !== target.fromCode ||
            current.at !== target.at || current.beat !== target.beat || current.placement !== target.placement) {
            failure('The MIDI destination changed. Play the chord again.');
            return false;
        }
        const longest = Math.max(...chord.map(note => note.length)) * referenceTempo(song!) / target.tempo;
        const nextBeat = nextMidiBeat(target.beat, advance, longest);
        let earliest = target.at;
        return run(score => {
            const edits = planMidiChord(source, score, target, chord);
            earliest = Math.min(...edits.map(edit => edit.start));
            return edits;
        }, 'MIDI chord updated.', () => {
            if (target.fromCode) {
                const first = model.getValue().slice(earliest).search(/\S/);
                const destination = nextBeat === undefined || !song
                    ? earliest + Math.max(0, first)
                    : visualMidiDestination(source, song, nextBeat, target.placement, target).at;
                fromVisual = true;
                try {
                    const position = model.getPositionAt(destination);
                    editor.setPosition(position);
                    editor.revealPositionInCenterIfOutsideViewport(position);
                } finally { fromVisual = false; }
                syncCodeCursor(destination);
            }
            if (nextBeat === undefined) {
                if (target.fromCode) renderControls();
                return;
            }
            midiAdvance = { beat: nextBeat, target };
            selected = noPosition;
            placement = target.placement;
            page = Math.floor(nextBeat / beatsPerPage);
            pianoBeat = trackerPosition = arrangeHead = nextBeat;
            codeLocation = { beat: nextBeat, placement, notes: [] };
            if (!target.fromCode && view.value === 'tracker') trackerReset = true;
            render();
        }, undefined, (before, after) => validateMidiChord(before, after, target, chord), failure);
    }

    function playbackSnapshot() {
        if (!revisionIsCurrent()) refresh();
        if (!revisionIsCurrent() || !snapshot) throw Error('Resolve the source error before playing.');
        return snapshot;
    }

    function isCurrent(entry: Snapshot) { return revisionIsCurrent() && entry === snapshot; }
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape' && drag) {
            event.preventDefault();
            clearDrag('Move canceled.');
        }
    }, { signal: events.signal, capture: true });
    window.addEventListener('blur', () => clearDrag('Move canceled.'), { signal: events.signal });
    window.addEventListener('resize', () => clearDrag('Move canceled.'), { signal: events.signal });
    function configurationFolds() {
        if (!song || !editAllowed()) return [];
        const ranges: { start: number; end: number }[] = [];
        const keys = new Set<string>(effectFields.map(field => field.key));
        let block: { start: number; end: number } | undefined;
        for (const statement of song.program.statements) {
            const assignment = statement.Assignment;
            if (assignment && keys.has(assignment.target)) {
                const start = model.getPositionAt(offset(assignment.span_start)).lineNumber;
                const end = model.getPositionAt(offset(assignment.span_end)).lineNumber;
                if (block && start <= block.end + 1) block.end = end;
                else {
                    block = { start, end };
                    ranges.push(block);
                }
            } else {
                block = undefined;
            }
        }
        for (const track of tracksOf(song)) {
            for (const statement of track.body) {
                const assignment = statement.Assignment;
                if (assignment?.target !== 'track.automation') continue;
                const start = model.getPositionAt(offset(assignment.span_start)).lineNumber;
                const end = model.getPositionAt(offset(assignment.span_end)).lineNumber;
                if (end > start) ranges.push({ start, end });
            }
        }
        for (const site of configurationSource()?.source.configurations() ?? []) {
            const start = model.getPositionAt(site.start).lineNumber;
            const end = model.getPositionAt(site.end).lineNumber;
            if (end > start) ranges.push({ start, end });
        }
        return ranges.filter(range => range.end > range.start);
    }

    function revealSource(range: { start: number; end: number }) {
        options.showTab('editor');
        if (narrow()) { narrowCode = true; showCode(); }
        editor.layout();
        const start = model.getPositionAt(range.start);
        const end = model.getPositionAt(range.end);
        const lines = configurationFolds().filter(fold => fold.start < start.lineNumber && fold.end >= start.lineNumber)
            .map(fold => fold.start - 1);
        editor.trigger('songwalker-source', 'editor.unfold', { selectionLines: [...lines, start.lineNumber - 1] });
        fromVisual = true;
        try {
            editor.setSelection({ startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column });
            editor.revealPositionInCenterIfOutsideViewport(start);
            editor.focus();
        } finally { fromVisual = false; }
        syncCodeCursor(range.start);
        renderControls();
    }

    function codeOutline() {
        if (!song || !editAllowed()) return [];
        const version = model.getVersionId();
        const outline: { label: string; run: () => void }[] = [];
        function add(label: string, span: { span_start: number; span_end: number }) {
            const range = { start: offset(span.span_start), end: offset(span.span_end) };
            outline.push({
                label: 'Go to ' + label,
                run: () => { if (editAllowed() && model.getVersionId() === version) revealSource(range); },
            });
        }
        const statements = song.program.statements;
        const setup = statements.find(statement =>
            statement.Assignment || statement.ConstDecl || statement.TrackCall?.name === 'library');
        const setupSpan = setup?.Assignment ?? setup?.ConstDecl ?? setup?.TrackCall;
        if (setupSpan) add('setup', setupSpan);
        const start = statements.find(statement => statement.TrackCall && statement.TrackCall.name !== 'library')?.TrackCall;
        if (start) add('song start', start);
        for (const track of tracksOf(song)) add(track.name + '()', track);
        return outline;
    }

    const foldsAction = (id: string) => {
        const selectionLines = configurationFolds().map(range => range.start - 1);
        if (selectionLines.length) editor.trigger('songwalker-source', id, { selectionLines });
    };
    const foldSetting = 'songwalker_fold_configuration';
    const setFolding = (folded: boolean) => {
        foldsAction(folded ? 'editor.fold' : 'editor.unfold');
        configuration?.setInlineFolding(folded);
        try { localStorage.setItem(foldSetting, String(folded)); } catch { /* Preference is optional. */ }
    };
    required<HTMLButtonElement>('song-fold-settings').onclick = () => setFolding(true);
    required<HTMLButtonElement>('song-expand-settings').onclick = () => setFolding(false);
    function restoreFolding() {
        let folded = true;
        try { folded = (localStorage.getItem(foldSetting) ?? String(folded)) === 'true'; } catch { /* Use the initial view. */ }
        if (folded) foldsAction('editor.fold');
        configuration?.setInlineFolding(folded);
    }
    clipNotes.onclick = () => {
        if (placement === undefined || !song) return;
        const clip = song.placements[placement];
        if (!clip) return;
        laneScope = calls[placement]?.lane;
        page = Math.floor(clip.beat / beatsPerPage);
        followPitch = true;
        view.value = 'piano';
        view.dispatchEvent(new Event('change'));
        viewport.focus({ preventScroll: true });
    };
    copyCall.onclick = async () => {
        const call = placement === undefined ? undefined : song?.placements[placement];
        if (!call || !editAllowed()) return;
        try {
            await navigator.clipboard.writeText(source.slice(offset(call.source_start), offset(call.source_end)));
            say('Call copied. Paste it in Code where you want the track to run.');
        } catch {
            revealSource({ start: offset(call.source_start), end: offset(call.source_end) });
            say('Copy the selected call from Code.');
        }
    };
    clipSource.onclick = () => {
        const clip = placement === undefined ? undefined : song?.placements[placement];
        if (clip && editAllowed()) revealSource({ start: offset(clip.source_start), end: offset(clip.source_end) });
    };
    functionSource.onclick = () => {
        const clip = placement === undefined ? undefined : song?.placements[placement];
        const track = clip && song && tracksOf(song).find(track => track.name === clip.track);
        if (track && editAllowed()) revealSource({ start: offset(track.span_start), end: offset(track.span_end) });
    };

    function configurationSource() {
        if (!song || !editAllowed()) return undefined;
        sounds ??= new SoundSource(source, song, notes);
        return { source: sounds, libraries: song.libraries };
    }

    function selectedInstrumentContext(name: string) {
        const context = configurationSource();
        if (!context) return undefined;
        const matches = context.source.configurations().filter(site => site.binding?.name === name);
        const site = matches.find(item => item.kind === 'kit') ?? matches[0];
        const binding = site?.binding;
        if (!site || !binding) return undefined;
        const note = currentNote() ?? (placement === undefined ? undefined :
            notes.find(candidate => candidate.origin.placement === placement));
        const trackBinding = note && context.source.binding(note);
        const canDuplicate = !!trackBinding?.resolved && trackBinding.resolved.range.start === binding.resolved?.range.start;
        return { ...context, site, binding, tracks: context.source.usedBy(binding),
            duplicate: canDuplicate && trackBinding ? () => run(() => context.source.duplicate(trackBinding), 'Instrument copied for this track.') : undefined };
    }

    function selectRackUse(name: string) {
        const id = song?.instruments.findIndex(instrument => instrument.key === 'const:' + name);
        if (id === undefined || id < 0) return false;
        const current = currentNote();
        const note = current?.origin.instrument === id ? current : notes.find(note => note.origin.instrument === id);
        if (!note) return false;
        selectNote(note);
        return true;
    }

    function setRackSolo(name: string, solo: boolean, report: (message: string) => void) {
        return run(() => configurationSource()!.source.setRackSolo(name, solo),
            (solo ? 'Soloed ' : 'Cleared Solo for ') + name + '.', undefined, undefined, undefined, report);
    }

    function setRackMute(name: string, muted: boolean, report: (message: string) => void) {
        return run(() => configurationSource()!.source.setRackMute(name, muted),
            (muted ? 'Muted ' : 'Unmuted ') + name + '.', undefined, undefined, undefined, report);
    }

    function rackGain(name: string, value: number, report: (message: string) => void) {
        return run(() => {
            const target = selectedInstrumentContext(name);
            if (!target) throw Error('This instrument has no editable gain.');
            if (target.site.kind === 'voice') return target.source.voiceEdits(target.site, { gain: value });
            return target.source.changeInstrument(target.binding, 'mixer', value);
        }, '', undefined, undefined, undefined, report, true);
    }

    function endRackGesture() {
        if (rackGesture) editor.pushUndoStop();
        rackGesture = false;
    }

    function moveRackInstrument(name: string, other: string, side: 'before' | 'after', report: (message: string) => void) {
        const signature = (score: Inspection) => JSON.stringify([
            score.score.total_beats,
            score.score.events.flatMap<unknown>(({kind, ...event}) => {
                if ('PresetRef' in kind) return [];
                if (!kind.Note) return [{...event, kind}];
                const { source_start, source_end, instrument, ...note } = kind.Note;
                const { voice_id, chip_id, ...sound } = instrument as typeof instrument & { voice_id?: number; chip_id?: number };
                return [{...event, kind: { Note: {...note, instrument: sound} }}];
            }),
        ]);
        return run(() => configurationSource()!.source.moveRackInstrument(name, other, side),
            'Moved ' + name + ' ' + side + ' ' + other + '.', undefined, undefined, (before, after) => {
                if (signature(before) !== signature(after)) throw Error('This move would change the song. Keep ' + name + ' in its current position.');
            }, error => report('Could not move ' + name + ' ' + side + ' ' + other + '. ' + error));
    }

    function addRackPreset(name: string, reference: string, library?: SampleLibrary, sourceExpression?: string) {
        return run(score => {
            const taken = new Set(score.program.statements.flatMap(statement => [
                ...(statement.ConstDecl ? [statement.ConstDecl.name] : []),
                ...(statement.TrackDef ? [statement.TrackDef.name] : []),
            ]));
            const base = name.replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[A-Z]/, char => char.toLowerCase());
            let id = 'preset_' + (base || 'instrument');
            let suffix = 2;
            while (taken.has(id)) id = 'preset_' + base + '_' + suffix++;
            const known = library && score.libraries?.find(item => item.alias === library.alias);
            if (known && (known.index !== library!.index || known.sha256 !== library!.sha256)) throw Error('A library with this alias already exists.');
            const link = library && !known
                ? 'library(' + [library.alias, library.index, library.sha256].map(value => JSON.stringify(value)).join(', ') + ');\n' : '';
            const expression = sourceExpression ?? 'loadPreset(' + JSON.stringify(reference) + ')';
            return [{ start: 0, end: 0, text: link + 'const ' + id + ' = ' + expression + ';\n' }];
        }, 'Added ' + name + '.');
    }

    function openSelectedInstrument(name: string) {
        const target = selectedInstrumentContext(name);
        if (!target) return false;
        configuration?.open(target.site);
        return true;
    }

    function applySelectedInstrument(edits: Edit[], message: string) {
        return run(() => edits, message, undefined, undefined, undefined, error => { throw Error(error); });
    }

    function samplePreviewTuning() {
        const { song: previewSong } = playbackSnapshot();
        const focused = playbackCall();
        const callIndex = focused ? calls.indexOf(focused) : -1;
        return tuningForSamplePreview(previewSong, notes, currentNote(), callIndex < 0 ? undefined : callIndex);
    }

    function soundContext() {
        const session = configuration?.currentSession();
        if (session && (session.site.kind === 'oscillator' || session.site.kind === 'kit')) {
            return { source: session.source, binding: session.site.binding, libraries: session.libraries };
        }
        const context = configurationSource();
        if (!context) return undefined;
        const note = currentNote() ?? (placement === undefined ? undefined :
            notes.find(note => note.origin.placement === placement));
        return { ...context, binding: note ? context.source.binding(note) : undefined };
    }
    const inspector = mountSoundInspector({
        current: soundContext, reveal: revealSource, choosePreset: options.choosePreset,
        describePreset: options.describePreset,
        canUpgrade: options.canUpgradeKit,
        editInstrument: site => configuration?.open(site),
        inlineMode: () => {
            const kind = configuration?.currentSession()?.site.kind;
            return kind === 'kit' || kind === 'oscillator' ? kind : undefined;
        },
        apply: (edits, message) => run(() => edits, message),
    });
    const trackEffects = mountTrackEffects({
        current: () => {
            if (!song || !editAllowed()) return undefined;
            const note = currentNote();
            const name = note?.track ?? (placement === undefined ? undefined : song.placements[placement]?.track);
            const track = tracksOf(song).find(track => track.name === name);
            return track ? { song, track, source, offset, note } : undefined;
        },
        reveal: revealSource,
        apply: edit => run(() => [edit], 'Track effect chain updated.'),
    });
    configuration = mountConfigurationEditor(editor, {
        current: () => recordingLocked ? undefined : configurationSource(),
        showTab: options.showTab,
        setResizeVisible,
        narrow,
        soundChanged: () => inspector.refresh(),
        restoreLayout: showCode,
        soundEdits: inspector.draftEdits,
        apply: (edits, message, renamedLibrary) => run(() => edits, message, undefined, undefined, (_before, after) => {
            if (renamedLibrary && after.required_presets.some(name => name.startsWith(renamedLibrary + '/'))) {
                throw Error('A computed preset still uses the old library alias. Update its expression in Code first.');
            }
        }, error => { throw Error(error); }),
        showSource: at => {
            options.showTab('editor');
            if (narrow()) narrowCode = true;
            showCode();
            editor.layout();
            const position = model.getPositionAt(at);
            editor.setPosition(position);
            editor.revealLineInCenterIfOutsideViewport(position.lineNumber);
            editor.focus();
        },
        describePreset: options.describePreset,
        listLibrary: options.listLibrary,
        browseCatalog: options.browseCatalog,
        closeCatalog: options.closeCatalog,
        canEditLibrary: options.canUpgradeKit,
        readChipFile: options.readChipFile,
        previewVoice: settings => options.previewVoice(settings, samplePreviewTuning()),
        stopVoice: options.stopVoice,
    });

    clipInstrument.onclick = () => showInstruments(true);

    function assignTrackPreset(name: string) {
        const context = soundContext();
        if (!context?.binding) return;
        if (Object.keys(context.source.kitAliases(context.binding)).length) {
            say('Review the kit upgrade to preserve its hit aliases.');
            return;
        }
        run(() => context.source.replacePreset(context.binding!, name), 'Preset updated.');
    }

    function factoryPresetEdits(library: SampleLibrary, preset: string): Edit[] {
        const context = soundContext();
        if (!editAllowed() || !context?.binding) throw Error('Select a sounding part before applying the preset.');
        return context.source.addPinnedPreset(context.binding, library, preset);
    }

    function applyFactoryPreset(library: SampleLibrary, preset: string) {
        return run(() => factoryPresetEdits(library, preset), 'Preset updated.');
    }

    function applyFactoryMix(mix: Partial<Record<EffectKey, number>>) {
        const context = soundContext();
        if (!context) return false;
        return run(() => context.source.applyMix(mix), 'Mix updated.');
    }

    showCode();
    refresh();
    editor.onDidDispose(() => {
        clearDrag();
        events.abort();
        clearTimeout(timer);
        snapshot?.document.free();
    });
    return { setPlayhead, refresh, playbackSnapshot, showInstruments, showView, focusCode, codeOutline,
        isArranging: () => view.value === 'arrange' && !arrangement.closest('[hidden]'),
        setArrangeHead: (beat: number) => {
            arrangeHead = beat;
            arrange.setHead(beat);
            options.midiSelectionChanged?.();
        },
        midiEditTarget, midiAuditionSelection, editMidiChord,
        phraseSequence: (bpm: number) => {
            const call = playbackCall();
            if (!call || !song) return [];
            const root = calls.indexOf(call);
            const included = new Set<number>();
            song.placements.forEach((item, index) => {
                if (index === root || item.parent !== undefined && included.has(item.parent)) included.add(index);
            });
            return notes.filter(note => note.origin.placement !== undefined && included.has(note.origin.placement)
                && note.time < call.end && note.time + note.gate > call.start).map(note => ({
                start: Math.max(0, note.time - call.start) * 60 / bpm,
                end: (Math.min(call.end, note.time + note.gate) - call.start) * 60 / bpm,
                pitch: midiPitch(note.pitch),
                strength: note.velocity / 127,
            }));
        },
        appendDetectedNotes: (hits: ReadonlyArray<{ start: number; end: number; pitch: number; strength: number }>,
            bpm: number, quantize: boolean) => run(score => {
                const names = new Set(tracksOf(score).map(track => track.name));
                let index = 1;
                while (names.has('detectedNotes' + index)) index++;
                const track = insertPhrase(source, score, 'detectedNotes' + index);
                const notes = hits.map(hit => {
                    const rawBeat = hit.start * bpm / 60;
                    const rawEnd = hit.end * bpm / 60;
                    const beat = quantize ? Math.round(rawBeat * 4) / 4 : rawBeat;
                    const length = quantize ? Math.max(0.25, Math.round(rawEnd * 4) / 4 - beat) : rawEnd - rawBeat;
                    return { beat, length, pitch: hit.pitch, velocity: Math.max(12, Math.round(Math.min(1, hit.strength) * 127)) };
                }).sort((left, right) => left.beat - right.beat || left.pitch - right.pitch);
                let previous = 0;
                const lines: string[] = [];
                for (const note of notes) {
                    const elapsed = beatText(note.beat - previous);
                    if (Number(elapsed) > 0) lines.push('    ' + elapsed);
                    lines.push('    ' + noteToken(note));
                    previous = note.beat;
                }
                track.text = track.text.replace('    track.instrument = Oscillator();\n', match => match + lines.join('\n') + '\n');
                return [track];
            }, 'Detected notes added as one track.'),
        clearArrangeLoop: arrange.clearLoop,
        selectedInstrumentContext, openSelectedInstrument, applySelectedInstrument,
        setRackMute, setRackSolo, rackGain, endRackGesture, moveRackInstrument, addRackPreset, selectRackUse,
        beginLiveTake, writeLiveTake, endLiveTake, isWritingTake: () => liveTake !== undefined,
        recordingLocked: () => recordingLocked, setRecording, revealSource, playbackCall, isCurrent, configurationFolds, restoreFolding,
        resetTracker: () => { trackerReset = true; trackerPosition = 0; trackerFollowPaused = false; },
        closeConfiguration: () => configuration?.close(false), assignTrackPreset, factoryPresetEdits, applyFactoryPreset, applyFactoryMix, soundContext, samplePreviewTuning, recordingTarget, commitRecording,
        trackerKeyPitch: trackerGrid.keyPitch,
        trackerMidiStep: (...args: Parameters<typeof trackerGrid.chordInput>) => view.value === 'tracker' && trackerGrid.chordInput(...args),
        automationPlacement,
        trackerMidiMode: (mode: string) => {
            trackerGrid.resetMidi();
            if (mode === 'replace') trackerGrid.armReplacement();
        }, showRecording, recordingInstrument };
}
