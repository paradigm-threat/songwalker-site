import { mountArchiveSampleControls } from './archive-sample-controls';
import { sourcePins, type SampleArchiveChange } from './archive-samples';
import { initWasm, core_version, SongPlayer, PresetLoader, PresetBrowser, setupFullscreen, SongPresetPreparation, openSongArchive, migrate_song_archive, migrate_song_source, SONG_ARCHIVE_LIMIT, type OpenSongArchive, type PreparePresetOptions, type PresetLoadFallback } from 'songwalker-js';
import * as songwalkerJs from 'songwalker-js';
import { LANGUAGE_ID, registerSongwalkerLanguage } from 'songwalker-js/monaco';
import * as monaco from 'monaco-editor';
import { beatText, DEFAULT_SONG, noteBoundary, type Inspection } from './song-edit';
import { mountSongWorkspace, type Snapshot } from './song-workspace';
import { playbackOptions, type PlaybackTarget, type TrackCall } from './track-playback';
import { enableRemoteNavigation } from './tv-navigation';
import { mountLocalLibrary } from './local-library';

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

// ── Monaco worker setup ──────────────────────────────────

self.MonacoEnvironment = {
    getWorker() {
        return new Worker(
            new URL('monaco-editor/esm/vs/editor/editor.worker.js', import.meta.url),
            { type: 'module' },
        );
    },
};

// ── Example song ─────────────────────────────────────────

const EXAMPLE_SONG = __SW_DEFAULT_EXAMPLE__;

// ── LocalStorage persistence ─────────────────────────────

const STORAGE_KEY = import.meta.env.VITE_SONG_STORAGE_KEY;

function loadSource(): string | null {
    try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

function saveSource(source: string): void {
    try { localStorage.setItem(STORAGE_KEY, source); } catch { /* File save is still available. */ }
}

// ── File API helpers ─────────────────────────────────────

function hasFileSystemAccess(): boolean {
    return 'showOpenFilePicker' in window;
}

async function openFile(): Promise<File | null> {
    if (hasFileSystemAccess()) {
        try {
            const [handle] = await (window as any).showOpenFilePicker({
                types: [{ description: 'Songwalker files', accept: { 'text/plain': ['.sw', '.txt'], 'application/octet-stream': ['.swa'] } }],
            });
            return await handle.getFile();
        } catch {
            return null;
        }
    } else {
        return new Promise((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.sw,.swa,.txt';
            input.oncancel = () => resolve(null);
            input.onchange = async () => {
                const file = input.files?.[0];
                resolve(file ?? null);
            };
            input.click();
        });
    }
}

async function saveFile(source: string | ArrayBuffer, name: string): Promise<void> {
    const mime = typeof source === 'string' ? 'text/plain' : 'application/octet-stream';
    const extension = name.slice(name.lastIndexOf('.'));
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

// ── Piano MIDI Keyboard ──────────────────────────────────

function setupPiano(editor: monaco.editor.IStandaloneCodeEditor, player: SongPlayer) {
    const pianoEl = document.getElementById('piano-keys')!;
    const keys: HTMLElement[] = [];
    const activeNotes = new Set<number>();
    let lastMouseNote: number | null = null;
    let isMouseDown = false;

    const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

    // Create 3 octaves (C3 to B5)
    for (let octave = 3; octave <= 5; octave++) {
        for (let i = 0; i < 12; i++) {
            const midiNote = (octave + 1) * 12 + i;
            const isBlack = [1, 3, 6, 8, 10].includes(i);
            const key = document.createElement('div');
            key.className = `piano-key${isBlack ? ' black' : ''}`;
            key.dataset.note = midiNote.toString();

            if (i === 0 || i === 5) { // Label C and F
                const label = document.createElement('div');
                label.className = 'piano-label';
                label.textContent = `${noteNames[i]}${octave}`;
                key.appendChild(label);
            }

            key.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                key.setPointerCapture(e.pointerId);
                isMouseDown = true;
                handleNoteOn(midiNote);
            });

            key.addEventListener('pointerenter', () => {
                if (isMouseDown) {
                    handleNoteOn(midiNote);
                }
            });

            key.addEventListener('pointerleave', () => {
                if (isMouseDown) {
                    handleNoteOff(midiNote);
                }
            });

            key.addEventListener('pointerup', (e) => {
                isMouseDown = false;
                key.releasePointerCapture(e.pointerId);
                handleNoteOff(midiNote);
            });

            pianoEl.appendChild(key);
            keys[midiNote] = key;
        }
    }

    async function handleNoteOn(note: number) {
        if (activeNotes.has(note)) return;
        activeNotes.add(note);
        keys[note]?.classList.add('active');
        lastMouseNote = note;

        // Get instrument at cursor
        const source = editor.getValue();
        const offset = editor.getModel()?.getOffsetAt(editor.getPosition()!) || 0;

        try {
            const getInstrumentAtCursor = (songwalkerJs as {
                get_instrument_at_cursor?: (source: string, offset: number) => unknown
            }).get_instrument_at_cursor;
            const ctx = getInstrumentAtCursor?.(source, noteBoundary(source, offset)) as any;
            if (ctx && ctx.instrument) {
                const pitchName = getPitchName(note);
                const instrumentJson = JSON.stringify(ctx.instrument);
                console.log(`[Piano] NoteOn: note=${note} pitch=${pitchName} instrument=${ctx.instrument.type || 'unknown'}`);
                await player.playNote(pitchName, 100, instrumentJson);
            } else {
                console.log(`[Piano] NoteOn: note=${note} (no instrument at cursor)`);
            }
        } catch (e) {
            console.warn('Failed to get instrument at cursor for preview:', e);
        }
    }

    function handleNoteOff(note: number) {
        activeNotes.delete(note);
        keys[note]?.classList.remove('active');
    }

    function getPitchName(midiNote: number): string {
        const name = noteNames[midiNote % 12];
        const octave = Math.floor(midiNote / 12) - 1;
        return `${name}${octave}`;
    }

    // Hardware MIDI input support
    if (navigator.requestMIDIAccess) {
        navigator.requestMIDIAccess().then((access) => {
            console.log(`[MIDI] Access granted. Found ${access.inputs.size} inputs.`);
            function handleMidi(event: MIDIMessageEvent) {
                if (!event.data || event.data.length < 3) return;
                const [status, note, velocity] = event.data;
                const type = status & 0xf0;
                if (type === 144 && velocity > 0) void handleNoteOn(note);
                else if (type === 128 || (type === 144 && velocity === 0)) handleNoteOff(note);
            }
            for (const input of access.inputs.values()) input.onmidimessage = handleMidi;
            access.onstatechange = ({ port }) => {
                if (port?.type === 'input' && port.state === 'connected') {
                    (port as MIDIInput).onmidimessage = handleMidi;
                }
            };
        }).catch(() => console.warn('MIDI access denied or not supported by browser.'));
    }
}

class Visualiser {
    private peakBarL: HTMLElement;
    private peakBarR: HTMLElement;
    private peakValueEl: HTMLElement;
    private spectrumCanvas: HTMLCanvasElement;
    private waveformCanvas: HTMLCanvasElement;
    private spectrumCtx: CanvasRenderingContext2D;
    private waveformCtx: CanvasRenderingContext2D;
    private rafId: number | null = null;
    private player: SongPlayer;
    private freqData: Uint8Array<ArrayBuffer> | null = null;
    private timeData: Uint8Array<ArrayBuffer> | null = null;

    constructor(player: SongPlayer) {
        this.player = player;
        this.peakBarL = document.getElementById('peak-bar-l')!;
        this.peakBarR = document.getElementById('peak-bar-r')!;
        this.peakValueEl = document.getElementById('peak-value')!;
        this.spectrumCanvas = document.getElementById('spectrum-canvas') as HTMLCanvasElement;
        this.waveformCanvas = document.getElementById('waveform-canvas') as HTMLCanvasElement;
        this.spectrumCtx = this.spectrumCanvas.getContext('2d')!;
        this.waveformCtx = this.waveformCanvas.getContext('2d')!;
    }

    start(): void {
        if (this.rafId !== null) return;
        this.tick();
    }

    stop(): void {
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        // Reset peak display
        this.peakBarL.style.height = '1px';
        this.peakBarR.style.height = '1px';
        this.peakBarL.className = 'peak-bar';
        this.peakBarR.className = 'peak-bar';
        this.peakValueEl.textContent = '-∞ dB';
        // Clear canvases
        this.clearCanvas(this.spectrumCtx, this.spectrumCanvas);
        this.clearCanvas(this.waveformCtx, this.waveformCanvas);
    }

    /** Draw the waveform from the currently audible analyser window. */
    drawWaveformOverview(): void {
        const analyser = this.player.getAnalyser();
        if (!analyser) return;
        const samples = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(samples);

        const canvas = this.waveformCanvas;
        const ctx = this.waveformCtx;
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
        ctx.scale(dpr, dpr);
        const w = rect.width;
        const h = rect.height;

        ctx.fillStyle = '#11111b';
        ctx.fillRect(0, 0, w, h);

        // Draw waveform envelope
        const samplesPerPixel = Math.max(1, Math.floor(samples.length / w));
        ctx.beginPath();
        ctx.strokeStyle = '#89b4fa';
        ctx.lineWidth = 1;

        const mid = h / 2;
        for (let x = 0; x < w; x++) {
            const start = x * samplesPerPixel;
            let min = 0, max = 0;
            for (let j = start; j < start + samplesPerPixel && j < samples.length; j++) {
                const v = samples[j];
                if (v < min) min = v;
                if (v > max) max = v;
            }
            ctx.moveTo(x, mid - max * mid);
            ctx.lineTo(x, mid - min * mid);
        }
        ctx.stroke();

        // Center line
        ctx.strokeStyle = '#313244';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(0, mid);
        ctx.lineTo(w, mid);
        ctx.stroke();
    }

    private tick = (): void => {
        this.rafId = requestAnimationFrame(this.tick);

        const analyser = this.player.getAnalyser();
        if (!analyser || !this.player.isPlaying) {
            return;
        }

        // Lazy-init data arrays
        if (!this.freqData || this.freqData.length !== analyser.frequencyBinCount) {
            this.freqData = new Uint8Array(analyser.frequencyBinCount);
            this.timeData = new Uint8Array(analyser.fftSize);
        }

        analyser.getByteFrequencyData(this.freqData);
        analyser.getByteTimeDomainData(this.timeData!);

        this.drawPeak(this.timeData!);
        this.drawSpectrum(this.freqData);
        this.drawPlayhead();
    };

    private drawPeak(timeData: Uint8Array): void {
        const h = 48; // fixed height for visualizer area

        // Compute RMS and true Peak from time-domain for L/R (approximate, since we only have single buffer)
        let sumSq = 0;
        let peak = 0;
        for (let i = 0; i < timeData.length; i++) {
            const v = (timeData[i] - 128) / 128;
            sumSq += v * v;
            const abs = Math.abs(v);
            if (abs > peak) peak = abs;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const db = 20 * Math.log10(peak || 0.0001);

        // Map to percentage (0-100)
        const rmsPct = Math.min(rms * 400, 100);
        const peakPct = Math.min(peak * 100, 100);

        this.peakBarL.style.height = `${rmsPct}%`;
        this.peakBarR.style.height = `${peakPct}%`;

        // Clipping indicator (red borders)
        if (peak > 0.99) {
            this.peakBarL.style.background = '#f38ba8';
            this.peakBarR.style.background = '#f38ba8';
            this.peakValueEl.style.color = '#f38ba8';
        } else {
            this.peakBarL.style.background = '#a6e3a1';
            this.peakBarR.style.background = '#a6e3a1';
            this.peakValueEl.style.color = '#a6adc8';
        }
        this.peakValueEl.textContent = `${db.toFixed(1)} dB`;

        this.drawOscilloscope(timeData);
    }

    private drawOscilloscope(timeData: Uint8Array): void {
        const canvas = this.waveformCanvas;
        const ctx = this.waveformCtx;
        const w = canvas.width;
        const h = canvas.height;

        ctx.fillStyle = '#11111b';
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = '#313244';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();

        ctx.strokeStyle = '#89b4fa';
        ctx.lineWidth = 1.5;
        ctx.beginPath();

        const sliceWidth = w / timeData.length;
        let x = 0;

        for (let i = 0; i < timeData.length; i++) {
            const v = timeData[i] / 128.0;
            const y = v * h / 2.0;

            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }

            x += sliceWidth;
        }

        ctx.lineTo(w, h / 2);
        ctx.stroke();
    }

    private drawSpectrum(freqData: Uint8Array): void {
    const canvas = this.spectrumCanvas;
    const ctx = this.spectrumCtx;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if(canvas.width !== rect.width * dpr || canvas.height !== rect.height * dpr) {
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
}
ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
const w = rect.width;
const h = rect.height;

ctx.fillStyle = '#11111b';
ctx.fillRect(0, 0, w, h);

// Draw frequency bars (logarithmic scale, limited to useful range)
const barCount = Math.min(64, freqData.length);
const barWidth = w / barCount;

for (let i = 0; i < barCount; i++) {
    // Map logarithmically
    const logIndex = Math.floor(Math.pow(freqData.length, i / barCount));
    const value = freqData[Math.min(logIndex, freqData.length - 1)] / 255;
    const barHeight = value * h;

    // Gradient colour from accent to peach
    const hue = 200 + (i / barCount) * 40; // blue to teal
    ctx.fillStyle = `hsl(${hue}, 70%, ${50 + value * 30}%)`;
    ctx.fillRect(
        i * barWidth + 0.5,
        h - barHeight,
        barWidth - 1,
        barHeight,
    );
}
    }

    private drawPlayhead(): void {
const progress = this.player.getProgress();
if (progress <= 0) return;

const canvas = this.waveformCanvas;
const ctx = this.waveformCtx;
const dpr = window.devicePixelRatio || 1;
const rect = canvas.getBoundingClientRect();
const w = rect.width;
const h = rect.height;

// Redraw waveform then overlay playhead
this.drawWaveformOverview();

// Semi-transparent overlay on played portion
ctx.fillStyle = 'rgba(137, 180, 250, 0.08)';
ctx.fillRect(0, 0, w * progress, h);

// Playhead line
const x = w * progress;
ctx.strokeStyle = '#f5e0dc';
ctx.lineWidth = 1.5;
ctx.beginPath();
ctx.moveTo(x, 0);
ctx.lineTo(x, h);
ctx.stroke();
    }

    private clearCanvas(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement): void {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#11111b';
    ctx.fillRect(0, 0, rect.width, rect.height);
}
}

// ── Note highlighting ────────────────────────────────────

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
        if (statusEl) statusEl.textContent = 'WASM Error';
        console.error('[SongWalker] WASM init failed:', err);
        return; // can't continue without WASM
    }

    // Display core version in the status bar (bottom right)
    const statusVersionEl = document.getElementById('status-version');
    if (statusVersionEl) statusVersionEl.textContent = `core v${core_version()}`;

    const player = new SongPlayer();

    // Register language and theme
    registerSongwalkerLanguage(monaco);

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

    // Create Monaco editor
    const editorContainer = document.getElementById('editor-container')!;
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const draft = loadSource();
    const editor = monaco.editor.create(editorContainer, {
        value: draft ?? EXAMPLE_SONG,
        language: LANGUAGE_ID,
        theme: 'songwalker-dark',
        fontSize: 14,
        fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace",
        lineNumbers: 'on',
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        tabSize: 4,
        insertSpaces: true,
        wordWrap: 'off',
        renderWhitespace: 'none',
        cursorBlinking: reduceMotion ? 'solid' : 'blink',
        cursorSmoothCaretAnimation: 'off',
        smoothScrolling: !reduceMotion,
        padding: { top: 16, bottom: 16 },
        bracketPairColorization: { enabled: true },
        suggest: {
            showKeywords: true,
            showSnippets: true,
        },
    });

    const presetLoader = new PresetLoader(import.meta.env.VITE_LIBRARY_URL);
    const preparation = new SongPresetPreparation(presetLoader);
    const editorWrapper = document.querySelector('.editor-wrapper') as HTMLElement;
    const presetBrowser = new PresetBrowser(editorWrapper, presetLoader, document.getElementById('preset-btn') ?? undefined);
    let choosingTrackPreset = false;
    let openedArchive: OpenSongArchive | undefined;
    let activePins = '';
    const archiveRevisions = new Map<string, Uint8Array | undefined>();
    let sampleControls: ReturnType<typeof mountArchiveSampleControls> | undefined;
    let workspacePlayback = (_song: Inspection | undefined, _call: TrackCall | undefined) => {};
    let workspaceRevision = (_snapshot: Snapshot | undefined) => {};
    const workspace = mountSongWorkspace(editor, {
        playbackSource: source => openedArchive ? openedArchive.playbackSource(source) : source,
        soundChanged: () => sampleControls?.refresh(),
        playbackChanged: (song, call) => workspacePlayback(song, call),
        revisionChanged: snapshot => workspaceRevision(snapshot),
        startInArrange: editor.getValue() === EXAMPLE_SONG && !new URLSearchParams(location.search).has('example'),
        choosePreset: () => {
            choosingTrackPreset = true;
            presetBrowser.open();
        },
        describePreset: (name, libraries) => preparation.describePreset(name, { libraries, baseUrl: document.baseURI, ...openedArchive?.assetOptions() }),
    });
    const foldingProvider = monaco.languages.registerFoldingRangeProvider(LANGUAGE_ID, {
        provideFoldingRanges: model => model === editor.getModel() ? workspace.configurationFolds() : [],
    });
    editor.onDidDispose(() => foldingProvider.dispose());
    workspace.restoreFolding();
    enableRemoteNavigation();

    // Auto-save on change
    editor.onDidChangeModelContent(() => {
        const source = editor.getValue();
        if (archiveRevisions.size) {
            const pins = sourcePins(source);
            if (pins !== activePins && archiveRevisions.has(pins)) {
                stop();
                openedArchive?.free();
                const bytes = archiveRevisions.get(pins);
                openedArchive = bytes && openSongArchive(bytes);
                activePins = pins;
                saveBtn.textContent = openedArchive ? 'Download .swa' : 'Export .sw';
            }
        }
        if (!openedArchive) saveSource(source);
    });

    // Create visualiser and highlighter
    const visualiser = new Visualiser(player);
    setupPiano(editor, player);
    const highlighter = new NoteHighlighter(editor, player);

    // UI elements
    const playBtn = document.getElementById('play-btn')!;
    const stopBtn = document.getElementById('stop-btn')!;
    const seek = document.getElementById('song-seek') as HTMLInputElement;
    const pauseBtn = document.getElementById('pause-btn') as HTMLButtonElement;
    const openBtn = document.getElementById('open-btn')!;
    const saveBtn = document.getElementById('save-btn')!;
    const exportBtn = document.getElementById('export-btn')!;
    const presetBtn = document.getElementById('preset-btn')!;
    const songSelect = document.getElementById('song-select') as HTMLSelectElement;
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

    // Fullscreen toggle (shared component)
    setupFullscreen(editor);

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
        if (choosingTrackPreset) {
            choosingTrackPreset = false;
            workspace.assignTrackPreset(presetRef);
            document.getElementById('song-instrument-preset')?.focus();
            return;
        }
        const code = `const ${varName} = loadPreset("${presetRef}");\n`;

        const model = editor.getModel();
        if (model) {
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
    let activeDependencies = '';
    let instrumentControlsKey = '';
    let instrumentSong: Inspection | undefined;
    let selectedCall: TrackCall | undefined;
    let latestSong: Inspection | undefined;
    const muted = new Set<string>();
    const backing = document.querySelector<HTMLSelectElement>('#song-backing')!;
    const audibleStatus = document.getElementById('song-monitor-status')!;
    const mutes = document.getElementById('song-monitor-instruments')!;
    const auditionBtn = document.querySelector<HTMLButtonElement>('#song-audition')!;
    const callBtn = document.querySelector<HTMLButtonElement>('#song-play-call')!;
    const loopBtn = document.querySelector<HTMLButtonElement>('#song-loop-call')!;
    const fromBtn = document.querySelector<HTMLButtonElement>('#song-play-from')!;
    const backingSetting = 'songwalker_audition_backing';
    try { if (localStorage.getItem(backingSetting) === 'quieter') backing.value = 'quieter'; } catch { /* Session only. */ }
    const dependencyKey = (snapshot: Snapshot) => JSON.stringify([snapshot.song.required_presets, snapshot.song.libraries]);
    const mixOptions = (song: Inspection, mode: PlaybackTarget) => playbackOptions(song, mode, muted, backing.value === 'quieter');
    let pendingPreparation: AbortController | undefined;

    function beginPreparation(): AbortController {
        pendingPreparation?.abort();
        pendingPreparation = new AbortController();
        clearStatusErrors();
        return pendingPreparation;
    }

    async function preparePresets(names: string[], request: AbortController, libraries?: PreparePresetOptions['libraries'], archive?: OpenSongArchive) {
        if (!names.length) return '[]';
        showStatusWarning(`Preparing ${names.length} instrument${names.length === 1 ? '' : 's'}…`);
        if (!presetLoader.getAudioContext()) {
            presetLoader.setAudioContext(new AudioContext({ sampleRate: player.sampleRate }));
        }
        const result = await preparation.prepare(names, {
            libraries,
            baseUrl: document.baseURI,
            fallback: fallbackSelect.value as PresetLoadFallback,
            signal: request.signal,
            ...archive?.assetOptions(request.signal),
        });
        if (request.signal.aborted) return result.json;
        const instruments = result.substitutions.map(item => item.name);
        showStatusWarning(instruments.length ? `Using fallback for ${instruments.join(', ')}.` : '');
        return result.json;
    }

    presetBrowser.onPresetPlay(async entry => {
        const request = beginPreparation();
        try {
            await player.unlock();
            if (request.signal.aborted) return;
            const reference = getPresetRefString(entry);
            const json = await preparePresets([reference], request);
            if (request.signal.aborted) return;
            paused = false;
            playingSource = '';
            const previewSource = `
const preview = loadPreset(${JSON.stringify(reference)});
previewNotes();
track previewNotes() {
    track.instrument = preview;
    C4 E4 G4 C5
}`;
            await player.playSource(previewSource, json);
            if (!request.signal.aborted) visualiser.start();
        } catch (error) {
            if (!request.signal.aborted) showStatusError(String(error));
        }
    });

    function updateMonitorControls() {
        const usable = selectedCall !== undefined && selectedCall.end > selectedCall.start;
        const hasSong = (latestSong?.score.total_beats ?? 0) > 0;
        auditionBtn.disabled = callBtn.disabled = loopBtn.disabled = !usable;
        fromBtn.disabled = !hasSong;
        const target = activeTarget;
        loopBtn.setAttribute('aria-pressed', String(target?.mode === 'loop' && selectedCall?.lane === target.call.lane &&
            selectedCall?.occurrence === target.call.occurrence));
        if (!target || target.mode === 'song') {
            audibleStatus.textContent = '';
        } else if (target.mode === 'audition') {
            audibleStatus.textContent = 'Auditioning ' + target.lane.split('/').join(' › ');
        } else if (activeSnapshot) {
            const range = mixOptions(activeSnapshot.song, target).range!;
            const name = target.call.lane.split('/').join(' › ');
            audibleStatus.textContent = `${target.mode === 'loop' ? 'Loop' : 'Call'} · ${name} · beats ${beatText(range.start + 1)}–${beatText(range.end + 1)}`;
        }
    }

    function changeMonitorMix() {
        if (activeTarget && activeSnapshot) {
            const mix = mixOptions(activeSnapshot.song, activeTarget).mix ?? {};
            void player.setMonitorMix(mix).catch(error => showStatusWarning(String(error)));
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
        if (!song || song === instrumentSong) return;
        instrumentSong = song;
        const used = new Set(song.origins.filter((_, index) => song.score.events[index]?.kind.Note)
            .map(origin => origin.instrument));
        const instruments = song.instruments.filter((_, index) => used.has(index));
        const key = JSON.stringify(instruments);
        if (key === instrumentControlsKey) return;
        instrumentControlsKey = key;
        mutes.replaceChildren(...instruments.map(instrument => {
            const label = document.createElement('label');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.checked = muted.has(instrument.key);
            input.addEventListener('change', () => {
                if (input.checked) muted.add(instrument.key);
                else muted.delete(instrument.key);
                changeMonitorMix();
            });
            label.append(input, ' Mute ' + instrument.name);
            return label;
        }));
        if (!instruments.length) mutes.textContent = 'No instruments are used in this song.';
    };

    backing.addEventListener('change', () => {
        try { localStorage.setItem(backingSetting, backing.value); } catch { /* Session only. */ }
        changeMonitorMix();
    });

    async function compileAndPlay(target: PlaybackTarget = { mode: 'song' }, startBeat?: number) {
        const request = beginPreparation();
        try {
            const snapshot = workspace.playbackSnapshot();
            const options = mixOptions(snapshot.song, target);
            if (startBeat !== undefined) options.startBeat = startBeat;
            await player.unlock();
            if (request.signal.aborted) return;
            const presetsJson = await preparePresets(snapshot.song.required_presets, request, snapshot.song.libraries, openedArchive);
            if (request.signal.aborted) return;
            if (!workspace.isCurrent(snapshot)) {
                showStatusWarning('The song changed while loading. Press Play to hear the current version.');
                return;
            }
            paused = false;
            playingSource = snapshot.source;
            activeSnapshot = snapshot;
            activeTarget = target;
            activeDependencies = dependencyKey(snapshot);
            updateMonitorControls();
            options.mix = mixOptions(snapshot.song, target).mix;
            await player.playDocument(snapshot.document, presetsJson, options);
            if (!request.signal.aborted) {
                changeMonitorMix();
                visualiser.start();
                if (snapshot.source === snapshot.playbackSource) highlighter.start();
            }
        } catch (error) {
            if (!request.signal.aborted) {
                stop();
                showStatusError(String(error));
            }
        }
    }

    workspaceRevision = snapshot => {
        if (!activeTarget || paused || !playingSource || playingSource === snapshot?.source && activeSnapshot === snapshot) return;
        if (!snapshot) {
            if (player.isPlaying) { stop(); showStatusWarning('Playback stopped until the source is valid.'); }
            return;
        }
        const target = activeTarget;
        const position = player.isPlaying ? player.getCurrentBeat() : undefined;
        const request = beginPreparation();
        void (async () => {
            try {
                const options = mixOptions(snapshot.song, target);
                const dependencies = dependencyKey(snapshot);
                const presets = dependencies === activeDependencies && player.isPlaying ? undefined
                    : await preparePresets(snapshot.song.required_presets, request, snapshot.song.libraries, openedArchive);
                if (request.signal.aborted || !workspace.isCurrent(snapshot)) return;
                playingSource = snapshot.source;
                activeSnapshot = snapshot;
                activeDependencies = dependencies;
                options.mix = mixOptions(snapshot.song, target).mix;
                updateMonitorControls();
                if (player.isPlaying) await player.replaceDocument(snapshot.document, options, presets);
                else if (presets !== undefined) await player.playDocument(snapshot.document, presets, {
                    ...options, startBeat: position ?? options.startBeat,
                });
                if (request.signal.aborted) return;
                changeMonitorMix();
                visualiser.start();
                if (snapshot.source === snapshot.playbackSource) highlighter.start();
            } catch (error) {
                if (!request.signal.aborted) {
                    stop();
                    showStatusWarning(String(error));
                }
            }
        })();
    };
    workspace.refresh();

    const migrationTools = document.querySelector<HTMLDetailsElement>('#song-tools')!;
    const migrationStatus = document.getElementById('song-migrate-status')!;
    const migrationOpen = document.querySelector<HTMLButtonElement>('#song-migrate-open')!;
    const migrationDownload = document.querySelector<HTMLButtonElement>('#song-migrate-download')!;
    let convertedCopy: { contents: string | ArrayBuffer; name: string } | undefined;

    function stageMigration(contents: string | ArrayBuffer, filename: string) {
        const archive = typeof contents !== 'string';
        convertedCopy = {
            contents,
            name: filename.replace(/\.(?:swa?|txt)$/i, '') + (archive ? '-converted.swa' : '-converted.sw'),
        };
        migrationOpen.hidden = false;
        migrationDownload.hidden = false;
        migrationTools.open = true;
        migrationStatus.textContent = 'Converted copy ready. Open it in the editor or download it.';
    }

    function convertSource(source: string, name: string): boolean {
        if (!/\brest\b/.test(source)) return false;
        let migrated: string;
        try { migrated = migrate_song_source(source); } catch { return false; }
        if (migrated === source) return false;
        stageMigration(migrated, name);
        return true;
    }

    function openSource(source: string, name: string): boolean {
        if (convertSource(source, name)) return false;
        replaceSource(source);
        return true;
    }

    function openArchive(buffer: ArrayBuffer | Uint8Array, name?: string): boolean {
        if (buffer.byteLength >= SONG_ARCHIVE_LIMIT) throw new Error('This archive exceeds the 5 MB download limit.');
        const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        const archive = openSongArchive(bytes);
        let source: string;
        try {
            source = archive.source();
            archive.playbackSource();
        } catch (error) {
            archive.free();
            if (name) {
                try {
                    stageMigration(migrate_song_archive(bytes).slice().buffer, name);
                    return false;
                } catch {
                    // Preserve the original open error when the legacy parser cannot convert it.
                }
            }
            throw error;
        }
        replaceSource(source, archive, bytes);
        return true;
    }

    async function readSongFile(file: File): Promise<string | ArrayBuffer> {
        if (file.name.toLowerCase().endsWith('.swa')) {
            if (file.size >= SONG_ARCHIVE_LIMIT) throw new Error('This archive exceeds the 5 MB download limit.');
            return file.arrayBuffer();
        }
        if (file.size > 256 * 1024) throw new Error('This Songwalker source exceeds 256 KiB.');
        return file.text();
    }

    // Packaged examples carry the samples used by the song.
    const bundledExamples = new Set(['first-groove', 'sleep-choir']);
    let exampleRequest = 0;
    async function loadExampleSong(slug: string, initial = false) {
        const request = ++exampleRequest;
        const initialRevision = editor.getModel()?.getVersionId();
        try {
            statusEl.textContent = `Loading ${slug}…`;
            const archive = bundledExamples.has(slug);
            const url = new URL(`songs/${slug}.${archive ? 'swa' : 'sw'}`, document.baseURI);
            url.searchParams.set('v', __SW_EXAMPLE_REVISION__);
            const resp = await fetch(url);
            if (!resp.ok) throw new Error(`Failed to load ${slug}: ${resp.status}`);
            if (archive) {
                const bytes = await resp.arrayBuffer();
                if (request === exampleRequest && (!initial || editor.getModel()?.getVersionId() === initialRevision)) openArchive(bytes);
            } else {
                const source = await resp.text();
                if (request === exampleRequest) replaceSource(source);
            }
            if (request !== exampleRequest) return;
            statusEl.textContent = 'Ready';
            clearStatusErrors();
        } catch (e) {
            if (request !== exampleRequest) return;
            statusEl.textContent = 'Ready';
            showStatusError(String(e));
        }
    }

    // Song selector
    const linkedExample = new URLSearchParams(location.search).get('example');
    if (linkedExample && [...songSelect.options].some(option => option.value === linkedExample)) {
        void loadExampleSong(linkedExample);
    } else if (draft === null) {
        void loadExampleSong('first-groove', true);
    }
    songSelect.addEventListener('change', () => {
        const slug = songSelect.value;
        if (slug) {
            loadExampleSong(slug);
            songSelect.value = ''; // reset so user can re-select same song
        }
    });

    // Export as WAV
    async function exportWav() {
        const request = beginPreparation();
        try {
            const snapshot = workspace.playbackSnapshot();
            const presetsJson = await preparePresets(snapshot.song.required_presets, request, snapshot.song.libraries, openedArchive);
            if (!request.signal.aborted) player.exportWav(snapshot.playbackSource, 'song.wav', presetsJson);
        } catch (error) {
            if (!request.signal.aborted) showStatusError(String(error));
        }
    }

    function stop() {
        pendingPreparation?.abort();
        clearStatusErrors();
        paused = false;
        playingSource = '';
        activeTarget = undefined;
        activeSnapshot = undefined;
        seek.value = '0';
        player.stop();
        updateMonitorControls();
        visualiser.stop();
        highlighter.stop();
    }

    function replaceSource(source: string, archive?: OpenSongArchive, bytes?: Uint8Array) {
        stop();
        muted.clear();
        instrumentControlsKey = '';
        instrumentSong = undefined;
        const resetHistory = archiveRevisions.size > 0 || archive !== undefined;
        archiveRevisions.clear();
        activePins = sourcePins(source);
        if (bytes) archiveRevisions.set(activePins, bytes);
        openedArchive?.free();
        openedArchive = archive;
        saveBtn.textContent = archive ? 'Download .swa' : 'Export .sw';
        const model = editor.getModel()!;
        if (resetHistory) model.setValue(source);
        else {
            editor.pushUndoStop();
            editor.executeEdits('songwalker-open', [{ range: model.getFullModelRange(), text: source }]);
            editor.pushUndoStop();
        }
        workspace.refresh();
        sampleControls?.reset();
    }

    function applySampleChange(change: SampleArchiveChange) {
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

    sampleControls = mountArchiveSampleControls({
        current: () => {
            const context = workspace.soundContext();
            const binding = context?.binding;
            return { source: editor.getValue(), archive: openedArchive, libraries: context?.libraries ?? [],
                instrument: binding?.preset, assignedTrack: binding !== undefined };
        },
        publish: applySampleChange,
        assign: workspace.assignTrackPreset,
        audioContext: () => {
            if (!presetLoader.getAudioContext()) presetLoader.setAudioContext(new AudioContext({ sampleRate: player.sampleRate }));
            return presetLoader.getAudioContext()!;
        },
        preview: async reference => {
            const archive = openedArchive;
            if (!archive) return;
            const snapshot = workspace.playbackSnapshot();
            stop();
            const request = beginPreparation();
            await player.unlock();
            const json = await preparePresets([reference], request, snapshot.song.libraries, archive);
            if (request.signal.aborted) return;
            await player.playSource(
                `samplePreview(loadPreset(${JSON.stringify(reference)}));\ntrack samplePreview(inst) { track.instrument = inst; C4*75@1 1 }`,
                json,
            );
        },
    });
    sampleControls.refresh();

    mountLocalLibrary(
        () => openedArchive ? { archive: openedArchive.save(editor.getValue()) } : { source: editor.getValue() },
        saved => 'archive' in saved ? openArchive(saved.archive, saved.name) : openSource(saved.source, saved.name),
    );

    playBtn.addEventListener('click', () => {
        if (paused && editor.getValue() === playingSource) {
            const snapshot = workspace.playbackSnapshot();
            paused = false;
            player.resume().then(() => {
                visualiser.start();
                if (snapshot.source === snapshot.playbackSource) highlighter.start();
            }).catch(error => showStatusError(String(error)));
        } else if (activeTarget && player.isPlaying) {
            const beat = player.getCurrentBeat();
            const target = activeTarget;
            void compileAndPlay(target.mode === 'loop' || target.mode === 'call'
                ? { ...target, audition: false } : { mode: 'song' }, beat);
        } else void compileAndPlay();
    });
    fromBtn.addEventListener('click', () => void compileAndPlay(activeTarget ?? { mode: 'song' }, seek.valueAsNumber));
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
    callBtn.addEventListener('click', () => playCall('call'));
    loopBtn.addEventListener('click', () => playCall('loop'));
    pauseBtn.addEventListener('click', () => { paused = true; player.pause(); });
    document.getElementById('new-btn')!.addEventListener('click', () => replaceSource(DEFAULT_SONG));
    stopBtn.addEventListener('click', stop);

    openBtn.addEventListener('click', async () => {
        ++exampleRequest;
        try {
            const file = await openFile();
            if (!file) return;
            const contents = await readSongFile(file);
            if (typeof contents === 'string') openSource(contents, file.name);
            else openArchive(contents, file.name);
        } catch (error) {
            showStatusError(String(error));
        }
    });

    document.getElementById('song-migrate-file')!.addEventListener('click', async () => {
        try {
            const file = await openFile();
            if (!file) return;
            const contents = await readSongFile(file);
            const migrated = typeof contents === 'string'
                ? migrate_song_source(contents)
                : migrate_song_archive(new Uint8Array(contents)).slice().buffer;
            stageMigration(migrated, file.name);
        } catch (error) {
            migrationStatus.textContent = 'Could not convert this song. ' + String(error);
        }
    });
    migrationOpen.addEventListener('click', () => {
        if (!convertedCopy) return;
        ++exampleRequest;
        try {
            const { contents } = convertedCopy;
            if (typeof contents === 'string') replaceSource(contents);
            else openArchive(contents);
            migrationStatus.textContent = 'Opened the converted copy.';
        } catch (error) {
            migrationStatus.textContent = 'Could not open the converted copy. ' + String(error);
        }
    });
    migrationDownload.addEventListener('click', async () => {
        if (!convertedCopy) return;
        try { await saveFile(convertedCopy.contents, convertedCopy.name); }
        catch (error) { migrationStatus.textContent = 'Could not download the converted copy. ' + String(error); }
    });
    if (draft) convertSource(draft, 'draft');

    saveBtn.addEventListener('click', async () => {
        try {
            const source = editor.getValue();
            if (openedArchive) await saveFile(openedArchive.save(source).slice().buffer, 'song.swa');
            else await saveFile(source, 'song.sw');
        } catch (error) {
            showStatusError(String(error));
        }
    });

    exportBtn.addEventListener('click', exportWav);

    presetBtn.addEventListener('click', () => {
        choosingTrackPreset = false;
        presetBrowser.toggle();
    });

    // Register Ctrl+Enter as a Monaco keybinding
    editor.addAction({
        id: 'songwalker.play',
        label: 'Play Song',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
        run: () => compileAndPlay(),
    });

    // Display playback state + stop visualisers when done
    let bpmForSeek = 120;
    seek.addEventListener('change', () => {
        player.seekToSeconds(seek.valueAsNumber * 60 / bpmForSeek);
        if (!player.isPlaying) workspace.setPlayhead(seek.valueAsNumber);
    });
    player.onState((state) => {
        playBtn.textContent = paused ? 'Resume' : 'Play song';
        pauseBtn.disabled = !state.playing;
        bpmForSeek = state.bpm;
        seek.disabled = state.totalBeats <= 0 && (latestSong?.score.total_beats ?? 0) <= 0;
        seek.max = String(Math.max(.25, state.totalBeats || (latestSong?.score.total_beats ?? 0)));
        if (state.totalBeats > 0 && document.activeElement !== seek) seek.value = String(Math.max(0, state.currentBeat));
        if (!state.playing && !paused && state.totalBeats > 0) {
            activeTarget = undefined;
            updateMonitorControls();
        }
        workspace.setPlayhead(editor.getValue() === playingSource && (state.playing || paused) ? state.currentBeat : -1);
        if (state.playing) {
            statusEl.textContent = `▶ ${state.currentBeat.toFixed(1)} / ${state.totalBeats.toFixed(1)}  @${state.bpm} BPM`;
        } else {
            statusEl.textContent = state.totalBeats > 0
                ? `${state.totalBeats.toFixed(1)} beats  @${state.bpm} BPM`
                : 'Ready';
            visualiser.stop();
            highlighter.stop();
        }
    });


}

main().catch(console.error);
if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator &&
    !new URLSearchParams(location.search).has('tv')) {
    navigator.serviceWorker.register(new URL('songwalker-sw.js', document.baseURI)).catch(() => {});
}
