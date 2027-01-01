const widthPreference = 'songwalker.song-panel-width';

type ResizeControl = {
    value: () => number;
    apply: (value: number) => void;
    save: () => void;
    bounds: () => { min: number; max: number };
    reset: number;
    step?: number;
    unitsPerPixel?: () => number;
};

export function bindPanelResize(divider: HTMLElement, control: ResizeControl) {
    const horizontal = divider.getAttribute('aria-orientation') === 'horizontal';
    const coordinate = (event: PointerEvent) => horizontal ? -event.clientY : event.clientX;
    let drag: { pointerId: number; initial: number; offset: number; scale: number } | undefined;

    function finishDrag(commit: boolean) {
        if (!drag) return;
        const { pointerId, initial } = drag;
        drag = undefined;
        delete divider.dataset.dragging;
        if (divider.hasPointerCapture(pointerId)) divider.releasePointerCapture(pointerId);
        if (commit) control.save();
        else control.apply(initial);
    }

    divider.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || drag) return;
        const scale = control.unitsPerPixel?.() ?? 1;
        if (!Number.isFinite(scale) || scale <= 0) return;
        event.preventDefault();
        divider.focus({ preventScroll: true });
        divider.setPointerCapture(event.pointerId);
        drag = { pointerId: event.pointerId, initial: control.value(), offset: coordinate(event), scale };
        divider.dataset.dragging = '';
    });

    function move(event: PointerEvent) {
        if (drag?.pointerId !== event.pointerId) return;
        control.apply(drag.initial + (coordinate(event) - drag.offset) * drag.scale);
    }

    divider.addEventListener('pointermove', move);
    divider.addEventListener('pointerup', event => {
        if (drag?.pointerId !== event.pointerId) return;
        move(event);
        finishDrag(true);
    });
    function cancel(event: PointerEvent) {
        if (drag?.pointerId === event.pointerId) finishDrag(false);
    }
    divider.addEventListener('pointercancel', cancel);
    divider.addEventListener('lostpointercapture', cancel);
    divider.addEventListener('keydown', event => {
        if (event.key === 'Escape' && drag) {
            event.preventDefault();
            finishDrag(false);
            return;
        }
        if (drag) return;
        const { min, max } = control.bounds();
        const step = (control.step ?? 1) * (event.shiftKey ? 5 : 1);
        const current = control.value();
        const sizes: Record<string, number> = {
            [horizontal ? 'ArrowDown' : 'ArrowLeft']: current - step,
            [horizontal ? 'ArrowUp' : 'ArrowRight']: current + step,
            Home: min, End: max, Enter: control.reset,
        };
        if (!Object.hasOwn(sizes, event.key)) return;
        event.preventDefault();
        control.apply(sizes[event.key]);
        control.save();
    });
    return finishDrag;
}

export function mountPanelResize(shell: HTMLElement, divider: HTMLElement, slider: HTMLInputElement, label: HTMLElement) {
    const min = Number(slider.min);
    const max = Number(slider.max);
    const defaultWidth = slider.valueAsNumber;
    let width = defaultWidth;

    function apply(value: number) {
        width = Math.min(max, Math.max(min, Math.round(value)));
        shell.style.setProperty('--song-panel-left', `${width}fr`);
        shell.style.setProperty('--song-panel-right', `${100 - width}fr`);
        slider.value = String(width);
        divider.setAttribute('aria-valuenow', String(width));
        divider.setAttribute('aria-valuetext', `${width}% wide`);
    }

    function save() {
        try { localStorage.setItem(widthPreference, String(width)); } catch { /* Session only. */ }
    }

    try {
        const storedWidth = Number(localStorage.getItem(widthPreference));
        if (storedWidth >= min && storedWidth <= max) width = storedWidth;
    } catch { /* Use the default width. */ }
    apply(width);

    const finishDrag = bindPanelResize(divider, {
        value: () => width,
        apply,
        save,
        bounds: () => ({ min, max }),
        reset: defaultWidth,
        unitsPerPixel: () => 100 / (shell.clientWidth - divider.getBoundingClientRect().width),
    });

    slider.addEventListener('input', () => apply(slider.valueAsNumber));
    slider.addEventListener('change', save);

    return (visible: boolean) => {
        if (!visible) finishDrag(false);
        divider.hidden = !visible;
        label.hidden = !visible;
    };
}
