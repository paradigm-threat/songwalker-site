import { bindPanelResize } from './panel-resize';
import { pitchName } from './song-edit';

export type PianoZone = {
    label: string;
    low: number;
    high: number;
    root: number;
    fixedPitch?: boolean;
    velocity?: { low: number; high: number };
    locked?: boolean;
    oneKey?: boolean;
};

type Mapping = {
    name: string;
    zones: PianoZone[];
    selected?: number;
    edit?: boolean;
    move?: boolean;
    status?: string;
};

type Hooks = {
    note: (pitch: number, on: boolean, minimumMs?: number) => void;
    edit: () => void;
    range: (index: number, low: number, high: number) => void;
    focusRange: () => void;
};

const offsets = [.5, 1, 1.5, 2, 2.5, 3.5, 4, 4.5, 5, 5.5, 6, 6.5];
const black = new Set([1, 3, 6, 8, 10]);
const notes = 128;
const tapMinimumMs = 100;
const sweepMinimumMs = 35;
const keyHalf = (pitch: number) => black.has(pitch % 12) ? .34 : .5;
const center = (pitch: number) => Math.floor(pitch / 12) * 7 + offsets[(pitch % 12 + 12) % 12];
const boundary = (pitch: number) => (center(pitch - 1) + center(pitch)) / 2;
const rangeName = (zone: PianoZone) => zone.low === zone.high ? pitchName(zone.low) :
    pitchName(zone.low) + '–' + pitchName(zone.high);

export function mountPianoDock(root: HTMLElement, hooks: Hooks) {
    const viewport = root.querySelector<HTMLElement>('.piano-dock-viewport')!;
    const keybed = root.querySelector<HTMLElement>('.piano-dock-keybed')!;
    const keys = root.querySelector<HTMLElement>('.piano-dock-keys')!;
    const divider = document.getElementById('song-piano-divider')!;
    const widthSlider = document.querySelector<HTMLInputElement>('#song-piano-width')!;
    const heightSlider = document.querySelector<HTMLInputElement>('#song-piano-height')!;
    const widthText = document.getElementById('song-piano-width-value')!;
    const heightText = document.getElementById('song-piano-height-value')!;
    const resetSize = document.querySelector<HTMLButtonElement>('#song-piano-reset-size')!;
    const widthDefault = Number(widthSlider.defaultValue);
    const heightDefault = Number(heightSlider.defaultValue);
    const heightMin = Number(heightSlider.min);
    const heightLimit = Number(heightSlider.max);
    const sizePrefix = import.meta.env.VITE_SONG_STORAGE_KEY + '_piano_';
    let whiteWidth = widthDefault;
    let preferredHeight = heightDefault;
    const strip = root.querySelector<HTMLElement>('.piano-dock-map')!;
    const bands = strip.querySelector<HTMLElement>('.piano-dock-bands')!;
    const edit = document.querySelector<HTMLButtonElement>('#song-piano-edit')!;
    const notice = root.querySelector<HTMLElement>('#song-piano-status')!;
    const grip = root.querySelector<HTMLButtonElement>('#song-piano-range')!;
    const move = [...root.querySelectorAll<HTMLButtonElement>('[data-piano-move]')];
    const keybedEnd = center(notes - 1) + keyHalf(notes - 1);
    keybed.style.inlineSize = `calc(${keybedEnd} * var(--piano-white-width))`;
    let focused = 60;
    let selection = 0;
    let state: Mapping = { name: '', zones: [] };
    const byKey = new Map<number, HTMLButtonElement>();
    const down = new Map<string, number>();
    const input = new Set<number>();
    let playback = new Set<number>();
    const pointers = new Map<number, { x: number; y: number }>();
    let drag: { id: number; index: number; start: number; edge?: 'low' | 'high'; delta: number; frame?: number } | undefined;

    function visibleNotes() {
        const left = viewport.scrollLeft / whiteWidth;
        const right = left + viewport.clientWidth / whiteWidth;
        let first = 0, last = notes - 1;
        while (first < last && center(first) + keyHalf(first) <= left) first++;
        while (last > first && center(last) - keyHalf(last) >= right) last--;
        return { first, last };
    }
    const position = (element: HTMLElement, from: number, to: number) => {
        element.style.insetInlineStart = `calc(${from} * var(--piano-white-width))`;
        element.style.inlineSize = `calc(${to - from} * var(--piano-white-width))`;
    };
    const inRange = (zone: PianoZone, pitch: number) => zone.low <= pitch && pitch <= zone.high;
    const selected = () => state.zones[selection];
    const canMove = (zone?: PianoZone) => Boolean(state.move && zone && !zone.locked);
    function pitchAt(x: number) {
        const box = strip.getBoundingClientRect();
        const point = (x - box.left) / whiteWidth;
        let pitch = visibleNotes().first;
        while (pitch > 0 && point < boundary(pitch)) pitch--;
        while (pitch < notes - 1 && point >= boundary(pitch + 1)) pitch++;
        return pitch;
    }
    const limit = (delta: number, zone: PianoZone) => Math.max(-zone.low, Math.min(127 - zone.high, delta));

    function shifted(zone: PianoZone, delta: number, edge?: 'low' | 'high') {
        if (edge === 'low') return { ...zone, low: Math.max(0, Math.min(zone.high, zone.low + delta)) };
        if (edge === 'high') return { ...zone, high: Math.max(zone.low, Math.min(127, zone.high + delta)) };
        const step = limit(delta, zone);
        return { ...zone, low: zone.low + step, high: zone.high + step };
    }

    function paintKey(pitch: number) {
        const key = byKey.get(pitch);
        if (!key) return;
        key.toggleAttribute('data-midi-note', input.has(pitch));
        key.toggleAttribute('data-song-note', playback.has(pitch));
        key.toggleAttribute('data-sounding', input.has(pitch) || playback.has(pitch) || [...down.values()].includes(pitch));
    }

    function press(id: string, pitch: number) {
        if (down.has(id)) return;
        const alreadyDown = [...down.values()].includes(pitch);
        down.set(id, pitch);
        if (!alreadyDown) hooks.note(pitch, true);
        paintKey(pitch);
    }
    function release(id: string, minimumMs = 0) {
        const pitch = down.get(id);
        if (pitch === undefined) return;
        down.delete(id);
        if (![...down.values()].includes(pitch)) hooks.note(pitch, false, minimumMs);
        paintKey(pitch);
    }
    function reveal(pitch: number) {
        const left = (center(pitch) - keyHalf(pitch)) * whiteWidth;
        const right = (center(pitch) + keyHalf(pitch)) * whiteWidth;
        if (left < viewport.scrollLeft) viewport.scrollLeft = left;
        else if (right > viewport.scrollLeft + viewport.clientWidth) viewport.scrollLeft = right - viewport.clientWidth;
    }
    function moveFocus(pitch: number, focus = true) {
        const button = byKey.get(pitch);
        if (!button) return;
        const old = byKey.get(focused);
        if (old) old.tabIndex = -1;
        focused = pitch;
        button.tabIndex = 0;
        if (focus) button.focus({ preventScroll: true });
    }
    function updateViewport() {
        const { first, last } = visibleNotes();
        if (focused < first || focused > last) {
            moveFocus(Math.max(first, Math.min(last, focused)), keys.contains(document.activeElement));
        }
    }

    function heightBounds() {
        return { min: heightMin, max: Math.max(heightMin, Math.min(heightLimit, Math.floor(window.innerHeight * .4))) };
    }

    function applyWidth(size: number) {
        const left = viewport.scrollLeft / whiteWidth;
        widthSlider.value = String(size);
        whiteWidth = widthSlider.valueAsNumber;
        root.style.setProperty('--piano-white-width', whiteWidth + 'px');
        widthSlider.setAttribute('aria-valuetext', whiteWidth + ' pixels');
        widthText.textContent = whiteWidth + ' px';
        viewport.scrollLeft = left * whiteWidth;
        if (byKey.size) updateViewport();
    }

    function applyHeight() {
        const { min, max } = heightBounds();
        const height = Math.min(max, Math.max(min, Math.round(preferredHeight)));
        root.style.setProperty('--piano-key-height', height + 'px');
        heightSlider.max = String(max);
        heightSlider.value = String(height);
        heightSlider.setAttribute('aria-valuetext', height + ' pixels');
        heightText.textContent = height + ' px';
        divider.setAttribute('aria-valuemax', String(max));
        divider.setAttribute('aria-valuenow', String(height));
        divider.setAttribute('aria-valuetext', height + ' pixels');
    }
    function setHeight(value: number) {
        const { min, max } = heightBounds();
        preferredHeight = Math.min(max, Math.max(min, Math.round(value)));
        applyHeight();
    }
    function readSize(name: string, fallback: number) {
        try {
            const value = localStorage.getItem(sizePrefix + name);
            if (value !== null && value.trim() && Number.isFinite(Number(value))) return Number(value);
        } catch { /* Session only. */ }
        return fallback;
    }
    function saveSize(name: string, value: number) {
        try { localStorage.setItem(sizePrefix + name, String(value)); } catch { /* Session only. */ }
    }

    function renderKeys() {
        const fragment = document.createDocumentFragment();
        for (let pitch = 0; pitch < notes; pitch++) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = black.has(pitch % 12) ? 'piano-key-black' : 'piano-key-white';
            button.dataset.pianoPitch = String(pitch);
            const label = pitchName(pitch);
            button.setAttribute('aria-label', label);
            if (pitch % 12 === 0) button.textContent = label;
            button.tabIndex = pitch === focused ? 0 : -1;
            position(button, center(pitch) - keyHalf(pitch), center(pitch) + keyHalf(pitch));
            button.onkeydown = event => {
                const { first, last } = visibleNotes();
                const target = { ArrowLeft: pitch - 1, ArrowRight: pitch + 1, Home: first, End: last }[event.key];
                if (target !== undefined && target >= 0 && target < notes) {
                    event.preventDefault();
                    reveal(target);
                    moveFocus(target);
                } else if (event.key === ' ' || event.key === 'Enter') {
                    event.preventDefault();
                    press('key:' + event.code, pitch);
                }
            };
            button.onkeyup = event => release('key:' + event.code, tapMinimumMs);
            button.onblur = () => { for (const id of down.keys()) if (id.startsWith('key:')) release(id); };
            button.onclick = event => {
                if (event.detail !== 0) return;
                const id = 'tap:' + pitch;
                press(id, pitch);
                window.setTimeout(() => release(id, tapMinimumMs), 230);
            };
            byKey.set(pitch, button);
            fragment.append(button);
        }
        keys.replaceChildren(fragment);
        renderMapping();
    }

    function hitKey(target: EventTarget | null) {
        const key = target instanceof Element ? target.closest<HTMLElement>('[data-piano-pitch]') : null;
        return key && keys.contains(key) ? Number(key.dataset.pianoPitch) : undefined;
    }

    function sweep(pointerId: number, x: number, y: number) {
        const previous = pointers.get(pointerId);
        if (!previous) return;
        const dx = x - previous.x;
        const dy = y - previous.y;
        const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 6);
        const id = 'pointer:' + pointerId;
        // Captured events target the keybed. Hit-test the actual path, including gaps between samples.
        for (let step = 1; step <= steps; step++) {
            const pitch = hitKey(document.elementFromPoint(previous.x + dx * step / steps, previous.y + dy * step / steps));
            if (pitch === down.get(id)) continue;
            release(id, sweepMinimumMs);
            if (pitch !== undefined) press(id, pitch);
        }
        pointers.set(pointerId, { x, y });
    }

    function endPointer(pointerId: number, minimumMs = 0) {
        if (pointers.delete(pointerId)) release('pointer:' + pointerId, minimumMs);
    }

    function cancelPointers() {
        for (const pointerId of pointers.keys()) {
            endPointer(pointerId);
            if (keys.hasPointerCapture(pointerId)) keys.releasePointerCapture(pointerId);
        }
    }

    keys.onpointerdown = event => {
        if (event.button !== 0) return;
        const pitch = hitKey(event.target);
        if (pitch === undefined) return;
        event.preventDefault();
        moveFocus(pitch);
        keys.setPointerCapture(event.pointerId);
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        press('pointer:' + event.pointerId, pitch);
    };
    keys.onpointermove = event => {
        if (!pointers.has(event.pointerId)) return;
        for (const sample of event.getCoalescedEvents?.() ?? []) {
            sweep(event.pointerId, sample.clientX, sample.clientY);
        }
        sweep(event.pointerId, event.clientX, event.clientY);
    };
    keys.onpointerup = event => {
        sweep(event.pointerId, event.clientX, event.clientY);
        endPointer(event.pointerId, tapMinimumMs);
    };
    keys.onpointercancel = keys.onlostpointercapture = event => endPointer(event.pointerId);
    viewport.addEventListener('scroll', updateViewport, { passive: true });

    function renderMapping() {
        const zones = state.zones.map((zone, i) => drag?.index === i
            ? shifted(zone, drag.delta, drag.edge) : zone);
        const coverage = Array.from({ length: notes }, (_, pitch) => zones.filter(zone => inRange(zone, pitch)));
        for (const [pitch, button] of byKey) {
            button.toggleAttribute('data-mapped', Boolean(coverage[pitch].length));
            paintKey(pitch);
        }
        strip.hidden = !zones.length || state.selected === undefined;
        const fragment = document.createDocumentFragment();
        for (let i = 0; !strip.hidden && i < notes;) {
            const hits = coverage[i];
            let after = i + 1;
            while (after < notes && coverage[after].length === hits.length &&
                coverage[after].every((zone, index) => zone === hits[index])) after++;
            if (hits.length) {
                const band = document.createElement('span');
                band.textContent = hits.length > 1 ? hits.length + ' layers' : hits[0].label;
                band.classList.toggle('selected', hits.includes(zones[selection]));
                position(band, i === 0 ? 0 : boundary(i), after === notes ? keybedEnd : boundary(after));
                fragment.append(band);
            }
            i = after;
        }
        bands.replaceChildren(fragment);
        const zone = zones[selection];
        const moveSelected = canMove(zone);
        grip.hidden = !moveSelected;
        if (moveSelected) {
            grip.textContent = rangeName(zone);
            grip.setAttribute('aria-label', rangeName(zone) + ', selected sample range. Use Left and Right to move it.');
            grip.toggleAttribute('data-resizable', !zone.oneKey && zone.low !== zone.high);
            position(grip, zone.low === 0 ? 0 : boundary(zone.low),
                zone.high === notes - 1 ? keybedEnd : boundary(zone.high + 1));
        }
        for (const button of move) {
            button.hidden = !moveSelected;
            button.setAttribute('aria-disabled', String(!zone || limit(Number(button.dataset.pianoMove), zone) === 0));
        }
    }

    function outside(low: number, high = low) {
        const { first, last } = visibleNotes();
        return high < first || low > last;
    }
    function scrollTo(pitch: number) {
        viewport.scrollLeft = Math.floor(pitch / 12) * 7 * whiteWidth;
        updateViewport();
    }

    function shift(index: number, steps: number, edge?: 'low' | 'high') {
        const original = state.zones[index];
        if (!canMove(original) || !steps) return;
        const zone = shifted(original, steps, edge);
        if (zone.low === original.low && zone.high === original.high) return;
        hooks.range(index, zone.low, zone.high);
        if (outside(zone.low, zone.high)) scrollTo(zone.low);
    }
    function dragEdge(x: number) {
        const box = grip.getBoundingClientRect();
        if (!grip.hasAttribute('data-resizable') || box.width < 44) return;
        if (x - box.left <= 8) return 'low' as const;
        if (box.right - x <= 8) return 'high' as const;
    }
    function cancelDrag() {
        if (!drag) return;
        if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
        drag = undefined;
        renderMapping();
    }
    grip.onpointerdown = event => {
        const zone = selected();
        if (event.button !== 0 || !canMove(zone)) return;
        drag = { id: event.pointerId, index: selection, start: pitchAt(event.clientX), edge: dragEdge(event.clientX), delta: 0 };
        grip.setPointerCapture(event.pointerId);
    };
    grip.onpointermove = event => {
        const active = drag;
        if (!active) {
            const zone = selected();
            grip.style.cursor = zone && dragEdge(event.clientX) ? 'ew-resize' : 'grab';
            return;
        }
        if (active.id !== event.pointerId) return;
        active.delta = pitchAt(event.clientX) - active.start;
        active.frame ??= requestAnimationFrame(() => { active.frame = undefined; renderMapping(); });
    };
    grip.onpointerup = event => {
        const active = drag;
        if (active?.id !== event.pointerId) return;
        const delta = pitchAt(event.clientX) - active.start;
        cancelDrag();
        shift(active.index, delta, active.edge);
    };
    grip.onpointercancel = grip.onlostpointercapture = cancelDrag;
    grip.onclick = event => { if (event.detail === 0) hooks.focusRange(); };
    grip.onkeydown = event => {
        if (event.key === 'Escape') cancelDrag();
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        shift(selection, event.key === 'ArrowLeft' ? -1 : 1);
    };
    for (const button of move) button.onclick = () => shift(selection, Number(button.dataset.pianoMove));
    edit.onclick = hooks.edit;
    window.addEventListener('blur', () => {
        cancelDrag();
        cancelPointers();
        for (const id of down.keys()) release(id);
    });
    widthSlider.oninput = () => applyWidth(widthSlider.valueAsNumber);
    widthSlider.onchange = () => saveSize('key_width', whiteWidth);
    heightSlider.oninput = () => setHeight(heightSlider.valueAsNumber);
    const saveHeight = () => saveSize('key_height', preferredHeight);
    heightSlider.onchange = saveHeight;
    const finishResize = bindPanelResize(divider, {
        value: () => heightSlider.valueAsNumber,
        apply: setHeight,
        save: saveHeight,
        bounds: heightBounds,
        reset: heightDefault,
        step: 4,
    });
    resetSize.onclick = () => {
        applyWidth(widthDefault);
        preferredHeight = heightDefault;
        applyHeight();
        saveSize('key_width', whiteWidth);
        saveHeight();
    };
    window.addEventListener('resize', () => { finishResize(false); applyHeight(); });
    const panel = root.closest('details');
    panel?.addEventListener('toggle', () => {
        if (!panel.open) {
            finishResize(false);
            cancelPointers();
        }
    });
    preferredHeight = Math.max(heightMin, Math.min(heightLimit, readSize('key_height', heightDefault)));
    applyHeight();
    applyWidth(readSize('key_width', widthDefault));
    new ResizeObserver(updateViewport).observe(viewport);
    renderKeys();
    scrollTo(focused);

    return {
        show(mapping: Mapping) {
            const changed = state.name !== mapping.name;
            const mappingChanged = JSON.stringify(state.zones) !== JSON.stringify(mapping.zones);
            const oldSelection = selection;
            if (drag) {
                const before = state.zones[drag.index], after = mapping.zones[drag.index];
                if (!after || before.low !== after.low || before.high !== after.high ||
                    state.selected !== mapping.selected || !mapping.move) cancelDrag();
            }
            state = mapping;
            selection = mapping.selected ?? (changed ? 0 : Math.min(selection, Math.max(mapping.zones.length - 1, 0)));
            if (notice.textContent !== (mapping.status ?? '')) notice.textContent = mapping.status ?? '';
            edit.hidden = !mapping.edit;
            const zone = selected();
            if (zone && (changed || selection !== oldSelection || mappingChanged && !mapping.move) &&
                outside(zone.low, zone.high)) scrollTo(zone.low);
            renderMapping();
        },
        indicate(pitch: number, on: boolean) {
            if (on) input.add(pitch);
            else input.delete(pitch);
            if (on && !state.move && !keys.contains(document.activeElement) && !down.size && outside(pitch)) scrollTo(pitch);
            else paintKey(pitch);
        },
        showPlayback(pitches: readonly number[]) {
            if (pitches.length === playback.size && pitches.every(pitch => playback.has(pitch))) return;
            const previous = playback;
            playback = new Set(pitches);
            for (const pitch of previous) if (!playback.has(pitch)) paintKey(pitch);
            for (const pitch of playback) if (!previous.has(pitch)) paintKey(pitch);
        },
        clear() {
            cancelPointers();
            for (const id of down.keys()) release(id);
            input.clear();
            for (const pitch of byKey.keys()) paintKey(pitch);
        },
    };
}
