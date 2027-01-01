import { desktopMidi, type DesktopMidiPort } from './desktop-host';
import { midiHoldLength, type MidiAdvance, type MidiEditTarget } from './midi-edit';
import { displayBeat } from './song-edit';
import { recordedNoteStart, type RecordingTarget, type TimedNote } from './song-recording-edit';
import { mountMidiMonitor } from './midi-monitor';
import { midiSignal, parameters, simplifyCurve, standardParameter, targetValue, type Curves, type Parameter, type Signal } from './midi-automation';

type Target = RecordingTarget & { version: number; placementBeat: number };
type Mode = 'audition' | 'step' | 'replace';
type Binding = { port: string; channel: number; kind: Signal['kind']; number: number; target: Parameter; pad?: number; silent: boolean };
type Host = {
    editTarget: (refreshNow?: boolean) => MidiEditTarget | undefined;
    editChord: (target: MidiEditTarget, chord: TimedNote[], advance: MidiAdvance, failure: (message: string) => void) => boolean;
    auditionName: () => string | undefined;
    showMidiSettings: () => void;
    activateAudition?: () => void;
    nativeOutputCheck?: () => boolean;
    findTarget: (beat?: number) => Target | undefined;
    start: () => Promise<void>;
    beginTake: (target: Target, version: number) => boolean;
    updateTake: (target: Target, notes: TimedNote[], curves: Curves) => boolean;
    endTake: (keep: boolean) => number | undefined;
    auditionVisible: () => boolean;
    auditionNote: (pitch: number, velocity: number, on: boolean) => void;
    presetControl?: (signal: Signal) => boolean;
    auditionControl: (parameter: Parameter | "modWheel", value: number) => void;
    clearAudition: () => void;
    position: (timestamp: number) => number;
    tempo: () => number;
    commit: (target: Target, take: TimedNote[], shared: boolean, curves: Curves) => boolean;
    keyPitch: (code: string) => number | undefined;
    stepInput: (key: string, pitch: number, velocity: number, down: boolean, mode: 'step' | 'replace') => boolean;
    mode: (mode: Mode) => void;
    automate: (parameter: Parameter, value: number, target?: Target) => void;
    resetAutomation: () => void;
    monitor: (pitch: number, velocity: number, on: boolean, target?: Target) => void;
    preview: (target: Target | undefined, take: TimedNote[]) => void;
    recording: (active: boolean) => void;
};
type Held = { group: string; note: TimedNote; released?: boolean };

export function mountMidiRecorder(host: Host) {
    const edit = document.querySelector<HTMLButtonElement>('#song-midi-edit')!;
    const lengthControl = document.getElementById('song-midi-length-control')!;
    const lengthGrid = document.querySelector<HTMLSelectElement>('#song-midi-length')!;
    const editDestination = document.getElementById('song-midi-target')!;
    const advanceMode = document.querySelector<HTMLSelectElement>('#song-midi-advance')!;
    const advanceGrid = document.querySelector<HTMLSelectElement>('#song-midi-advance-grid')!;
    const advanceGridControl = document.getElementById('song-midi-advance-grid-control')!;
    const advancePreference = 'songwalker.midi.edit.advance';
    const gridPreference = 'songwalker.midi.edit.advanceGrid';
    try {
        for (const [control, key] of [[advanceMode, advancePreference], [advanceGrid, gridPreference]] as const) {
            const saved = localStorage.getItem(key);
            if (saved && [...control.options].some(option => option.value === saved)) control.value = saved;
        }
    } catch { /* Session preferences. */ }
    function paintAdvance() { advanceGridControl.hidden = advanceMode.value === 'stay'; }
    advanceMode.onchange = () => {
        paintAdvance();
        try { localStorage.setItem(advancePreference, advanceMode.value); } catch { /* Session preference. */ }
    };
    advanceGrid.onchange = () => {
        try { localStorage.setItem(gridPreference, advanceGrid.value); } catch { /* Session preference. */ }
    };
    paintAdvance();
    const lengthPreference = 'songwalker.midi.edit.length';
    try {
        const value = localStorage.getItem(lengthPreference);
        if ([...lengthGrid.options].some(option => option.value === value)) lengthGrid.value = value!;
    } catch { /* Session preference. */ }
    lengthGrid.onchange = () => {
        try { localStorage.setItem(lengthPreference, lengthGrid.value); } catch { /* Session preference. */ }
    };
    let editing = false;
    let chord: { target: MidiEditTarget; grid: number; advance: MidiAdvance; notes: TimedNote[];
        held: Map<string, { pitch: number; velocity: number; at: number }> } | undefined;
    const record = document.querySelector<HTMLButtonElement>('#song-record')!;
    const recordLabel = document.getElementById('song-record-label')!;
    const apply = document.querySelector<HTMLButtonElement>('#song-record-apply')!;
    const discard = document.querySelector<HTMLButtonElement>('#song-record-discard')!;
    const destination = document.querySelector<HTMLButtonElement>('#song-record-destination')!;
    const status = document.getElementById('song-record-status')!;
    const connect = document.querySelector<HTMLButtonElement>('#song-midi-connect')!;
    const quickConnect = document.querySelector<HTMLButtonElement>('#song-midi-quick-connect')!;
    const input = document.querySelector<HTMLSelectElement>('#song-midi-input')!;
    const midiStatus = document.getElementById('song-midi-status')!;
    const midiMonitor = mountMidiMonitor(document.getElementById('song-midi-connection')!,
        document.getElementById('song-midi-activity')!);
    const countIn = document.querySelector<HTMLInputElement>('#song-record-countin')!;
    const octave = document.querySelector<HTMLSelectElement>('#song-midi-octave')!;
    const octaveKey = import.meta.env.VITE_SONG_STORAGE_KEY + '_midi_octave';
    try {
        const saved = localStorage.getItem(octaveKey);
        if (saved !== null && [...octave.options].some(option => option.value === saved)) octave.value = saved;
    } catch { /* Session only. */ }
    octave.onchange = () => {
        try { localStorage.setItem(octaveKey, octave.value); } catch { /* Session only. */ }
    };

    const quantize = document.querySelector<HTMLButtonElement>('#song-record-quantize')!;
    const quantizeState = quantize.querySelector('[data-quantize-state]')!;
    const quantizePreference = 'songwalker.record.quantize';
    let quantizeOn = false;
    try { quantizeOn = localStorage.getItem(quantizePreference) === 'on'; } catch { /* Session only. */ }
    function paintQuantize() {
        quantize.setAttribute('aria-pressed', String(quantizeOn));
        quantizeState.textContent = quantizeOn ? '1/16' : 'Off';
    }
    quantize.onclick = () => {
        quantizeOn = !quantizeOn;
        paintQuantize();
        try { localStorage.setItem(quantizePreference, quantizeOn ? 'on' : 'off'); } catch { /* Session only. */ }
    };
    paintQuantize();
    const mode = document.querySelector<HTMLSelectElement>('#song-midi-mode')!;
    const parameter = document.querySelector<HTMLSelectElement>('#song-midi-parameter')!;
    const padAction = document.querySelector<HTMLSelectElement>('#song-midi-pad-action')!;
    const bendRange = document.querySelector<HTMLInputElement>('#song-midi-bend-range')!;
    const learn = document.querySelector<HTMLButtonElement>('#song-midi-learn')!;
    const write = document.querySelector<HTMLInputElement>('#song-midi-write')!;
    const bindingsList = document.getElementById('song-midi-bindings')!;
    const learnStatus = document.getElementById('song-midi-learn-status')!;
    const bindingKey = 'songwalker.midi.bindings.v1';
    let bindings: Binding[] = [];
    try {
        const stored: unknown = JSON.parse(localStorage.getItem(bindingKey) ?? '[]');
        if (Array.isArray(stored)) bindings = stored.filter(binding => binding && typeof binding.port === 'string' &&
            Number.isInteger(binding.channel) && Number.isInteger(binding.number) && Object.hasOwn(parameters, binding.target) &&
            ['cc', 'bend', 'pressure', 'poly'].includes(binding.kind)).slice(0, 64);
    } catch { /* The controller can still be mapped for this session. */ }
    let learning = false;
    let learnPad: { channel: number; pitch: number } | undefined;
    const down = new Map<string, number>();
    let automation: Curves = {};
    const hasTake = () => take.length > 0 || Object.keys(automation).length > 0;
    const curveCount = () => Object.keys(automation).length;
    const modeValue = () => mode.value as Mode;
    let access: MIDIAccess | undefined;
    let nativePorts: DesktopMidiPort[] | undefined;
    const native = desktopMidi(ports => {
        if (nativePorts === undefined) return;
        if (input.value && !ports.some(port => port.id === input.value)) {
            finish();
            clearInput();
        }
        nativePorts = ports;
        refreshInputs();
        void selectNative();
    }, (port, data, time) => receiveMidi(port, data, time));
    const midiSupported = () => !!native || typeof navigator.requestMIDIAccess === 'function';
    const midiOpen = () => nativePorts !== undefined || !!access;
    let connecting = false;
    const inputPreference = `${import.meta.env.VITE_SONG_STORAGE_KEY}_midi_input`;
    let preferredInput: string | null = null;
    try { preferredInput = localStorage.getItem(inputPreference); } catch { /* Session only. */ }

    function rememberInput(id: string) {
        preferredInput = id;
        try { localStorage.setItem(inputPreference, id); } catch { /* Session only. */ }
    }
    let clickAudio: AudioContext | undefined;
    let target: Target | undefined;
    let active = false;
    let audition = false;
    let pending = false;
    let generation = 0;
    let take: TimedNote[] = [];
    const held = new Map<string, Held[]>();
    const sustain = new Set<string>();
    const keyboard = new Set<string>();
    const monitored = new Map<string, number>();
    const sustainedMonitorKeys = new Set<string>();
    let lastBeat = -1;
    let startedAt = 0;
    let startBeat = 0;

    let destinationFrame: number | undefined;
    function refreshDestination() {
        if (destinationFrame !== undefined) return;
        destinationFrame = requestAnimationFrame(() => {
            destinationFrame = undefined;
            const sound = host.auditionName();
            const target = editing && !audition ? host.editTarget() : undefined;
            let text = sound ? 'MIDI audition: ' + sound : '';
            if (editing && audition) {
                text = 'MIDI Edit paused in Instruments. Audition: ' + (sound ?? 'default instrument');
            } else if (editing && (!target || target.blocked)) {
                text = target?.blocked ?? 'Choose an editable position in the song.';
            } else if (target) {
                const scope = target.track ?? 'Song root';
                const shared = target.shared > 1 ? ' · ' + target.shared + ' calls' : '';
                text = scope + ' · Beat ' + displayBeat(target.beat + 1) + shared + (sound ? ' · Audition: ' + sound : '');
            }
            editDestination.hidden = !text;
            const live = editing ? 'polite' : 'off';
            if (editDestination.getAttribute('aria-live') !== live) editDestination.setAttribute('aria-live', live);
            if (editDestination.textContent !== text) editDestination.textContent = text;
        });
    }

    function setEditing(value: boolean) {
        if (value === editing) return;
        chord = undefined;
        editing = value;
        edit.setAttribute('aria-pressed', String(value));
        lengthControl.hidden = !value;
        if (value) {
            mode.value = 'audition';
            host.mode('audition');
        }
        refreshDestination();
    }

    function editNote(key: string, pitch: number, velocity: number, on: boolean, at: number) {
        if (on) {
            if (!chord) {
                const target = host.editTarget(true);
                if (!target || target.blocked) {
                    status.textContent = target?.blocked ?? 'Choose an editable position in the song.';
                    return;
                }
                chord = { target, grid: Number(lengthGrid.value), notes: [], held: new Map(),
                    advance: { mode: advanceMode.value as MidiAdvance['mode'], grid: Number(advanceGrid.value) } };
            }
            if (!chord.held.has(key)) chord.held.set(key, { pitch, velocity, at });
            return;
        }
        const held = chord?.held.get(key);
        if (!chord || !held) return;
        chord.held.delete(key);
        chord.notes.push({ pitch: held.pitch, velocity: held.velocity, beat: chord.target.beat,
            length: midiHoldLength(held.at, at, chord.target.tempo, chord.grid) });
        if (chord.held.size) return;
        const finished = chord;
        chord = undefined;
        if (host.editChord(finished.target, finished.notes, finished.advance, message => { status.textContent = message; })) {
            status.textContent = finished.notes.length === 1 ? 'MIDI note updated.' : 'MIDI chord updated.';
        }
    }

    edit.onclick = () => setEditing(!editing);

    function updateButton() {
        recordLabel.textContent = active ? 'Finish recording' : pending ? 'Cancel count-in' : 'Record';
        record.disabled = audition && !active && !pending;
        edit.disabled = active || pending;
        refreshDestination();
        record.toggleAttribute('data-recording', Boolean(active || pending));
        host.recording(active || pending);
        apply.hidden = discard.hidden = destination.hidden = active || pending || !hasTake();
    }

    function setLearn(value: boolean) {
        learning = value;
        learnPad = undefined;
        learn.setAttribute('aria-pressed', String(value));
        learnStatus.textContent = value ? 'Move a knob, bend, or press and hold a pad.' : '';
    }

    function showBindings() {
        bindingsList.replaceChildren(...bindings.filter(binding => binding.port === input.value).map(binding => {
            const item = document.createElement('li');
            const control = binding.kind === 'cc' ? 'CC ' + binding.number : binding.kind === 'poly'
                ? 'Pad ' + binding.number + ' pressure' : binding.kind === 'pressure' ? 'Channel pressure' : 'Pitch bend';
            const name = 'Ch ' + (binding.channel + 1) + ' · ' + control + ' to ' + parameters[binding.target];
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = 'Remove';
            remove.setAttribute('aria-label', 'Remove ' + name);
            remove.onclick = () => {
                bindings = bindings.filter(item => item !== binding);
                saveBindings();
                learn.focus();
            };
            item.append(name + (binding.pad === undefined ? ' ' : binding.silent ? ' · Automation only ' : ' · Note + Automation '), remove);
            return item;
        }));
    }

    function saveBindings() {
        try { localStorage.setItem(bindingKey, JSON.stringify(bindings)); } catch { /* Session only. */ }
        showBindings();
    }

    function matches(binding: Binding, port: string, signal: Signal) {
        return binding.port === port && binding.channel === signal.channel && binding.kind === signal.kind && binding.number === signal.number;
    }

    function captureControl(port: string, signal: Signal, at: number) {
        if (!learning && !active && !pending && host.presetControl?.(signal)) return;
        if (learning && !audition) {
            const pad = signal.kind === 'poly' ? signal.number : signal.kind === 'pressure' &&
                learnPad?.channel === signal.channel ? learnPad.pitch : undefined;
            const binding: Binding = { port, channel: signal.channel, kind: signal.kind, number: signal.number,
                target: parameter.value as Parameter, pad, silent: padAction.value === 'automation' };
            bindings = [...bindings.filter(existing => !matches(existing, port, signal)).slice(-63), binding];
            setLearn(false);
            saveBindings();
            learnStatus.textContent = parameters[binding.target] + ' mapped on MIDI channel ' + (signal.channel + 1) + '.';
            return;
        }
        const binding = bindings.find(candidate => matches(candidate, port, signal));
        if (!binding && signal.kind === 'cc' && signal.number === 1) {
            host.auditionControl('modWheel', signal.value);
            return;
        }
        const destination = binding?.target ?? standardParameter(signal);
        if (!destination) return;
        if (binding?.kind === 'pressure' && binding.pad !== undefined && signal.value > 0 &&
            !down.has(port + ':' + signal.channel + ':' + binding.pad)) return;
        const range = Math.max(1, Math.min(96, bendRange.valueAsNumber || 2));
        const value = targetValue(signal, destination, range);
        if (audition) {
            host.auditionControl(destination, value);
            return;
        }
        host.automate(destination, value, target);
        if (!active && !pending) host.auditionControl(destination, value);
        if (!active || !target || !write.checked || at < startedAt) return;
        const beat = Math.round((host.position(at) - target.placementBeat) * 1e6) / 1e6;
        if (beat < 0) return;
        const points = automation[destination] ??= [];
        const previous = points.at(-1);
        if (previous && beat < previous[0]) {
            finish();
            return;
        }
        if (previous && beat === previous[0]) previous[1] = value;
        else if (points.length < 8192) points.push([beat, value]);
        else {
            finish();
            learnStatus.textContent = 'Automation take ended at the curve point limit.';
        }
    }

    function compactCurves(): Curves {
        return Object.fromEntries(Object.entries(automation).map(([name, points]) =>
            [name, simplifyCurve(points, name === 'pitchBend' ? 0 :
                name === 'cutoff' || name === 'resonance' ? 0.2 : 0.2 / 127)]));
    }

    function clearInput() {
        chord = undefined;
        for (const pitch of new Set(monitored.values())) monitor(pitch, 0, false);
        monitored.clear();
        sustainedMonitorKeys.clear();
        sustain.clear();
        down.clear();
        if (!audition) host.mode(modeValue() === 'replace' ? 'audition' : modeValue());
        if (modeValue() === 'replace') mode.value = 'audition';
        host.resetAutomation();
        setLearn(false);
    }

    mode.onchange = () => {
        if (!audition && !active && !pending) {
            setEditing(false);
            host.mode(modeValue());
        }
    };
    learn.onclick = () => {
        if (!input.value) { learnStatus.textContent = 'Connect and select a MIDI input first.'; return; }
        setLearn(!learning);
    };

    function draw() {
        const incoming = [...held.values()].flatMap(items => items.map(item => item.note));
        const notes = [...take, ...incoming];
        const written = active && target && host.updateTake(target, notes, {});
        host.preview(target, written ? [] : notes);
    }
    function release(item: Held, at: number) {
        const length = Math.max(.01, at - item.note.beat);
        take.push({ ...item.note, length });
    }
    function flush(at: number) {
        for (const items of held.values()) for (const item of items) release(item, at);
        held.clear();
        sustain.clear();
    }
    function currentBeat(timestamp: number) {
        const beat = Math.max(0, host.position(timestamp));
        if (lastBeat >= 0 && beat + .25 < lastBeat) flush(lastBeat);
        lastBeat = beat;
        return beat;
    }

    function monitor(pitch: number, velocity: number, on: boolean) {
        if (audition || !active) host.auditionNote(pitch, velocity, on);
        else host.monitor(pitch, velocity, on, target);
    }

    function setAudition() {
        const next = host.auditionVisible();
        if (next === audition) { refreshDestination(); return; }
        chord = undefined;
        if (active && next) {
            flush(currentBeat(performance.now()));
            draw();
        }
        for (const pitch of new Set(monitored.values())) monitor(pitch, 0, false);
        monitored.clear();
        sustainedMonitorKeys.clear();
        sustain.clear();
        down.clear();
        keyboard.clear();
        host.clearAudition();
        host.resetAutomation();
        audition = next;
        updateButton();
    }
    document.addEventListener('workspacechange', setAudition);

    function noteOn(key: string, group: string, pitch: number, velocity: number, timestamp: number) {
        if (!audition && active && target?.voice !== undefined) {
            if (group === 'computer') pitch = target.voice;
            else if (pitch !== target.voice) return;
        }
        sustainedMonitorKeys.delete(key);
        const previous = monitored.get(key);
        monitored.set(key, pitch);
        if (previous !== undefined && previous !== pitch && ![...monitored.values()].includes(previous)) {
            monitor(previous, 0, false);
        }
        monitor(pitch, velocity, true);
        if (audition || !active || timestamp < startedAt) return;
        const time = currentBeat(timestamp);
        const beat = recordedNoteStart(time, startBeat, quantizeOn);
        const items = held.get(key) ?? [];
        items.push({ group, note: { beat, pitch, velocity, length: .125 } });
        held.set(key, items);
        draw();
    }

    function noteOff(key: string, timestamp: number) {
        const played = monitored.get(key);
        if (played !== undefined && sustain.has(key.slice(0, key.lastIndexOf(':')))) {
            sustainedMonitorKeys.add(key);
        } else if (played !== undefined) {
            monitored.delete(key);
            if (![...monitored.values()].includes(played)) monitor(played, 0, false);
        }
        if (audition || !active) return;
        const items = held.get(key);
        const note = items?.find(item => !item.released);
        if (!note || !items) return;
        const beat = currentBeat(timestamp);
        if (sustain.has(note.group)) note.released = true;
        else {
            release(note, beat);
            items.splice(items.indexOf(note), 1);
            if (!items.length) held.delete(key);
        }
        draw();
    }

    function pedal(group: string, down: boolean, at: number) {
        if (down) { sustain.add(group); return; }
        sustain.delete(group);
        for (const key of sustainedMonitorKeys) {
            if (!key.startsWith(group + ':')) continue;
            sustainedMonitorKeys.delete(key);
            const pitch = monitored.get(key);
            monitored.delete(key);
            if (pitch !== undefined && ![...monitored.values()].includes(pitch)) monitor(pitch, 0, false);
        }
        if (audition || !active) return;
        const beat = currentBeat(at);
        for (const [key, items] of held) {
            const remaining = items.filter(item => {
                if (item.group !== group || !item.released) return true;
                release(item, beat);
                return false;
            });
            if (remaining.length) held.set(key, remaining);
            else held.delete(key);
        }
        draw();
    }

    function finish(commit = true, endedAt = performance.now()) {
        generation++;
        pending = false;
        if (!active) {
            if (!hasTake()) target = undefined;
            updateButton();
            return;
        }
        const beat = Math.max(lastBeat, host.position(endedAt));
        flush(beat);
        if (!audition) {
            for (const pitch of new Set(monitored.values())) monitor(pitch, 0, false);
            monitored.clear();
            sustainedMonitorKeys.clear();
            keyboard.clear();
        }
        active = false;
        host.resetAutomation();
        const count = take.length;
        const curves = curveCount();
        const saved = Boolean(commit && target && hasTake() && host.updateTake(target, take, compactCurves()));
        const version = host.endTake(saved);
        if (!saved && target && version !== undefined) target = { ...target, version };
        if (saved) {
            take = [];
            automation = {};
            target = undefined;
            status.textContent = `Recorded ${count} notes and ${curves} automation curves.`;
        } else {
            status.textContent = hasTake() ? 'A recorded take is available. Check the edit message before applying.' : 'Nothing recorded.';
        }
        updateButton();
        draw();
    }

    async function start() {
        if (audition) return;
        if (hasTake()) {
            status.textContent = 'Apply or discard the current recording first.';
            return;
        }
        target = host.findTarget();
        if (!target) { status.textContent = 'Choose an editable track at the current position.'; return; }
        clearInput();
        setEditing(false);
        mode.value = 'audition';
        host.mode('audition');
        const request = ++generation;
        pending = true;
        updateButton();
        try {
            if (countIn.checked) {
                clickAudio ??= new AudioContext();
                await clickAudio.resume();
                const beatSeconds = 60 / host.tempo();
                for (let click = 0; click < 4 && request === generation; click++) {
                    status.textContent = `Counting in ${click + 1} of 4`;
                    const oscillator = clickAudio.createOscillator();
                    const gain = clickAudio.createGain();
                    oscillator.frequency.value = click === 0 ? 880 : 660;
                    gain.gain.value = .025;
                    oscillator.connect(gain).connect(clickAudio.destination);
                    oscillator.start();
                    oscillator.stop(clickAudio.currentTime + .035);
                    await new Promise(resolve => window.setTimeout(resolve, beatSeconds * 1000));
                }
            }
            if (request !== generation) return;
            status.textContent = 'Preparing recording…';
            await host.start();
            if (request !== generation) return;
            if (!host.beginTake(target, target.version)) throw Error('The recording target changed before the take started.');
            lastBeat = -1;
            startedAt = performance.now();
            startBeat = host.position(startedAt);
            for (const pitch of new Set(monitored.values())) host.auditionNote(pitch, 0, false);
            monitored.clear();
            sustainedMonitorKeys.clear();
            active = true;
            status.textContent = `Recording into ${target.track}.`;
        } catch (error) {
            status.textContent = String(error);
        } finally {
            if (request === generation) {
                pending = false;
                updateButton();
            }
        }
    }

    record.onclick = () => {
        if (active) finish();
        else if (pending) { finish(); status.textContent = 'Recording canceled.'; }
        else void start();
    };
    apply.onclick = () => {
        if (target && hasTake() && host.commit(target, take, true, compactCurves())) {
            status.textContent = curveCount() ? 'Recorded take applied.' : `Added ${take.length} recorded notes.`;
            target = undefined;
            take = [];
            automation = {};
            updateButton();
            draw();
        }
    };
    destination.onclick = () => {
        if (!hasTake()) return;
        const requestedBeat = take.length ? Math.min(...take.map(note => note.beat)) : target?.placementBeat;
        const newTarget = host.findTarget(requestedBeat);
        if (!newTarget) {
            status.textContent = 'Choose an editable track call covering the recorded song positions.';
            return;
        }
        if (target && curveCount() && target.placementBeat !== newTarget.placementBeat) {
            status.textContent = 'Choose a destination at the original automation position.';
            return;
        }
        target = newTarget;
        if (host.commit(target, take, false, compactCurves())) {
            status.textContent = curveCount() ? 'Recorded take applied.' : `Added ${take.length} recorded notes.`;
            target = undefined;
            take = [];
            automation = {};
            updateButton();
        } else {
            status.textContent = `Review how this recording will be applied to ${target.track}.`;
        }
        draw();
    };
    discard.onclick = () => {
        take = [];
        automation = {};
        target = undefined;
        status.textContent = 'Recording discarded.';
        updateButton();
        draw();
    };

    function paintConnection() {
        const listening = native ? !!input.value && native.selected === input.value :
            access?.inputs.get(input.value)?.state === 'connected';
        const supported = midiSupported();
        const label = !supported ? 'MIDI unavailable' : connecting ? 'Connecting MIDI…'
            : listening ? 'MIDI connected' : 'Connect MIDI';
        quickConnect.textContent = label;
        quickConnect.classList.toggle('primary', supported && !listening);
        connect.textContent = midiOpen() && !connecting && !listening && preferredInput !== ''
            ? input.disabled ? 'MIDI: no device' : 'MIDI: choose input'
            : label;
        for (const button of [connect, quickConnect]) {
            button.setAttribute('aria-disabled', String(connecting || !supported));
        }
    }

    function updateMonitorConnection() {
        const port = native ? nativePorts?.find(port => port.id === native.selected) : access?.inputs.get(input.value);
        const message = port && (!('state' in port) || port.state === 'connected') ? 'Listening on ' + (port.name || 'MIDI input') + '.'
            : input.disabled ? 'No MIDI devices connected.'
            : preferredInput ? 'Saved MIDI input is unavailable. Select an input in Settings.'
            : 'Computer keys only. Select a MIDI input in Settings.';
        midiMonitor.reset(message);
    }

    function refreshInputs() {
        const ports = nativePorts ?? [...(access?.inputs.values() ?? [])].filter(port => port.state === 'connected');
        const defaultPort = ports.find(port => port.name?.includes('SMK25-Master')) ?? ports[0];
        input.replaceChildren(new Option('Computer keys only', ''), ...ports.map(port => new Option(port.name || 'MIDI input', port.id)));
        if (preferredInput === null && defaultPort) rememberInput(defaultPort.id);
        input.value = ports.find(port => port.id === preferredInput)?.id ?? '';
        showBindings();
        input.disabled = !ports.length;
        updateMonitorConnection();
        paintConnection();
        for (const port of access?.inputs.values() ?? []) {
            port.onmidimessage = event => {
                if (port.state === 'connected' && event.data?.length) {
                    receiveMidi(port, event.data, event.timeStamp || performance.now());
                }
            };
        }
        midiStatus.textContent = ports.length ? `${ports.length} MIDI input${ports.length === 1 ? '' : 's'} available.` : 'No MIDI inputs found. Computer keys are available.';
    }

    function receiveMidi(port: { id: string; name: string | null }, data: Uint8Array, at: number) {
        const selected = port.id === input.value;
        midiMonitor.receive(port.name || 'MIDI input', data, selected);
        if (!selected || data.length < 2 || host.nativeOutputCheck?.()) return;
        const [command, pitch, velocity] = data;
        const channel = command & 15;
        const group = port.id + ':' + channel;
        const key = group + ':' + pitch;
        const type = command & 240;
        if (type === 144 || type === 128) {
            if (data.length < 3) return;
            const on = type === 144 && velocity > 0;
            // Keep the physical key as the identity, including when the octave changes before release.
            const inputPitch = down.get(key) ?? pitch + Number(octave.value) * 12;
            if (on) down.set(key, inputPitch); else down.delete(key);
            if (!audition && learning) {
                if (on) learnPad = { channel, pitch };
                return;
            }
            if (!audition && bindings.some(binding => binding.port === port.id && binding.channel === channel &&
                binding.pad === pitch && binding.silent)) return;
            if (on && (inputPitch < 0 || inputPitch > 127)) return;
            if (!audition && !active && !pending) {
                if (editing) editNote(key, inputPitch, velocity, on, at);
                const inputMode = modeValue();
                if (inputMode !== 'audition' && host.stepInput(key, inputPitch, velocity, on, inputMode)) return;
            }
            if (on) noteOn(key, group, inputPitch, velocity, at);
            else noteOff(key, at);
        } else if (type === 176 && pitch === 64 && data.length >= 3) {
            pedal(group, velocity >= 64, at);
        } else {
            const signal = midiSignal(data);
            if (signal) captureControl(port.id, signal, at);
        }
    }

    async function selectNative() {
        if (!native || nativePorts === undefined) return;
        try { await native.select(input.value); }
        catch (error) { midiStatus.textContent = String(error); }
        updateMonitorConnection();
        paintConnection();
    }

    async function connectMidi() {
        if (connecting || midiOpen() || !midiSupported()) return;
        connecting = true;
        paintConnection();
        midiMonitor.reset(native ? 'Looking for MIDI inputs.' : 'Waiting for MIDI permission.');
        try {
            if (native) {
                nativePorts = await native.start();
                refreshInputs();
                await selectNative();
                return;
            }
            access = await navigator.requestMIDIAccess({ sysex: false });
            access.onstatechange = ({ port }) => {
                if (port?.type === 'input' && port.id === input.value && port.state === 'disconnected') {
                    finish();
                    clearInput();
                }
                refreshInputs();
            };
            refreshInputs();
        } catch {
            midiStatus.textContent = native ? 'Could not list MIDI inputs. Reconnect the device and try again.' :
                'MIDI access is unavailable. Check this site’s MIDI permission in your browser.';
            midiMonitor.reset(midiStatus.textContent);
        } finally {
            connecting = false;
            paintConnection();
        }
    }

    function clickConnect() {
        if (connecting || !midiSupported()) return;
        host.activateAudition?.();
        if (!midiOpen()) {
            void connectMidi();
        } else if (preferredInput === '') {
            preferredInput = null;
            refreshInputs();
            if (!input.value) host.showMidiSettings();
            else void selectNative();
        } else {
            host.showMidiSettings();
        }
    }
    connect.onclick = clickConnect;
    quickConnect.onclick = clickConnect;
    input.onchange = () => {
        host.activateAudition?.();
        if (active || pending) finish();
        clearInput();
        rememberInput(input.value);
        void selectNative();
        showBindings();
        updateMonitorConnection();
        paintConnection();
    };

    async function restoreMidi() {
        paintConnection();
        if (native) {
            if (preferredInput) void connectMidi();
            return;
        }
        if (!navigator.requestMIDIAccess || !navigator.permissions?.query) return;
        const descriptor = { name: 'midi' as PermissionName, sysex: false };
        let permission: PermissionStatus;
        try { permission = await navigator.permissions.query(descriptor); }
        catch { return; }
        function permissionChanged() {
            if (permission.state === 'granted') {
                void connectMidi();
            } else if (access) {
                finish();
                clearInput();
                access.onstatechange = null;
                for (const port of access.inputs.values()) port.onmidimessage = null;
                access = undefined;
                input.replaceChildren(new Option('Computer keys only', ''));
                input.disabled = true;
                showBindings();
                midiStatus.textContent = 'Use Connect MIDI to enable your controller.';
                midiMonitor.reset(midiStatus.textContent);
                paintConnection();
            }
        }
        permission.addEventListener('change', permissionChanged);
        permissionChanged();
    }
    void restoreMidi();

    window.addEventListener('keydown', event => {
        if ((active || pending) && (event.metaKey || event.ctrlKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if ((!active && !audition) || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        const element = event.target as HTMLElement | null;
        if (element?.closest('textarea, input, select, [contenteditable], .monaco-editor, [role="dialog"], #song-piano-dock')) return;
        const pitch = host.keyPitch(event.code);
        if (pitch === undefined || event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        keyboard.add(event.code);
        noteOn('computer:' + event.code, 'computer', pitch, 100, event.timeStamp);
    }, true);
    window.addEventListener('keyup', event => {
        if (keyboard.delete(event.code)) noteOff('computer:' + event.code, event.timeStamp);
    });
    window.addEventListener('blur', () => {
        chord = undefined;
        for (const code of keyboard) noteOff('computer:' + code, performance.now());
        keyboard.clear();
        if (audition || active || pending) return;
        if (modeValue() === 'replace') {
            mode.value = 'audition';
            host.mode('audition');
        } else host.mode(modeValue());
    });
    return { finish, refreshDestination, tick: (at: number) => { if (active) currentBeat(at); }, isBusy: () => active || pending };
}
