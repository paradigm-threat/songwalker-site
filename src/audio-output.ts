type OutputDevice = { deviceId: string; label: string };
type OutputContext = AudioContext & { setSinkId(id: string): Promise<void> };
type OutputMediaDevices = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };

export function mountAudioOutput(storageKey: string, openContext: () => Promise<AudioContext>) {
    const picker = document.querySelector<HTMLSelectElement>('#song-audio-output')!;
    const choose = document.querySelector<HTMLButtonElement>('#song-audio-output-choose')!;
    const help = document.querySelector<HTMLElement>('#song-audio-output-help')!;
    const status = document.querySelector<HTMLElement>('#song-audio-output-status')!;
    const media = navigator.mediaDevices as OutputMediaDevices | undefined;
    let context: OutputContext | undefined;
    let devices: OutputDevice[] = [];
    let output = '';
    let saved = '';
    let pending = Promise.resolve();
    let attaching: Promise<void> | undefined;

    if (!media?.enumerateDevices || typeof window.AudioContext === 'undefined' ||
        !('setSinkId' in AudioContext.prototype)) {
        picker.disabled = true;
        help.textContent = 'Use system Sound settings to change the output in this browser.';
        picker.parentElement!.title = help.textContent;
        return () => Promise.resolve();
    }

    try { saved = localStorage.getItem(storageKey) ?? ''; } catch { /* Session only. */ }

    function remember(id: string) {
        saved = id;
        try {
            if (id) localStorage.setItem(storageKey, id);
            else localStorage.removeItem(storageKey);
        } catch { /* Session only. */ }
    }

    function render() {
        const showBrowserPicker = Boolean(media?.selectAudioOutput);
        choose.hidden = !showBrowserPicker && (devices.length > 0 || !media?.getUserMedia);
        choose.textContent = showBrowserPicker ? 'Choose another output…' : 'Show audio devices…';
        help.textContent = !choose.hidden && !showBrowserPicker
            ? 'This browser may ask for microphone access to list speakers and headphones. Songwalker stops the microphone immediately and records nothing.'
            : 'This output is used for song playback and live audition.';
        picker.replaceChildren(new Option('System default', ''),
            ...devices.map((device, index) => new Option(device.label || 'Audio output ' + (index + 1), device.deviceId)));
        picker.value = output;
        picker.title = picker.selectedOptions[0]?.textContent ?? '';
        choose.title = help.textContent;
    }

    function enqueue(work: () => Promise<void>) {
        pending = pending.then(work).catch(() => {
            render();
            status.textContent = 'Could not change audio output. Check that the device is connected and available to this site.';
        });
        return pending;
    }

    async function route(id: string, rememberChoice: boolean) {
        if (context) await context.setSinkId(id);
        output = id;
        if (rememberChoice) remember(id);
        render();
    }

    async function refresh(preferred?: OutputDevice, listed?: MediaDeviceInfo[]) {
        try {
            listed ??= await media!.enumerateDevices();
        } catch {
            status.textContent = 'Could not list audio devices. Check browser permissions or use system Sound settings.';
            if (!preferred) return;
            listed = [];
        }
        const available = new Map([...listed.filter(device => device.kind === 'audiooutput'), ...(preferred ? [preferred] : [])]
            .filter(device => device.deviceId && device.deviceId !== 'default')
            .map(device => [device.deviceId, device] as const));
        if (context && output && !available.has(output)) {
            await route('', true);
            status.textContent = 'The selected output is unavailable. Using System default.';
        } else if (!output && saved && available.has(saved)) {
            await route(saved, false);
        }
        devices = [...available.values()];
        render();
    }

    function select(id: string) {
        return enqueue(async () => {
            context ??= await openContext() as OutputContext;
            await route(id, true);
            status.textContent = 'Audio output set to ' + picker.selectedOptions[0].textContent + '.';
        });
    }

    picker.onchange = () => { void select(picker.value); };
    choose.onclick = async () => {
        if (choose.getAttribute('aria-disabled') === 'true') return;
        choose.setAttribute('aria-disabled', 'true');
        try {
            if (media.selectAudioOutput) {
                const device = await media.selectAudioOutput();
                // Keep a newly granted device selectable even if enumeration has not caught up.
                await enqueue(() => refresh(device));
                await select(device.deviceId === 'default' ? '' : device.deviceId);
            } else {
                const stream = await media.getUserMedia({ audio: true });
                let listed: MediaDeviceInfo[];
                try {
                    listed = await media.enumerateDevices();
                } finally {
                    for (const track of stream.getTracks()) track.stop();
                }
                await enqueue(() => refresh(undefined, listed));
                status.textContent = devices.length ? 'Audio devices are available in the list.' :
                    'The browser only exposed System default. Use system Sound settings to choose another device.';
            }
        } catch {
            status.textContent = 'No device was selected. You can use System default or change the output in system Sound settings.';
        } finally {
            choose.removeAttribute('aria-disabled');
            if (choose.hidden && document.activeElement === document.body) picker.focus();
        }
    };
    media.addEventListener('devicechange', () => { void enqueue(() => refresh()); });
    window.addEventListener('focus', () => { void enqueue(() => refresh()); });
    render();
    void enqueue(() => refresh());

    return (audioContext: AudioContext) => {
        attaching ??= enqueue(async () => {
            if (context) return;
            context = audioContext as OutputContext;
            if (!output) return;
            try {
                await context.setSinkId(output);
            } catch {
                output = '';
                remember('');
                render();
                status.textContent = 'Could not restore the saved output. Using System default.';
            }
        });
        return attaching;
    };
}
