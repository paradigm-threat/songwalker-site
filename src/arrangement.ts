import type { Arrangement } from './arrangement-edit.ts';
import { beatText, type Inspection, type Placement } from './song-edit.ts';

type Clip = { placement: Placement; index: number };
type Lane = {
    path: string;
    label: string;
    depth: number;
    clips: Clip[];
    children: Map<string, Lane>;
};

export function arrangeLanes(placements: Placement[], hidden: (index: number) => boolean = () => false): Lane[] {
    const roots = new Map<string, Lane>();
    const lanesByPlacement: Lane[] = [];
    placements.forEach((placement, index) => {
        if (hidden(index)) return;
        const parent = placement.parent === undefined ? undefined : lanesByPlacement[placement.parent];
        const siblings = parent?.children ?? roots;
        let lane = siblings.get(placement.track);
        if (!lane) {
            const path = parent ? parent.path + '/' + placement.track : placement.track;
            lane = { label: placement.track, path, depth: parent ? parent.depth + 1 : 0,
                clips: [], children: new Map() };
            siblings.set(placement.track, lane);
        }
        lane.clips.push({ placement, index });
        lanesByPlacement[index] = lane;
    });
    return [...roots.values()];
}

export function renderArrangement(
    list: HTMLElement, ruler: HTMLElement, song: Inspection, arrangement: Arrangement, selected: number | undefined,
    collapsed: Set<string>, select: (index: number) => void, seek: (beat: number) => void,
) {
    const beats = Math.max(8, Math.ceil(song.score.total_beats / 4) * 4 + 4);
    const whole = Math.max(480, Math.min(beats * 40, 6000));
    ruler.dataset.beats = String(beats);
    list.style.setProperty('--arrange-width', whole + 'px');
    ruler.style.setProperty('--arrange-width', whole + 'px');
    ruler.replaceChildren();
    const rulerTitle = document.createElement('span');
    rulerTitle.className = 'arrange-label';
    rulerTitle.textContent = 'Tracks';
    const ticks = document.createElement('div');
    ticks.className = 'arrange-rail';
    const markStep = Math.max(4, Math.ceil(beats / 16 / 4) * 4);
    for (let beat = 0; beat < beats; beat += markStep) {
        const tick = document.createElement('span');
        tick.className = 'arrange-tick';
        tick.style.left = beat / beats * 100 + '%';
        tick.textContent = String(beat / 4 + 1);
        tick.setAttribute('aria-hidden', 'true');
        ticks.append(tick);
    }
    const scrub = document.createElement('input');
    scrub.type = 'range';
    scrub.min = '1';
    scrub.max = String(beats + 1);
    scrub.step = '0.25';
    scrub.className = 'arrange-scrub';
    scrub.setAttribute('aria-label', 'Arrangement playhead');
    scrub.onchange = () => seek(scrub.valueAsNumber - 1);
    const range = document.createElement('span');
    range.className = 'arrange-loop-overlay';
    range.hidden = true;
    const marker = document.createElement('span');
    marker.className = 'arrange-playhead';
    marker.setAttribute('aria-hidden', 'true');
    ticks.append(range, marker, scrub);
    ruler.append(rulerTitle, ticks);
    list.replaceChildren();
    const childrenOf = (lanes: Iterable<Lane>, parent: HTMLElement, keyPath: string) => {
        let row = 0;
        for (const lane of lanes) {
            const item = document.createElement('li');
            const header = document.createElement('div');
            header.className = 'arrange-row';
            const labelBox = document.createElement('div');
            labelBox.className = 'arrange-label';
            labelBox.style.setProperty('--arrange-depth', String(lane.depth));
            const rail = document.createElement('div');
            rail.className = 'arrange-rail';
            const hasChildren = lane.children.size > 0;
            const id = keyPath + '-' + row++;
            if (hasChildren) {
                const toggle = document.createElement('button');
                toggle.type = 'button';
                toggle.className = 'arrange-disclosure';
                toggle.textContent = lane.label;
                toggle.setAttribute('aria-controls', id);
                toggle.setAttribute('aria-expanded', String(!collapsed.has(lane.path)));
                labelBox.append(toggle);
                const sub = document.createElement('ul');
                sub.id = id;
                sub.hidden = collapsed.has(lane.path);
                sub.className = 'arrange-lanes';
                toggle.onclick = () => {
                    sub.hidden = !sub.hidden;
                    toggle.setAttribute('aria-expanded', String(!sub.hidden));
                    if (sub.hidden) collapsed.add(lane.path);
                    else collapsed.delete(lane.path);
                };
                item.append(header, sub);
                childrenOf(lane.children.values(), sub, id);
            } else {
                labelBox.textContent = lane.label;
                item.append(header);
            }
            const rows: number[] = [];
            const minLength = beats * 24 / whole;
            const sorted = [...lane.clips].sort((a, b) => a.placement.beat - b.placement.beat);
            for (const { placement, index } of sorted) {
                const duration = Math.max(minLength, placement.end_beat - placement.beat);
                const freeRow = rows.findIndex(end => end <= placement.beat + 1e-8);
                const rowIndex = freeRow < 0 ? rows.length : freeRow;
                rows[rowIndex] = placement.beat + duration;
                const control = document.createElement('button');
                control.type = 'button';
                control.className = 'arrange-clip';
                if (hasChildren) control.classList.add('arrange-group');
                control.style.left = placement.beat / beats * 100 + '%';
                control.style.width = duration / beats * 100 + '%';
                control.style.top = (0.2 + rowIndex * 2.15) + 'rem';
                control.dataset.placement = String(index);
                if (placement.parent === undefined && !placement.generated) control.dataset.arrangeMovable = '';
                control.textContent = lane.label;
                control.setAttribute('aria-label', `${lane.label}, beat ${beatText(placement.beat + 1)}, length ${beatText(placement.end_beat - placement.beat)} beats`);
                control.setAttribute('aria-pressed', String(index === selected));
                control.onclick = () => {
                    for (const button of list.querySelectorAll('[data-placement][aria-pressed=true]')) {
                        button.setAttribute('aria-pressed', 'false');
                    }
                    control.setAttribute('aria-pressed', 'true');
                    select(index);
                };
                rail.append(control);
            }
            rail.style.minHeight = (0.25 + Math.max(1, rows.length) * 2.15) + 'rem';
            header.append(labelBox, rail);
            parent.append(item);
        }
    };
    const visible = new Set(arrangement.placements.map(clip => clip.id));
    childrenOf(arrangeLanes(song.placements, index => !visible.has(index)), list, 'song-lanes');
    list.onkeydown = event => {
        const active = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-placement]');
        if (!active || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        const clips = [...list.querySelectorAll<HTMLButtonElement>('[data-placement]')].filter(button => button.getClientRects().length);
        const box = active.getBoundingClientRect();
        let best: HTMLButtonElement | undefined;
        let distance = Infinity;
        if (event.key === 'Home') best = clips[0];
        else if (event.key === 'End') best = clips.at(-1);
        else {
            const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
            const sign = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
            for (const candidate of clips) {
                const rect = candidate.getBoundingClientRect();
                const x = rect.x - box.x, y = rect.y - box.y;
                const forward = sign * (horizontal ? x : y);
                if (forward <= 0) continue;
                const offset = Math.abs(horizontal ? y : x);
                const cost = forward + offset * 4;
                if (cost < distance) { best = candidate; distance = cost; }
            }
        }
        if (best) {
            event.preventDefault();
            event.stopPropagation();
            best.focus();
        }
    };

}
