/** webOS has pointer input and a five-way remote. Use the same controls for either. */
export function isRemoteEditor() {
    return /webOS|web0S|LG Browser/i.test(navigator.userAgent) ||
        new URLSearchParams(location.search).has('tv');
}

const focusable = [
    'a[href]', 'button:not(:disabled)', 'input:not(:disabled):not([type="hidden"])',
    'select:not(:disabled)', 'textarea:not(:disabled)', 'summary', '[tabindex="0"]',
].join(', ');
const backState = 'songwalkerTvBack';
const player = '#song-shared-player';
const workspaceTabs = '.workspace-navigation [role="tablist"]';

function visible(element: HTMLElement | null): element is HTMLElement {
    return Boolean(element && !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
        element.getClientRects().length && getComputedStyle(element).visibility === 'visible');
}

function openDialog(): HTMLDialogElement | null {
    const current = document.activeElement?.closest<HTMLDialogElement>('dialog[open]');
    const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
    return current ?? dialogs.item(dialogs.length - 1);
}

function openPlaybackMenu() {
    const menu = document.querySelector<HTMLElement>(player + ' [data-ct="more-pop"]');
    return visible(menu) ? menu : null;
}

function openWorkspaceMenu() {
    const menu = document.querySelector<HTMLDetailsElement>('#workspace-menu[open]');
    return visible(menu) ? menu : null;
}

function backAction() {
    const dialog = openDialog();
    if (dialog) return () => {
        // Match native dialog cancellation so the unsaved-project guard keeps its "stay" choice.
        if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    };
    const menu = openPlaybackMenu();
    if (menu) return () => {
        const trigger = document.querySelector<HTMLButtonElement>(player + ' [data-ct="more"]');
        trigger?.click();
        trigger?.focus();
    };
    const details = openWorkspaceMenu() ?? document.activeElement?.closest<HTMLDetailsElement>('details[open]');
    if (details) return () => {
        details.open = false;
        details.querySelector('summary')?.focus();
    };
    const code = document.getElementById('song-code');
    const codeToggle = document.getElementById('song-code-toggle');
    if (visible(code) && visible(codeToggle)) return () => {
        codeToggle.click();
        codeToggle.focus();
    };
    if (document.body.dataset.songActiveWorkspace && document.body.dataset.songActiveWorkspace !== 'player') {
        return () => document.dispatchEvent(new Event('songwalker-workspace-back'));
    }
}

/** Keep one history entry while there is an in-workspace Back action. The launcher
 * leaves the TV's native Back handling enabled so it can exit normally at Player. */
function mountBackHistory() {
    let armed = history.state?.[backState] === true;
    let removing = false;
    function sync() {
        if (removing) return;
        const hasLayer = Boolean(backAction());
        if (hasLayer && !armed) {
            history.pushState({ ...history.state, [backState]: true }, '');
            armed = true;
        } else if (!hasLayer && armed) {
            removing = true;
            history.back();
        }
    }
    window.addEventListener('popstate', () => {
        const inside = history.state?.[backState] === true;
        const dismiss = armed && !inside && !removing;
        armed = inside;
        removing = false;
        if (dismiss) backAction()?.();
        sync();
    });
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { subtree: true, attributeFilter: ['open'] });
    function observePlaybackMenu() {
        const menu = document.querySelector(player + ' [data-ct="more-pop"]');
        if (menu) observer.observe(menu, { attributeFilter: ['hidden'] });
    }
    observePlaybackMenu();
    document.addEventListener('songwalker-player-ready', observePlaybackMenu, { once: true });
    document.addEventListener('workspacechange', sync);
    document.addEventListener('focusin', sync);
    document.addEventListener('toggle', sync, true);
    sync();
    return sync;
}

export function enableRemoteNavigation() {
    if (!isRemoteEditor()) return;
    document.documentElement.classList.add('tv-controls');
    const syncHistory = mountBackHistory();
    const directions: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const legacyArrows: Record<number, string> = { 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' };
    const firstControl = () => {
        const preferred = document.body.dataset.songActiveWorkspace !== 'player'
            ? document.getElementById('play-btn') : null;
        if (visible(preferred)) return preferred;
        const play = document.querySelector<HTMLElement>(player + ' [data-ct="play"]');
        return visible(play) ? play : null;
    };
    function focusInitialControl() {
        if (document.activeElement === document.body) firstControl()?.focus({ preventScroll: true });
    }
    focusInitialControl();
    document.addEventListener('songwalker-player-ready', focusInitialControl, { once: true });

    document.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === 'Back' || event.key === 'BrowserBack' || event.keyCode === 461) {
            const dismiss = backAction();
            if (!dismiss) return;
            event.preventDefault();
            if (!event.repeat) dismiss();
            syncHistory();
            return;
        }
        const active = document.activeElement;
        if (!(active instanceof HTMLElement) || active.closest('.monaco-editor')) return;
        if ((event.key === 'Enter' || event.keyCode === 13) && active.matches('button:not(:disabled), summary, a[href]')) {
            event.preventDefault();
            if (!event.repeat) active.click();
            return;
        }
        const key = directions[event.key] ? event.key : legacyArrows[event.keyCode];
        const arrow = directions[key];
        if (!arrow) return;

        const dialog = openDialog();
        const scope = dialog ?? openPlaybackMenu() ?? openWorkspaceMenu() ?? document;
        const controls = Array.from(scope.querySelectorAll<HTMLElement>(focusable))
            .filter(element => visible(element) && element.tabIndex >= 0);
        if (!controls.length) return;
        if (active === document.body || (scope !== document && !scope.contains(active))) {
            event.preventDefault();
            const initial = scope === document ? firstControl() : null;
            (initial ?? controls[0]).focus();
            return;
        }
        // Keep native arrow editing. Tab and the remote's Back remain available.
        if (active.matches('textarea, [contenteditable="true"]') ||
            (active.matches('select, input[type="number"]') && arrow[1]) ||
            (active instanceof HTMLInputElement && active.type !== 'number' && arrow[0])) return;

        const bridge = scope !== document ? null :
            key === 'ArrowUp' && active.id === 'play-btn'
                ? document.querySelector<HTMLElement>('#workspace-menu:not([hidden]) > summary') ??
                    document.querySelector<HTMLElement>(workspaceTabs + ' > [aria-selected="true"]')
                : key === 'ArrowDown' && (active.closest(workspaceTabs) || active.id === 'workspace-menu-toggle')
                    ? firstControl() : null;
        if (visible(bridge)) {
            event.preventDefault();
            bridge.focus();
            return;
        }

        const box = active.getBoundingClientRect();
        const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
        let destination: HTMLElement | undefined, minimum = Infinity;
        for (const candidate of controls) {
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
