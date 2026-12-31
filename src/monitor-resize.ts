import { bindPanelResize } from './panel-resize';
import { readWorkspacePreference, saveWorkspacePreference } from './workspace-tabs';

type Bounds = { min: number; max: number };

function clamp(value: number, { min, max }: Bounds) {
    return Math.min(max, Math.max(min, Math.round(value)));
}

function mountSize(
    divider: HTMLElement,
    slider: HTMLInputElement,
    key: 'meter-height' | 'meter-width',
    bounds: (limits: Bounds) => Bounds,
    format: (value: number) => string,
    render: (value: number) => void,
    unitsPerPixel?: () => number,
) {
    const limits = { min: Number(slider.min), max: Number(slider.max) };
    const fallback = slider.valueAsNumber;
    const saved = readWorkspacePreference(key);
    let preferred = saved && Number.isFinite(Number(saved)) ? clamp(Number(saved), limits) : fallback;

    function refresh() {
        const { min, max } = bounds(limits);
        const value = clamp(preferred, { min, max });
        slider.min = String(min);
        slider.max = String(max);
        slider.value = String(value);
        slider.setAttribute('aria-valuetext', format(value));
        divider.setAttribute('aria-valuemin', String(min));
        divider.setAttribute('aria-valuemax', String(max));
        divider.setAttribute('aria-valuenow', String(value));
        divider.setAttribute('aria-valuetext', format(value));
        render(value);
    }
    function apply(value: number) {
        preferred = clamp(value, limits);
        refresh();
    }
    const save = () => saveWorkspacePreference(key, String(preferred));
    const finish = bindPanelResize(divider, {
        value: () => slider.valueAsNumber,
        apply,
        save,
        bounds: () => bounds(limits),
        reset: fallback,
        step: unitsPerPixel ? 1 : 4,
        unitsPerPixel,
    });
    slider.oninput = () => apply(slider.valueAsNumber);
    slider.onchange = save;
    refresh();
    return { refresh, cancel: () => finish(false) };
}

export function mountMonitorResize(dock: HTMLDetailsElement, charts: HTMLElement) {
    const heightDivider = document.getElementById('song-meter-height-divider')!;
    const widthDivider = document.getElementById('song-meter-width-divider')!;
    const widthSetting = document.getElementById('song-meter-split-setting')!;
    const heightSlider = document.querySelector<HTMLInputElement>('#song-meter-height')!;
    const widthSlider = document.querySelector<HTMLInputElement>('#song-meter-split')!;
    const minChartWidth = 224;
    function availableWidth() {
        const style = getComputedStyle(charts);
        return dock.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) -
            parseFloat(style.getPropertyValue('--meter-divider-width'));
    }
    const height = mountSize(heightDivider, heightSlider, 'meter-height',
        ({ min, max }) => ({ min, max: Math.max(min, Math.min(max, Math.floor(innerHeight * .39))) }),
        value => value + ' pixels', value => dock.style.setProperty('--meter-height', value + 'px'));
    const split = mountSize(widthDivider, widthSlider, 'meter-width',
        ({ min, max }) => {
            const edge = Math.min(50, Math.ceil(100 * minChartWidth / Math.max(1, availableWidth())));
            return { min: Math.max(min, edge), max: Math.min(max, 100 - edge) };
        },
        value => value + '% peak history',
        value => {
            charts.style.setProperty('--meter-history-share', value + 'fr');
            charts.style.setProperty('--meter-spectrum-share', (100 - value) + 'fr');
        },
        () => 100 / availableWidth());
    window.addEventListener('resize', () => {
        height.cancel();
        split.cancel();
        height.refresh();
        split.refresh();
    });
    new ResizeObserver(() => split.refresh()).observe(dock, { box: 'border-box' });

    return (showSplit: boolean) => {
        if (!dock.open) height.cancel();
        if (!dock.open || !showSplit) split.cancel();
        widthSetting.hidden = !showSplit;
        widthDivider.hidden = !showSplit;
        charts.toggleAttribute('data-split', showSplit);
    };
}
