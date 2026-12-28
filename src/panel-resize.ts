const widthPreference = 'songwalker.song-panel-width';

export function mountPanelResize(shell: HTMLElement, divider: HTMLElement, slider: HTMLInputElement, label: HTMLElement) {
    const min = Number(slider.min);
    const max = Number(slider.max);
    const defaultWidth = slider.valueAsNumber;
    let width = defaultWidth;
    let drag: { pointerId: number; width: number; offset: number; available: number } | undefined;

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

    function finishDrag(commit: boolean) {
        if (!drag) return;
        const { pointerId, width: startWidth } = drag;
        drag = undefined;
        delete divider.dataset.dragging;
        if (divider.hasPointerCapture(pointerId)) divider.releasePointerCapture(pointerId);
        if (commit) save();
        else apply(startWidth);
    }

    divider.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || drag) return;
        const gutter = divider.getBoundingClientRect();
        const available = shell.clientWidth - gutter.width;
        if (available <= 0) return;
        event.preventDefault();
        divider.focus({ preventScroll: true });
        divider.setPointerCapture(event.pointerId);
        drag = { pointerId: event.pointerId, width, offset: event.clientX, available };
        divider.dataset.dragging = '';
    });

    function move(event: PointerEvent) {
        if (drag?.pointerId !== event.pointerId) return;
        apply(drag.width + 100 * (event.clientX - drag.offset) / drag.available);
    }

    divider.addEventListener('pointermove', move);
    divider.addEventListener('pointerup', event => {
        if (drag?.pointerId !== event.pointerId) return;
        move(event);
        finishDrag(true);
    });
    divider.addEventListener('lostpointercapture', event => {
        if (drag?.pointerId === event.pointerId) finishDrag(false);
    });
    divider.addEventListener('keydown', event => {
        if (event.key === 'Escape' && drag) {
            event.preventDefault();
            finishDrag(false);
            return;
        }
        const step = event.shiftKey ? 5 : 1;
        const keyWidths: Record<string, number> = {
            ArrowLeft: width - step, ArrowRight: width + step, Home: min, End: max, Enter: defaultWidth,
        };
        if (drag || !Object.hasOwn(keyWidths, event.key)) return;
        event.preventDefault();
        apply(keyWidths[event.key]);
        save();
    });

    slider.addEventListener('input', () => apply(slider.valueAsNumber));
    slider.addEventListener('change', save);

    return (visible: boolean) => {
        if (!visible) finishDrag(false);
        divider.hidden = !visible;
        label.hidden = !visible;
    };
}
