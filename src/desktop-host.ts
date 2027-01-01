type MessageChannel<T> = { onmessage: (message: T) => void };
type Unlisten = () => void;
type DesktopApi = {
    core: {
        invoke<T>(command: string, args?: Record<string, unknown> | Uint8Array,
            options?: { headers: Record<string, string> }): Promise<T>;
        Channel: new <T>() => MessageChannel<T>;
    };
    event: {
        listen<T>(name: string, handler: (event: { payload: T }) => void): Promise<Unlisten>;
    };
};

const api = typeof window === 'undefined' ? undefined : (window as Window & { __TAURI__?: DesktopApi }).__TAURI__;
export const desktopHost = !!api;

export async function openDesktopSong(): Promise<File | null> {
    const data = await api!.core.invoke<ArrayBuffer>('songwalker_open');
    if (!data.byteLength) return null;
    const length = new DataView(data).getUint32(0, true);
    const name = new TextDecoder().decode(data.slice(4, 4 + length));
    return new File([data.slice(4 + length)], name);
}

export async function saveDesktopSong(source: string | ArrayBuffer, name: string): Promise<boolean> {
    const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : new Uint8Array(source);
    return api!.core.invoke<boolean>('songwalker_save', bytes, { headers: { 'songwalker-filename': name } });
}

export async function mountDesktopMenu(commands: Record<'settings' | 'open' | 'save', () => void>) {
    if (!api) return;
    const unlisten = await api.event.listen<keyof typeof commands>('songwalker-menu', event => {
        commands[event.payload]?.();
    });
    window.addEventListener('pagehide', unlisten, { once: true });
    await api.core.invoke('songwalker_editor_ready');
}

export type DesktopMidiPort = { id: string; name: string };

export function desktopMidi(
    portsChanged: (ports: DesktopMidiPort[]) => void,
    receive: (port: DesktopMidiPort, data: Uint8Array, time: number) => void,
) {
    if (!api) return;
    const { core } = api;
    let running = false;
    let ports: DesktopMidiPort[] = [];
    let selected = '';
    let connection: number | undefined;
    let request = 0;
    let timer: number | undefined;
    let selection = Promise.resolve();

    function select(id: string) {
        const generation = ++request;
        selected = '';
        const next = selection.then(() => openPort(id, generation));
        selection = next.catch(() => {});
        return next;
    }

    async function openPort(id: string, generation: number) {
        if (generation !== request) return;
        const previous = connection;
        connection = undefined;
        if (previous !== undefined) await core.invoke('songwalker_midi_disconnect', { generation: previous });
        if (generation !== request) return;
        const port = ports.find(candidate => candidate.id === id);
        if (!port) return;

        const messages = new core.Channel<number[]>();
        messages.onmessage = message => {
            if (generation === request && selected === id) receive(port, Uint8Array.from(message), performance.now());
        };
        const connected = await core.invoke<number>('songwalker_midi_connect', { portId: id, messages });
        if (generation !== request) {
            await core.invoke('songwalker_midi_disconnect', { generation: connected });
            return;
        }
        connection = connected;
        selected = id;
    }

    async function refresh() {
        const next = await core.invoke<DesktopMidiPort[]>('songwalker_midi_ports');
        if (JSON.stringify(next) === JSON.stringify(ports)) return;
        ports = next;
        if (selected && !ports.some(port => port.id === selected)) await select('');
        portsChanged(ports);
    }

    async function start() {
        if (running) return ports;
        await refresh();
        running = true;
        timer = window.setInterval(() => { void refresh().catch(() => {}); }, 1500);
        return ports;
    }

    window.addEventListener('pagehide', () => {
        window.clearInterval(timer);
        void select('').catch(() => {});
    }, { once: true });
    return { start, select, get selected() { return selected; } };
}

export function startNativeOutputCheck() {
    return api!.core.invoke<string>('songwalker_start_audio_check');
}

export function stopNativeOutputCheck() {
    return api!.core.invoke<void>('songwalker_stop_audio_check');
}
