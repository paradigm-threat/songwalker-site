type WorkspacePreference = 'tab' | 'studio-tab' | 'mode' | 'view' | 'visualizer-dock' | 'meter-idle' | 'meter-view' | 'meter-slide' | 'meter-height' | 'meter-width' | 'piano-dock' | 'player-pane' | 'chat-enabled';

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
        if (!tabs.some(tab => tab.id === prefix + id && !tab.hidden)) return;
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
                tab.focus({ preventScroll: true });
                tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
        }
        changed?.(id);
    }

    tabs.forEach(tab => {
        tab.onclick = () => activate(tab.id.slice(prefix.length));
        tab.onkeydown = event => {
            const available = tabs.filter(item => !item.hidden);
            const position = available.indexOf(tab);
            let next: HTMLButtonElement;
            switch (event.key) {
                case 'ArrowLeft': next = available[(position + available.length - 1) % available.length]; break;
                case 'ArrowRight': next = available[(position + 1) % available.length]; break;
                case 'Home': next = available[0]; break;
                case 'End': next = available[available.length - 1]; break;
                default: return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (next.id === prefix + 'chat') {
                for (const item of available) item.tabIndex = item === next ? 0 : -1;
                next.focus({ preventScroll: true });
                next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            } else activate(next.id.slice(prefix.length), true);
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
    const paneButton = document.querySelector<HTMLButtonElement>('#tab-player')!;
    const settingsButton = document.querySelector<HTMLButtonElement>('#song-player-settings')!;
    const studioSettings = document.querySelector<HTMLButtonElement>('#song-studio-player-settings')!;
    const pane = document.querySelector<HTMLElement>('#panel-player')!;
    const fileDrawer = document.querySelector<HTMLDetailsElement>('#song-file-drawer')!;
    const narrow = matchMedia('(max-width: 760px)');
    const scrollPositions = new Map<string, number>();
    let currentTab = 'editor';
    let studioTab = 'editor';
    let mode: 'player' | 'studio' = 'studio';
    let paneOpen = readWorkspacePreference('player-pane') === 'open';
    function renderPane() {
        const studio = mode === 'studio';
        paneButton.hidden = !studio;
        settingsButton.hidden = studio;
        paneButton.setAttribute('aria-expanded', String(studio && paneOpen));
        document.body.toggleAttribute('data-song-player-pane', studio && paneOpen);
        scroll.inert = !studio || (paneOpen && narrow.matches);
        pane.setAttribute('aria-label', studio ? 'Queue and Library' : 'Player');
    }
    function setPane(open: boolean, focus = false) {
        paneOpen = open;
        saveWorkspacePreference('player-pane', open ? 'open' : 'closed');
        renderPane();
        if (open) pane.dispatchEvent(new Event('workspaceactivate'));
        if (focus && open) {
            (pane.querySelector<HTMLElement>('.ct-player-tabs [aria-selected="true"]') ?? fileDrawer.querySelector('summary'))?.focus();
        } else if (focus) paneButton.focus();
        document.dispatchEvent(new Event('workspacechange'));
    }
    paneButton.onclick = () => setPane(!paneOpen, true);
    function showPlayerSettings() {
        pane.querySelector<HTMLButtonElement>('ct-music [data-ct="settings"]')?.click();
    }
    settingsButton.onclick = studioSettings.onclick = showPlayerSettings;
    narrow.addEventListener('change', () => {
        if (mode === 'studio' && paneOpen && narrow.matches && scroll.contains(document.activeElement)) paneButton.focus();
        renderPane();
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || mode !== 'studio' || !paneOpen ||
            document.querySelector('dialog[open]') || (!pane.contains(document.activeElement) && document.activeElement !== paneButton)) return;
        event.preventDefault();
        setPane(false, true);
    });
    function setMode(value: typeof mode) {
        mode = value;
        document.body.dataset.songWorkspaceMode = mode;
        modeButton.textContent = mode === 'player' ? 'Open Studio' : 'Back to Player';
        tablist.hidden = mode === 'player';
        if (mode === 'player') {
            for (const tab of tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')) {
                document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = true;
            }
            document.body.dataset.songActiveWorkspace = 'player';
        }
        renderPane();
        if (mode === 'player' || paneOpen) pane.dispatchEvent(new Event('workspaceactivate'));
        document.dispatchEvent(new Event('workspacechange'));
        saveWorkspacePreference('mode', mode);
    }
    tablist.addEventListener('beforeworkspaceactivate', () => scrollPositions.set(currentTab, scroll.scrollTop));
    const activateTab = mountTabs(tablist, 'tab-', id => {
        currentTab = id;
        if (paneOpen && narrow.matches) setPane(false);
        document.body.dataset.songActiveWorkspace = id;
        if (mode === 'studio') {
            studioTab = id;
            saveWorkspacePreference('studio-tab', id);
        }
        scroll.scrollTop = scrollPositions.get(id) ?? 0;
        if (mode === 'studio') saveWorkspacePreference('tab', id);
        document.querySelector<HTMLElement>('.editor-tools')!.hidden = id !== 'editor';
        document.dispatchEvent(new Event('workspacechange'));
    });

    function showPlayer() {
        setMode('player');
        modeButton.focus();
    }

    modeButton.onclick = () => {
        if (mode === 'studio') {
            showPlayer();
            return;
        }
        setMode('studio');
        activateTab(studioTab, true);
    };
    tablist.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]') ||
            document.documentElement.classList.contains('songwalker-expanded')) return;
        event.preventDefault();
        showPlayer();
    });
    return {
        activate(id: string, focus = false) {
            if (id === 'player' || id === 'library') {
                if (mode === 'studio') setPane(true, focus);
                if (id === 'library') fileDrawer.open = true;
                return;
            }
            if (mode === 'player') setMode('studio');
            if (paneOpen && narrow.matches) setPane(false);
            activateTab(id, focus);
        },
        restore() {
            const saved = readWorkspacePreference('tab');
            const rememberedStudioTab = readWorkspacePreference('studio-tab') ?? saved;
            if (rememberedStudioTab && rememberedStudioTab !== 'player' &&
                document.getElementById('tab-' + rememberedStudioTab)?.parentElement === tablist) {
                studioTab = rememberedStudioTab;
            }
            if (studioTab === 'chat') studioTab = 'editor';
            const query = new URLSearchParams(location.search);
            const selectedMode = query.has('example') || (query.get('tab') === 'chat' && !document.getElementById('tab-chat')?.hidden) ? 'studio'
                : query.get('mode') ?? readWorkspacePreference('mode') ?? workspace.dataset.workspaceMode;
            setMode(selectedMode === 'player' ? 'player' : 'studio');
            if (mode === 'player') return;
            if (query.has('example')) { activateTab('editor'); return; }
            if (query.get('tab') === 'chat' && !document.getElementById('tab-chat')?.hidden) {
                activateTab('chat');
                return;
            }
            const view = readWorkspacePreference('view');
            if (view === 'instruments' || view === 'visualizer') saveWorkspacePreference('view', '');
            if (view === 'instruments' && (!saved || saved === 'editor')) {
                activateTab('instruments');
                return;
            }
            activateTab(studioTab);
        },
    };
}
