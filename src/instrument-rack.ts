export type RackRow = {
    name: string;
    kind: string;
    muted: boolean;
    soloed: boolean;
    gain?: number;
};

type RackHost = {
    select(name: string): void;
    mute(name: string, muted: boolean, report: (message: string) => void): boolean;
    solo(name: string, enabled: boolean, report: (message: string) => void): boolean;
    gain(name: string, value: number, report: (message: string) => void): boolean;
    endGain(): void;
    move(name: string, other: string, side: 'before' | 'after', report: (message: string) => void): boolean;
};

function button(label: string, action: () => void) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.onclick = action;
    return control;
}

export function mountInstrumentRack(list: HTMLOListElement, inspector: HTMLElement, status: HTMLElement, host: RackHost) {
    const empty = document.getElementById('song-rack-empty')!;
    const controls = new Map<string, ReturnType<typeof makeRow>>();
    let rows: RackRow[] = [];
    let expanded = '';
    let auditionName: string | undefined;
    let dragging = '';
    let pendingGain: { name: string; value: number } | undefined;
    let frame = 0;
    const report = (message: string) => { status.textContent = message; };

    function flushGain() {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        if (!pendingGain) return;
        const { name, value } = pendingGain;
        pendingGain = undefined;
        if (!host.gain(name, value, report)) {
            const row = rows.find(item => item.name === name);
            if (row?.gain !== undefined) controls.get(name)!.gain.value = String(row.gain);
        }
    }

    function endGain() {
        flushGain();
        host.endGain();
    }

    function setExpanded(name: string) {
        expanded = name;
        inspector.hidden = !name;
        controls.get(name)?.body.append(inspector);
        for (const [id, row] of controls) {
            row.expand.setAttribute('aria-expanded', String(id === expanded));
            row.body.hidden = id !== expanded;
        }
    }

    function select(name: string) {
        if (expanded === name && auditionName === name) return;
        setExpanded(name);
        host.select(name);
    }

    function move(name: string, other: string, side: 'before' | 'after', control: HTMLButtonElement) {
        endGain();
        if (host.move(name, other, side, report)) report('Moved ' + name + ' ' + side + ' ' + other + '.');
        if (control.disabled) controls.get(name)?.expand.focus({ preventScroll: true });
        else control.focus({ preventScroll: true });
    }

    function moveOne(name: string, step: number, control: HTMLButtonElement) {
        const index = rows.findIndex(row => row.name === name);
        const other = rows[index + step];
        if (other) move(name, other.name, step < 0 ? 'before' : 'after', control);
    }

    function markAudition(name: string, row: ReturnType<typeof makeRow>) {
        const active = name === auditionName;
        row.item.toggleAttribute('data-audition', active);
        row.audition.hidden = !active;
        if (active) row.expand.setAttribute('aria-current', 'true');
        else row.expand.removeAttribute('aria-current');
    }

    function makeRow(name: string) {
        const item = document.createElement('li');
        const header = document.createElement('div');
        header.className = 'instrument-rack-row';
        const handle = document.createElement('span');
        handle.className = 'instrument-rack-handle';
        handle.textContent = '⠿';
        handle.draggable = true;
        handle.setAttribute('aria-hidden', 'true');
        const expand = button(name, () => {
            if (expanded === name && auditionName === name) setExpanded('');
            else select(name);
        });
        header.onclick = event => {
            const target = event.target;
            if (!(target instanceof Element) || target.closest('button, input, label, [draggable]')) return;
            select(name);
            expand.focus({ preventScroll: true });
        };
        expand.className = 'instrument-rack-name';
        expand.setAttribute('aria-expanded', 'false');
        expand.onkeydown = event => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            const index = rows.findIndex(row => row.name === name);
            const next = rows[index + (event.key === 'ArrowUp' ? -1 : 1)];
            if (!next) return;
            event.preventDefault();
            select(next.name);
            controls.get(next.name)?.expand.focus();
        };
        const kind = document.createElement('span');
        kind.className = 'instrument-rack-kind';
        const audition = document.createElement('span');
        audition.className = 'instrument-rack-audition';
        audition.textContent = 'Audition';
        audition.hidden = true;
        const mute = button('Mute', () => {
            endGain();
            const next = mute.getAttribute('aria-pressed') !== 'true';
            if (host.mute(name, next, report)) report((next ? 'Muted ' : 'Unmuted ') + name + '.');
        });
        mute.setAttribute('aria-label', 'Mute ' + name);
        const solo = button('Solo', () => {
            endGain();
            host.solo(name, solo.getAttribute('aria-pressed') !== 'true', report);
        });
        solo.setAttribute('aria-label', 'Solo ' + name);
        const gain = document.createElement('input');
        gain.type = 'range';
        gain.min = '0';
        gain.max = '1';
        gain.step = '0.01';
        const label = document.createElement('label');
        label.className = 'instrument-rack-gain';
        label.append('Gain', gain);
        gain.setAttribute('aria-label', name + ' gain');
        gain.oninput = () => {
            pendingGain = { name, value: gain.valueAsNumber };
            if (!frame) frame = requestAnimationFrame(flushGain);
        };
        gain.onchange = gain.onblur = endGain;
        gain.onpointercancel = endGain;
        const up = button('↑', () => moveOne(name, -1, up));
        const down = button('↓', () => moveOne(name, 1, down));
        up.setAttribute('aria-label', 'Move ' + name + ' up');
        down.setAttribute('aria-label', 'Move ' + name + ' down');
        const body = document.createElement('div');
        body.hidden = true;
        body.className = 'instrument-rack-settings';
        body.id = 'song-rack-controls-' + name;
        expand.setAttribute('aria-controls', body.id);
        header.append(handle, expand, audition, kind, mute, solo, label, up, down);
        item.append(header, body);

        handle.ondragstart = event => {
            if (!event.dataTransfer) return;
            endGain();
            dragging = name;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', name);
        };
        handle.ondragend = () => {
            dragging = '';
            for (const row of controls.values()) row.item.removeAttribute('data-drop-side');
        };
        const side = (event: DragEvent) => {
            const rect = header.getBoundingClientRect();
            return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        };
        item.ondragover = event => {
            if (!dragging || dragging === name || !header.contains(event.target as Node)) return;
            event.preventDefault();
            item.dataset.dropSide = side(event);
        };
        item.ondragleave = event => {
            if (!item.contains(event.relatedTarget as Node | null)) delete item.dataset.dropSide;
        };
        item.ondrop = event => {
            if (!dragging || dragging === name) return;
            event.preventDefault();
            const row = controls.get(dragging)!;
            delete item.dataset.dropSide;
            move(dragging, name, side(event), row.expand);
            dragging = '';
        };
        return { item, body, expand, kind, audition, mute, solo, gain, label, up, down };
    }

    return {
        setAudition(name?: string) {
            if (name === auditionName) return;
            auditionName = name;
            for (const [id, row] of controls) markAudition(id, row);
        },
        update(next: RackRow[], editable: boolean) {
            rows = next;
            const names = new Set(rows.map(row => row.name));
            for (const [name, row] of controls) {
                if (names.has(name)) continue;
                if (expanded === name) {
                    list.after(inspector);
                    inspector.hidden = true;
                    expanded = '';
                }
                row.item.remove();
                controls.delete(name);
            }
            rows.forEach((model, index) => {
                let row = controls.get(model.name);
                if (!row) {
                    row = makeRow(model.name);
                    controls.set(model.name, row);
                    markAudition(model.name, row);
                }
                if (list.children[index] !== row.item) list.insertBefore(row.item, list.children[index] ?? null);
                row.kind.textContent = model.kind;
                row.mute.setAttribute('aria-pressed', String(model.muted));
                row.mute.disabled = !editable;
                row.solo.setAttribute('aria-pressed', String(model.soloed));
                row.solo.disabled = !editable;
                row.label.hidden = model.gain === undefined;
                row.gain.disabled = !editable;
                if (model.gain !== undefined && document.activeElement !== row.gain && pendingGain?.name !== model.name) {
                    row.gain.value = String(model.gain);
                }
                row.up.disabled = !editable || index === 0;
                row.down.disabled = !editable || index === rows.length - 1;
            });
            empty.hidden = rows.length > 0;
        },
        collapse() { if (expanded) setExpanded(''); },
    };
}
