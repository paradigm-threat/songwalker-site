type WorkspacePreference = 'tab' | 'studio-tab' | 'mode' | 'view' | 'visualizer-dock' | 'meter-idle' | 'meter-view' | 'meter-slide' | 'meter-height' | 'meter-width' | 'piano-dock' | 'examples-queue';

function workspaceKey(preference: WorkspacePreference) {
    return `${import.meta.env.VITE_SONG_STORAGE_KEY}_workspace_${preference}`;
}

export function readWorkspacePreference(preference: WorkspacePreference): string | null {
    try { return localStorage.getItem(workspaceKey(preference)); }
    catch { return null; }
}

export function saveWorkspacePreference(preference: WorkspacePreference, value: string): void {
    try { localStorage.setItem(workspaceKey(preference), value); }
    catch { /* Keep the current selection when storage is unavailable. */ }
}

export function mountTabs(tablist: HTMLElement, prefix: string, changed?: (id: string) => void) {
    const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];

    function activate(id: string, focus = false) {
        if (!tabs.some(tab => tab.id === prefix + id)) return;
        tablist.dispatchEvent(new Event('beforeworkspaceactivate'));
        for (const tab of tabs) {
            const active = tab.id === prefix + id;
            const panel = document.getElementById(tab.getAttribute('aria-controls')!)!;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
            const opening = active && panel.hidden;
            panel.hidden = !active;
            if (opening) panel.dispatchEvent(new Event('workspaceactivate'));
            if (active && focus) {
                const summary = tab.closest('details:not([open])')?.querySelector('summary');
                (summary ?? tab).focus({ preventScroll: true });
                if (!summary) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
        }
        changed?.(id);
    }

    tabs.forEach((tab, index) => {
        tab.onclick = () => activate(tab.id.slice(prefix.length));
        tab.onkeydown = event => {
            const vertical = tablist.getAttribute('aria-orientation') === 'vertical';
            let next: number;
            switch (event.key) {
                case vertical ? 'ArrowUp' : 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
                case vertical ? 'ArrowDown' : 'ArrowRight': next = (index + 1) % tabs.length; break;
                case 'Home': next = 0; break;
                case 'End': next = tabs.length - 1; break;
                default: return;
            }
            event.preventDefault();
            event.stopPropagation();
            activate(tabs[next].id.slice(prefix.length), true);
        };
    });
    return activate;
}

export function mountWorkspaceTabs() {
    const header = document.querySelector<HTMLElement>('.workspace-header')!;
    const toolbar = header.querySelector<HTMLElement>('.toolbar')!;
    const scroll = document.querySelector<HTMLElement>('.workspace-scroll')!;
    const shortMobile = matchMedia('(width < 900px) and (max-height: 640px)');
    function placeToolbar() {
        const target = shortMobile.matches ? scroll : header;
        if (toolbar.parentElement === target) return;
        const focused = document.activeElement as HTMLElement | null;
        if (target === header) header.append(toolbar);
        else scroll.prepend(toolbar);
        if (toolbar.contains(focused)) focused?.focus({ preventScroll: true });
    }
    placeToolbar();
    shortMobile.addEventListener('change', placeToolbar);
    const workspace = document.querySelector<HTMLElement>('#song-editor')!;
    const tablist = document.querySelector<HTMLElement>('.workspace-navigation > .workspace-tabs')!;
    const modeButton = document.querySelector<HTMLButtonElement>('#song-workspace-mode')!;
    const navigation = tablist.parentElement!;
    const menu = document.querySelector<HTMLDetailsElement>('#workspace-menu')!;
    const menuToggle = menu.querySelector('summary')!;
    const menuItems = menu.querySelector<HTMLElement>('.workspace-menu-items')!;
    const transportOptions = document.querySelector<HTMLElement>('#workspace-transport-options')!;
    const transportActions = transportOptions.parentElement!;
    const fullWindow = document.querySelector<HTMLButtonElement>('#full-window-btn')!;
    const playerActions = modeButton.parentElement!;
    const phone = matchMedia('(max-width: 760px)');

    function placeNavigation() {
        const focused = document.activeElement as HTMLElement | null;
        const wasMenuFocused = menu.contains(focused);
        const wasControlFocused = tablist.contains(focused) || transportOptions.contains(focused) ||
            focused === modeButton || focused === fullWindow;
        if (phone.matches) {
            menu.hidden = false;
            menuItems.append(tablist, modeButton, fullWindow, transportOptions);
            tablist.setAttribute('aria-orientation', 'vertical');
            if (wasControlFocused) menuToggle.focus({ preventScroll: true });
        } else {
            navigation.insertBefore(tablist, menu);
            navigation.insertBefore(fullWindow, menu);
            playerActions.prepend(modeButton);
            transportActions.append(transportOptions);
            tablist.removeAttribute('aria-orientation');
            menu.open = false;
            menu.hidden = true;
            if (wasControlFocused) focused?.focus({ preventScroll: true });
            else if (wasMenuFocused) {
                const selectedTab = tablist.hidden ? null : tablist.querySelector<HTMLElement>('[aria-selected="true"]');
                (selectedTab ?? fullWindow).focus();
            }
        }
    }
    placeNavigation();
    phone.addEventListener('change', placeNavigation);

    function closeMenu(restoreFocus: boolean) {
        if (!menu.open) return;
        menu.open = false;
        if (restoreFocus) menuToggle.focus({ preventScroll: true });
    }
    menuItems.addEventListener('click', event => {
        const button = (event.target as Element).closest('button');
        if (button && (tablist.contains(button) || button === modeButton || button === fullWindow)) closeMenu(true);
    });
    menu.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !menu.open || event.defaultPrevented) return;
        event.preventDefault();
        closeMenu(true);
    });
    document.addEventListener('pointerdown', event => {
        if (!event.composedPath().includes(menu)) closeMenu(menuItems.contains(document.activeElement));
    });
    document.addEventListener('focusin', event => {
        if (!event.composedPath().includes(menu)) closeMenu(false);
    });

    const playerTab = document.querySelector<HTMLButtonElement>('#tab-player')!;
    const settingsButton = document.querySelector<HTMLButtonElement>('#song-player-settings')!;
    const studioSettings = document.querySelector<HTMLButtonElement>('#song-studio-player-settings')!;
    const pane = document.querySelector<HTMLElement>('#panel-player')!;
    const fileDrawer = document.querySelector<HTMLDetailsElement>('#song-file-drawer')!;
    const scrollPositions = new Map<string, number>();
    let currentTab = 'editor';
    let mode: 'player' | 'studio' = 'studio';

    function renderWorkspace() {
        document.body.dataset.songWorkspaceMode = mode;
        document.body.dataset.songActiveWorkspace = mode === 'player' ? 'player' : currentTab;
        modeButton.textContent = mode === 'player' ? 'Open Studio' : 'Player only';
        tablist.hidden = mode === 'player';
        transportOptions.hidden = mode === 'player' || currentTab === 'player';
        if (mode === 'player') {
            for (const tab of tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')) {
                document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = tab !== playerTab;
            }
            pane.setAttribute('role', 'region');
            pane.removeAttribute('aria-labelledby');
            pane.setAttribute('aria-label', 'Player');
        } else {
            pane.setAttribute('role', 'tabpanel');
            pane.setAttribute('aria-labelledby', playerTab.id);
            pane.removeAttribute('aria-label');
        }
        document.querySelector<HTMLElement>('.editor-tools')!.hidden = currentTab !== 'editor';
        document.dispatchEvent(new Event('workspacechange'));
    }

    tablist.addEventListener('beforeworkspaceactivate', () => scrollPositions.set(currentTab, scroll.scrollTop));
    const activateTab = mountTabs(tablist, 'tab-', id => {
        currentTab = id;
        saveWorkspacePreference('tab', id);
        renderWorkspace();
        if (id !== 'player') scroll.scrollTop = scrollPositions.get(id) ?? 0;
    });

    function showStudio(id: string, focus = false) {
        mode = 'studio';
        saveWorkspacePreference('mode', mode);
        tablist.hidden = false;
        activateTab(id, focus);
    }

    function showPlayer() {
        mode = 'player';
        saveWorkspacePreference('mode', mode);
        renderWorkspace();
        pane.dispatchEvent(new Event('workspaceactivate'));
        (phone.matches ? menuToggle : modeButton).focus();
    }

    modeButton.onclick = () => {
        if (mode === 'player') showStudio('player', true);
        else showPlayer();
    };
    function showPlayerSettings() {
        pane.querySelector<HTMLButtonElement>('ct-music [data-ct="settings"]')?.click();
    }
    settingsButton.onclick = showPlayerSettings;
    studioSettings.onclick = () => {
        const dialog = pane.querySelector<HTMLDialogElement>('ct-music [data-ct="settings-dialog"]');
        if (!dialog) return;
        showStudio('player');
        showPlayerSettings();
        if (dialog.open) dialog.addEventListener('close', () => {
            showStudio('settings');
            studioSettings.focus();
        }, { once: true });
    };
    function back() {
        if (mode !== 'studio') return;
        if (currentTab === 'player') showPlayer();
        else activateTab('player', true);
    }
    document.addEventListener('songwalker-workspace-back', back);
    tablist.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || menu.open || document.querySelector('dialog[open]')) return;
        event.preventDefault();
        back();
    });
    return {
        activate(id: string, focus = false) {
            if (id === 'player' && mode === 'player') return;
            if (id === 'library') {
                showStudio('editor', focus);
                fileDrawer.open = true;
                return;
            }
            showStudio(id, focus);
        },
        restore() {
            const saved = readWorkspacePreference('tab');
            const query = new URLSearchParams(location.search);
            const selectedMode = query.has('example') ? 'studio'
                : query.get('mode') ?? readWorkspacePreference('mode') ?? workspace.dataset.workspaceMode;
            if (selectedMode === 'player') {
                mode = 'player';
                renderWorkspace();
                return;
            }
            const view = readWorkspacePreference('view');
            if (view === 'instruments' || view === 'visualizer') saveWorkspacePreference('view', '');
            const remembered = saved ?? readWorkspacePreference('studio-tab');
            const initial = query.has('example') ? 'editor'
                : view === 'instruments' && (!remembered || remembered === 'editor') ? 'instruments'
                : remembered && tablist.contains(document.getElementById('tab-' + remembered)) ? remembered : 'editor';
            showStudio(initial);
        },
    };
}
