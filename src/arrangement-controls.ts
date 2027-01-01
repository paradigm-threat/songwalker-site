import type { Arrangement, Phrase } from './arrangement-edit';
import { beatText, type Inspection } from './song-edit';

export type LoopRange = { start: number; end: number };
type Host = {
    seek: (beat: number) => void;
    loop: (range?: LoopRange) => void;
    edit: (subject: number | Phrase, beat: number) => void;
};

export function mountArrangementControls(panel: HTMLElement, ruler: HTMLElement, host: Host) {
    const field = <T extends HTMLElement>(id: string) => panel.querySelector<T>('#' + id)!;
    const picker = field<HTMLSelectElement>('arrange-phrase');
    const position = field<HTMLInputElement>('arrange-position');
    const snap = field<HTMLSelectElement>('arrange-snap');
    const seek = field<HTMLButtonElement>('arrange-seek');
    const place = field<HTMLButtonElement>('arrange-place');
    const move = field<HTMLButtonElement>('arrange-move');
    const start = field<HTMLInputElement>('arrange-loop-start');
    const end = field<HTMLInputElement>('arrange-loop-end');
    const loop = field<HTMLButtonElement>('arrange-loop');
    const status = field('arrange-status');
    const scroller = panel.querySelector<HTMLElement>('.song-arrange')!;
    let phrases: Phrase[] = [];
    let song: Inspection | undefined;
    let timeline: Arrangement | undefined;
    let selected: number | undefined;
    let editable = false;
    let head = 0;
    let loopRange: LoopRange | undefined;
    let enabled = false;
    let suppressClick = false;
    let drag: { pointer: number; subject: number | Phrase; point: number; x: number; shift: number;
        active: boolean; over: boolean; marker: HTMLElement } | undefined;

    const say = (message: string) => { status.textContent = message; };
    const chosen = () => phrases.find(phrase => phrase.id === picker.value);
    const started = () => Number(ruler.dataset.beats) || 8;
    function paint() {
        const scrub = ruler.querySelector<HTMLInputElement>('.arrange-scrub');
        const playhead = ruler.querySelector<HTMLElement>('.arrange-playhead');
        const overlay = ruler.querySelector<HTMLElement>('.arrange-loop-overlay');
        if (!scrub || !playhead || !overlay) return;
        const total = started();
        scrub.value = beatText(Math.min(total, head) + 1);
        scrub.setAttribute('aria-valuetext', 'Beat ' + beatText(Math.min(total, head) + 1));
        const position = Math.min(100, head / total * 100) + '%';
        playhead.style.left = position;
        scroller.style.setProperty('--arrange-head', position);
        scroller.toggleAttribute('data-loop-enabled', enabled);
        scroller.toggleAttribute('data-loop-range', Boolean(loopRange));
        overlay.hidden = !loopRange;
        overlay.toggleAttribute('data-enabled', enabled);
        if (loopRange) {
            overlay.style.left = loopRange.start / total * 100 + '%';
            overlay.style.width = (loopRange.end - loopRange.start) / total * 100 + '%';
            scroller.style.setProperty('--arrange-loop-left', overlay.style.left);
            scroller.style.setProperty('--arrange-loop-width', overlay.style.width);
        }
    }

    function setHead(beat: number, syncField = true) {
        head = Math.max(0, beat);
        if (syncField && document.activeElement !== position) position.value = beatText(head + 1);
        paint();
    }

    function readPosition() {
        return position.reportValidity() && Number.isFinite(position.valueAsNumber) ? position.valueAsNumber - 1 : undefined;
    }
    function setSelection(index: number | undefined, canEdit: boolean) {
        selected = index;
        editable = canEdit;
        if (!canEdit) cancelDrag();
        const clip = timeline?.placements.find(clip => clip.id === index);
        place.disabled = !canEdit || !chosen();
        move.disabled = !canEdit || !clip?.editable;
    }
    function refresh(arrangement: Arrangement, score: Inspection, index: number | undefined, canEdit: boolean) {
        song = score;
        timeline = arrangement;
        const next = arrangement.phrases;
        if (JSON.stringify(next) !== JSON.stringify(phrases) || !picker.options.length) {
            const previous = picker.value;
            phrases = next;
            picker.replaceChildren(...(next.length ? next : [{ id: '', name: 'No phrases' }])
                .map(phrase => new Option(phrase.id || phrase.name, phrase.id)));
            if (next.some(phrase => phrase.id === previous)) picker.value = previous;
        }
        picker.disabled = !phrases.length;
        setSelection(index, canEdit);
        if (loopRange && (!score || loopRange.end > score.score.total_beats + 0.00002)) clearLoop();
        paint();
    }
    function applyInput(subject: number | Phrase | undefined) {
        const beat = readPosition();
        if (subject !== undefined && beat !== undefined) host.edit(subject, beat);
    }
    picker.onchange = () => setSelection(selected, editable);
    place.onclick = () => { if (!suppressClick) applyInput(chosen()); };
    move.onclick = () => applyInput(selected);
    seek.onclick = () => { const beat = readPosition(); if (beat !== undefined) host.seek(beat); };
    position.onkeydown = event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        seek.click();
    };
    field('arrange-rewind').onclick = () => { position.value = '1'; host.seek(0); };

    function readLoop(): LoopRange | undefined {
        const a = start.valueAsNumber - 1, b = end.valueAsNumber - 1;
        return a >= 0 && b > a && b <= (song?.score.total_beats ?? 0) + 0.00002 ? { start: a, end: b } : undefined;
    }
    function updateLoop(announce = true) {
        loopRange = readLoop();
        if (!loopRange && enabled) toggleLoop(false);
        else if (enabled) host.loop(loopRange);
        if (announce && start.value && end.value && !loopRange) say('Choose a loop start before its end, within the song.');
        else if (announce && loopRange) say('Loop range is beats ' + beatText(loopRange.start + 1) + ' to ' + beatText(loopRange.end + 1) + '.');
        paint();
    }
    function toggleLoop(on: boolean) {
        if (on && !loopRange) {
            say('Set a valid loop start and end first.');
            return;
        }
        enabled = on;
        loop.setAttribute('aria-pressed', String(on));
        host.loop(on ? loopRange : undefined);
        paint();
    }
    function clearLoop() {
        const wasEnabled = enabled;
        start.value = end.value = '';
        loopRange = undefined;
        if (wasEnabled) toggleLoop(false);
        paint();
    }
    start.onchange = end.onchange = () => updateLoop();
    field('arrange-set-a').onclick = () => { start.value = beatText(head + 1); updateLoop(); };
    field('arrange-set-b').onclick = () => { end.value = beatText(head + 1); updateLoop(); };
    field('arrange-clear-loop').onclick = () => { clearLoop(); say('Loop range cleared.'); };
    loop.onclick = () => {
        loopRange = readLoop();
        toggleLoop(!enabled);
        if (loopRange) say(enabled ? 'Loop range on.' : 'Loop range off.');
    };

    function dragBeat(x: number, shift: number) {
        const box = ruler.querySelector('.arrange-rail')?.getBoundingClientRect();
        const visible = scroller.getBoundingClientRect();
        if (!box?.width || x < Math.max(box.left, visible.left) || x > Math.min(box.right, visible.right)) return undefined;
        const unit = Number(snap.value);
        return Math.max(0, Math.round(((x - box.left) / box.width * started() + shift) / unit) * unit);
    }
    function cancelDrag(message?: string) {
        if (!drag) return;
        const { marker, pointer, active } = drag;
        drag = undefined;
        marker.remove();
        if (panel.hasPointerCapture(pointer)) panel.releasePointerCapture(pointer);
        if (active) {
            suppressClick = true;
            setTimeout(() => { suppressClick = false; }, 0);
        }
        if (message) say(message);
    }
    panel.addEventListener('click', event => {
        if (!suppressClick) return;
        event.preventDefault();
        event.stopPropagation();
    }, true);
    panel.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !editable || drag) return;
        const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-arrange-movable], #arrange-place') : null;
        const subject = target === place ? chosen() :
            target?.dataset.placement !== undefined ? Number(target.dataset.placement) : undefined;
        if (subject === undefined || (typeof subject === 'number' &&
            !timeline?.placements.some(clip => clip.id === subject && clip.editable))) return;
        const box = ruler.querySelector('.arrange-rail')?.getBoundingClientRect();
        const at = typeof subject === 'number' && box?.width ?
            (song?.placements[subject]?.beat ?? 0) - (event.clientX - box.left) / box.width * started() : 0;
        const marker = document.createElement('span');
        marker.className = 'arrange-drag-marker';
        marker.setAttribute('aria-hidden', 'true');
        drag = { pointer: event.pointerId, point: event.clientY, x: event.clientX, subject, shift: at, active: false, over: false, marker };
    });
    window.addEventListener('pointermove', event => {
        const item = drag;
        if (!item || event.pointerId !== item.pointer) return;
        if (!item.active && Math.hypot(event.clientX - item.x, event.clientY - item.point) < 5) return;
        if (!item.active) {
            panel.setPointerCapture(item.pointer);
            item.active = true;
            ruler.querySelector('.arrange-rail')?.append(item.marker);
        }
        const area = scroller.getBoundingClientRect();
        item.over = event.clientY >= area.top && event.clientY <= area.bottom;
        if (item.over && event.clientX > area.right - 24 && event.clientX <= area.right) scroller.scrollLeft += 24;
        if (item.over && event.clientX < area.left + 24 && event.clientX >= area.left) scroller.scrollLeft -= 24;
        const beat = item.over ? dragBeat(event.clientX, item.shift) : undefined;
        item.marker.hidden = beat === undefined;
        if (beat !== undefined) {
            const name = typeof item.subject === 'number' ? song?.placements[item.subject]?.track : item.subject.name;
            const label = name + ' to beat ' + beatText(beat + 1);
            item.marker.style.left = beat / started() * 100 + '%';
            if (item.marker.textContent !== label) {
                item.marker.textContent = label;
                say(label);
            }
        }
    });
    window.addEventListener('pointerup', event => {
        const item = drag;
        if (!item || event.pointerId !== item.pointer) return;
        const beat = item.active && item.over ? dragBeat(event.clientX, item.shift) : undefined;
        cancelDrag(item.active && beat === undefined ? 'Placement canceled.' : undefined);
        if (beat !== undefined) host.edit(item.subject, beat);
    });
    window.addEventListener('pointercancel', () => cancelDrag('Placement canceled.'));
    window.addEventListener('blur', () => cancelDrag('Placement canceled.'));
    window.addEventListener('keydown', event => {
        if (drag?.active && event.key === 'Escape') {
            event.preventDefault();
            cancelDrag('Placement canceled.');
        }
    }, true);
    return { refresh, setSelection, setHead, clearLoop, cancelDrag, say };
}
