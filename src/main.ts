import { mountWaveImport } from './wave-import';
import { mountSongConvert } from './song-convert';
import { chipExtension, chipSeconds, wrapChipSong } from './chip-convert';
import { detectedPhrase } from './song-recording-edit';
import { mountInstrumentRack, type RackRow } from './instrument-rack';
import { mountRackPresets, type RackPreset } from './rack-presets';
import { mountPianoDock, type PianoZone } from './piano-dock';
import { mountAudioOutput } from './audio-output';
import './vendor/transport-range.js';
import { convertMidiFile } from './midi-file';
import { analyzeEmbeddedSample, autoAnalyzeNewSamples, mountNoteDetection } from './note-detection';
import { mountSongQuality } from './song-quality';
import { mountAudioVisualizer } from './audio-visualizer';
import { mountAuditionCalibration, type CalibrationResult } from './audition-calibration';
import listeningLimiterUrl from './listening-limiter.ts?worker&url';
import type { PeakFrame } from './monitor-plots';
import { mountStudioChat } from './studio-chat';
import { mountWorkspaceWindow } from './workspace-window';
import { factoryArchiveAssets, factoryLibrary, mountSoundBank } from './sound-bank';
import { mountArchiveSampleControls } from './archive-sample-controls';
import { addSampleInstrument, attachPhraseAnalysis, embeddedAnalysisSample, changeSampleMappings, copySampleInstrument, encodeSample, isEditableSampler, sampleZones, writeArchive, sourcePins, type SampleArchiveChange, type SampleMapping } from './archive-samples';
import { NOTE_CONFIDENCE_THRESHOLD, initWasm, inspectSongMetadata, core_version, SongDocument, prepareChipRenders, inspectChipFile, SongPlayer, PresetLoader, PresetBrowser, SongPresetPreparation, openSongArchive, SONG_ARCHIVE_LIMIT, type OpenSongArchive, type PreparePresetOptions, type PresetLoadFallback, type PresetDescriptor, type PresetNode, type SampleLibrary, type SongCatalog } from 'songwalker-js';
import { LANGUAGE_ID } from 'songwalker-js/monaco';
import { applySongSourceTheme, createSongSourceEditor } from './source-editor';
import * as monaco from 'monaco-editor';
import { applyEdits, beatText, DEFAULT_SONG, insertPhrase, instrumentSource, midiPitch, pitchName, sourceOffsets, tracksOf, type Inspection, type Instrument, type VoiceConfig } from './song-edit';
import { mountSongWorkspace, type Snapshot } from './song-workspace';
import { pianoPlayback, playbackOptions, type PlaybackTarget, type TrackCall } from './track-playback';
import { enableRemoteNavigation } from './tv-navigation';
import { localSongId, mountLocalLibrary, readLocalSong, saveLocalDraft } from './local-library';
import { mountSharedPlayer, projectTrack } from './shared-player';
import { mountTabs, mountWorkspaceTabs, readWorkspacePreference, saveWorkspacePreference } from './workspace-tabs';
import { mountMidiRecorder } from './midi-recorder';
import { mountInstrumentEditor, type InstrumentEditorTarget, type InstrumentDraft } from './instrument-editor';
import type { EditorValues } from './instrument-hook';
import { instrumentFields, type InstrumentKey } from './sound-edit';
import { MasteringMeter, normalizationGain, targetLufs, ceilingDbtp } from './mastering';
import { mountSongCommands } from './song-commands';
import type { LoopRange } from './arrangement-controls';

interface NoteEvent {
    time: number;
    kind: {
        Note: {
            pitch: string;
            velocity: number;
            gate: number;
            source_start: number;
            source_end: number;
        };
    };
}

// ── Example song ─────────────────────────────────────────

const EXAMPLE_SONG = __SW_DEFAULT_EXAMPLE__;

// ── LocalStorage persistence ─────────────────────────────

const STORAGE_KEY = import.meta.env.VITE_SONG_STORAGE_KEY;

function loadSource(): string | null {
    try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

function saveSource(source: string): boolean {
    try { localStorage.setItem(STORAGE_KEY, source); return true; } catch { return false; }
}

// ── File API helpers ─────────────────────────────────────

function hasFileSystemAccess(): boolean {
    return 'showOpenFilePicker' in window;
}

async function openFile(): Promise<File | null> {
    if (hasFileSystemAccess()) {
        try {
            const [handle] = await (window as any).showOpenFilePicker({
                types: [{ description: 'Songwalker files', accept: { 'text/plain': ['.sw', '.txt'], 'application/octet-stream': ['.swa', '.spc', '.sp2', '.nsf', '.nsfe', '.vgm', '.vgz', '.gbs', '.hes', '.kss', '.sap', '.ay', '.gym'], 'audio/midi': ['.mid', '.midi'] } }],
            });
            return await handle.getFile();
        } catch {
            return null;
        }
    } else {
        return new Promise((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.sw,.swa,.txt,.mid,.midi,.spc,.sp2,.nsf,.nsfe,.vgm,.vgz,.gbs,.hes,.kss,.sap,.ay,.gym';
            input.oncancel = () => resolve(null);
            input.onchange = async () => {
                const file = input.files?.[0];
                resolve(file ?? null);
            };
            input.click();
        });
    }
}

async function saveFile(source: string | ArrayBuffer, name: string): Promise<boolean> {
    const extension = name.slice(name.lastIndexOf('.'));
    const mime = extension === '.mid' ? 'audio/midi' : typeof source === 'string' ? 'text/plain' : 'application/octet-stream';
    if (hasFileSystemAccess()) {
        try {
            const handle = await (window as any).showSaveFilePicker({
                suggestedName: name,
                types: [{ description: 'SongWalker files', accept: { [mime]: [extension] } }],
            });
            const writable = await handle.createWritable();
            await writable.write(source);
            await writable.close();
        } catch (error) {
            if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
            return false;
        }
    } else {
        const blob = new Blob([source], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return true;
}

// ── Error location markers ───────────────────────────────

/** Parse `[start:end]` from an error message and underline the range in the editor. */
function showErrorLocation(editor: monaco.editor.IStandaloneCodeEditor, msg: string): void {
    const match = msg.match(/\[(\d+):(\d+)\]/);
    if (!match) return;

    const model = editor.getModel();
    if (!model) return;

    const startOffset = parseInt(match[1], 10);
    const endOffset = parseInt(match[2], 10);
    const bytes = new TextEncoder().encode(model.getValue());
    const decoder = new TextDecoder();
    const startPos = model.getPositionAt(decoder.decode(bytes.subarray(0, startOffset)).length);
    const endPos = model.getPositionAt(decoder.decode(bytes.subarray(0, endOffset)).length);

    monaco.editor.setModelMarkers(model, 'songwalker', [
        {
            severity: monaco.MarkerSeverity.Error,
            message: msg.replace(/\s*\[\d+:\d+\]/, ''),
            startLineNumber: startPos.lineNumber,
            startColumn: startPos.column,
            endLineNumber: endPos.lineNumber,
            endColumn: endPos.column,
        },
    ]);

    // Reveal the error location
    editor.revealPositionInCenter(startPos);
}

/** Clear all error markers. */
function clearErrorMarkers(editor: monaco.editor.IStandaloneCodeEditor): void {
    const model = editor.getModel();
    if (model) {
        monaco.editor.setModelMarkers(model, 'songwalker', []);
    }
}

class NoteHighlighter {
    private editor: monaco.editor.IStandaloneCodeEditor;
    private decorations: string[] = [];
    private events: NoteEvent[] = [];
    private player: SongPlayer;
    private rafId: number | null = null;

    constructor(editor: monaco.editor.IStandaloneCodeEditor, player: SongPlayer) {
        this.editor = editor;
        this.player = player;
    }

    /** Set the compiled event list for the current source. */
    setEvents(eventList: any): void {
        this.events = (eventList?.events ?? []).filter(
            (e: any) => e.kind?.Note && e.kind.Note.source_start !== undefined,
        );
    }

    /** Start the highlighting animation loop. */
    start(): void {
        if (this.rafId !== null) return;
        this.tick();
    }

    /** Stop and clear all decorations. */
    stop(): void {
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        this.clearDecorations();
    }

    private tick = (): void => {
        this.rafId = requestAnimationFrame(this.tick);
        if (!this.player.isPlaying) return;

        const currentBeat = this.player.getCurrentBeat();
        const model = this.editor.getModel();
        if (!model) return;

        // Find notes that are currently sounding
        const activeDecos: monaco.editor.IModelDeltaDecoration[] = [];
        for (const evt of this.events) {
            const note = evt.kind.Note;
            const noteStart = evt.time;
            const noteEnd = evt.time + note.gate;
            if (currentBeat >= noteStart && currentBeat < noteEnd) {
                const startPos = model.getPositionAt(note.source_start);
                const endPos = model.getPositionAt(note.source_end);
                activeDecos.push({
                    range: new monaco.Range(
                        startPos.lineNumber,
                        startPos.column,
                        endPos.lineNumber,
                        endPos.column,
                    ),
                    options: {
                        className: 'note-playing',
                        inlineClassName: 'note-playing-inline',
                    },
                });
            }
        }

        this.decorations = this.editor.deltaDecorations(this.decorations, activeDecos);
    };

    private clearDecorations(): void {
        this.decorations = this.editor.deltaDecorations(this.decorations, []);
    }
}

// ── App ──────────────────────────────────────────────────

async function main() {
    try {
        await initWasm();
    } catch (err) {
        const msg = err instanceof WebAssembly.CompileError
            ? `WASM failed to load — the .wasm file may be missing or corrupted. (${err.message})`
            : `WASM initialization failed: ${err}`;
        const statusErrorsEl = document.getElementById('status-errors');
        if (statusErrorsEl) statusErrorsEl.textContent = msg;
        const statusEl = document.getElementById('status');
        if (statusEl) {
            statusEl.removeAttribute('data-idle');
            statusEl.textContent = 'WASM Error';
        }
        console.error('[SongWalker] WASM init failed:', err);
        return; // can't continue without WASM
    }

    // Display core version in the status bar (bottom right)
    const statusVersionEl = document.getElementById('status-version');
    if (statusVersionEl) statusVersionEl.textContent = `core v${core_version()}`;

    const player = new SongPlayer();
    const auditionPlayer = new SongPlayer(player);

    // Inject dynamic CSS for note highlighting
    const highlightStyle = document.createElement('style');
    highlightStyle.textContent = `
        .note-playing {
            background-color: rgba(137, 180, 250, 0.15);
            border-radius: 2px;
        }
        .note-playing-inline {
            color: #f5e0dc !important;
            font-weight: bold;
        }
    `;
    document.head.appendChild(highlightStyle);

    const draft = loadSource();
    const editor = createSongSourceEditor(document.getElementById('editor-container')!, draft ?? EXAMPLE_SONG);

    const presetLoader = new PresetLoader(import.meta.env.VITE_LIBRARY_URL);
    const preparation = new SongPresetPreparation(presetLoader);
    const { activate: showTab, restore: restoreWorkspaceTab } = mountWorkspaceTabs();
    const showSounds = mountTabs(document.querySelector('.sound-mode-tabs')!, 'sound-tab-', () =>
        document.dispatchEvent(new Event('workspacechange')));

    const presetHost = document.getElementById('song-preset-host')!;
    const presetBrowser = new PresetBrowser(presetHost, presetLoader, document.getElementById('preset-btn') ?? undefined);
    let choosingTrackPreset = false;
    let chooseConfigurationPreset: ((name: string) => void) | undefined;
    let openedArchive: OpenSongArchive | undefined;
    let builtInArchive: OpenSongArchive | undefined;
    let activePins = '';
    const archiveRevisions = new Map<string, Uint8Array | undefined>();
    let sampleControls: ReturnType<typeof mountArchiveSampleControls> | undefined;
    let workspacePlayback = (_song: Inspection | undefined, _call: TrackCall | undefined) => {};
    let workspaceMidiSelection = () => {};
    let workspaceRevision = (_snapshot: Snapshot | undefined) => {};
    let refreshInstruments = (_song?: Inspection, _localSpans?: boolean) => {};
    let arrangeLoop: LoopRange | undefined;
    let arrangeCursor = 0;
    let setTimelinePosition = (_beat: number) => {};
    const workspace = mountSongWorkspace(editor, {
        openSampler: reference => {
            if (!isEditableSampler(openedArchive, latestSong?.libraries ?? [], reference)) return false;
            return sampleControls?.openInstrument(reference, editor.getDomNode() ?? undefined) ?? false;
        },
        showTab,
        arrangeSeek: beat => setTimelinePosition(beat),
        arrangeLoop: range => {
            arrangeLoop = range;
            if (player.isPlaying) void compileAndPlay({ mode: 'song', loop: range }, player.getCurrentBeat());
        },
        readChipFile: (path, signal) => chipReader(signal)(path),
        playbackSource: source => openedArchive ? openedArchive.playbackSource(source) : source,
        soundChanged: () => sampleControls?.refresh(),
        midiSelectionChanged: () => workspaceMidiSelection(),
        playbackChanged: (song, call) => workspacePlayback(song, call),
        revisionChanged: snapshot => workspaceRevision(snapshot),
        choosePreset: () => {
            choosingTrackPreset = true;
            presetBrowser.open();
        },
        describePreset: (name, libraries, external) => preparation.describePreset(name, {
            libraries, baseUrl: document.baseURI, ...(external ? undefined : openedArchive?.assetOptions()),
        }),
        canUpgradeKit: () => !openedArchive,
        previewVoice: async (settings, tuning) => {
            pendingAudition?.abort();
            const request = new AbortController();
            pendingAudition = request;
            auditionPlayer.stop();
            await auditionPlayer.unlock();
            if (request.signal.aborted) return;
            await configureOutput(auditionPlayer);
            const { formant_scale: formantScale, ...rest } = settings;
            const fields = Object.entries({ ...rest, formantScale }).map(([key, value]) =>
                `${key}: ${JSON.stringify(value)}`).join(', ');
            await auditionPlayer.playSource(`const voice = Voice({${fields}});
                song.tuningPitch = ${tuning};
                preview(); track preview() {
                    track.instrument = voice;
                    "Take a breath." 3
                    "Hel-"^G4@1.25 1
                    "lo"^A4@1.25 1.25
                }`, '[]');
        },
        stopVoice: () => {
            pendingAudition?.abort();
            auditionPlayer.stop();
        },
        listLibrary: (library, path, editedIndex) => preparation.listLibraryPresets(library, path, {
            baseUrl: document.baseURI, ...(editedIndex ? undefined : openedArchive?.assetOptions()),
        }),
        browseCatalog: choose => {
            choosingTrackPreset = false;
            chooseConfigurationPreset = choose;
            presetBrowser.open();
        },
        closeCatalog: () => {
            if (chooseConfigurationPreset) presetBrowser.close();
            chooseConfigurationPreset = undefined;
        },
    });
    const foldingProvider = monaco.languages.registerFoldingRangeProvider(LANGUAGE_ID, {
        provideFoldingRanges: model => model === editor.getModel() ? workspace.configurationFolds() : [],
    });
    editor.onDidDispose(() => foldingProvider.dispose());
    workspace.restoreFolding();
    enableRemoteNavigation();

    const draftStatus = document.getElementById('song-draft-status')!;
    const editVersion = () => editor.getModel()!.getAlternativeVersionId();
    const switchDialog = document.querySelector<HTMLDialogElement>('#song-switch-dialog')!;
    const switchMessage = document.getElementById('song-switch-message')!;
    const playerTitle = document.getElementById('song-player-title')!;
    let project = { id: localSongId(), name: draft === null ? 'First Groove' : 'Recovered draft' };
    playerTitle.textContent = project.name;
    let replacingSource = false;
    let lastSavedVersion = draft === null ? editVersion() : undefined;
    let draftTimer: number | undefined;
    let draftWrite: Promise<boolean> | undefined;
    const saves = new Set<Promise<unknown>>();
    function trackSave<T>(save: () => Promise<T>) {
        const pending = save().finally(() => { saves.delete(pending); });
        saves.add(pending);
        return pending;
    }
    function updateDraftStatus(message: string) {
        if (draftStatus.textContent !== message) draftStatus.textContent = message;
    }
    function readProjectContent() {
        const source = editor.getValue();
        return openedArchive ? { archive: openedArchive.save(source) } : { source };
    }
    function markCurrentDraftSaved(savedProject: typeof project, version: number) {
        if (project !== savedProject || editVersion() !== version) return false;
        lastSavedVersion = version;
        updateDraftStatus('');
        return true;
    }
    async function saveProjectDraft() {
        if (draftWrite) await draftWrite;
        if (lastSavedVersion === editVersion()) return true;
        const saving = project;
        const version = editVersion();
        const pending = trackSave(async () => {
            try {
                await saveLocalDraft(saving.id, saving.name, readProjectContent());
                void localLibrary.refresh();
                return markCurrentDraftSaved(saving, version);
            } catch {
                if (project === saving && editVersion() === version) {
                    updateDraftStatus('Autosave failed. Export this song or save to My Songs to keep your edits.');
                }
                return false;
            }
        });
        draftWrite = pending;
        try { return await pending; }
        finally { if (draftWrite === pending) draftWrite = undefined; }
    }
    function scheduleProjectSave() {
        clearTimeout(draftTimer);
        if (replacingSource || switchDialog.open || workspace.isWritingTake() || lastSavedVersion === editVersion()) return;
        draftTimer = window.setTimeout(() => void saveProjectDraft(), 1000);
    }
    async function confirmSongChange(next: string) {
        if (switchDialog.open) return false;
        if (workspace.recordingLocked()) {
            showStatusError('Stop recording before switching songs.');
            return false;
        }
        const leaving = project;
        if (saves.size) await Promise.allSettled([...saves]);
        if (project !== leaving || switchDialog.open || workspace.recordingLocked()) return false;
        if (lastSavedVersion === editVersion()) return true;
        clearTimeout(draftTimer);
        switchMessage.textContent = 'Save changes to ' + project.name + ' before opening ' + next + '?';
        switchDialog.returnValue = 'stay';
        const choice = await new Promise<string>(resolve => {
            switchDialog.addEventListener('close', () => resolve(switchDialog.returnValue), { once: true });
            switchDialog.showModal();
        });
        if (choice === 'discard') return true;
        if (choice === 'save') {
            if (await saveProjectDraft()) return true;
            showStatusError('Could not save the current song. Its edits are still open.');
        } else {
            scheduleProjectSave();
        }
        return false;
    }

    // Auto-save on change
    editor.onDidChangeModelContent(() => {
        const source = editor.getValue();
        if (archiveRevisions.size) {
            const pins = sourcePins(source);
            if (pins !== activePins && archiveRevisions.has(pins)) {
                stop();
                cancelExamplePreparation();
                builtInArchive = undefined;
                openedArchive?.free();
                const bytes = archiveRevisions.get(pins);
                openedArchive = bytes && openSongArchive(bytes);
                activePins = pins;
                saveBtn.textContent = openedArchive ? 'Download .swa' : 'Export .sw';
            }
        }
        if (!openedArchive) saveSource(source);
        if (!replacingSource) {
            updateDraftStatus(editVersion() === lastSavedVersion ? '' : 'Unsaved edits');
            scheduleProjectSave();
        }
    });

    // Listening gain is downstream of the song renderer. It does not affect exports.
    const volume = document.querySelector<HTMLInputElement>('#song-volume')!;
    const auditionLevel = document.querySelector<HTMLInputElement>('#song-audition-level')!;
    const auditionLevelValue = document.getElementById('song-audition-level-value')!;
    const transportRange = globalThis.ClevertreeTransportRange;
    for (const slider of [volume, auditionLevel]) {
        transportRange.bind(slider, { amount: transportRange.VOLUME_STEP_RATIO * 100 });
    }
    const volumePreference = STORAGE_KEY + '_listening_volume';
    const auditionLevelPreference = STORAGE_KEY + '_audition_level';
    const outputs = new Map<SongPlayer, GainNode>();
    try {
        for (const [slider, key] of [[volume, volumePreference], [auditionLevel, auditionLevelPreference]] as const) {
            const saved = localStorage.getItem(key);
            if (saved !== null && saved.trim() && Number.isFinite(Number(saved))) slider.value = saved;
        }
    } catch { /* Session only. */ }
    const attachAudioOutput = mountAudioOutput(STORAGE_KEY + '_audio_output', async () => {
        await player.unlock();
        return player.getAnalyser()!.context as AudioContext;
    });
    let mixAnalyser: AnalyserNode | undefined;
    let listeningBus: GainNode | undefined;
    const listeningLimiter = document.querySelector<HTMLInputElement>('#song-listening-limiter')!;
    const limiterStatus = document.querySelector<HTMLElement>('#song-listening-limiter-status')!;
    const limiterPreference = STORAGE_KEY + '_listening_limiter';
    let limiterParameter: AudioParam | undefined;
    let limiterReady: Promise<AudioWorkletNode | undefined> | undefined;
    let limiterNode: AudioWorkletNode | undefined;
    let auditionSource: AnalyserNode | undefined;
    const listeningCeilingDbtp = -2;
    const auditionMaximum = Number(auditionLevel.max);
    const auditionGainStatus = document.getElementById('song-audition-gain-status')!;
    let recordListeningPeak: ((frame: PeakFrame) => void) | undefined;
    const playbackBoost = document.querySelector<HTMLInputElement>('#song-playback-boost')!;
    const boostStatus = document.getElementById('song-playback-boost-status')!;
    const boostPreference = STORAGE_KEY + '_playback_boost';
    let songMonitor: { analyser: AnalyserNode; level: GainNode; dynamics: DynamicsCompressorNode; boosted: boolean } | undefined;
    function updatePlaybackBoost() {
        const boost = playbackBoost.checked && listeningLimiter.checked && Boolean(limiterParameter);
        const message = playbackBoost.checked && !listeningLimiter.checked ? 'Enable the listening limiter to use playback boost.' :
            playbackBoost.checked && limiterStatus.textContent ? 'Playback boost is unavailable without the listening limiter.' : '';
        if (boostStatus.textContent !== message) boostStatus.textContent = message;
        if (!songMonitor) return;
        const { analyser, level, dynamics, boosted } = songMonitor;
        if (boost !== boosted) {
            analyser.disconnect(boosted ? dynamics : level);
            analyser.connect(boost ? dynamics : level);
            songMonitor.boosted = boost;
        }
        level.gain.setTargetAtTime(volume.valueAsNumber / 100, analyser.context.currentTime, 0.025);
    }

    try {
        playbackBoost.checked = localStorage.getItem(boostPreference) === 'on';
        listeningLimiter.checked = localStorage.getItem(limiterPreference) !== 'off';
    } catch { /* Session only. */ }
    function auditionGain() {
        const allowed = limiterParameter && listeningLimiter.checked ? auditionMaximum : 100;
        return Math.min(auditionLevel.valueAsNumber, allowed) / 100;
    }

    function updateAuditionGain(immediate = false) {
        const percent = auditionLevel.value + '%';
        const extended = auditionLevel.valueAsNumber > 100;
        const allowed = Boolean(limiterParameter && listeningLimiter.checked);
        auditionLevel.setAttribute('aria-valuetext', percent);
        auditionLevelValue.textContent = percent;
        auditionGainStatus.textContent = extended && !allowed ? 'Gain above 100% requires the listening limiter.' : '';
        const output = outputs.get(auditionPlayer);
        if (!output) return;
        const time = output.context.currentTime;
        const gain = volume.valueAsNumber / 100 * auditionGain();
        if (immediate) {
            output.gain.cancelScheduledValues(time);
            output.gain.setValueAtTime(gain, time);
        } else {
            output.gain.setTargetAtTime(gain, time, 0.025);
        }
    }

    function saveAuditionGain() {
        try { localStorage.setItem(auditionLevelPreference, auditionLevel.value); } catch { /* Session only. */ }
    }

    const calibration = mountAuditionCalibration({
        async start() {
            if (!listeningLimiter.checked) throw Error('Enable Limit playback and live audition to calibrate.');
            await auditionPlayer.unlock();
            await configureOutput(auditionPlayer);
            return listeningLimiter.checked ? limiterReady : undefined;
        },
        apply(percent) {
            auditionLevel.value = String(percent);
            updateAuditionGain();
            saveAuditionGain();
        },
        ceiling: listeningCeilingDbtp,
        maximum: auditionMaximum,
    });

    playbackBoost.onchange = () => {
        updatePlaybackBoost();
        try { localStorage.setItem(boostPreference, playbackBoost.checked ? 'on' : 'off'); } catch { /* Session only. */ }
    };
    listeningLimiter.onchange = () => {
        const enabled = listeningLimiter.checked;
        const now = listeningBus?.context.currentTime ?? 0;
        limiterParameter?.cancelScheduledValues(now);
        if (enabled) limiterParameter?.setValueAtTime(1, now);
        else calibration.cancel('Calibration canceled because the listening limiter was turned off.');
        updatePlaybackBoost();
        updateAuditionGain(!enabled);
        // Drain boosted samples from the lookahead buffer before bypassing protection.
        if (!enabled) limiterParameter?.setValueAtTime(0, now + 0.012);
        try {
            localStorage.setItem(limiterPreference, enabled ? 'on' : 'off');
        } catch { /* Session only. */ }
    };

    updatePlaybackBoost();
    updateAuditionGain();

    async function connectListeningLimiter(bus: GainNode, analyser: AnalyserNode, context: AudioContext) {
        try {
            if (!context.audioWorklet) throw Error('AudioWorklet unavailable');
            await context.audioWorklet.addModule(listeningLimiterUrl);
            const limiter = new AudioWorkletNode(context, 'songwalker-listening-limiter', {
                numberOfInputs: 2,
                channelCount: 2,
                channelCountMode: 'explicit',
                outputChannelCount: [2],
                parameterData: { enabled: Number(listeningLimiter.checked) },
                processorOptions: { ceilingDbtp: listeningCeilingDbtp },
            });
            limiter.port.onmessage = (event: MessageEvent<PeakFrame | CalibrationResult>) => {
                if ('kind' in event.data) calibration.accept(event.data);
                else recordListeningPeak?.(event.data);
            };
            auditionSource?.connect(limiter, 0, 1);
            bus.connect(limiter).connect(analyser);
            bus.disconnect(analyser);
            limiterNode = limiter;
            limiterParameter = limiter.parameters.get('enabled');
            updatePlaybackBoost();
            updateAuditionGain();
            return limiter;
        } catch {
            limiterStatus.textContent = 'The listening limiter is unavailable in this browser.';
            updatePlaybackBoost();
            updateAuditionGain();
            return undefined;
        }
    }
    function configureOutput(target = player) {
        const analyser = target.getAnalyser();
        if (!analyser) return Promise.resolve();
        const context = analyser.context as AudioContext;
        const level = volume.valueAsNumber / 100 * (target === auditionPlayer ? auditionGain() : 1);
        let output = outputs.get(target);
        if (!output) {
            output = context.createGain();
            output.gain.value = level;
            analyser.disconnect(context.destination);
            if (!mixAnalyser) {
                mixAnalyser = context.createAnalyser();
                mixAnalyser.fftSize = 1024;
                mixAnalyser.connect(context.destination);
                listeningBus = context.createGain();
                listeningBus.connect(mixAnalyser);
                limiterReady = connectListeningLimiter(listeningBus, mixAnalyser, context);
            }
            analyser.connect(output).connect(listeningBus!);
            outputs.set(target, output);
            if (target === player) {
                const dynamics = context.createDynamicsCompressor();
                // Web Audio already applies automatic makeup gain for this curve.
                dynamics.threshold.value = -20;
                dynamics.knee.value = 6;
                dynamics.ratio.value = 2;
                dynamics.attack.value = 0.015;
                dynamics.release.value = 0.18;
                dynamics.connect(output);
                songMonitor = { analyser, level: output, dynamics, boosted: false };
            } else {
                auditionSource = analyser;
                if (limiterNode) auditionSource.connect(limiterNode, 0, 1);
            }
        }
        if (target === player) updatePlaybackBoost();
        else updateAuditionGain();
        return attachAudioOutput(context);
    }
    function applyListeningVolume() {
        configureOutput();
        configureOutput(auditionPlayer);
    }
    volume.oninput = () => {
        applyListeningVolume();
        shared?.player.setListeningVolume(volume.valueAsNumber / 100);
    };
    volume.onchange = () => {
        try { localStorage.setItem(volumePreference, volume.value); } catch { /* Session only. */ }
    };
    auditionLevel.oninput = () => {
        calibration.cancel('Calibration canceled. Audition gain was adjusted manually.');
        updateAuditionGain();
    };
    auditionLevel.onchange = saveAuditionGain;
    const highlighter = new NoteHighlighter(editor, player);

    // UI elements
    const playBtn = document.getElementById('play-btn')!;
    const stopBtn = document.getElementById('stop-btn')!;
    const seek = document.getElementById('song-seek') as HTMLInputElement;
    let bpmForSeek = 120;
    let advancingOnEnd = false;
    let shared: Awaited<ReturnType<typeof mountSharedPlayer>> | undefined;
    let sharedReady: Promise<void> | undefined;
    const seekWheel = transportRange.bind(seek, {
        amount: () => transportRange.SEEK_SECONDS * (paused || player.isPlaying ? bpmForSeek : sourceTempo()) / 60,
        delay: transportRange.SEEK_DELAY_MS,
    });
    const playLabel = document.getElementById('song-play-label')!;
    const openBtn = document.getElementById('open-btn')!;
    const saveBtn = document.getElementById('save-btn')!;
    const voiceArchiveBtn = document.getElementById('voice-archive-btn')!;
    const exportBtn = document.getElementById('export-btn')!;
    const presetBtn = document.getElementById('preset-btn')!;
    const songSelect = document.getElementById('song-select') as HTMLSelectElement;
    const examples = [...songSelect.options];
    const exampleCatalog = __SW_EXAMPLE_CATALOG__ as Record<string, SongCatalog>;
    const examplePlaylist = examples.map(option => projectTrack('example', option.value, option.text, exampleCatalog[option.value]));
    const exampleOpen = document.querySelector<HTMLButtonElement>('#song-example-open')!;
    const exampleQueue = document.querySelector<HTMLButtonElement>('#song-example-queue')!;
    const exampleStatus = document.querySelector<HTMLElement>('#song-example-status')!;
    const exampleEmpty = document.querySelector<HTMLElement>('#song-examples-empty')!;
    const librarySearch = document.querySelector<HTMLInputElement>('#song-library-search')!;
    let selectedExample = '';
    function filterExamples() {
        const query = librarySearch.value.trim().toLocaleLowerCase();
        const matches = examples.filter(option => {
            const catalog = exampleCatalog[option.value];
            return [option.text, catalog?.title, catalog?.artist, catalog?.description, ...catalog?.tags ?? []]
                .some(value => value?.toLocaleLowerCase().includes(query));
        });
        songSelect.replaceChildren(...matches);
        songSelect.value = selectedExample;
        exampleEmpty.hidden = matches.length > 0;
        exampleOpen.disabled = exampleQueue.disabled = !songSelect.value;
    }
    filterExamples();
    librarySearch.addEventListener('input', filterExamples);
    songSelect.addEventListener('change', () => {
        selectedExample = songSelect.value;
        exampleOpen.disabled = exampleQueue.disabled = !selectedExample;
    });

    const statusEl = document.getElementById('status')!;
    const statusErrorsEl = document.getElementById('status-errors')!;
    const statusWarningsEl = document.getElementById('status-warnings')!;
    const fallbackSelect = document.getElementById('sample-fallback') as HTMLSelectElement;
    const fallbackStorageKey = 'songwalker_sample_fallback';
    try {
        const savedFallback = localStorage.getItem(fallbackStorageKey);
        if (savedFallback && Array.from(fallbackSelect.options).some(option => option.value === savedFallback)) {
            fallbackSelect.value = savedFallback;
        }
    } catch { /* The setting still works for the current session. */ }
    fallbackSelect.addEventListener('change', () => {
        try { localStorage.setItem(fallbackStorageKey, fallbackSelect.value); } catch { /* Session only. */ }
    });

    /** Clear all status bar errors/warnings and Monaco markers. */
    function clearStatusErrors() {
        statusErrorsEl.textContent = '';
        statusWarningsEl.textContent = '';
        clearErrorMarkers(editor);
    }

    /** Show an error in the status bar (bottom left) and highlight the source location. */
    function showStatusError(msg: string) {
        statusErrorsEl.textContent = msg;
        showErrorLocation(editor, msg);
    }

    /** Show a warning in the status bar (bottom left). */
    function showStatusWarning(msg: string) {
        statusWarningsEl.textContent = msg;
    }

    /** Convert a preset name to a camelCase variable name. */
    function toVariableName(name: string): string {
        return name
            .replace(/[^a-zA-Z0-9\s]/g, '') // remove non-alphanumeric except spaces
            .trim()
            .split(/\s+/)
            .map((word, i) => i === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
            .join('');
    }

    /** Get the loadPreset reference string from a preset entry path. */
    function getPresetRefString(entry: { path: string; name: string }): string {
        // Path is like "instruments/piano/Acoustic_Grand_Piano/preset.json"
        // We want "LibraryName/Preset Name" format
        const libraryName = presetLoader.findLibraryForEntry(entry as any);
        return libraryName ? `${libraryName}/${entry.name}` : entry.name;
    }

    presetBrowser.onPresetSelect((entry) => {
        // Insert loadPreset code at the top of the file
        const varName = toVariableName(entry.name);
        const presetRef = getPresetRefString(entry);
        if (chooseConfigurationPreset) {
            const choose = chooseConfigurationPreset;
            chooseConfigurationPreset = undefined;
            presetBrowser.close();
            choose(presetRef);
            return;
        }
        if (choosingTrackPreset) {
            choosingTrackPreset = false;
            workspace.assignTrackPreset(presetRef);
            document.getElementById('song-instrument-preset')?.focus();
            return;
        }
        const code = `const ${varName} = loadPreset("${presetRef}");\n`;

        const model = editor.getModel();
        if (model && !workspace.recordingLocked()) {
            // Insert at line 1
            editor.executeEdits('preset-browser', [{
                range: new monaco.Range(1, 1, 1, 1),
                text: code,
            }]);
            // Move cursor after the inserted line
            editor.setPosition({ lineNumber: 2, column: 1 });
        }
    });

    let paused = false;
    let playingSource = '';
    let activeTarget: PlaybackTarget | undefined;
    let activeSnapshot: Snapshot | undefined;
    let activePlaybackSong: Inspection | undefined;
    let playingPitches: ReturnType<typeof pianoPlayback> | undefined;
    let activeDependencies = '';
    let selectedCall: TrackCall | undefined;
    let latestSong: Inspection | undefined;
    const backing = document.querySelector<HTMLSelectElement>('#song-backing')!;
    const audibleStatus = document.getElementById('song-monitor-status')!;
    const auditionBtn = document.querySelector<HTMLButtonElement>('#song-audition')!;
    const callBtn = document.querySelector<HTMLButtonElement>('#song-play-call')!;
    const loopBtn = document.querySelector<HTMLButtonElement>('#song-loop-call')!;
    const playFirst = document.querySelector<HTMLButtonElement>('#song-play-first-call')!;
    const loopFirst = document.querySelector<HTMLButtonElement>('#song-loop-first-call')!;
    const ignoreSolo = document.querySelector<HTMLInputElement>('#song-audition-ignore-solo')!;
    const startBtn = document.querySelector<HTMLButtonElement>('#song-play-start')!;
    const fromBtn = document.querySelector<HTMLButtonElement>('#song-play-from')!;
    const fullMixBtn = document.querySelector<HTMLButtonElement>('#song-play-full')!;
    const playbackOptionsMenu = fromBtn.closest('details')!;
    const playbackOptionsTrigger = playbackOptionsMenu.querySelector('summary')!;
    function closePlaybackOptions(restoreFocus = false) {
        if (restoreFocus || playbackOptionsMenu.contains(document.activeElement)) playbackOptionsTrigger.focus();
        playbackOptionsMenu.open = false;
    }
    playbackOptionsMenu.addEventListener('keydown', event => {
        if (event.key === 'Escape' && playbackOptionsMenu.open) {
            event.preventDefault();
            event.stopPropagation();
            closePlaybackOptions(true);
        }
    });
    playbackOptionsMenu.addEventListener('focusout', event => {
        if (event.relatedTarget instanceof Node && !playbackOptionsMenu.contains(event.relatedTarget)) {
            playbackOptionsMenu.open = false;
        }
    });
    document.addEventListener('pointerdown', event => {
        if (playbackOptionsMenu.open && event.target instanceof Node && !playbackOptionsMenu.contains(event.target)) {
            closePlaybackOptions();
        }
    });
    const backingSetting = 'songwalker_audition_backing';
    const ignoreSoloSetting = 'songwalker_audition_ignore_instrument_solo';
    try { ignoreSolo.checked = localStorage.getItem(ignoreSoloSetting) === 'true'; } catch { /* Session only. */ }
    ignoreSolo.addEventListener('change', () => {
        try { localStorage.setItem(ignoreSoloSetting, String(ignoreSolo.checked)); } catch { /* Session only. */ }
    });

    function isTrackAudition(target?: PlaybackTarget): boolean {
        return target?.mode === 'first' || target?.mode === 'audition' ||
            Boolean(target && 'audition' in target && target.audition);
    }

    function auditionSnapshot(snapshot: Snapshot, target: PlaybackTarget): Snapshot {
        if (!target.ignoreInstrumentSolo) return snapshot;
        const document = snapshot.document.without_instrument_solo();
        try {
            return { ...snapshot, document, song: document.inspection() };
        } catch (error) {
            document.free();
            throw error;
        }
    }
    try { if (localStorage.getItem(backingSetting) === 'quieter') backing.value = 'quieter'; } catch { /* Session only. */ }
    const dependencyKey = (snapshot: Snapshot) => JSON.stringify([snapshot.song.required_presets, snapshot.song.libraries, snapshot.song.kit_bindings]);
    const emptyMutes: ReadonlySet<string> = new Set();
    const mixOptions = (song: Inspection, mode: PlaybackTarget) => playbackOptions(song, mode, emptyMutes, backing.value === 'quieter');
    let pendingPreparation: AbortController | undefined;
    let previewPresets = '';

    function beginPreparation(): AbortController {
        pendingPreparation?.abort();
        pendingPreparation = new AbortController();
        clearStatusErrors();
        return pendingPreparation;
    }

    type ExamplePreparation = {
        archive: OpenSongArchive;
        key: string;
        controller: AbortController;
        result: Promise<string>;
        ready: boolean;
    };
    let examplePreparation: ExamplePreparation | undefined;
    let exampleLoad: AbortController | undefined;

    function cancelExamplePreparation() {
        examplePreparation?.controller.abort();
        examplePreparation = undefined;
        statusEl.removeAttribute('data-example-ready');
    }

    function readPresets(song: Inspection, signal: AbortSignal, archive?: OpenSongArchive, strict = false) {
        if (!presetLoader.getAudioContext()) {
            presetLoader.setAudioContext(new AudioContext({ sampleRate: player.sampleRate }));
        }
        return preparation.prepare(song.required_presets, {
            libraries: song.libraries,
            kitBindings: song.kit_bindings,
            baseUrl: document.baseURI,
            fallback: strict ? 'require-sample' : fallbackSelect.value as PresetLoadFallback,
            signal,
            ...archive?.assetOptions(signal),
        });
    }

    function prepareExample(snapshot: Snapshot, archive: OpenSongArchive) {
        const key = dependencyKey(snapshot);
        if (examplePreparation?.archive === archive && examplePreparation.key === key) return examplePreparation;
        cancelExamplePreparation();
        const controller = new AbortController();
        const song = snapshot.song;
        const result = (async () => {
            if (!song.required_presets.length) return '[]';
            const ready = await readPresets(song, controller.signal, archive, true);
            const missing = ready.substitutions[0];
            if (missing) throw Error(`Could not load ${missing.name} from the example archive. ${missing.reason}`);
            return ready.json;
        })();
        const state = { archive, key, controller, result, ready: false };
        examplePreparation = state;
        void result.then(() => {
            if (examplePreparation !== state) return;
            state.ready = true;
            statusEl.setAttribute('data-example-ready', '');
        }, error => {
            if (examplePreparation === state) showStatusError(String(error));
        });
        return state;
    }

    function chipReader(signal: AbortSignal) {
        const archive = openedArchive;
        return async (path: string) => {
            signal.throwIfAborted();
            if (archive) {
                try { return archive.embeddedFile(path); } catch { /* try the pinned reader */ }
                const { baseUrl, readAsset } = archive.assetOptions(signal);
                const reference = new URL(path, baseUrl).href;
                if (archive.manifest.files.some(asset => asset.reference && new URL(asset.reference, baseUrl).href === reference)) {
                    return new Uint8Array(await readAsset(path, SONG_ARCHIVE_LIMIT, undefined));
                }
            }
            if (/^https:\/\//.test(path)) {
                const response = await fetch(path, { signal });
                if (!response.ok) throw Error(`Could not download chip file ${path}`);
                return new Uint8Array(await response.arrayBuffer());
            }
            throw Error(`Chip file '${path}' is not in the open archive`);
        };
    }

    async function preparePresets(snapshot: Snapshot, request: AbortController) {
        const song = snapshot.song;
        if (openedArchive && openedArchive === builtInArchive) {
            const state = prepareExample(snapshot, openedArchive);
            const notice = state.ready ? undefined : window.setTimeout(() => {
                if (!request.signal.aborted && examplePreparation === state && !state.ready) {
                    showStatusWarning('Preparing samples from the archive…');
                }
            }, 200);
            try {
                const json = await state.result;
                if (!request.signal.aborted) showStatusWarning('');
                return json;
            } finally {
                window.clearTimeout(notice);
            }
        }
        if (!song.required_presets.length) return '[]';
        showStatusWarning(`Preparing ${song.required_presets.length} instrument${song.required_presets.length === 1 ? '' : 's'}…`);
        const result = await readPresets(song, request.signal, openedArchive);
        if (request.signal.aborted) return result.json;
        const instruments = result.substitutions.map(item => item.name);
        showStatusWarning(instruments.length ? `Using fallback for ${instruments.join(', ')}.` : '');
        return result.json;
    }

    const masterAnalyze = document.querySelector<HTMLButtonElement>('#song-master-analyze')!;
    const masterStatus = document.querySelector<HTMLElement>('#song-master-status')!;
    const masterPreset = document.querySelector<HTMLButtonElement>('#song-master-preset')!;
    let pendingMastering: AbortController | undefined;
    let measuredRevision: number | undefined;
    editor.onDidChangeModelContent(() => {
        if (measuredRevision === undefined || measuredRevision === editVersion()) return;
        measuredRevision = undefined;
        if (!pendingMastering) masterStatus.textContent = 'The saved loudness measurement is stale. Analyze the current mix to update it.';
    });

    masterPreset.onclick = () => {
        const applied = workspace.applyFactoryMix({
            'song.masterThreshold': -18, 'song.masterRatio': 2, 'song.masterKnee': 6,
            'song.masterAttack': 0.02, 'song.masterRelease': 0.15, 'song.masterMakeup': 0,
        });
        masterStatus.textContent = applied ? 'Gentle master compression applied. Reanalyze to update the saved gain.'
            : 'A valid, editable song is required.';
    };

    masterAnalyze.onclick = async () => {
        if (pendingMastering) {
            pendingMastering.abort();
            return;
        }
        const request = new AbortController();
        const archive = openedArchive;
        const revision = editVersion();
        pendingMastering = request;
        masterAnalyze.textContent = 'Cancel loudness scan';
        masterStatus.textContent = 'Preparing the song for loudness analysis…';
        try {
            if (workspace.recordingLocked()) throw Error('Stop recording before analyzing the song.');
            const snapshot = workspace.playbackSnapshot();
            const presets = snapshot.song.required_presets.length
                ? (await readPresets(snapshot.song, request.signal, archive, true)).json
                : '[]';
            const checkCurrent = () => {
                request.signal.throwIfAborted();
                if (editVersion() !== revision || openedArchive !== archive || workspace.recordingLocked()) {
                    throw Error('The song changed during the scan. Analyze it again to save gain.');
                }
            };
            checkCurrent();
            const rate = player.sampleRate;
            await prepareChipRenders(snapshot.song.score, rate, chipReader(request.signal), false);
            checkCurrent();
            type MasteringStream = ReturnType<SongDocument['stream']> & { peak_reduction_db(): number };
            const song = snapshot.document as SongDocument & {
                mastering_stream(rate: number, presets: string, gain: number, ceiling?: number): MasteringStream;
            };

            async function scan(gain: number, ceiling?: number) {
                const stream = song.mastering_stream(rate, presets, gain, ceiling);
                const meter = new MasteringMeter(rate);
                try {
                    while (stream.position < stream.frames) {
                        meter.push(stream.next_stereo(4096));
                        await new Promise(resolve => window.setTimeout(resolve, 0));
                        checkCurrent();
                    }
                    return { ...meter.finish(), reduction: stream.peak_reduction_db() };
                } finally {
                    stream.free();
                }
            }

            masterStatus.textContent = 'Analyzing stereo loudness and peaks…';
            const measured = await scan(0);
            let gain = normalizationGain(measured);
            masterStatus.textContent = 'Checking the mastered output…';
            let finished = await scan(gain, ceilingDbtp);
            if (finished.dbtp > ceilingDbtp || finished.reduction > 1.05) {
                gain = Math.floor((gain - Math.max(finished.dbtp - ceilingDbtp, finished.reduction - 1, 0.1)) * 100) / 100;
                finished = await scan(gain, ceilingDbtp);
            }
            if (finished.dbtp > ceilingDbtp || !Number.isFinite(finished.lufs)) {
                throw Error('The mastered result did not pass the loudness and peak checks.');
            }
            const hasSetting = (target: string, value: number) => snapshot.song.score.events.some(({ kind }) =>
                kind.SetProperty?.target === target && Number(kind.SetProperty.value) === value);
            const unchanged = hasSetting('song.masterGainDb', gain) && hasSetting('song.peakCeilingDbtp', ceilingDbtp);
            if (!unchanged && !workspace.applyFactoryMix({ 'song.masterGainDb': gain, 'song.peakCeilingDbtp': ceilingDbtp })) {
                throw Error('The measured gain could not be saved to the song.');
            }
            measuredRevision = editVersion();
            const note = finished.lufs < targetLufs - 0.2 ? ' This mix stays quieter to preserve dynamics.' : '';
            masterStatus.textContent = 'Saved ' + gain.toFixed(2) + ' dB. Measured '
                + finished.lufs.toFixed(1) + ' LUFS, ' + finished.dbtp.toFixed(1) + ' dBTP. Limiter reduction '
                + finished.reduction.toFixed(1) + ' dB.' + note;
        } catch (error) {
            masterStatus.textContent = request.signal.aborted ? 'Loudness scan canceled.'
                : error instanceof Error ? error.message : String(error);
        } finally {
            pendingMastering = undefined;
            masterAnalyze.textContent = 'Analyze & apply gain';
        }
    };

    let pendingAudition: AbortController | undefined;
    async function auditionPreset(reference: string, libraries?: PreparePresetOptions['libraries'],
        signal?: AbortSignal, archive?: OpenSongArchive, pitch?: string, tuning = 440) {
        pendingAudition?.abort();
        const request = new AbortController();
        pendingAudition = request;
        const cancel = () => request.abort();
        if (signal?.aborted) return '';
        signal?.addEventListener('abort', cancel, { once: true });
        auditionPlayer.stop();
        try {
            await auditionPlayer.unlock();
            await configureOutput(auditionPlayer);
            if (request.signal.aborted) return '';
            if (!presetLoader.getAudioContext()) {
                presetLoader.setAudioContext(new AudioContext({ sampleRate: player.sampleRate }));
            }
            const result = await preparation.prepare([reference], {
                libraries, baseUrl: document.baseURI,
                fallback: fallbackSelect.value as PresetLoadFallback,
                ...archive?.assetOptions(request.signal),
                signal: request.signal,
            });
            if (request.signal.aborted) return '';
            await auditionPlayer.playSource(
                `const sound = loadPreset(${JSON.stringify(reference)});
                song.tuningPitch = ${tuning};
                preview(); track preview() { track.instrument = sound; ${pitch ? pitch + '*72@1 2' : 'C4*53@0.7 0.75 G4*49@0.85 1.25'} }`,
                result.json,
            );
            return result.substitutions.length ? 'Preview is using a fallback instrument.' : 'Playing preview.';
        } catch (error) {
            if (request.signal.aborted) return '';
            throw error;
        } finally {
            signal?.removeEventListener('abort', cancel);
        }
    }

    presetBrowser.onPresetPlay(entry => {
        void auditionPreset(getPresetRefString(entry)).catch(error => showStatusError(String(error)));
    });

    function updateMonitorControls() {
        const usable = selectedCall !== undefined && selectedCall.end > selectedCall.start;
        const hasSong = (latestSong?.score.total_beats ?? 0) > 0;
        auditionBtn.disabled = callBtn.disabled = loopBtn.disabled = playFirst.disabled = loopFirst.disabled = !usable;
        startBtn.disabled = fromBtn.disabled = !hasSong;
        const target = activeTarget;
        const isolated = isTrackAudition(target);
        if (!isolated && document.activeElement === fullMixBtn) closePlaybackOptions();
        fullMixBtn.hidden = !isolated;
        loopBtn.setAttribute('aria-pressed', String(target?.mode === 'loop' && selectedCall?.lane === target.call.lane &&
            selectedCall?.occurrence === target.call.occurrence));
        if (!target || target.mode === 'song') {
            audibleStatus.textContent = '';
        } else if (target.mode === 'audition') {
            audibleStatus.textContent = 'Auditioning ' + target.lane.split('/').join(' › ');
        } else if (activePlaybackSong) {
            const range = mixOptions(activePlaybackSong, target).range!;
            const name = (target.mode === 'first' ? target.lane : target.call.lane).split('/').join(' › ');
            const label = target.mode === 'first' ? (target.repeat ? 'Loop first call' : 'Play first call')
                : target.mode === 'loop' ? 'Loop' : 'Call';
            audibleStatus.textContent = `${label} · ${name} · beats ${beatText(range.start + 1)}–${beatText(range.end + 1)}`;
        }
    }

    function changeMonitorMix() {
        if (!activeTarget || !activePlaybackSong) return;
        const options = mixOptions(activePlaybackSong, activeTarget);
        playingPitches = pianoPlayback(activePlaybackSong, options);
        if (activeTarget.mode !== 'first') {
            void player.setMonitorMix(options.mix ?? {}).catch(error => showStatusWarning(String(error)));
        }
    }

    workspacePlayback = (song, call) => {
        latestSong = song;
        selectedCall = call;
        updateMonitorControls();
        if (!player.isPlaying && !paused && song) {
            seek.max = String(Math.max(0.25, song.score.total_beats));
            seek.disabled = song.score.total_beats <= 0;
        }

    };

    backing.addEventListener('change', () => {
        try { localStorage.setItem(backingSetting, backing.value); } catch { /* Session only. */ }
        changeMonitorMix();
    });

    async function compileAndPlay(target: PlaybackTarget = { mode: 'song' }, startBeat?: number) {
        if (exampleLoad) return;
        if (shared?.controls.getState().active && !shared.projectActive()) shared.controls.stop();
        advancingOnEnd = false;
        seekWheel.cancel();
        const request = beginPreparation();
        target = { ...target, ignoreInstrumentSolo: isTrackAudition(target) && ignoreSolo.checked };
        let audition: Snapshot | undefined;
        let snapshot: Snapshot | undefined;
        try {
            snapshot = workspace.playbackSnapshot();
            audition = auditionSnapshot(snapshot, target);
            const options = mixOptions(audition.song, target);
            if (startBeat !== undefined) options.startBeat = startBeat;
            await player.unlock();
            await configureOutput();
            if (request.signal.aborted) return;
            const presetsJson = await preparePresets(audition, request);
            if (request.signal.aborted) return;
            player.chipReader = chipReader(request.signal);
            if (request.signal.aborted) return;
            if (!workspace.isCurrent(snapshot)) {
                showStatusWarning('The song changed while loading. Press Play to hear the current version.');
                return;
            }
            paused = false;
            playingSource = snapshot.source;
            activeSnapshot = snapshot;
            activePlaybackSong = audition.song;
            activeTarget = target;
            activeDependencies = dependencyKey(audition);
            updateMonitorControls();
            options.mix = mixOptions(audition.song, target).mix;
            await player.playDocument(audition.document, presetsJson, options);
            previewPresets = presetsJson;
            if (!request.signal.aborted) {
                changeMonitorMix();
                if (snapshot.source === snapshot.playbackSource) highlighter.start();
            }
        } catch (error) {
            if (!request.signal.aborted) {
                stop();
                showStatusError(String(error));
            }
        } finally {
            if (audition && audition !== snapshot) audition.document.free();
        }
    }

    const quality = mountSongQuality({
        async prepare(snapshot, signal) {
            const reader = chipReader(signal);
            const chips = new Map<string, Uint8Array>();
            const paths = new Set(snapshot.song.score.events.flatMap(event => {
                const path = event.kind.Note?.instrument.chip?.file;
                return path ? [path] : [];
            }));
            const result = await readPresets(snapshot.song, signal, openedArchive, true);
            for (const path of paths) {
                signal.throwIfAborted();
                chips.set(path, await reader(path));
            }
            return { kind: 'render', source: snapshot.playbackSource, rate: player.sampleRate, presets: result.json, chips };
        },
        seek(seconds, snapshot) {
            const tempo = snapshot.song.score.events.find(event =>
                event.kind.SetProperty?.target === 'song.beatsPerMinute')?.kind.SetProperty?.value;
            const bpm = Number(tempo) || 120;
            void compileAndPlay({ mode: 'song' }, seconds * bpm / 60);
        },
        reveal(note, snapshot) {
            const offset = sourceOffsets(snapshot.source);
            workspace.revealSource({ start: offset(note.source_start), end: offset(note.source_end) });
        },
    });
    mountStudioChat(() => {
        showTab('quality', true);
        document.getElementById('qa-render')?.click();
    }, () => showTab('settings', true));
    editor.onDidChangeModelContent(() => quality.change(undefined));
    workspaceRevision = snapshot => {
        quality.change(snapshot);
        refreshInstruments(snapshot?.song, snapshot?.source === snapshot?.playbackSource);
        if (workspace.isWritingTake()) return;
        voiceArchiveBtn.hidden = Boolean(openedArchive) || !snapshot?.song.score.events.some(
            event => event.kind.Note?.instrument.voice_cue,
        );
        if (openedArchive && openedArchive === builtInArchive) {
            if (snapshot) prepareExample(snapshot, openedArchive);
            else cancelExamplePreparation();
        }
        if (!activeTarget || paused || !playingSource || playingSource === snapshot?.source && activeSnapshot === snapshot) return;
        if (!snapshot) {
            if (player.isPlaying) { stop(); showStatusWarning('Playback stopped until the source is valid.'); }
            return;
        }
        const target = activeTarget;
        const position = player.isPlaying ? player.getCurrentBeat() : undefined;
        const request = beginPreparation();
        void (async () => {
            let audition: Snapshot | undefined;
            try {
                audition = auditionSnapshot(snapshot, target);
                const options = mixOptions(audition.song, target);
                const dependencies = dependencyKey(audition);
                const presets = !options.range?.ringOut && dependencies === activeDependencies && player.isPlaying ? undefined
                    : await preparePresets(audition, request);
                if (request.signal.aborted || !workspace.isCurrent(snapshot)) return;
                playingSource = snapshot.source;
                activeSnapshot = snapshot;
                activePlaybackSong = audition.song;
                activeDependencies = dependencies;
                options.mix = mixOptions(audition.song, target).mix;
                updateMonitorControls();
                if (player.isPlaying) await player.replaceDocument(audition.document, options, presets);
                else if (presets !== undefined) await player.playDocument(audition.document, presets, {
                    ...options, startBeat: position ?? options.startBeat,
                });
                if (request.signal.aborted) return;
                changeMonitorMix();
                if (snapshot.source === snapshot.playbackSource) highlighter.start();
            } catch (error) {
                if (!request.signal.aborted) {
                    stop();
                    showStatusWarning(String(error));
                }
            } finally {
                if (audition && audition !== snapshot) audition.document.free();
            }
        })();
    };
    workspace.refresh();

    const instrumentPicker = document.querySelector<HTMLSelectElement>('#song-preview-instrument')!;
    const previewButton = document.querySelector<HTMLButtonElement>('#song-preview-midi')!;
    const previewSource = document.querySelector<HTMLButtonElement>('#song-preview-source')!;
    const instrumentStatus = document.getElementById('song-preview-status')!;
    const instrumentView = document.getElementById('panel-instruments')!;
    const noteDetection = mountNoteDetection({
        append: (notes, quantize) => workspace.appendDetectedNotes(notes, sourceTempo(), quantize),
        selectedNotes: () => workspace.phraseSequence(sourceTempo()),
        async embed(samples, rate) {
            if (workspace.recordingLocked()) throw Error('Stop recording to add a rendered phrase.');
            const version = editVersion();
            const archive = openedArchive;
            const snapshot = workspace.playbackSnapshot();
            const seconds = samples.length / rate;
            const buffer = new AudioBuffer({ length: samples.length, sampleRate: rate, numberOfChannels: 1 });
            buffer.getChannelData(0).set(samples);
            const sample = encodeSample(buffer, 'Rendered Phrase');
            const generated = autoAnalyzeNewSamples() ? await analyzeEmbeddedSample(sample.bytes) : undefined;
            const change = await addSampleInstrument(snapshot.source, archive, snapshot.song.libraries ?? [], sample,
                { low: 60, high: 60, root: 60, cents: 0, fixedPitch: true }, undefined, generated?.analysis, generated?.frames);
            if (version !== editVersion() || archive !== openedArchive || !noteDetection.open()) {
                throw Error('The song changed before the rendered phrase could be added.');
            }
            const existing = new Set(tracksOf(snapshot.song).map(track => track.name));
            let index = 1;
            while (existing.has('renderedPhrase' + index)) index++;
            const track = insertPhrase(change.source, snapshot.song, 'renderedPhrase' + index);
            const length = beatText(seconds * sourceTempo() / 60);
            track.text = track.text.replace('Oscillator();', 'loadPreset(' + JSON.stringify(change.reference) + ');\n    C4@' + length);
            const next = applyEdits(change.source, [track]);
            const staged = openSongArchive(change.bytes);
            try {
                new SongDocument(staged.playbackSource(next)).free();
                applySampleChange({ ...change, source: next, bytes: staged.save(next) });
            } finally {
                staged.free();
            }
        },
        async save(samples, rate, phrase, pitch, analysis) {
            const version = editVersion();
            const archive = openedArchive;
            const snapshot = workspace.playbackSnapshot();
            const beats = samples.length / rate / phrase.config.speed * sourceTempo() / 60;
            const buffer = new AudioBuffer({ length: samples.length, sampleRate: rate, numberOfChannels: 1 });
            buffer.copyToChannel(new Float32Array(samples), 0);
            const sample = encodeSample(buffer, 'Phrase Sampler');
            const change = await addSampleInstrument(snapshot.source, archive, snapshot.song.libraries ?? [],
                sample, { low: 0, high: 127, root: pitch, cents: 0, fixedPitch: false }, phrase, analysis);
            if (version !== editVersion() || archive !== openedArchive || !noteDetection.open() || workspace.recordingLocked()) {
                throw Error('The song changed before the Phrase sampler could be added.');
            }
            const names = new Set([...tracksOf(snapshot.song).map(track => track.name),
                ...snapshot.song.instruments.map(instrument => instrument.name)]);
            let index = 1;
            while (names.has('phraseSampler' + index)) index++;
            const name = 'phraseSampler' + index;
            const preset = 'loadPreset(' + JSON.stringify(change.reference) + ')';
            let next: string;
            if (analysis.confidence >= NOTE_CONFIDENCE_THRESHOLD) {
                next = change.source + '\nconst ' + name + ' = ' + preset + ';\n';
            } else {
                const track = insertPhrase(change.source, snapshot.song, name);
                const note = pitchName(pitch) + '@' + beatText(beats);
                track.text = track.text.replace('Oscillator();', preset + ';\n    ' + note);
                next = applyEdits(change.source, [track]);
            }
            const staged = openSongArchive(change.bytes);
            try {
                new SongDocument(staged.playbackSource(next)).free();
                applySampleChange({ ...change, source: next, bytes: staged.save(next) });
            } finally {
                staged.free();
            }
        },
        recording: workspace.recordingLocked,
    });
    const auditionVisible = () => noteDetection.open() || !instrumentView.closest('[hidden]');
    const bank = __SW_SOUND_BANK__;
    const factory = bank ? factoryLibrary(bank) : undefined;
    type PreviewSound = { id: string; name: string; canonical?: string; config?: Instrument; span?: { start: number; end: number }; factory?: boolean; catalog?: boolean; library?: SampleLibrary; previewNote?: number };
    const sinePreview: PreviewSound = { id: 'fallback:sine', name: 'Sine wave (audition only)', config: { waveform: 'sine' } };
    let previewSounds: PreviewSound[] = [];
    let previewRevision = -1;
    let preferredPreviewId = '';
    let catalogSound: PreviewSound | undefined;
    let auditionRequest = new AbortController();
    type SamplePiano = ReturnType<NonNullable<typeof sampleControls>['piano']>;
    type PreparedPreview = { json: string; reference?: string };
    let preparedPreview: Promise<PreparedPreview> | undefined;
    const pianoNotes = new Set<number>();
    const pianoStarts = new Map<number, Promise<number>>();
    const auditionMidiNotes = new Set<number>();
    const samplesPanel = document.getElementById('sound-samples')!;
    const pianoStatus = document.getElementById('song-piano-audition-status')!;
    let sampleSignature = '';
    let pianoFrame = 0;
    let pianoMapRequest: AbortController | undefined;
    let lastPianoArchive: OpenSongArchive | undefined;
    let lastPianoKey = '';

    function samplePiano() {
        return samplesPanel.closest('[hidden]') ? undefined : sampleControls?.piano();
    }

    function pianoSound(sample?: SamplePiano): PreviewSound {
        if (sample?.reference || sample?.draft) return {
            id: 'sample:' + (sample.reference || sample.name), name: sample.name || sample.reference || 'Sample',
            config: { waveform: 'triangle', preset_ref: sample.reference },
        };
        return auditionVisible() ? catalogSound ?? selectedSound() : midiSound ?? selectedSound();
    }

    function presetPianoZones(preset: PresetDescriptor): PianoZone[] {
        const zones: PianoZone[] = [];
        function visit(node: PresetNode, low = 0, high = 127) {
            if (node.type === 'sampler') {
                for (const zone of node.config.zones) {
                    const triggerLow = Math.max(low, zone.keyRange?.low ?? 0);
                    const triggerHigh = Math.min(high, zone.keyRange?.high ?? 127);
                    if (triggerLow > triggerHigh) continue;
                    const hit = triggerLow === triggerHigh ? preset.kitVoices?.find(voice => voice.note === triggerLow) : undefined;
                    zones.push({ label: hit?.label ?? hit?.id ?? 'Zone ' + (zones.length + 1), low: triggerLow,
                        high: triggerHigh, root: zone.pitch.rootNote, velocity: zone.velocityRange, fixedPitch: zone.pitch.fixedPitch });
                }
            } else if (node.type === 'composite') {
                const split = node.mode === 'split' ? node.splitPoints ?? node.config?.splitPoints : undefined;
                const children = node.mode === 'chain' ? node.children.slice(0, 1) : node.children;
                children.forEach((child, index) => visit(child, Math.max(low, split?.[index - 1] ?? low),
                    Math.min(high, split?.[index] === undefined ? high : split[index] - 1)));
            }
        }
        const node = preset.node ?? preset.graph;
        if (node) visit(node);
        return zones;
    }

    const piano = mountPianoDock(document.getElementById('song-piano-dock')!, {
        note(pitch, on, minimumMs) { routeAudition(pianoNotes, pitch, 96, on, minimumMs); },
        range(index, low, high) { sampleControls?.pianoRange(index, low, high); },
        focusRange() { samplesPanel.querySelector<HTMLElement>('[data-sample=low]')?.focus(); },
        edit() {
            const reference = samplePiano()?.reference ?? pianoSound().config?.preset_ref;
            if (reference) sampleControls?.openInstrument(reference, document.getElementById('song-piano-edit') ?? undefined);
        },
    });

    function refreshPiano() {
        if (pianoFrame) return;
        pianoFrame = requestAnimationFrame(() => {
            pianoFrame = 0;
            const sample = samplePiano();
            updatePianoSample(sample);
            const sound = pianoSound(sample);
            const reference = sound.config?.preset_ref;
            const name = sound.name;
            const libraries = sound.library ? [sound.library] : factory && sound.factory ? [factory] : latestSong?.libraries ?? [];
            const archive = sound.factory || sound.catalog ? undefined : openedArchive;
            const key = JSON.stringify([name, reference, libraries.map(library => [library.alias, library.index, library.sha256]),
                sample?.zones, sample?.selected, sample?.move, sample?.edit, sample?.conflict]);
            if (lastPianoKey === key && lastPianoArchive === archive) return;
            lastPianoKey = key;
            lastPianoArchive = archive;
            pianoMapRequest?.abort();
            const edit = sample?.edit;
            const zones = sample?.zones?.filter(zone =>
                [zone.low, zone.high, zone.root].every(n => Number.isInteger(n) && n >= 0 && n <= 127) && zone.low <= zone.high) ?? [];
            const valid = !sample?.zones || sample.zones.length === zones.length;
            const zone = valid && sample?.selected !== undefined ? zones[sample.selected] : undefined;
            const draftStatus = zone && sample?.move ? `Draft range ${pitchName(zone.low)}–${pitchName(zone.high)}` : undefined;
            const mapping = { name, zones, edit, selected: valid ? sample?.selected : undefined, move: valid && sample?.move,
                status: sample?.conflict || draftStatus };
            piano.show(mapping);
            if (!reference || zones.length || sample?.draft) return;
            const request = new AbortController();
            pianoMapRequest = request;
            void preparation.describePreset(reference, { libraries, baseUrl: document.baseURI,
                signal: request.signal, ...archive?.assetOptions(request.signal) }).then(preset => {
                if (request.signal.aborted) return;
                const zones = presetPianoZones(preset);
                piano.show({ ...mapping, edit: Boolean(zones.length && !sample), zones });
            }).catch(() => {
                if (!request.signal.aborted) piano.show({ ...mapping, status: 'Sample mapping unavailable.' });
            });
        });
    }

    function updatePianoSample(sample: SamplePiano, keepPianoKeys = false) {
        const next = sample ? JSON.stringify([sample.reference, sample.draft ? sample.revision : null]) : '';
        if (next === sampleSignature) return;
        sampleSignature = next;
        clearInstrumentPreview(keepPianoKeys);
    }

    function routeAudition(notes: Set<number>, pitch: number, velocity: number, on: boolean, minimumMs = 0) {
        const dock = notes === pianoNotes;
        const others = dock ? auditionMidiNotes : pianoNotes;
        if (on) {
            const sample = samplePiano();
            updatePianoSample(sample, dock);
            notes.add(pitch);
            const started = others.has(pitch) ? Promise.resolve() : auditionInstrument(pitch, velocity, true, false, sample);
            if (dock) pianoStarts.set(pitch, started.then(() => performance.now()));
            return;
        }

        const start = dock ? pianoStarts.get(pitch) : undefined;
        if (start && minimumMs > 0 && !others.has(pitch)) {
            // Give fast taps and sweeps time to sound after the instrument is ready.
            void start.then(at => {
                window.setTimeout(() => {
                    if (pianoStarts.get(pitch) === start) routeAudition(notes, pitch, 0, false);
                }, Math.max(0, at + minimumMs - performance.now()));
            });
            return;
        }
        if (dock) pianoStarts.delete(pitch);
        if (notes.delete(pitch) && !others.has(pitch)) void auditionInstrument(pitch, velocity, false);
    }
    window.addEventListener('blur', () => {
        for (const pitch of pianoNotes) routeAudition(pianoNotes, pitch, 0, false);
    });
    const instrumentEditor = mountInstrumentEditor(document.getElementById('song-selected-instrument')!, {
        revision: () => editor.getModel()!.getVersionId(),
        changed: () => clearInstrumentPreview(),
    });

    const rack = mountInstrumentRack(
        document.querySelector<HTMLOListElement>('#song-instrument-rack')!,
        document.getElementById('song-selected-instrument')!,
        document.getElementById('song-rack-status')!,
        {
            select(name) {
                rackPresets.close();
                instrumentPicker.value = 'project:' + name;
                instrumentPicker.dispatchEvent(new Event('change'));
            },
            mute: workspace.setRackMute,
            solo: workspace.setRackSolo,
            gain: workspace.rackGain,
            endGain: workspace.endRackGesture,
            move: workspace.moveRackInstrument,
        },
    );

    function builtinPresets(): RackPreset[] {
        const presets = __SW_AUDITION_BANKS__.flatMap(auditionBank => auditionBank.presets.map((preset): RackPreset => ({
            catalog: 'Songwalker', mirrored: 'SNESology', name: preset.name, tags: preset.tags, previewNote: preset.previewNote,
            reference: auditionBank.alias + '/' + preset.name,
            library: { alias: auditionBank.alias, sha256: auditionBank.digest,
                index: new URL(auditionBank.index, document.baseURI).href },
        })));
        if (bank && factory) presets.push(...bank.presets.map((preset): RackPreset => ({
            catalog: 'Songwalker', name: preset.name, tags: preset.tags, reference: bank.alias + '/' + preset.name,
            library: { ...factory, index: new URL(factory.index, document.baseURI).href },
        })));
        return presets;
    }

    const catalogSources: Array<{catalog: 'Songwalker' | 'SNESology'; index: string}> = [
        { catalog: 'SNESology', index: import.meta.env.VITE_SNESOLOGY_CATALOG_URL },
    ];
    if (import.meta.env.VITE_SONGWALKER_CATALOG_URL) {
        catalogSources.push({ catalog: 'Songwalker', index: import.meta.env.VITE_SONGWALKER_CATALOG_URL });
    }
    const rackPresets = mountRackPresets(
        document.getElementById('song-rack-browser')!,
        document.querySelector<HTMLButtonElement>('#song-rack-browse')!,
        builtinPresets(), catalogSources,
        import.meta.env.VITE_SONG_STORAGE_KEY === 'snesology_source' ? 'SNESology' : 'Songwalker',
        {
            async select(preset) {
                showSounds('instruments');
                catalogSound = { id: 'catalog:' + preset.reference, name: preset.name, catalog: true,
                    library: preset.library, previewNote: preset.previewNote, config: preset.config ?? { waveform: 'triangle', preset_ref: preset.reference } };
                selectMidiSound(catalogSound);
                const signal = auditionRequest.signal;
                const unlocking = auditionPlayer.unlock().then(() => configureOutput(auditionPlayer));
                await Promise.all([unlocking, prepareAuditionPreset(catalogSound.config!, catalogSound, undefined, signal)]);
                signal.throwIfAborted();
            },
            clear() {
                if (!catalogSound) return;
                catalogSound = undefined;
                selectMidiSound(selectedSound());
            },
            add: preset => workspace.addRackPreset(preset.name, preset.reference, preset.library,
                preset.config && instrumentSource(preset.config)),
        },
    );

    function clearInstrumentPreview(keepPianoKeys = false) {
        auditionRequest.abort();
        auditionRequest = new AbortController();
        preparedPreview = undefined;
        auditionPlayer.clearNotePreview();
        instrumentStatus.textContent = '';
        pianoStatus.textContent = '';
        previewKeys.clear();
        pianoNotes.clear();
        pianoStarts.clear();
        auditionMidiNotes.clear();
        if (!keepPianoKeys) piano.clear();
    }

    let midiSound: PreviewSound | undefined;
    let midiTuning: number | undefined;
    const previewKeys = new Map<number, symbol>();

    function selectMidiSound(sound?: PreviewSound, tuning?: number) {
        if (!sound?.config) return;
        if (midiSound?.id !== sound.id || midiTuning !== tuning ||
            JSON.stringify(midiSound?.config) !== JSON.stringify(sound.config)) {
            clearInstrumentPreview();
            midiSound = sound;
            midiTuning = tuning;
            rack.setAudition(sound.id.startsWith('project:') ? sound.id.slice('project:'.length) : undefined);
            refreshPiano();
        }
    }

    function followMidiSelection() {
        if (!midiSound) selectMidiSound(selectedSound());
        if (auditionVisible()) {
            selectMidiSound(catalogSound ?? selectedSound());
            return;
        }
        const selection = workspace.midiAuditionSelection();
        if (!selection) return;
        const declaration = selection.caret === undefined ? undefined : previewSounds.find(sound =>
            sound.span && selection.caret! >= sound.span.start && selection.caret! < sound.span.end);
        const before = selection.caret === undefined ? '' : editor.getValue().slice(0, selection.caret);
        const after = selection.caret === undefined ? '' : editor.getValue().slice(selection.caret);
        const identifier = (before.match(/[\p{L}\p{N}_$]+$/u)?.[0] ?? '') + (after.match(/^[\p{L}\p{N}_$]+/u)?.[0] ?? '');
        const named = declaration ?? previewSounds.find(sound => sound.id === 'project:' + identifier) ??
            previewSounds.find(sound => sound.id === 'project:' + selection.name);
        if (named?.config) {
            selectMidiSound(named, selection.tuning);
        } else if (selection.config) {
            selectMidiSound({ id: 'inline', name: selection.name ?? 'Track instrument', config: selection.config }, selection.tuning);
        }
    }

    function selectedSound() {
        const selected = previewSounds.find(sound => sound.id === (preferredPreviewId || instrumentPicker.value) && sound.config);
        if (selected) {
            if (instrumentPicker.value !== selected.id) instrumentPicker.value = selected.id;
            return selected;
        }
        const first = previewSounds.find(sound => sound.config) ?? sinePreview;
        if (previewSounds.length) instrumentPicker.value = first.id;
        return first;
    }

    function renderInstruments(song?: Inspection, localSpans = !openedArchive || editor.getValue() === openedArchive.playbackSource(editor.getValue())) {
        const offset = sourceOffsets(editor.getValue());
        const known = new Map(song?.instruments.filter(instrument => instrument.key.startsWith('const:'))
            .map(instrument => [instrument.name, instrument.config]));
        for (const [index, event] of (song?.score.events ?? []).entries()) {
            const id = song?.origins[index]?.instrument;
            const named = id === undefined ? undefined : song?.instruments[id];
            if (event.kind.Note && named && known.has(named.name) && !known.get(named.name)) {
                known.set(named.name, event.kind.Note.instrument);
            }
        }
        const project: PreviewSound[] = [];
        const canonical = new Map<string, string>();
        for (const statement of song?.program.statements ?? []) {
            const declared = statement.ConstDecl;
            if (!declared) continue;
            const alias = declared.value.Identifier;
            if (!known.has(declared.name) && (!alias || !known.has(alias))) continue;
            const config = known.get(declared.name) ?? (alias ? known.get(alias) : undefined);
            known.set(declared.name, config);
            const definition = alias ? canonical.get(alias) ?? alias : declared.name;
            canonical.set(declared.name, definition);
            project.push({ id: 'project:' + declared.name, name: declared.name, canonical: definition, config,
                span: localSpans ? { start: offset(declared.span_start), end: offset(declared.span_end) } : undefined });
        }
        const published = bank?.presets.map(preset => ({ id: 'factory:' + preset.name, name: preset.name,
            factory: true, config: { waveform: 'triangle', preset_ref: bank.alias + '/' + preset.name } })) ?? [];
        const listed = [...project, ...published];
        const useFallback = !project.some(sound => sound.config);
        const next = useFallback ? [sinePreview, ...listed] : listed;
        const previous = previewSounds.find(sound => sound.id === instrumentPicker.value);
        const key = preferredPreviewId || instrumentPicker.value;
        const names = (sounds: PreviewSound[]) => JSON.stringify(sounds.map(sound => [sound.id, sound.name, Boolean(sound.config)]));
        if (names(next) !== names(previewSounds) || !instrumentPicker.options.length) {
            const group = (label: string, sounds: PreviewSound[]) => {
                const section = document.createElement('optgroup');
                section.label = label;
                section.append(...sounds.map(sound => {
                    const option = new Option(sound.name, sound.id);
                    option.disabled = !sound.config;
                    return option;
                }));
                return section;
            };
            instrumentPicker.replaceChildren(
                ...[project.length ? group('Song instruments', project) : undefined,
                    published.length ? group('Factory presets', published) : undefined,
                    useFallback ? new Option(sinePreview.name, sinePreview.id) : undefined].filter(item => item !== undefined));
            instrumentPicker.value = key;
        }
        previewSounds = next;
        previewRevision = editor.getModel()!.getVersionId();
        const rackRows = project.flatMap((sound): RackRow[] => {
            const instrument = song?.instruments.find(item => item.key === 'const:' + sound.id.slice('project:'.length));
            const config = sound.config;
            if (!instrument || !config) return [];
            const site = workspace.selectedInstrumentContext(instrument.name);
            const gain = site?.site.kind === 'voice' ? config.voice?.gain
                : site?.site.kind === 'oscillator' && site.source.oscillatorFields(site.binding).has('mixer') ? config.mixer ?? 1
                    : undefined;
            return [{ name: instrument.name, muted: instrument.muted ?? false, soloed: instrument.soloed ?? false,
                kind: config.chip ? 'Chip' : config.voice ? 'Voice' : config.preset_ref?.split('/').at(-1) ?? config.waveform,
                gain }];
        });
        rack.update(rackRows, localSpans && !workspace.recordingLocked());
        const current = selectedSound();
        if (!catalogSound && (previous?.id !== current.id ||
            JSON.stringify(previous?.config) !== JSON.stringify(current.config))) clearInstrumentPreview();
        if (!catalogSound && (!midiSound || midiSound.id !== 'inline')) {
            selectMidiSound(next.find(sound => sound.id === midiSound?.id && sound.config) ?? current, midiTuning);
        }
        updatePreviewControls();
        refreshSelectedEditor();
        followMidiSelection();
        refreshPiano();
    }

    function updatePreviewControls() {
        const sound = selectedSound();
        previewSource.disabled = !sound.span;
    }

    function unlockPreviewFromSelection(event: Event) {
        if (!event.isTrusted || !selectedSound()?.config) return;
        void auditionPlayer.unlock().then(() => configureOutput(auditionPlayer))
            .catch(error => { instrumentStatus.textContent = String(error); });
    }
    instrumentPicker.addEventListener('pointerup', unlockPreviewFromSelection);
    instrumentPicker.onchange = event => {
        preferredPreviewId = instrumentPicker.value;
        calibration.cancel('Calibration canceled because the preview instrument changed.');
        selectMidiSound(selectedSound());
        workspaceMidiSelection();
        updatePreviewControls();
        refreshSelectedEditor();
        warmSelectedPreset();
        unlockPreviewFromSelection(event);
    };
    previewSource.onclick = () => {
        const span = selectedSound()?.span;
        if (span) workspace.revealSource(span);
    };
    function refreshSelectedEditor() {
        if (!auditionVisible() || previewRevision !== editor.getModel()!.getVersionId()) return;
        const sound = selectedSound();
        const config = sound.id === sinePreview.id ? undefined : sound.config;
        instrumentEditor.select(config ? sound.id : '', previewRevision, async signal =>
            config ? resolveInstrumentEditor(sound, config, signal) : undefined);
    }

    recordListeningPeak = mountAudioVisualizer({
        analyser: () => player.isPlaying || auditionPlayer.isAuditioning
            ? mixAnalyser : shared?.player.getPlaybackAnalyser() ?? undefined,
        compressorReduction: () => songMonitor?.boosted ? songMonitor.dynamics.reduction : undefined,
        meterUnavailable: () => Boolean(limiterStatus.textContent),
        ceiling: listeningCeilingDbtp,
        audioActive: () => player.isPlaying || auditionPlayer.isAuditioning || Boolean(shared?.controls.getState().playing),
    });

    function sampleMappings(draft: InstrumentDraft): SampleMapping[] {
        return draft.mappings.map(({low, high, root, cents, fixedPitch}) =>
            ({ low: Number(low), high: Number(high), root: Number(root), cents: Number(cents), fixedPitch: fixedPitch === true }));
    }

    function updateDraftSound(config: Instrument, values: EditorValues): Instrument {
        if (config.voice) {
            return { ...config, voice: { ...config.voice, ...values }, voice_cue: { text: 'Ah', pitched: true, call: 0 } };
        }
        if (config.chip) return { ...config, chip: { ...config.chip, ...values } };
        const updates: EditorValues = { ...values };
        for (const field of instrumentFields) {
            if ('config' in field && field.key in updates) {
                updates[field.config] = updates[field.key];
                delete updates[field.key];
            }
        }
        if ('type' in updates) {
            updates.waveform = updates.type;
            delete updates.type;
        }
        return { ...config, ...updates };
    }

    async function resolveInstrumentEditor(sound: PreviewSound, config: Instrument, signal: AbortSignal): Promise<InstrumentEditorTarget> {
        const context = sound.canonical && workspace.selectedInstrumentContext(sound.canonical) || undefined;
        const source = editor.getValue();
        const archive = openedArchive;
        const libraries = latestSong?.libraries ?? [];
        const reference = config.preset_ref;
        const existing = context && sound.canonical ? () => { workspace.openSelectedInstrument(sound.canonical!); } : undefined;
        const samples = reference ? () => sampleControls?.openInstrument(reference, document.activeElement instanceof HTMLElement
            ? document.activeElement : undefined) : undefined;
        const effects = context?.tracks.length && sound.canonical ? () => {
            if (workspace.selectRackUse(sound.canonical!)) showSounds('effects', true);
        } : undefined;
        const result: InstrumentEditorTarget = { name: sound.name, config, existing, duplicate: context?.duplicate,
            tracks: context?.tracks, samples, effects };
        const valid = (request: AbortSignal) => {
            if (request.aborted || signal.aborted || source !== editor.getValue() || archive !== openedArchive ||
                workspace.recordingLocked()) throw Error('The song or selection changed. Reopen the instrument.');
        };
        const sampleMap = reference ? sampleZones(archive, libraries, reference) : [];
        if (context?.site.kind === 'kit') {
            result.template = 'kit';
            result.aliases = context.source.kitAliases(context.binding);
            result.apply = (draft, request) => {
                valid(request);
                if (draft.aliases) workspace.applySelectedInstrument(
                    context.source.changeKitAliases(context.binding, draft.aliases, draft.renamed), sound.name + ' updated.');
            };
            return result;
        }
        if (sampleMap.length && reference) {
            result.detail = 'Edit the key map, tuning and playback for this sampler.';
            return result;
        }
        if (reference && !config.chip && !config.voice) {
            result.detail = 'This sound uses a pinned preset. Use Sample tools for an editable copy of a sampler or view its source.';
            return result;
        }
        const kind = config.chip ? 'chip' : config.voice ? 'voice' : 'oscillator';
        result.template = kind;
        if (kind === 'oscillator') {
            result.fields = Object.fromEntries(instrumentFields.flatMap(field => {
                const key = field.key === 'type' ? 'waveform' : 'config' in field ? field.config : field.key;
                const value = config[key as keyof Instrument];
                return value === undefined ? [] : [[field.key, field.key === 'type' && value === 'saw' ? 'sawtooth' : value]];
            }));
        } else result.fields = { ...(config.voice ?? config.chip) };
        if (kind === 'chip') {
            result.inspectChip = async (file, request) => inspectChipFile(await chipReader(request)(file));
        }
        if (!context || context.site.kind !== kind) {
            result.detail = 'This instrument can be previewed. Open its definition to edit it.';
            return result;
        }
        result.editable = kind === 'oscillator' ? context.source.oscillatorFields(context.binding)
            : context.source.literalConfigurationFields(context.site, kind === 'voice'
                ? ['preset', 'overlap', 'release', 'gain', 'formant_scale', 'breath']
                : ['file', 'mode', 'track', 'sample', 'mute', 'overlap', 'release']);
        result.apply = (draft, request) => {
            valid(request);
            const fields = draft.fields;
            const edits = kind === 'oscillator'
                ? context.source.configureOscillator(context.binding, new Map(Object.entries(fields) as [InstrumentKey, string | number | number[]][]))
                : kind === 'voice'
                    ? context.source.voiceEdits(context.site, fields as Partial<VoiceConfig>)
                    : context.source.chipEdits(context.site, fields);
            if (edits.length) workspace.applySelectedInstrument(edits, sound.name + ' updated.');
        };
        return result;
    }

    refreshInstruments = renderInstruments;
    renderInstruments(latestSong);

    function prepareAuditionPreset(config: Instrument, sound: PreviewSound, draft: ReturnType<typeof instrumentEditor.draft>,
        signal: AbortSignal, sample?: SamplePiano): Promise<PreparedPreview> | undefined {
        let reference = config.preset_ref;
        if (!reference && !config.chip && !sample?.draft) return undefined;
        preparedPreview ??= (async () => {
            if (config.chip) {
                await prepareChipRenders({ events: [{ kind: { Note: { instrument: config } } }] },
                    auditionPlayer.sampleRate, chipReader(signal), false);
            }
            const inspection = latestSong;
            if (!presetLoader.getAudioContext()) {
                presetLoader.setAudioContext(new AudioContext({ sampleRate: auditionPlayer.sampleRate }));
            }
            const archive = openedArchive;
            let staged: OpenSongArchive | undefined;
            if (sample?.draft) {
                if (sample.conflict) throw Error(sample.conflict);
                const change = await sample.draft();
                signal.throwIfAborted();
                reference = change.reference;
                staged = openSongArchive(change.bytes);
            } else if (reference && archive && draft?.mappings.length) {
                const change = await changeSampleMappings(editor.getValue(), archive, inspection?.libraries ?? [], reference, sampleMappings(draft));
                signal.throwIfAborted();
                staged = openSongArchive(change.bytes);
            }
            if (!reference) return { json: '[]' };
            try {
                const stagedDoc = staged ? new SongDocument(staged.playbackSource()) : undefined;
                let libraries = sound.library ? [sound.library] : factory && sound.factory ? [factory] : inspection?.libraries;
                try {
                    if (stagedDoc) libraries = (stagedDoc.inspection() as Inspection).libraries;
                } finally { stagedDoc?.free(); }
                const result = await preparation.prepare([reference], {
                    libraries, kitBindings: sound.factory || sound.catalog || sample?.draft ? undefined : inspection?.kit_bindings,
                    baseUrl: document.baseURI, fallback: 'require-sample', signal,
                    ...(!sound.factory && !sound.catalog ? (staged ?? archive)?.assetOptions(signal) : undefined),
                });
                if (sound.catalog && result.substitutions.length) {
                    throw Error('Preset audio is unavailable. ' + result.substitutions[0].reason);
                }
                return { json: result.json, reference };
            } finally { staged?.free(); }
        })();
        return preparedPreview;
    }

    function warmSelectedPreset() {
        const sound = selectedSound();
        const signal = auditionRequest.signal;
        if (samplePiano() || !sound.config?.preset_ref || preparedPreview) return;
        const pending = prepareAuditionPreset(sound.config, sound, instrumentEditor.draft(), signal);
        pending?.catch(error => {
            if (!signal.aborted && preparedPreview === pending) {
                preparedPreview = undefined;
                instrumentStatus.textContent = String(error);
            }
        });
    }

    async function auditionInstrument(pitch: number, velocity: number, on: boolean, tap = false, sample?: SamplePiano) {
        if (!on) {
            previewKeys.delete(pitch);
            auditionPlayer.releaseMidiNote(pitch);
            return;
        }
        const useEditor = auditionVisible() || tap;
        const sound = sample ? pianoSound(sample) : catalogSound ?? (useEditor ? selectedSound() : midiSound ?? selectedSound());
        const key = Symbol();
        if (!tap) previewKeys.set(pitch, key);
        const original = sound?.config;
        if (!original) return;
        const signal = auditionRequest.signal;
        const tuning = (useEditor ? undefined : midiTuning) ?? workspace.samplePreviewTuning();
        try {
            const draft = !sample && !sound.catalog && useEditor && sound.id !== sinePreview.id ? instrumentEditor.draft() : undefined;
            const config = updateDraftSound(original, draft?.fields ?? {});
            const opening = auditionPlayer.unlock();
            const routing = configureOutput(auditionPlayer);
            const prepared = prepareAuditionPreset(config, sound, draft, signal, sample);
            const [presetData] = await Promise.all([prepared, opening, routing]);
            const presets = presetData?.json;
            if (presetData?.reference) config.preset_ref = presetData.reference;
            if (signal.aborted || !tap && previewKeys.get(pitch) !== key) return;
            if (!tap && !config.chip && !config.voice) {
                const preset = config.preset_ref && presets ? { name: config.preset_ref, json: presets } : undefined;
                auditionPlayer.midiNote(pitch, pitchName(pitch), velocity, JSON.stringify(config), tuning, preset);
            } else {
                await auditionPlayer.playNote(pitchName(pitch), velocity, JSON.stringify(config), presets, tuning);
            }
            if (!signal.aborted) {
                instrumentStatus.textContent = '';
                pianoStatus.textContent = '';
            }
        } catch (error) {
            if (!signal.aborted) {
                preparedPreview = undefined;
                instrumentStatus.textContent = String(error);
                pianoStatus.textContent = String(error);
            }
        }
    }
    previewButton.onclick = () => {
        void auditionInstrument(catalogSound?.previewNote ?? 60, 90, true, true, samplePiano());
    };
    document.addEventListener('workspacechange', () => {
        if (auditionVisible()) refreshSelectedEditor();
        else rackPresets.close();
        workspaceMidiSelection();
        refreshPiano();
    });

    let recordClock = { at: 0, beat: 0, tempo: 120 };
    function sourceTempo() {
        const tempo = latestSong?.score.events.find(event => event.kind.SetProperty?.target === 'song.beatsPerMinute')?.kind.SetProperty?.value;
        return Number(tempo) || player.currentBPM || 120;
    }
    function previewMidi(pitch: number, velocity: number, target?: { track: string; placement: number }) {
        const instrument = workspace.recordingInstrument(target);
        if (!instrument || instrument.preset_ref && !previewPresets) return;
        void player.unlock().then(async () => {
            await configureOutput();
            return player.playNote(pitchName(pitch), velocity, JSON.stringify(instrument), previewPresets || undefined);
        }).catch(error => showStatusWarning(String(error)));
    }
    const recorder = mountMidiRecorder({
        editTarget: workspace.midiEditTarget,
        editChord: workspace.editMidiChord,
        auditionName: () => (midiSound ?? selectedSound())?.name,
        showMidiSettings() {
            showTab('settings');
            const control = document.querySelector<HTMLSelectElement>('#song-midi-input')!;
            (control.disabled ? document.getElementById('song-midi-connect') : control)?.focus();
        },
        findTarget: (position) => {
            const beat = position ?? (player.isPlaying ? player.getCurrentBeat() : seek.valueAsNumber);
            const target = workspace.recordingTarget(beat);
            return target ? { ...target, version: editor.getModel()!.getVersionId(),
                placementBeat: latestSong?.placements[target.placement]?.beat ?? beat } : undefined;
        },
        async start() {
            const beat = player.isPlaying ? player.getCurrentBeat() : seek.valueAsNumber;
            await player.unlock();
            await configureOutput();
            if (!player.isPlaying && (latestSong?.score.total_beats ?? 0) > beat) {
                await compileAndPlay({ mode: 'song', startBeat: beat });
            }
            recordClock = { at: performance.now(), beat: player.isPlaying ? player.getCurrentBeat() : beat, tempo: sourceTempo() };
        },
        position(timestamp) {
            const now = performance.now();
            if (player.isPlaying) recordClock = { at: now, beat: player.getCurrentBeat(), tempo: player.currentBPM };
            return Math.max(0, recordClock.beat + (timestamp - recordClock.at) * recordClock.tempo / 60_000);
        },
        tempo: sourceTempo,
        beginTake: workspace.beginLiveTake,
        updateTake: workspace.writeLiveTake,
        endTake: workspace.endLiveTake,
        auditionVisible,
        auditionNote: (pitch, velocity, on) => {
            if (noteDetection.midi(pitch, velocity, on)) return;
            routeAudition(auditionMidiNotes, pitch, velocity, on);
            piano.indicate(pitch, on);
        },
        auditionControl: (parameter, value) => auditionPlayer.setMidiParameter([], parameter, value),
        clearAudition: () => clearInstrumentPreview(),
        keyPitch: workspace.trackerKeyPitch,
        stepInput: workspace.trackerMidiStep,
        mode: selected => {
            if (selected !== 'audition' && document.querySelector<HTMLSelectElement>('#song-view')?.value !== 'tracker') {
                const view = document.querySelector<HTMLSelectElement>('#song-view')!;
                view.value = 'tracker';
                view.dispatchEvent(new Event('change'));
            }
            workspace.trackerMidiMode(selected);
        },
        commit: (target, take, shared, curves) => workspace.commitRecording(target, take, target.version, shared, curves),
        automate(parameter, value, target) {
            const current = target ?? workspace.automationPlacement();
            const index = current?.placement;
            const placements = index === undefined ? [] : (latestSong?.placements ?? []).flatMap((_placement, id, all) => {
                let ancestor: number | undefined = id;
                while (ancestor !== undefined) {
                    if (ancestor === index) return [id];
                    ancestor = all[ancestor]?.parent;
                }
                return [];
            });
            player.setMidiParameter(placements, parameter, value);
        },
        resetAutomation: () => player.clearMidiParameters(),
        monitor(pitch, velocity, on, target) {
            piano.indicate(pitch, on);
            if (!on) { player.releaseMidiNote(pitch); return; }
            const instrument = workspace.recordingInstrument(target);
            if (instrument?.preset_ref || instrument?.chip || instrument?.voice) {
                previewMidi(pitch, velocity, target);
                return;
            }
            try {
                void configureOutput();
                player.midiNote(pitch, pitchName(pitch), velocity, JSON.stringify(instrument));
            } catch (error) {
                showStatusWarning(String(error));
            }
        },
        recording(active) { workspace.setRecording(active); renderInstruments(latestSong); },
        preview: workspace.showRecording,
    });
    workspaceMidiSelection = () => {
        followMidiSelection();
        recorder.refreshDestination();
    };
    workspaceMidiSelection();

    function openSource(source: string, name: string, id?: string) {
        new SongDocument(source).free();
        const metadata = inspectSongMetadata(source);
        replaceSource(source, { name: metadata.catalog?.title || name, id });
    }

    function openArchive(buffer: ArrayBuffer | Uint8Array, name: string, builtIn = false, id?: string) {
        if (buffer.byteLength >= SONG_ARCHIVE_LIMIT) throw new Error('This archive exceeds the 5 MB download limit.');
        const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        const archive = openSongArchive(bytes);
        let source: string;
        try {
            if (builtIn && archive.manifest.files.some(file => 'external' in file.storage)) {
                throw Error('This example archive contains a linked file.');
            }
            source = archive.source();
            new SongDocument(archive.playbackSource()).free();
        } catch (error) {
            archive.free();
            throw error;
        }
        const metadata = inspectSongMetadata(source);
        replaceSource(source, { name: metadata.catalog?.title || name, id, archive, bytes, builtIn });
    }

    async function readSongFile(file: File): Promise<string | ArrayBuffer> {
        if (file.name.toLowerCase().endsWith('.swa')) {
            if (file.size >= SONG_ARCHIVE_LIMIT) throw new Error('This archive exceeds the 5 MB download limit.');
            return file.arrayBuffer();
        }
        if (file.size > 256 * 1024) throw new Error('This Songwalker source exceeds 256 KiB.');
        return file.text();
    }

    function finishExampleLoad(request = exampleLoad) {
        if (!request || exampleLoad !== request) return;
        request.abort();
        exampleLoad = undefined;
        playBtn.removeAttribute('aria-disabled');
        statusEl.setAttribute('data-idle', '');
        statusEl.textContent = 'Ready';
    }

    async function loadExampleSong(slug: string, initial = false, stillCurrent = () => true) {
        exampleLoad?.abort();
        if (examplePreparation && !examplePreparation.ready) cancelExamplePreparation();
        const request = new AbortController();
        exampleLoad = request;
        const initialRevision = editor.getModel()?.getVersionId();
        const option = examples.find(item => item.value === slug);
        const title = option?.text ?? slug;
        clearStatusErrors();
        playBtn.setAttribute('aria-disabled', 'true');
        statusEl.removeAttribute('data-idle');
        statusEl.textContent = `Loading ${title}…`;
        try {
            const parkedPath = option?.dataset.archivePath;
            const path = __SW_EXAMPLE_PATHS__[slug] ?? (parkedPath &&
                /^songs\/[a-z0-9-]+-[a-f0-9]{16}\.swa$/.test(parkedPath) &&
                parkedPath.startsWith(`songs/${slug}-`) ? parkedPath : undefined);
            if (!path) throw Error(`No archive is available for ${title}.`);
            const url = new URL(path, document.baseURI);
            const resp = await fetch(url, { signal: request.signal });
            if (!resp.ok) throw Error(`Could not load ${title} (HTTP ${resp.status}).`);
            const bytes = await resp.arrayBuffer();
            if (request.signal.aborted || !stillCurrent()) return false;
            if (editor.getModel()?.getVersionId() !== initialRevision || workspace.recordingLocked()) {
                if (!initial) exampleStatus.textContent = 'The project changed during download. Open the example again when ready.';
                return false;
            }
            openArchive(bytes, title, true);
            return true;
        } catch (error) {
            if (!request.signal.aborted) {
                if (!initial) exampleStatus.textContent = String(error);
                showStatusError(String(error));
            }
            return false;
        } finally {
            finishExampleLoad(request);
        }
    }

    // Export as WAV
    async function exportWav() {
        if (exampleLoad) return;
        const request = beginPreparation();
        try {
            const snapshot = workspace.playbackSnapshot();
            const presetsJson = await preparePresets(snapshot, request);
            player.chipReader = chipReader(request.signal);
            if (!request.signal.aborted) {
                const wav = await player.exportWav(snapshot.playbackSource, 'song.wav', presetsJson);
                if (!request.signal.aborted && workspace.isCurrent(snapshot)) quality.exported(snapshot, wav);
            }
        } catch (error) {
            if (!request.signal.aborted) showStatusError(String(error));
        }
    }

    function stop(commitRecording = true) {
        advancingOnEnd = false;
        seekWheel.cancel();
        const inArrange = workspace.isArranging();
        const at = inArrange && (player.isPlaying || paused) ? player.getCurrentBeat() : arrangeCursor;
        if (recorder.isBusy()) recorder.finish(commitRecording);
        pendingPreparation?.abort();
        pendingAudition?.abort();
        clearInstrumentPreview();
        auditionPlayer.stop();
        clearStatusErrors();
        paused = false;
        playingSource = '';
        previewPresets = '';
        activeTarget = undefined;
        activeSnapshot = undefined;
        activePlaybackSong = undefined;
        playingPitches = undefined;
        piano.showPlayback([]);
        player.stop();
        arrangeCursor = inArrange ? at : 0;
        seek.value = String(arrangeCursor);
        workspace.setArrangeHead(arrangeCursor);
        updateMonitorControls();
        highlighter.stop();
    }

    function replaceSource(source: string, options: {
        name: string; id?: string; archive?: OpenSongArchive; bytes?: Uint8Array; builtIn?: boolean;
    }) {
        const { name, id = localSongId(), archive, bytes, builtIn } = options;
        if (workspace.recordingLocked()) {
            showStatusWarning('Stop recording before opening another song.');
            return;
        }
        if (!builtIn) finishExampleLoad();
        clearTimeout(draftTimer);
        workspace.closeConfiguration();
        workspace.resetTracker();
        stop(false);
        midiSound = undefined;
        midiTuning = undefined;
        instrumentPicker.selectedIndex = -1;
        workspace.clearArrangeLoop();
        arrangeCursor = 0;
        seek.value = '0';
        workspace.setArrangeHead(0);
        rackPresets.close();
        rack.collapse();
        preferredPreviewId = '';
        instrumentPicker.value = '';
        const resetHistory = archiveRevisions.size > 0 || archive !== undefined;
        archiveRevisions.clear();
        activePins = sourcePins(source);
        if (bytes) archiveRevisions.set(activePins, bytes);
        cancelExamplePreparation();
        openedArchive?.free();
        openedArchive = archive;
        builtInArchive = builtIn ? archive : undefined;
        saveBtn.textContent = archive ? 'Download .swa' : 'Export .sw';
        const model = editor.getModel()!;
        replacingSource = true;
        if (resetHistory) model.setValue(source);
        else {
            editor.pushUndoStop();
            editor.executeEdits('songwalker-open', [{ range: model.getFullModelRange(), text: source }]);
            editor.pushUndoStop();
        }
        lastSavedVersion = editVersion();
        replacingSource = false;
        project = { id, name };
        playerTitle.textContent = name;
        updateDraftStatus('');
        workspace.refresh();
        workspace.restoreFolding();
        sampleControls?.reset();
    }

    function applySampleChange(change: SampleArchiveChange) {
        if (workspace.recordingLocked()) throw Error('Stop recording to edit the song.');
        stop();
        const model = editor.getModel()!;
        const previous = sourcePins(model.getValue());
        if (!archiveRevisions.has(previous)) archiveRevisions.set(previous, openedArchive?.save(model.getValue()));
        const next = sourcePins(change.source);
        archiveRevisions.set(next, change.bytes);
        editor.pushUndoStop();
        editor.executeEdits('songwalker-samples', [{ range: model.getFullModelRange(), text: change.source }]);
        editor.pushUndoStop();
        workspace.refresh();
    }

    function samplePreviewTarget(mapping?: SampleMapping) {
        const tuning = workspace.samplePreviewTuning();
        const pitch = mapping && pitchName(Math.min(mapping.high, Math.max(mapping.low, mapping.root)));
        return { tuning, pitch };
    }

    sampleControls = mountArchiveSampleControls(document.getElementById('sound-samples')!, {
        instrumentDropTarget: document.getElementById('song-instrument-fields') ?? undefined,
        current: () => {
            const context = workspace.soundContext();
            const binding = context?.binding;
            return { source: editor.getValue(), archive: openedArchive, libraries: context?.libraries ?? [],
                instrument: binding?.preset, references: latestSong?.required_presets ?? [], assignedTrack: binding !== undefined };
        },
        publish: applySampleChange,
        copyLinked: async (context, reference) => {
            if (!presetLoader.getAudioContext()) presetLoader.setAudioContext(new AudioContext({ sampleRate: player.sampleRate }));
            if (typeof preparation.samplerForEditing !== 'function') throw Error('This build needs a newer Songwalker SDK to copy linked samplers.');
            const sampler = await preparation.samplerForEditing(reference, {
                libraries: context.libraries, baseUrl: document.baseURI, ...context.archive?.assetOptions(),
            });
            if (editor.getValue() !== context.source || openedArchive !== context.archive) {
                throw Error('The song changed. Choose the sampler again.');
            }
            return copySampleInstrument(context.source, context.archive, context.libraries, sampler);
        },
        showSamples: () => { workspace.showInstruments(); showSounds('samples', true); },
        showRack: () => { workspace.showInstruments(); showSounds('instruments', true); },
        restoreEntry: (origin, trigger) => {
            if (origin === 'instruments') showSounds('instruments', true);
            showTab(origin, true);
            if (trigger === editor.getDomNode()) editor.focus();
            else if (!trigger.closest('[hidden]')) trigger.focus({ preventScroll: true });
        },
        keyboardChanged: refreshPiano,
        stopPreview: () => { pendingAudition?.abort(); auditionPlayer.stop(); },
        rekeyAliases: (reference, moves) => {
            const source = editor.getValue();
            const sound = workspace.soundContext()?.source;
            const edits = (sound?.configurations() ?? []).flatMap(site => {
                const binding = site.binding;
                if (site.kind !== 'kit' || binding?.preset !== reference || !sound) return [];
                const aliases = sound.kitAliases(binding);
                const updated = Object.fromEntries(Object.entries(aliases).map(([alias, hit]) => {
                    const next = moves.get(midiPitch(hit.note));
                    return [alias, next === undefined ? hit : { ...hit, note: pitchName(next) }];
                }));
                return sound.changeKitAliases(binding, updated);
            });
            return applyEdits(source, edits);
        },
        previewDraft: async (change, mapping, signal) => {
            const archive = openSongArchive(change.bytes);
            const doc = new SongDocument(archive.playbackSource());
            try {
                const song = doc.inspection() as Inspection;
                const { pitch, tuning } = samplePreviewTarget(mapping);
                const status = await auditionPreset(change.reference, song.libraries, signal, archive, pitch, tuning);
                return status && !mapping?.fixedPitch ? `${status} A4 = ${tuning} Hz.` : status;
            } finally {
                doc.free();
                archive.free();
            }
        },
        assign: workspace.assignTrackPreset,
        audioContext: () => {
            if (!presetLoader.getAudioContext()) presetLoader.setAudioContext(new AudioContext({ sampleRate: player.sampleRate }));
            return presetLoader.getAudioContext()!;
        },
        preview: async (reference, mapping) => {
            const archive = openedArchive;
            if (!archive) return;
            const snapshot = workspace.playbackSnapshot();
            const { pitch, tuning } = samplePreviewTarget(mapping);
            const status = await auditionPreset(reference, snapshot.song.libraries, undefined, archive, pitch, tuning);
            return status && !mapping?.fixedPitch ? `${status} A4 = ${tuning} Hz.` : status;
        },
    });
    sampleControls.refresh();

    if (__SW_SOUND_BANK__) mountSoundBank(__SW_SOUND_BANK__, {
        select: name => {
            instrumentPicker.value = name ? 'factory:' + name : '';
            instrumentPicker.dispatchEvent(new Event('change'));
        },
        preview: (library, name, signal) => auditionPreset(library.alias + '/' + name, [library], signal),
        apply: async (library, name) => {
            if (workspace.recordingLocked()) throw Error('Stop recording to edit the song.');
            const archive = openedArchive;
            if (!archive || archive.manifest.files.some(file => file.reference === library.index && file.sha256 === library.sha256)) {
                return workspace.applyFactoryPreset(library, name);
            }
            const version = editVersion();
            const edits = workspace.factoryPresetEdits(library, name);
            const next = applyEdits(editor.getValue(), edits);
            const assets = await factoryArchiveAssets(library);
            if (version !== editVersion() || archive !== openedArchive) throw Error('The song changed. Choose the preset again.');
            const bytes = writeArchive(next, archive, assets);
            applySampleChange({ source: next, bytes, reference: library.alias + '/' + name });
            return true;
        },
        mix: workspace.applyFactoryMix,
    });

    const localLibrary = mountLocalLibrary(() => {
        const version = editVersion();
        const saving = project;
        return { content: readProjectContent(), persisted: () => { markCurrentDraftSaved(saving, version); } };
    }, trackSave);
    let loadedProject: { url: string; project: typeof project } | undefined;
    async function playProject(url: string, stillCurrent: () => boolean) {
        const [kind, key] = url.slice('songwalker:'.length).split('/');
        const id = decodeURIComponent(key ?? '');
        const leaving = project;
        const revision = editor.getModel()!.getVersionId();
        try {
            const alreadyOpen = loadedProject?.url === url && loadedProject.project === project;
            if (kind === 'example' && !alreadyOpen) {
                if (!await loadExampleSong(id, false, stillCurrent)) return false;
            } else if ((kind === 'saved' || (kind === 'current' && id !== project.id)) && !alreadyOpen) {
                const saved = await readLocalSong(id);
                if (!saved) throw Error('This project is unavailable. Open its source or a saved copy in Studio.');
                if (!stillCurrent() || project !== leaving || revision !== editor.getModel()!.getVersionId() ||
                    workspace.recordingLocked()) return false;
                const recoverId = saved.autosaved ? saved.id : undefined;
                if ('archive' in saved) openArchive(saved.archive, saved.name, false, recoverId);
                else openSource(saved.source, saved.name, recoverId);
            } else if (!alreadyOpen && kind !== 'current') return false;
            if (!stillCurrent()) return false;
            loadedProject = { url, project };
            showTab('editor', true);
            await compileAndPlay();
            return player.isPlaying;
        } finally {
            if (project === leaving) scheduleProjectSave();
        }
    }
    function listQueueSongs(picker: HTMLSelectElement, kind: 'example' | 'saved') {
        return Array.from(picker.options, ({ value: id, text }) =>
            projectTrack(kind, id, kind === 'saved' ? localLibrary.name(id) ?? text : text));
    }
    function bindQueue(picker: HTMLSelectElement, play: HTMLButtonElement, add: HTMLButtonElement, kind: 'example' | 'saved') {
        play.onclick = async () => {
            const list = listQueueSongs(picker, kind);
            const index = picker.selectedIndex;
            if (index < 0) return;
            void player.unlock().catch(error => showStatusError(String(error)));
            await sharedReady;
            if (shared) {
                if (kind === 'example') {
                    const selected = list[index];
                    void shared.player.playTracks(examplePlaylist, examplePlaylist.findIndex(track => track.id === selected.id));
                } else void shared.player.playTracks(list, index);
            } else showStatusError('The shared Music player is unavailable.');
        };
        add.onclick = async () => {
            const selected = listQueueSongs(picker, kind)[picker.selectedIndex];
            await sharedReady;
            if (selected && shared) shared.player.addTracks([selected]);
        };
    }
    bindQueue(songSelect, exampleOpen, exampleQueue, 'example');
    document.querySelector<HTMLButtonElement>('#song-examples-play-all')!.onclick = async () => {
        void player.unlock().catch(error => showStatusError(String(error)));
        await sharedReady;
        if (shared) void shared.player.playTracks(examplePlaylist);
        else exampleStatus.textContent = 'The shared Music player is unavailable.';
    };
    bindQueue(localLibrary.picker, localLibrary.play, localLibrary.queue, 'saved');
    function syncProjectLibrary() {
        if (!shared) return;
        shared.player.setProjectTracks([
            ...examplePlaylist,
            ...localLibrary.tracks().map(song => projectTrack('saved', song.id, song.name, song.catalog ?? undefined)),
        ]);
    }
    localLibrary.picker.addEventListener('saved-songs-change', syncProjectLibrary);

    const linkedExample = new URLSearchParams(location.search).get('example');
    if (linkedExample && examples.some(option => option.value === linkedExample)) {
        const name = examples.find(option => option.value === linkedExample)!.text;
        void confirmSongChange(name).then(allowed => {
            if (allowed) void loadExampleSong(linkedExample).then(opened => { if (opened) showTab('editor'); });
        });
    } else if (draft === null) {
        void loadExampleSong('first-groove', true);
    }

    function updatePlayControl(playing = player.isPlaying) {
        playBtn.toggleAttribute('data-playing', playing);
        playLabel.textContent = playing ? 'Pause' : paused ? 'Resume' : 'Play';
    }

    playBtn.addEventListener('click', () => {
        if (exampleLoad) return;
        if (shared && !shared.projectActive() && shared.controls.getState().active) {
            shared.player.togglePlayback();
            return;
        }
        if (shared && !player.isPlaying && !paused && !workspace.isArranging()) {
            void player.unlock().catch(error => showStatusError(String(error)));
            const currentTrack = shared.player.currentTrack();
            if (currentTrack && loadedProject?.project === project) shared.player.togglePlayback();
            else void shared.player.playTrack(projectTrack('current', project.id, project.name), { sameDocument: true });
            return;
        }
        if (player.isPlaying) {
            paused = true;
            player.pause();
        } else if (paused && editor.getValue() === playingSource &&
            (!workspace.isArranging() || activeTarget?.mode !== 'song' || activeTarget.loop === arrangeLoop)) {
            paused = false;
            player.resume().then(() => {
                if (activeSnapshot && activeSnapshot.source === activeSnapshot.playbackSource) highlighter.start();
            }).catch(error => {
                stop();
                showStatusError(String(error));
            });
        } else if (workspace.isArranging()) {
            void compileAndPlay({ mode: 'song', loop: arrangeLoop, startBeat: paused ? player.getCurrentBeat() : arrangeCursor });
        } else void compileAndPlay();
    });
    startBtn.addEventListener('click', () => {
        closePlaybackOptions();
        void compileAndPlay({ mode: 'song' }, 0);
    });
    fromBtn.addEventListener('click', () => {
        closePlaybackOptions();
        if (workspace.isArranging()) void compileAndPlay({ mode: 'song', loop: arrangeLoop }, arrangeCursor);
        else void compileAndPlay(activeTarget ?? { mode: 'song' }, seek.valueAsNumber);
    });
    fullMixBtn.addEventListener('click', () => {
        closePlaybackOptions();
        const beat = player.getCurrentBeat();
        const target = activeTarget;
        void compileAndPlay(target?.mode === 'loop' || target?.mode === 'call'
            ? { ...target, audition: false } : { mode: 'song' }, beat);
    });
    auditionBtn.addEventListener('click', () => {
        if (!selectedCall) return;
        const target = activeTarget;
        if (player.isPlaying && target?.mode === 'loop' && selectedCall.lane === target.call.lane) {
            void compileAndPlay({ ...target, audition: true }, player.getCurrentBeat());
        } else void compileAndPlay({ mode: 'audition', lane: selectedCall.lane });
    });
    function playCall(mode: 'call' | 'loop') {
        if (!selectedCall) return;
        const target = activeTarget;
        const audition = target?.mode === 'audition' || Boolean(target && 'audition' in target && target.audition);
        if (mode === 'loop' && loopBtn.getAttribute('aria-pressed') === 'true') {
            void compileAndPlay(audition ? { mode: 'audition', lane: selectedCall.lane } : { mode: 'song' }, player.getCurrentBeat());
        } else void compileAndPlay({ mode, call: selectedCall, audition });
    }
    function playFirstCall(repeat: boolean) {
        if (!selectedCall) return;
        closePlaybackOptions();
        void compileAndPlay({ mode: 'first', lane: selectedCall.lane, repeat });
    }
    playFirst.addEventListener('click', () => playFirstCall(false));
    loopFirst.addEventListener('click', () => playFirstCall(true));
    callBtn.addEventListener('click', () => playCall('call'));
    loopBtn.addEventListener('click', () => playCall('loop'));
    document.getElementById('new-btn')!.addEventListener('click', async () => {
        if (!await confirmSongChange('a new song')) return;
        shared?.controls.stop();
        replaceSource(DEFAULT_SONG, { name: 'Untitled song' });
        showTab('editor', true);
    });
    stopBtn.addEventListener('click', () => {
        if (shared?.controls.getState().active) shared.controls.stop();
        else stop();
    });

    const exportMidiBtn = document.querySelector<HTMLButtonElement>('#export-midi-btn')!;
    const midiFileStatus = document.querySelector<HTMLElement>('#midi-file-status')!;
    let midiFileBusy = false;
    function setMidiFileBusy(busy: boolean) {
        midiFileBusy = busy;
        openBtn.setAttribute('aria-disabled', String(busy));
        exportMidiBtn.setAttribute('aria-disabled', String(busy));
    }

    openBtn.addEventListener('click', async () => {
        if (midiFileBusy) return;
        finishExampleLoad();
        const leaving = project;
        const version = editVersion();
        setMidiFileBusy(true);
        midiFileStatus.textContent = '';
        let importingMidi = false;
        try {
            const file = await openFile();
            if (!file || project !== leaving || version !== editVersion()) return;
            const name = file.name.replace(/\.[^.]+$/, '') || 'Imported song';
            if (/\.midi?$/i.test(file.name)) {
                importingMidi = true;
                if (workspace.recordingLocked()) throw new Error('Stop recording before opening a MIDI file.');
                if (file.size > 4 * 1024 * 1024) throw new Error('Choose a MIDI file under 4 MiB.');
                midiFileStatus.textContent = 'Importing MIDI…';
                const result = await convertMidiFile({ kind: 'import', bytes: await file.arrayBuffer() });
                if (result.kind !== 'import') throw new Error('MIDI import did not return an editable song.');
                if (project !== leaving || version !== editVersion() || workspace.recordingLocked()) {
                    throw new Error('The workspace changed during MIDI import. Open the file again when ready.');
                }
                if (!await confirmSongChange(name)) return;
                shared?.controls.stop();
                openSource(result.source, name);
                showTab('editor', true);
                midiFileStatus.textContent = 'Imported ' + result.notes + ' MIDI notes. ' + result.warnings.join(' ');
            } else if (chipExtension(file.name)) {
                if (file.size > 4 * 1024 * 1024) throw new Error('Choose a chip file under 4 MiB.');
                const bytes = new Uint8Array(await file.arrayBuffer());
                let seconds = 20;
                try { seconds = Math.min(600, await chipSeconds(bytes)); } catch { /* Keep a short wrapped playback note if the decoder cannot measure the file. */ }
                const wrapped = wrapChipSong(bytes, file.name, seconds);
                if (project !== leaving || version !== editVersion() || !await confirmSongChange(name)) return;
                shared?.controls.stop();
                openArchive(wrapped, name);
                showTab('editor', true);
                showStatusWarning('Wrapped ' + file.name + '. Original chip playback is kept. Use Convert to Songwalker to analyze notes.');
            } else {
                const contents = await readSongFile(file);
                if (project !== leaving || version !== editVersion() || !await confirmSongChange(name)) return;
                shared?.controls.stop();
                if (typeof contents === 'string') openSource(contents, name);
                else openArchive(contents, name);
                showTab('editor', true);
            }
        } catch (error) {
            if (importingMidi) {
                midiFileStatus.textContent = 'MIDI import failed. ' + (error instanceof Error ? error.message : String(error));
            } else {
                showStatusError(String(error));
            }
        } finally {
            if (project === leaving) scheduleProjectSave();
            setMidiFileBusy(false);
        }
    });

    mountSongConvert({
        snapshot: () => {
            const opening = project;
            const version = editVersion();
            return () => project === opening && editVersion() === version && !workspace.recordingLocked();
        },
        busy: () => workspace.recordingLocked(),
        currentSong: () => ({
            name: project.name,
            source: editor.getValue(),
            archive: openedArchive ? openedArchive.save(editor.getValue()) : undefined,
        }),
        async open(name, draft, current) {
            const archive = typeof draft === 'string' ? undefined : openSongArchive(draft);
            try {
                new SongDocument(typeof draft === 'string' ? draft : archive!.playbackSource()).free();
            } finally {
                archive?.free();
            }
            if (!current() || !await confirmSongChange(name) || !current()) return false;
            finishExampleLoad();
            shared?.controls.stop();
            if (typeof draft === 'string') openSource(draft, name);
            else openArchive(draft, name);
            return true;
        },
        finish: () => showTab('editor', true),
        analyzeAudio: file => { void waveImport?.analyze(file); },
        async importMidi(file) {
            if (file.size > 4 * 1024 * 1024) throw new Error('Choose a MIDI file under 4 MiB.');
            const result = await convertMidiFile({ kind: 'import', bytes: await file.arrayBuffer() });
            if (result.kind !== 'import') throw new Error('MIDI import did not return an editable song.');
            const name = file.name.replace(/\.[^.]+$/, '') || 'Imported song';
            if (!await confirmSongChange(name)) return;
            openSource(result.source, name);
            showTab('editor', true);
            midiFileStatus.textContent = 'Imported ' + result.notes + ' MIDI notes. Instruments and samples were not recovered. ' + result.warnings.join(' ');
        },
        status: message => { statusEl.textContent = message; },
    });

    const waveImport = mountWaveImport({
        snapshot: () => {
            const opening = project;
            const version = editVersion();
            return () => project === opening && editVersion() === version && !workspace.recordingLocked();
        },
        busy: () => workspace.recordingLocked(),
        async open(name, draft, current) {
            // Validate the candidate before the current song is touched.
            const archive = typeof draft === 'string' ? undefined : openSongArchive(draft);
            try {
                new SongDocument(typeof draft === 'string' ? draft : archive!.playbackSource()).free();
            } finally {
                archive?.free();
            }
            if (!current() || !await confirmSongChange(name) || !current()) return false;
            finishExampleLoad();
            shared?.controls.stop();
            if (typeof draft === 'string') openSource(draft, name);
            else openArchive(draft, name);
            return true;
        },
        finish: () => showTab('editor', true),
    });

    exportMidiBtn.addEventListener('click', async () => {
        if (midiFileBusy) return;
        setMidiFileBusy(true);
        midiFileStatus.textContent = 'Exporting MIDI…';
        try {
            const snapshot = workspace.playbackSnapshot();
            const result = await convertMidiFile({ kind: 'export', source: snapshot.playbackSource });
            if (result.kind !== 'export') throw new Error('MIDI export did not return a file.');
            if (!workspace.isCurrent(snapshot)) throw new Error('The song changed during MIDI export. Export the current version again.');
            const saved = await saveFile(result.bytes, 'song.mid');
            midiFileStatus.textContent = saved ? ['Exported MIDI.', ...result.warnings].join(' ') : 'MIDI export cancelled.';
        } catch (error) {
            midiFileStatus.textContent = 'MIDI export failed. ' + (error instanceof Error ? error.message : String(error));
        } finally {
            setMidiFileBusy(false);
        }
    });

    saveBtn.addEventListener('click', () => void trackSave(async () => {
        try {
            const source = editor.getValue();
            const saving = project;
            const version = editVersion();
            const saved = openedArchive
                ? await saveFile(openedArchive.save(source).slice().buffer, 'song.swa')
                : await saveFile(source, 'song.sw');
            if (saved) markCurrentDraftSaved(saving, version);
        } catch (error) {
            showStatusError(String(error));
        }
    }));

    voiceArchiveBtn.addEventListener('click', () => void trackSave(async () => {
        try {
            const snapshot = workspace.playbackSnapshot();
            const saving = project;
            const version = editVersion();
            const saved = await saveFile(writeArchive(snapshot.source, openedArchive, []).slice().buffer, 'voice-song.swa');
            if (saved) markCurrentDraftSaved(saving, version);
        } catch (error) {
            showStatusError(String(error));
        }
    }));

    exportBtn.addEventListener('click', exportWav);

    presetBtn.addEventListener('click', () => {
        choosingTrackPreset = false;
        showTab('instruments');
        rackPresets.open();
    });

    function openSamplerAnalysis(review: boolean) {
        const archive = openedArchive;
        const snapshot = workspace.playbackSnapshot();
        const libraries = snapshot.song.libraries ?? [];
        const samplerPicker = document.querySelector<HTMLSelectElement>('#song-sample-instruments:not([disabled])');
        const sampleInspector = document.getElementById('sound-samples');
        const chosenSample = sampleInspector && !sampleInspector.closest('[hidden]') ? samplerPicker?.value : undefined;
        const reference = chosenSample || workspace.soundContext()?.binding?.preset || selectedSound()?.config?.preset_ref;
        if (!archive || !reference) {
            showStatusWarning('Select a sampler with an embedded waveform.');
            return;
        }
        const sample = embeddedAnalysisSample(archive, libraries, reference);
        if (!sample || review && !sample.analysis) {
            showStatusWarning(review ? 'Analyze and attach this sampler’s waveform first.' : 'Select a sampler with one embedded waveform.');
            return;
        }
        const version = editVersion();
        const stillCurrent = () => version === editVersion() && openedArchive === archive && !workspace.recordingLocked();
        const focus = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
        void noteDetection.openLinked(focus, {
            ...sample, bytes: sample.wave.bytes,
            async attach(result, frames, settings) {
                const change = await attachPhraseAnalysis(snapshot.source, archive, libraries, reference, result, frames, settings);
                if (!stillCurrent() || !noteDetection.open()) throw Error('The song changed before the analysis could be attached.');
                applySampleChange(change);
            },
            async insert(notes, frames, settings) {
                if (!stillCurrent() || !notes.length || !sample.analysis) throw Error('The song or recording changed.');
                const change = await attachPhraseAnalysis(snapshot.source, archive, libraries, reference,
                    sample.analysis, frames, settings);
                if (!stillCurrent() || !noteDetection.open()) throw Error('The song changed before inserting notes.');
                const retimed = notes.map(note => ({ ...note, start: note.start / settings.speed, end: note.end / settings.speed }));
                const source = applyEdits(change.source, [detectedPhrase(change.source, snapshot.song,
                    retimed, sourceTempo(), false, reference)]);
                const staged = openSongArchive(change.bytes);
                try {
                    new SongDocument(staged.playbackSource(source)).free();
                    applySampleChange({ ...change, source, bytes: staged.save(source) });
                } finally {
                    staged.free();
                }
            },
        }, review);
    }

    for (const [id, label, review] of [
        ['analyze-sampler', 'Analyze sampler waveform', false],
        ['insert-analysis-notes', 'Insert notes from analysis', true],
    ] as const) editor.addAction({
        id: 'songwalker.' + id,
        label,
        contextMenuGroupId: 'navigation',
        run: () => openSamplerAnalysis(review),
    });

    // Register Ctrl+Enter as a Monaco keybinding
    editor.addAction({
        id: 'songwalker.play',
        label: 'Play Song',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
        run: () => { playBtn.click(); },
    });

    // Display playback state + stop visualisers when done
    setTimelinePosition = beat => {
        if (!Number.isFinite(beat) || beat < 0) return;
        seekWheel.cancel();
        arrangeCursor = beat;
        seek.value = String(beat);
        workspace.setArrangeHead(beat);
        if (player.isPlaying && activeTarget?.mode !== 'song') {
            void compileAndPlay({ mode: 'song', loop: arrangeLoop }, beat);
            return;
        }
        if (paused || player.isPlaying) {
            advancingOnEnd = false;
            void player.seekToSeconds(beat * 60 / bpmForSeek)
                .then(() => {
                    if (!player.isPlaying) {
                        const resumed = player.getCurrentBeat();
                        arrangeCursor = resumed;
                        workspace.setArrangeHead(resumed);
                        workspace.setPlayhead(resumed);
                    }
                })
                .catch(error => showStatusError(String(error)));
        }
    };
    seek.addEventListener('change', () => {
        if (shared && !shared.projectActive() && shared.controls.getState().active) {
            shared.controls.seek(seek.valueAsNumber * 1000);
            return;
        }
        if (workspace.isArranging()) setTimelinePosition(seek.valueAsNumber);
        else {
            advancingOnEnd = false;
            void player.seekToSeconds(seek.valueAsNumber * 60 / bpmForSeek)
                .then(() => { if (!player.isPlaying) workspace.setPlayhead(seek.valueAsNumber); })
                .catch(error => showStatusError(String(error)));
        }
    });
    const formatStyle = document.querySelector<HTMLSelectElement>('#song-format-style')!;
    formatStyle.value = readWorkspacePreference('format-style') === 'expanded' ? 'expanded' : 'inline';
    formatStyle.onchange = () => saveWorkspacePreference('format-style', formatStyle.value);

    mountSongCommands({
        formatSource() {
            if (recorder.isBusy() || workspace.recordingLocked()) return;
            workspace.focusCode();
            const status = document.getElementById('song-edit-status')!;
            const model = editor.getModel()!;
            const source = model.getValue();
            try {
                const project = openedArchive ? archiveRevisions.get(activePins) : undefined;
                if (openedArchive && !project) throw Error('The open archive is unavailable.');
                const formatted = SongDocument.format_source(source, formatStyle.value, project);
                if (formatted === source) {
                    status.textContent = 'Source already follows the selected format.';
                    return;
                }
                editor.pushUndoStop();
                editor.executeEdits('songwalker-format', [{ range: model.getFullModelRange(), text: formatted }]);
                editor.pushUndoStop();
                status.textContent = 'Source formatted.';
            } catch (error) {
                showStatusError('Could not format source. ' + String(error));
            }
        },
        samplerAnalysis: openSamplerAnalysis,
        arranging: () => document.querySelector<HTMLSelectElement>('#song-view')?.value === 'arrange',
        recording: recorder.isBusy,
        showTab,
        showView: workspace.showView,
        showCode: workspace.focusCode,
        codeOutline: workspace.codeOutline,
        browseSongProjects(playlist) {
            showTab('player');
            document.querySelector<HTMLButtonElement>('ct-music [data-player-tab="library"]')?.click();
            document.querySelector<HTMLButtonElement>('ct-music [data-mode="songs"]')?.click();
            const facet = document.querySelector<HTMLSelectElement>('ct-music [data-role="facet"]');
            if (facet && Array.from(facet.options).some(option => option.value === playlist)) {
                facet.value = playlist;
                facet.dispatchEvent(new Event('change', { bubbles: true }));
            }
            document.querySelector<HTMLInputElement>('ct-music [data-role="search"]')?.focus();
        },
    });
    let playheadFrame: number | undefined;
    function refreshPlayhead() {
        playheadFrame = undefined;
        if (!player.isPlaying || !playingSource) return;
        const beat = player.getCurrentBeat();
        if (!document.querySelector<HTMLElement>('#song-piano-panel')?.hidden) {
            piano.showPlayback(playingPitches?.(beat) ?? []);
        }
        if (!document.getElementById('panel-editor')?.hidden &&
            (workspace.isWritingTake() || editor.getValue() === playingSource)) {
            workspace.setPlayhead(beat);
        }
        playheadFrame = requestAnimationFrame(refreshPlayhead);
    }
    player.onState((state) => {
        const ended = advancingOnEnd && !state.playing && !paused
            && state.totalBeats > 0 && state.currentBeat >= state.totalBeats - 0.001;
        advancingOnEnd = state.playing && activeTarget?.mode === 'song' && !activeTarget.loop;
        recorder.tick(performance.now());
        updatePlayControl(state.playing);
        bpmForSeek = state.bpm;
        seek.disabled = state.totalBeats <= 0 && (latestSong?.score.total_beats ?? 0) <= 0;
        seek.max = String(Math.max(.25, state.totalBeats || (latestSong?.score.total_beats ?? 0)));
        if (state.totalBeats > 0 && !seekWheel.pending && document.activeElement !== seek) seek.value = String(Math.max(0, state.currentBeat));
        if (!state.playing && !paused && state.totalBeats > 0) {
            activeTarget = undefined;
            updateMonitorControls();
        }
        if (state.playing) {
            if (playheadFrame === undefined) playheadFrame = requestAnimationFrame(refreshPlayhead);
        } else {
            if (playheadFrame !== undefined) cancelAnimationFrame(playheadFrame);
            playheadFrame = undefined;
            piano.showPlayback([]);
            workspace.setPlayhead(paused && editor.getValue() === playingSource ? state.currentBeat : -1);
        }
        statusEl.toggleAttribute('data-idle', !state.playing && !paused);
        if (state.playing) {
            statusEl.textContent = `▶ ${state.currentBeat.toFixed(1)} / ${state.totalBeats.toFixed(1)}  @${state.bpm} BPM`;
        } else {
            statusEl.textContent = state.totalBeats > 0
                ? `${state.totalBeats.toFixed(1)} beats  @${state.bpm} BPM`
                : 'Ready';
            highlighter.stop();
        }
        shared?.update({
            playing: state.playing,
            position: state.currentBeat * 60 / state.bpm,
            duration: state.totalBeats * 60 / state.bpm,
            display: state.display,
        }, ended);
    });
    restoreWorkspaceTab();
    mountWorkspaceWindow(document.querySelector<HTMLButtonElement>('#full-window-btn')!, () => editor.layout());
    const mediaPanel = document.getElementById('songwalker-media-studio')!;
    const songPanel = document.getElementById('song-workspace')!;
    sharedReady = mountSharedPlayer(document.getElementById('song-shared-player')!, {
        play: playProject,
        pause() { paused = true; player.pause(); },
        async resume() { paused = false; await player.resume(); },
        stop,
        seek(seconds) { advancingOnEnd = false; return player.seekToSeconds(seconds); },
        volume(gain) {
            volume.value = String(gain * 100);
            applyListeningVolume();
        },
    }, {
        beforeTrackChange: () => !workspace.recordingLocked() && !saves.size && lastSavedVersion === editVersion()
            ? true : confirmSongChange('another track'),
        hasUnsavedProject: () => lastSavedVersion !== editVersion(),
        themeChanged: applySongSourceTheme,
        editCurrent: () => showTab('editor', true),
        initialQueue: examplePlaylist,
        change(state) {
            const media = Boolean(state.active && state.url && !state.url.startsWith('songwalker:'));
            if (media && mediaPanel.hidden) {
                const timeline = mediaPanel.querySelector('details');
                if (timeline) timeline.open = true;
            }
            mediaPanel.hidden = !media;
            songPanel.hidden = media;
            if (media) {
                updatePlayControl(Boolean(state.playing));
                const element = shared?.controls.getElement();
                const duration = element?.duration;
                seek.disabled = !duration || !Number.isFinite(duration);
                if (element && !seek.disabled) {
                    seek.max = String(duration);
                    if (!seekWheel.pending && document.activeElement !== seek) seek.value = String(element.currentTime);
                }
            }
        },
    }).then(session => {
        shared = session;
        session.player.setListeningVolume(volume.valueAsNumber / 100);
        syncProjectLibrary();
        document.dispatchEvent(new Event('songwalker-player-ready'));
    }).catch(error => { showStatusError(String(error)); });
}

main().catch(console.error);
if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator &&
    !new URLSearchParams(location.search).has('tv')) {
    navigator.serviceWorker.register(new URL('songwalker-sw.js', document.baseURI)).catch(() => {});
}
