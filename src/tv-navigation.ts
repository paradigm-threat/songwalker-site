/** webOS has pointer input and a five-way remote. Use the same controls for either. */
export function isRemoteEditor() {
    return /webOS|web0S|LG Browser/i.test(navigator.userAgent) ||
        new URLSearchParams(location.search).has('tv');
}

export function enableRemoteNavigation() {
    if (!isRemoteEditor()) return;
    document.documentElement.classList.add('tv-controls');
    const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const controls = () => Array.from(document.querySelectorAll<HTMLElement>(
        '.site-header a, .site-header button:not(:disabled), main button:not(:disabled), main input:not(:disabled), main select:not(:disabled), main summary',
    )).filter(element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible');
    const firstControl = () => document.querySelector<HTMLElement>(
        document.body.dataset.songWorkspaceMode === 'studio' ? '#play-btn' : '#song-shared-player [data-ct="play"]',
    );
    const focusInitialControl = () => {
        if (document.activeElement === document.body) firstControl()?.focus({ preventScroll: true });
    };
    focusInitialControl();
    document.addEventListener('songwalker-player-ready', focusInitialControl, { once: true });
    document.addEventListener('keydown', event => {
        if (event.defaultPrevented) return;
        const active = document.activeElement;
        if (!(active instanceof HTMLElement) || active.closest('.monaco-editor')) return;
        if (event.key === 'Back' || event.key === 'BrowserBack' || event.keyCode === 461) {
            const details = active.closest('details[open]');
            if (details instanceof HTMLDetailsElement) {
                event.preventDefault();
                details.open = false;
                details.querySelector('summary')?.focus();
                return;
            }
            if (document.querySelector('dialog[open]') || document.body.dataset.songWorkspaceMode !== 'studio') return;
            event.preventDefault();
            const paneToggle = document.querySelector<HTMLButtonElement>('#tab-player[aria-expanded="true"]');
            (paneToggle ?? document.querySelector<HTMLButtonElement>('#song-workspace-mode'))?.click();
            return;
        }
        const arrow = arrows[event.key];
        if (!arrow || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const workspaceTabs = '.workspace-navigation > [role="tablist"]';
        const bridge = event.key === 'ArrowUp' && active.id === 'play-btn'
            ? document.querySelector<HTMLElement>(workspaceTabs + ' > [aria-selected="true"]')
            : event.key === 'ArrowDown' && active.closest(workspaceTabs)
                ? document.getElementById('play-btn') : undefined;
        if (bridge) {
            event.preventDefault();
            bridge.focus();
            return;
        }
        // Left/right operate sliders and vertical arrows operate openable number fields.
        if (active instanceof HTMLInputElement &&
            (active.type === 'range' ? arrow[0] !== 0 : arrow[1] !== 0)) return;
        const box = active.getBoundingClientRect();
        const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
        let destination: HTMLElement | undefined, minimum = Infinity;
        for (const candidate of controls()) {
            if (candidate === active) continue;
            const rect = candidate.getBoundingClientRect();
            const x = rect.left + rect.width / 2 - cx, y = rect.top + rect.height / 2 - cy;
            const forward = x * arrow[0] + y * arrow[1];
            if (forward <= 0.5) continue;
            // Overlapping controls are aligned even when their labels give them different widths.
            const crossGap = arrow[0] === 0
                ? Math.max(rect.left - box.right, box.left - rect.right, 0)
                : Math.max(rect.top - box.bottom, box.top - rect.bottom, 0);
            const centerOffset = Math.abs(x * arrow[1] + y * arrow[0]);
            const distance = forward + crossGap * 3 + centerOffset * 0.01;
            if (distance >= minimum) continue;
            destination = candidate;
            minimum = distance;
        }
        if (!destination) return;
        event.preventDefault();
        destination.focus();
    });
}
