import type { RecordingTarget, TimedNote } from './song-recording-edit';

type Target = RecordingTarget & { version: number };
type Host = {
    findTarget: (beat?: number) => Target | undefined;
    start: () => Promise<void>;
    position: (timestamp: number) => number;
    tempo: () => number;
    commit: (target: Target, take: TimedNote[], shared: boolean) => boolean;
    keyPitch: (code: string) => number | undefined;
    stepInput: (key: string, pitch: number, velocity: number, down: boolean) => boolean;
    monitor: (pitch: number, velocity: number, on: boolean, target?: Target) => void;
    preview: (target: Target | undefined, take: TimedNote[]) => void;
    recording: (active: boolean) => void;
};
type Held = { group: string; note: TimedNote; released?: boolean };

export function mountMidiRecorder(host: Host) {
    const record = document.querySelector<HTMLButtonElement>('#song-record')!;
    const recordLabel = document.getElementById('song-record-label')!;
    const apply = document.querySelector<HTMLButtonElement>('#song-record-apply')!;
    const discard = document.querySelector<HTMLButtonElement>('#song-record-discard')!;
    const destination = document.querySelector<HTMLButtonElement>('#song-record-destination')!;
    const status = document.getElementById('song-record-status')!;
    const connect = document.querySelector<HTMLButtonElement>('#song-midi-connect')!;
    const input = document.querySelector<HTMLSelectElement>('#song-midi-input')!;
    const midiStatus = document.getElementById('song-midi-status')!;
    const countIn = document.querySelector<HTMLInputElement>('#song-record-countin')!;
    const quantize = document.querySelector<HTMLInputElement>('#song-record-quantize')!;
    let access: MIDIAccess | undefined;
    let clickAudio: AudioContext | undefined;
    let target: Target | undefined;
    let active = false;
    let pending = false;
    let generation = 0;
    let take: TimedNote[] = [];
    const held = new Map<string, Held[]>();
    const sustain = new Set<string>();
    const keyboard = new Map<string, number>();
    const monitored = new Map<string, number>();
    let lastBeat = -1;
    let startedAt = 0;
    let startBeat = 0;

    function updateButton() {
        recordLabel.textContent = active ? 'Finish recording' : pending ? 'Cancel count-in' : 'Record';
        record.toggleAttribute('data-recording', Boolean(active || pending));
        host.recording(active || pending);
        apply.hidden = discard.hidden = destination.hidden = active || pending || !take.length;
    }

    function draw() {
        const incoming = [...held.values()].flatMap(items => items.map(item => item.note));
        host.preview(target, [...take, ...incoming]);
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

    function noteOn(key: string, group: string, pitch: number, velocity: number, timestamp: number) {
        if (target?.voice !== undefined) {
            if (group === 'computer') pitch = target.voice;
            else if (pitch !== target.voice) return;
        }
        monitored.set(key, pitch);
        host.monitor(pitch, velocity, true, target);
        if (!active || timestamp < startedAt) return;
        const time = currentBeat(timestamp);
        const beat = quantize.checked ? Math.max(startBeat, Math.round(time * 4) / 4) : time;
        const items = held.get(key) ?? [];
        items.push({ group, note: { beat, pitch, velocity, length: .125 } });
        held.set(key, items);
        draw();
    }

    function noteOff(key: string, pitch: number, timestamp: number) {
        pitch = monitored.get(key) ?? pitch;
        monitored.delete(key);
        if (![...monitored.values()].includes(pitch)) host.monitor(pitch, 0, false);
        if (!active) return;
        const beat = currentBeat(timestamp);
        const items = held.get(key);
        const note = items?.find(item => !item.released);
        if (!note || !items) return;
        if (sustain.has(note.group)) note.released = true;
        else {
            release(note, beat);
            items.splice(items.indexOf(note), 1);
            if (!items.length) held.delete(key);
        }
        draw();
    }

    function pedal(group: string, down: boolean, at: number) {
        if (!active) return;
        if (down) { sustain.add(group); return; }
        sustain.delete(group);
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
            updateButton();
            return;
        }
        const beat = Math.max(lastBeat, host.position(endedAt));
        flush(beat);
        active = false;
        for (const pitch of new Set(monitored.values())) host.monitor(pitch, 0, false);
        monitored.clear();
        keyboard.clear();
        const count = take.length;
        if (commit && target && count && host.commit(target, take, false)) {
            take = [];
            target = undefined;
            status.textContent = `Recorded ${count} notes.`;
        } else {
            status.textContent = count ? `${count} recorded notes are available. Check the edit message before applying.` : 'No notes recorded.';
        }
        updateButton();
        draw();
    }

    async function start() {
        if (take.length) {
            status.textContent = 'Apply or discard the current recording first.';
            return;
        }
        target = host.findTarget();
        if (!target) { status.textContent = 'Choose an editable track at the current position.'; return; }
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
            lastBeat = -1;
            startedAt = performance.now();
            startBeat = host.position(startedAt);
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
        if (target && take.length && host.commit(target, take, true)) {
            status.textContent = `Added ${take.length} recorded notes.`;
            target = undefined;
            take = [];
            updateButton();
            draw();
        }
    };
    destination.onclick = () => {
        if (!take.length) return;
        const newTarget = host.findTarget(Math.min(...take.map(note => note.beat)));
        if (!newTarget) {
            status.textContent = 'Choose an editable track call covering the recorded song positions.';
            return;
        }
        target = newTarget;
        if (host.commit(target, take, false)) {
            status.textContent = `Added ${take.length} recorded notes.`;
            target = undefined;
            take = [];
            updateButton();
        } else {
            status.textContent = `Review how this recording will be applied to ${target.track}.`;
        }
        draw();
    };
    discard.onclick = () => {
        take = [];
        target = undefined;
        status.textContent = 'Recording discarded.';
        updateButton();
        draw();
    };

    function refreshInputs() {
        const selected = input.value;
        const ports = [...(access?.inputs.values() ?? [])].filter(port => port.state === 'connected');
        input.replaceChildren(new Option('Computer keys only', ''), ...ports.map(port => new Option(port.name || 'MIDI input', port.id)));
        input.value = ports.some(port => port.id === selected) ? selected : ports[0]?.id ?? '';
        input.disabled = !ports.length;
        for (const port of access?.inputs.values() ?? []) {
            port.onmidimessage = event => {
                if (port.id !== input.value || !event.data || event.data.length < 3) return;
                const [command, pitch, velocity] = event.data;
                const group = port.id + ':' + (command & 15);
                const key = group + ':' + pitch;
                const at = event.timeStamp || performance.now();
                const type = command & 240;
                if (!active && !pending && (type === 144 || type === 128)
                    && host.stepInput(key, pitch, velocity, type === 144 && velocity > 0)) return;
                if (type === 144 && velocity > 0) noteOn(key, group, pitch, velocity, at);
                else if (type === 128 || type === 144) noteOff(key, pitch, at);
                else if (type === 176 && pitch === 64) pedal(group, velocity >= 64, at);
            };
        }
        midiStatus.textContent = ports.length ? `${ports.length} MIDI input${ports.length === 1 ? '' : 's'} available.` : 'No MIDI inputs found. Computer keys are available.';
    }

    connect.onclick = async () => {
        if (!navigator.requestMIDIAccess) {
            midiStatus.textContent = 'MIDI devices are unavailable in this browser. Use the computer note keys.';
            return;
        }
        try {
            access = await navigator.requestMIDIAccess({ sysex: false });
            access.onstatechange = ({ port }) => {
                if (port?.id === input.value && port.state === 'disconnected') finish(false);
                refreshInputs();
            };
            refreshInputs();
        } catch {
            midiStatus.textContent = 'MIDI access was denied. Computer note keys remain available.';
        }
    };
    input.onchange = () => { if (active) finish(false); };

    window.addEventListener('keydown', event => {
        if (!active || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        const element = event.target as HTMLElement | null;
        if (element?.closest('textarea, input, select, [contenteditable], .monaco-editor, [role="dialog"]')) return;
        const pitch = host.keyPitch(event.code);
        if (pitch === undefined || event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        keyboard.set(event.code, pitch);
        noteOn('computer:' + event.code, 'computer', pitch, 100, event.timeStamp);
    }, true);
    window.addEventListener('keyup', event => {
        const pitch = keyboard.get(event.code);
        if (pitch === undefined) return;
        keyboard.delete(event.code);
        noteOff('computer:' + event.code, pitch, event.timeStamp);
    });
    window.addEventListener('blur', () => {
        for (const [code, pitch] of keyboard) noteOff('computer:' + code, pitch, performance.now());
        keyboard.clear();
    });
    return { finish, tick: (at: number) => { if (active) currentBeat(at); }, isBusy: () => active || pending };
}
