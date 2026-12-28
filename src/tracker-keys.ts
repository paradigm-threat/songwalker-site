export type TrackerProfile = 'openmpt' | 'impulse';

const impulse = ['KeyZ KeyS KeyX KeyD KeyC KeyV KeyG KeyB KeyH KeyN KeyJ KeyM',
    'KeyQ Digit2 KeyW Digit3 KeyE KeyR Digit5 KeyT Digit6 KeyY Digit7 KeyU'];
const openmpt = ['KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight',
    'KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backslash',
    'KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash'];

export function trackerPitch(profile: TrackerProfile, code: string, octave: number) {
    const rows = profile === 'openmpt' ? openmpt : impulse;
    for (const [row, keys] of rows.entries()) {
        const index = keys.split(' ').indexOf(code);
        if (index !== -1) {
            const pitch = (octave + 1 + row) * 12 + index;
            return pitch <= 127 ? pitch : undefined;
        }
    }
}

export function trackerTranspose(profile: TrackerProfile, event: KeyboardEvent) {
    if (profile === 'impulse' ? !event.altKey : !(event.ctrlKey || event.metaKey)) return undefined;
    if (event.code !== 'KeyQ' && event.code !== 'KeyA') return undefined;
    return (event.code === 'KeyQ' ? 1 : -1) * (event.shiftKey ? 12 : 1);
}
