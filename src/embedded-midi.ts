export type MidiPort = { id: string; name: string };

export type EmbeddedMidiHost = {
    list(): Promise<MidiPort[]>;
    listen(id: string, receive: (data: Uint8Array) => void, lost: () => void): Promise<() => void>;
};

export function browserMidiHost(): EmbeddedMidiHost | undefined {
    if (!navigator.requestMIDIAccess) return;
    let access: Promise<MIDIAccess> | undefined;
    function open() {
        access ??= navigator.requestMIDIAccess({ sysex: false }).catch(error => {
            access = undefined;
            throw error;
        });
        return access;
    }
    return {
        async list() {
            const midi = await open();
            return [...midi.inputs.values()].filter(port => port.state === 'connected')
                .map(port => ({ id: port.id, name: port.name || 'MIDI input' }));
        },
        async listen(id, receive, lost) {
            const midi = await open();
            const port = midi.inputs.get(id);
            if (!port || port.state !== 'connected') throw Error('This MIDI input disconnected.');
            const onMessage = (event: MIDIMessageEvent) => { if (event.data) receive(event.data); };
            const onState = () => { if (port.state === 'disconnected') lost(); };
            port.addEventListener('midimessage', onMessage);
            port.addEventListener('statechange', onState);
            return () => {
                port.removeEventListener('midimessage', onMessage);
                port.removeEventListener('statechange', onState);
                void port.close?.().catch(() => {});
            };
        },
    };
}

export function mountEmbeddedMidi(container: HTMLElement, host: EmbeddedMidiHost,
    unlock: () => Promise<void>, receive: (data: Uint8Array) => void, stopNotes: () => void) {
    const connect = document.createElement('button');
    connect.type = 'button';
    connect.textContent = 'Connect MIDI';
    const label = document.createElement('label');
    label.hidden = true;
    const ports = document.createElement('select');
    label.append('MIDI input ', ports);
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    const controls = document.createElement('div');
    controls.className = 'songwalker-embedded-midi';
    controls.append(connect, label, status);
    container.append(controls);
    let connection: (() => void) | undefined;
    let version = 0;
    let busy = false;

    function stop() {
        version++;
        const close = connection;
        connection = undefined;
        close?.();
        busy = false;
        connect.disabled = false;
        connect.textContent = 'Connect MIDI';
        stopNotes();
    }
    const report = (error: unknown) => {
        status.textContent = error instanceof Error ? error.message : String(error);
    };
    async function select(id: string) {
        stop();
        if (!id) return;
        const request = version;
        busy = connect.disabled = true;
        try {
            const close = await host.listen(id, data => {
                if (version === request) receive(data);
            }, () => {
                if (version !== request) return;
                stop();
                status.textContent = 'MIDI input disconnected. Connect MIDI to refresh the inputs.';
            });
            if (request !== version) {
                close();
                return;
            }
            connection = close;
            status.textContent = 'Connected to ' + (ports.selectedOptions[0]?.text || 'MIDI input') + '.';
            connect.textContent = 'Disconnect MIDI';
        } catch (error) {
            if (request === version) report(error);
        } finally {
            if (request === version) busy = connect.disabled = false;
        }
    }
    ports.onchange = () => { if (!busy) void select(ports.value); };
    connect.onclick = () => {
        if (busy) return;
        if (connection) {
            stop();
            status.textContent = 'MIDI disconnected.';
            return;
        }
        const request = ++version;
        busy = connect.disabled = true;
        status.textContent = 'Checking MIDI inputs…';
        void Promise.all([unlock(), host.list()]).then(([, inputs]) => {
            if (request !== version) return;
            const previous = ports.value;
            ports.replaceChildren(...inputs.map(port => new Option(port.name, port.id, false, port.id === previous)));
            label.hidden = !inputs.length;
            if (ports.value) return select(ports.value);
            status.textContent = 'No MIDI inputs found.';
        }).catch(error => { if (request === version) report(error); }).finally(() => {
            if (request === version) busy = connect.disabled = false;
        });
    };
    return {
        connected: () => connection !== undefined,
        stop() {
            stop();
            status.textContent = '';
        },
    };
}
