import { initWasm, compile_song, core_version, SongPlayer, PresetLoader, PresetBrowser, setupFullscreen } from 'songwalker-js';
import * as songwalkerJs from 'songwalker-js';
import {
    LANGUAGE_ID,
    languageConfig,
    monarchTokens,
    editorTheme,
    completionItems,
} from 'songwalker-js/monaco';
import * as monaco from 'monaco-editor';
import { DEFAULT_SONG, noteBoundary } from './song-edit';
import { mountSongWorkspace } from './song-workspace';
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
    getWorker(_moduleId: string, label: string) {
        if (label === 'json') {
            return new Worker(
                new URL('monaco-editor/esm/vs/language/json/json.worker.js', import.meta.url),
                { type: 'module' },
            );
        }
        if (label === 'css' || label === 'scss' || label === 'less') {
            return new Worker(
                new URL('monaco-editor/esm/vs/language/css/css.worker.js', import.meta.url),
                { type: 'module' },
            );
        }
        if (label === 'html' || label === 'handlebars' || label === 'razor') {
            return new Worker(
                new URL('monaco-editor/esm/vs/language/html/html.worker.js', import.meta.url),
                { type: 'module' },
            );
        }
        if (label === 'typescript' || label === 'javascript') {
            return new Worker(
                new URL('monaco-editor/esm/vs/language/typescript/ts.worker.js', import.meta.url),
                { type: 'module' },
            );
        }
        return new Worker(
            new URL('monaco-editor/esm/vs/editor/editor.worker.js', import.meta.url),
            { type: 'module' },
        );
    },
};

// ── Example song ─────────────────────────────────────────

const EXAMPLE_SONG = `// SongWalker Example — songwalker.net
const synth = Oscillator({type: 'triangle'});
track.beatsPerMinute = 140;

riff(synth);

track riff(inst) {
    track.instrument = inst;
    track.noteLength = 1/4;

    C4 /4
    E4 /4
    G4 /4
    C5 /2

    B4 /4
    G4 /4
    E4 /4
    C4 /2

    4
}
`;

// ── LocalStorage persistence ─────────────────────────────

const STORAGE_KEY = 'songwalker_source';

function loadSource(): string {
    try { return localStorage.getItem(STORAGE_KEY) ?? EXAMPLE_SONG; } catch { return EXAMPLE_SONG; }
}

function saveSource(source: string): void {
    try { localStorage.setItem(STORAGE_KEY, source); } catch { /* File save is still available. */ }
}

// ── File API helpers ─────────────────────────────────────

function hasFileSystemAccess(): boolean {
    return 'showOpenFilePicker' in window;
}

async function openFile(): Promise<string | null> {
    if (hasFileSystemAccess()) {
        try {
            const [handle] = await (window as any).showOpenFilePicker({
                types: [{ description: 'SongWalker files', accept: { 'text/plain': ['.sw'] } }],
            });
            const file = await handle.getFile();
            return await file.text();
        } catch {
            return null;
        }
    } else {
        return new Promise((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.sw,.txt';
            input.onchange = async () => {
                const file = input.files?.[0];
                resolve(file ? await file.text() : null);
            };
            input.click();
        });
    }
}

async function saveFile(source: string): Promise<void> {
    if (hasFileSystemAccess()) {
        try {
            const handle = await (window as any).showSaveFilePicker({
                suggestedName: 'song.sw',
                types: [{ description: 'SongWalker files', accept: { 'text/plain': ['.sw'] } }],
            });
            const writable = await handle.createWritable();
            await writable.write(source);
            await writable.close();
        } catch {
            // user cancelled
        }
    } else {
        const blob = new Blob([source], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'song.sw';
        a.click();
        URL.revokeObjectURL(url);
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

// ── Register SongWalker language ─────────────────────────

function registerLanguage() {
    monaco.languages.register({ id: LANGUAGE_ID, extensions: ['.sw'] });
    monaco.languages.setLanguageConfiguration(LANGUAGE_ID, languageConfig);
    monaco.languages.setMonarchTokensProvider(LANGUAGE_ID, monarchTokens);
    monaco.editor.defineTheme('songwalker-dark', editorTheme);

    monaco.languages.registerCompletionItemProvider(LANGUAGE_ID, {
        provideCompletionItems(model, position) {
            const word = model.getWordUntilPosition(position);
            const range = {
                startLineNumber: position.lineNumber,
                startColumn: word.startColumn,
                endLineNumber: position.lineNumber,
                endColumn: word.endColumn,
            };
            return {
                suggestions: completionItems.map((item) => ({ ...item, range })),
            };
        },
    });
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
    registerLanguage();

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
    const editor = monaco.editor.create(editorContainer, {
        value: loadSource(),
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

    const workspace = mountSongWorkspace(editor);
    enableRemoteNavigation();

    // Auto-save on change
    editor.onDidChangeModelContent(() => {
        saveSource(editor.getValue());
    });

    // Preset browser
    const presetLoader = new PresetLoader(import.meta.env.VITE_LIBRARY_URL);
    const editorWrapper = document.querySelector('.editor-wrapper') as HTMLElement;
    const presetBrowser = new PresetBrowser(editorWrapper, presetLoader, document.getElementById('preset-btn') ?? undefined);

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

    // Preview preset playback
    presetBrowser.onPresetPlay(async (entry) => {
        try {
            showStatusWarning(`Loading ${entry.name}…`);

            // Ensure the preset loader has an AudioContext for decoding
            if (!presetLoader.getAudioContext()) {
                const ctx = new AudioContext({ sampleRate: 44100 });
                presetLoader.setAudioContext(ctx);
            }

            // Load and build preset data
            const presetRef = getPresetRefString(entry);
            const preset = await presetLoader.loadPreset(presetRef);
            let presetsJson: string | undefined;

            if (preset.node?.type === 'sampler' && preset.node.config) {
                const samplerConfig = preset.node.config;
                const libraryName = presetLoader.findLibraryForEntry(entry);
                const presetUrl = presetLoader.resolvePresetUrl(entry.path, libraryName, entry);

                // Decode all zones
                const decodedZones = await presetLoader.decodeSamplerZones(
                    samplerConfig,
                    presetUrl,
                );

                const zones: any[] = [];
                for (const zone of samplerConfig.zones) {
                    const audioBuffer = decodedZones.get(zone);
                    if (!audioBuffer) continue;

                    const channelData = audioBuffer.getChannelData(0);
                    const loop = zone.loopPoints ?? zone.loop;
                    zones.push({
                        keyRangeLow: zone.keyRange?.low ?? 0,
                        keyRangeHigh: zone.keyRange?.high ?? 127,
                        rootNote: zone.pitch.rootNote,
                        fineTuneCents: zone.pitch.fineTuneCents,
                        sampleRate: zone.sampleRate,
                        loopStart: loop?.start ?? null,
                        loopEnd: loop?.end ?? null,
                        samples: Array.from(channelData),
                    });
                }

                presetsJson = JSON.stringify([{
                    name: presetRef,
                    isDrumKit: samplerConfig.oneShot ?? false,
                    zones,
                }]);
            }

            // Play a simple preview melody
            const previewSource = `
const inst = loadPreset("${presetRef}");
track.beatsPerMinute = 120;
preview(inst);
track preview(inst) {
    track.instrument = inst;
    track.noteLength = 1/4;
    C4 E4 G4 C5 /2
}
`;
            showStatusWarning(`Playing preview…`);
            await player.playSource(previewSource.trim(), presetsJson);
            visualiser.start();
        } catch (err) {
            showStatusError(`Preview failed: ${err}`);
        }
    });

    // Invalidate a pending preset fetch when playback is replaced or stopped.
    let playbackRequest = 0;
    let paused = false;
    let playingSource = '';
    async function compileAndPlay() {
        const request = ++playbackRequest;
        clearStatusErrors();
        try {
            const snapshot = workspace.playbackSnapshot();
            const presetRefs = snapshot.song.required_presets;
            let presetsJson: string | undefined;

            if (presetRefs.length > 0) {
                try {
                    showStatusWarning(`Loading ${presetRefs.length} preset(s)…`);

                    // Ensure the preset loader has an AudioContext for decoding
                    if (!presetLoader.getAudioContext()) {
                        const ctx = new AudioContext({ sampleRate: 44100 });
                        presetLoader.setAudioContext(ctx);
                    }

                    // Preload all referenced presets (fetches + decodes audio)
                    await presetLoader.preloadAll(presetRefs);
                    if (request !== playbackRequest) return;

                    // Build WASM-compatible preset data array
                    const wasmPresets: any[] = [];
                    for (const refName of presetRefs) {
                        try {
                            const { preset, presetUrl } = await presetLoader.loadPresetWithContext(refName);
                            if (preset.node?.type === 'sampler' && preset.node.config) {
                                const samplerConfig = preset.node.config;

                                // Decode all zones and extract mono f32 PCM
                                const decodedZones = await presetLoader.decodeSamplerZones(
                                    samplerConfig,
                                    presetUrl,
                                );

                                const zones: any[] = [];
                                for (const zone of samplerConfig.zones) {
                                    const audioBuffer = decodedZones.get(zone);
                                    if (!audioBuffer) continue;

                                    // Extract mono f32 channel data
                                    const channelData = audioBuffer.getChannelData(0);
                                    const loop = zone.loopPoints ?? zone.loop;
                                    zones.push({
                                        keyRangeLow: zone.keyRange?.low ?? 0,
                                        keyRangeHigh: zone.keyRange?.high ?? 127,
                                        rootNote: zone.pitch.rootNote,
                                        fineTuneCents: zone.pitch.fineTuneCents,
                                        sampleRate: zone.sampleRate,
                                        loopStart: loop?.start ?? null,
                                        loopEnd: loop?.end ?? null,
                                        samples: Array.from(channelData),
                                    });
                                }

                                wasmPresets.push({
                                    name: refName,
                                    isDrumKit: samplerConfig.oneShot ?? false,
                                    zones,
                                });
                            }
                        } catch (err) {
                            console.warn(`[Player] Failed to load preset "${refName}":`, err);
                        }
                    }

                    if (wasmPresets.length > 0) {
                        presetsJson = JSON.stringify(wasmPresets);
                        showStatusWarning(`Loaded ${wasmPresets.length} preset(s)`);
                    } else {
                        showStatusWarning('');
                    }
                } catch (err) {
                    throw new Error(`Preset loading failed: ${err}`);
                }
            }

            if (request !== playbackRequest) return;
            if (!workspace.isCurrent(snapshot)) {
                showStatusWarning('The song changed while loading. Press Play to hear the current version.');
                return;
            }
            paused = false;
            playingSource = snapshot.source;
            highlighter.setEvents(snapshot.song.score);
            player.playDocument(snapshot.document, presetsJson).then(() => {
                if (request !== playbackRequest) return;
                visualiser.drawWaveformOverview();
                visualiser.start();
                highlighter.start();
            }).catch((err: any) => {
                if (request === playbackRequest) showStatusError(String(err));
            });
        } catch (e: any) {
            const msg = String(e);
            if (request === playbackRequest) showStatusError(msg);
        }
    }

    // Load example song from public/songs/
    async function loadExampleSong(slug: string) {
        try {
            statusEl.textContent = `Loading ${slug}…`;
            const resp = await fetch(new URL(`songs/${slug}.sw`, document.baseURI));
            if (!resp.ok) throw new Error(`Failed to load ${slug}: ${resp.status}`);
            const source = await resp.text();
            replaceSource(source);
            statusEl.textContent = 'Ready';
            clearStatusErrors();
        } catch (e: any) {
            statusEl.textContent = 'Ready';
            showStatusError(String(e));
        }
    }

    // Song selector
    const linkedExample = new URLSearchParams(location.search).get('example');
    if (linkedExample && [...songSelect.options].some(option => option.value === linkedExample)) {
        void loadExampleSong(linkedExample);
    }
    songSelect.addEventListener('change', () => {
        const slug = songSelect.value;
        if (slug) {
            loadExampleSong(slug);
            songSelect.value = ''; // reset so user can re-select same song
        }
    });

    // Export as WAV
    function exportWav() {
        clearStatusErrors();
        try {
            const source = editor.getValue();
            compile_song(source); // validate first
            player.exportWav(source);
        } catch (e: any) {
            const msg = String(e);
            showStatusError(msg);
        }
    }

    function stop() {
        playbackRequest++;
        paused = false;
        playingSource = '';
        player.stop();
        visualiser.stop();
        highlighter.stop();
    }

    function replaceSource(source: string) {
        stop();
        const model = editor.getModel()!;
        editor.pushUndoStop();
        editor.executeEdits('songwalker-open', [{ range: model.getFullModelRange(), text: source }]);
        editor.pushUndoStop();
    }

    mountLocalLibrary(() => editor.getValue(), replaceSource);

    playBtn.addEventListener('click', () => {
        if (paused && editor.getValue() === playingSource) {
            paused = false;
            player.resume().then(() => {
                visualiser.start();
                highlighter.start();
            }).catch(error => showStatusError(String(error)));
        } else {
            void compileAndPlay();
        }
    });
    pauseBtn.addEventListener('click', () => { paused = true; player.pause(); });
    document.getElementById('new-btn')!.addEventListener('click', () => replaceSource(DEFAULT_SONG));
    stopBtn.addEventListener('click', stop);

    openBtn.addEventListener('click', async () => {
        const text = await openFile();
        if (text !== null) {
            replaceSource(text);
        }
    });

    saveBtn.addEventListener('click', () => saveFile(editor.getValue()));

    exportBtn.addEventListener('click', exportWav);

    presetBtn.addEventListener('click', () => {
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
    seek.addEventListener('change', () => player.seekToSeconds(seek.valueAsNumber * 60 / bpmForSeek));
    player.onState((state) => {
        pauseBtn.disabled = !state.playing;
        bpmForSeek = state.bpm;
        seek.disabled = state.totalBeats <= 0;
        seek.max = String(Math.max(.25, state.totalBeats));
        if (document.activeElement !== seek) seek.value = String(Math.max(0, state.currentBeat));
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
if (import.meta.env.PROD && location.protocol === 'https:' && 'serviceWorker' in navigator &&
    !new URLSearchParams(location.search).has('tv')) {
    navigator.serviceWorker.register(new URL('songwalker-sw.js', document.baseURI)).catch(() => {});
}
