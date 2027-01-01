import { noteName, type SampleMapping } from './archive-samples.ts';
import type { PianoZone } from './piano-dock.ts';

const keyWidth = 20;
type Edge = 'low' | 'high';
type Drag = { pointer: number; index: number; start: number; zone: PianoZone; edge?: Edge; bar: HTMLButtonElement };
type MapActions = {
    select(index: number): void;
    range(index: number, low: number, high: number): void;
    target(note: number): void;
    drop(event: DragEvent, note: number): void;
    accepts(event: DragEvent): boolean;
};

export function availableSampleRange(zones: readonly PianoZone[], index: number) {
    const zone = zones[index];
    if (!zone || zone.oneKey) return null;
    const layer = zone.velocity;
    if (!Number.isInteger(zone.low) || !Number.isInteger(zone.high) ||
        zone.low > zone.high || zone.low < 0 || zone.high > 127) return null;
    let low = 0;
    let high = 127;
    for (const [other, neighbor] of zones.entries()) {
        const otherLayer = neighbor.velocity;
        if (other === index || layer && otherLayer &&
            (layer.low > otherLayer.high || layer.high < otherLayer.low)) continue;
        if (neighbor.high < zone.low) low = Math.max(low, neighbor.high + 1);
        else if (neighbor.low > zone.high) high = Math.min(high, neighbor.low - 1);
        else return null;
    }
    return { low, high };
}

function position(zone: PianoZone, delta: number, edge?: Edge) {
    if (edge === 'low') return { low: Math.max(0, Math.min(zone.high, zone.low + delta)), high: zone.high };
    if (edge === 'high') return { low: zone.low, high: Math.min(127, Math.max(zone.low, zone.high + delta)) };
    const steps = Math.max(-zone.low, Math.min(127 - zone.high, delta));
    return { low: zone.low + steps, high: zone.high + steps };
}

export function mountSampleKeyMap(host: HTMLElement, actions: MapActions) {
    const ruler = host.querySelector<HTMLElement>('[data-map-ruler]')!;
    const lanes = host.querySelector<HTMLElement>('[data-map-lanes]')!;
    const surface = ruler.parentElement!;
    host.style.setProperty('--sample-key', keyWidth + 'px');
    let zones: PianoZone[] = [];
    let editable = false;
    let drag: Drag | undefined;
    let note = 60;
    let dropKey: HTMLElement | undefined;

    const keys = Array.from({ length: 128 }, (_, midi) => {
        const key = document.createElement('span');
        key.dataset.note = String(midi);
        key.classList.toggle('accidental', noteName(midi).includes('#'));
        if (midi % 12 === 0) key.textContent = noteName(midi);
        return key;
    });
    ruler.append(...keys);

    function pitchAt(clientX: number) {
        return Math.max(0, Math.min(127, Math.floor((clientX - ruler.getBoundingClientRect().left) / keyWidth)));
    }
    function paint(bar: HTMLButtonElement, range: Pick<SampleMapping, 'low' | 'high'>) {
        bar.style.left = range.low * keyWidth + 'px';
        bar.style.width = (range.high - range.low + 1) * keyWidth + 'px';
    }

    ruler.onclick = event => actions.target(pitchAt(event.clientX));
    surface.ondragover = event => {
        if (!actions.accepts(event)) return;
        event.preventDefault();
        event.dataTransfer!.dropEffect = 'copy';
        const pitch = pitchAt(event.clientX);
        if (dropKey !== keys[pitch]) {
            dropKey?.removeAttribute('data-drop');
            dropKey = keys[pitch];
            dropKey.setAttribute('data-drop', '');
        }
    };
    function clearDrop() {
        dropKey?.removeAttribute('data-drop');
        dropKey = undefined;
    }
    surface.ondragleave = clearDrop;
    surface.ondrop = event => {
        if (!actions.accepts(event)) return;
        event.preventDefault();
        event.stopPropagation();
        clearDrop();
        actions.target(pitchAt(event.clientX));
        actions.drop(event, pitchAt(event.clientX));
    };

    lanes.onpointerdown = event => {
        const target = event.target as HTMLElement;
        const bar = target.closest<HTMLButtonElement>('[data-map-zone]');
        if (!editable || !bar || event.button !== 0) return;
        const index = Number(bar.dataset.mapZone);
        const zone = zones[index];
        const edge = target.dataset.edge as Edge | undefined;
        drag = { pointer: event.pointerId, index, start: pitchAt(event.clientX), zone, bar, edge };
        lanes.setPointerCapture(event.pointerId);
    };
    lanes.onpointermove = event => {
        if (!drag || event.pointerId !== drag.pointer) return;
        paint(drag.bar, position(drag.zone, pitchAt(event.clientX) - drag.start, drag.edge));
    };
    lanes.onpointerup = event => {
        if (!drag || event.pointerId !== drag.pointer) return;
        const { index, start, edge, zone } = drag;
        drag = undefined;
        const delta = pitchAt(event.clientX) - start;
        if (!delta) { actions.select(index); return; }
        const range = position(zone, delta, edge);
        actions.range(index, range.low, range.high);
    };
    const cancelDrag = () => {
        if (!drag) return;
        paint(drag.bar, drag.zone);
        drag = undefined;
    };
    lanes.onpointercancel = lanes.onlostpointercapture = cancelDrag;
    lanes.onclick = event => {
        if (editable && event.detail) return;
        const bar = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-map-zone]');
        if (bar) actions.select(Number(bar.dataset.mapZone));
    };
    lanes.onkeydown = event => {
        const bar = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-map-zone]');
        if (!editable || !bar || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        event.preventDefault();
        event.stopPropagation();
        const index = Number(bar.dataset.mapZone);
        const zone = zones[index];
        const { low, high } = position(zone, event.key === 'ArrowLeft' ? -1 : 1);
        actions.range(index, low, high);
    };

    function target(value: number, reveal = false) {
        if (!Number.isInteger(value) || value < 0 || value > 127) return;
        keys[note].removeAttribute('data-target');
        note = value;
        keys[note].setAttribute('data-target', '');
        if (reveal) host.scrollLeft = Math.max(0, (note - 5) * keyWidth);
    }
    function update(next: PianoZone[], selected: number, writable: boolean, scrollToSelection = false) {
        const focused = (document.activeElement as HTMLElement | null)?.dataset.mapZone;
        zones = next;
        editable = writable;
        lanes.replaceChildren(...next.map((zone, index) => {
            const lane = document.createElement('div');
            lane.className = 'sample-map-lane';
            if (!Number.isInteger(zone.low) || !Number.isInteger(zone.high) || zone.low < 0 ||
                zone.high > 127 || zone.low > zone.high) return lane;
            const bar = document.createElement('button');
            bar.type = 'button';
            bar.className = 'sample-map-zone';
            bar.dataset.mapZone = String(index);
            bar.setAttribute('aria-pressed', String(index === selected));
            const range = zone.low === zone.high ? noteName(zone.low) : noteName(zone.low) + '–' + noteName(zone.high);
            const velocity = zone.velocity ? ', velocity ' + zone.velocity.low + '–' + zone.velocity.high : '';
            bar.setAttribute('aria-label', zone.label + ', ' + range + velocity + (zone.fixedPitch ? ', fixed pitch' : ', root ' + noteName(zone.root)));
            const label = document.createElement('span');
            label.textContent = zone.label;
            bar.append(label);
            if (writable && !zone.oneKey) {
                for (const edge of ['low', 'high']) {
                    const handle = document.createElement('span');
                    handle.dataset.edge = edge;
                    handle.setAttribute('aria-hidden', 'true');
                    bar.append(handle);
                }
            }
            if (!zone.fixedPitch && zone.root >= zone.low && zone.root <= zone.high) {
                const mark = document.createElement('span');
                mark.className = 'sample-map-root';
                mark.style.left = ((zone.root - zone.low + 0.5) * keyWidth) + 'px';
                mark.setAttribute('aria-hidden', 'true');
                bar.append(mark);
            }
            paint(bar, zone);
            lane.append(bar);
            return lane;
        }));
        if (focused !== undefined) lanes.querySelector<HTMLElement>('[data-map-zone="' + focused + '"]')?.focus({ preventScroll: true });
        const zone = next[selected];
        if (scrollToSelection && zone && (zone.low * keyWidth >= host.scrollLeft + host.clientWidth ||
            (zone.high + 1) * keyWidth <= host.scrollLeft)) {
            host.scrollLeft = Math.max(0, (zone.low - 3) * keyWidth);
        }
    }

    target(note, true);
    return { update, target };
}
