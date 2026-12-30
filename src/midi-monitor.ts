import { pitchName } from './song-edit';

function describeMessage(data: Uint8Array): string | undefined {
    const [status, first, second] = data;
    if (status === undefined || status < 0x80) return;
    if (status >= 0xf0) {
        switch (status) {
            case 0xf8: return 'Clock';
            case 0xfa: return 'Start';
            case 0xfb: return 'Continue';
            case 0xfc: return 'Stop';
            case 0xfe: return 'Active sensing';
            case 0xff: return 'Reset';
            default: return 'System message 0x' + status.toString(16).toUpperCase();
        }
    }
    const command = status & 0xf0;
    const channel = 'Ch ' + ((status & 0x0f) + 1) + ' · ';
    const short = command === 0xc0 || command === 0xd0;
    if (first === undefined || first > 127 || (!short && (second === undefined || second > 127))) return;
    switch (command) {
        case 0x80:
        case 0x90:
            return channel + (command === 0x90 && second > 0 ? 'Note on ' : 'Note off ') +
                pitchName(first) + ' · Velocity ' + second;
        case 0xa0: return channel + 'Key pressure ' + pitchName(first) + ' · ' + second;
        case 0xb0: return channel + (first === 64 ? 'Sustain ' + (second >= 64 ? 'on' : 'off') : 'CC ' + first + ' · ' + second);
        case 0xc0: return channel + 'Program change ' + (first + 1);
        case 0xd0: return channel + 'Channel pressure · ' + first;
        case 0xe0: return channel + 'Pitch bend · ' + (first + second * 128 - 8192);
    }
}

export function mountMidiMonitor(connection: HTMLElement, activity: HTMLElement) {
    let count = 0;
    let latest = '';
    let latestMusical = '';
    let frame = 0;

    function reset(message: string) {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        count = 0;
        latest = latestMusical = '';
        activity.textContent = '';
        if (connection.textContent !== message) connection.textContent = message;
    }

    function receive(port: string, data: Uint8Array, selected: boolean) {
        const event = describeMessage(data);
        if (!event) return;
        count++;
        latest = port + (selected ? '' : ' (unselected)') + ' · ' + event;
        // Timing traffic must not replace the last note or control on screen.
        if (data[0] !== 0xf8 && data[0] !== 0xfe) latestMusical = latest;
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            activity.textContent = (latestMusical || latest) + ' · ' + count + (count === 1 ? ' event' : ' events');
        });
    }
    return { reset, receive };
}
