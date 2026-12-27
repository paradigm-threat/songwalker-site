import { beatText, type Inspection, type Placement } from './song-edit.ts';

type Clip = { placement: Placement; index: number };
type Lane = {
    path: string;
    label: string;
    depth: number;
    clips: Clip[];
    children: Map<string, Lane>;
};

export function arrangeLanes(placements: Placement[]): Lane[] {
    const roots = new Map<string, Lane>();
    const lanesByPlacement: Lane[] = [];
    placements.forEach((placement, index) => {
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
    list: HTMLElement, ruler: HTMLElement, song: Inspection, selected: number | undefined,
    collapsed: Set<string>, select: (index: number) => void,
) {
    const beats = Math.max(4, Math.ceil(song.score.total_beats / 4) * 4);
    const whole = Math.max(480, Math.min(beats * 32, 2400));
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
        tick.textContent = String(beat + 1);
        ticks.append(tick);
    }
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
    childrenOf(arrangeLanes(song.placements), list, 'song-lanes');
}
