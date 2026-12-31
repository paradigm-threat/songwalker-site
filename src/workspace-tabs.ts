type WorkspacePreference = 'tab' | 'mode' | 'view' | 'visualizer-dock' | 'meter-idle' | 'meter-view' | 'meter-slide' | 'meter-height' | 'meter-width' | 'piano-dock';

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
            if (active && focus) tab.focus();
        }
        changed?.(id);
    }

    tabs.forEach((tab, index) => {
        tab.onclick = () => activate(tab.id.slice(prefix.length));
        tab.onkeydown = event => {
            let next: number;
            switch (event.key) {
                case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
                case 'ArrowRight': next = (index + 1) % tabs.length; break;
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
    const scrollPositions = new Map<string, number>();
    let currentTab = 'editor';
    let studioTab = 'editor';
    let mode: 'player' | 'studio' = 'studio';
    function setMode(value: typeof mode) {
        mode = value;
        document.body.dataset.songWorkspaceMode = mode;
        modeButton.textContent = mode === 'player' ? 'Open Studio' : 'Player only';
        tablist.hidden = mode === 'player';
        saveWorkspacePreference('mode', mode);
    }
    tablist.addEventListener('beforeworkspaceactivate', () => scrollPositions.set(currentTab, scroll.scrollTop));
    const activateTab = mountTabs(tablist, 'tab-', id => {
        currentTab = id;
        document.body.dataset.songActiveWorkspace = id;
        if (mode === 'studio') studioTab = id;
        scroll.scrollTop = scrollPositions.get(id) ?? 0;
        if (mode === 'studio') saveWorkspacePreference('tab', id);
        document.querySelector<HTMLElement>('.editor-tools')!.hidden = id !== 'editor';
        document.dispatchEvent(new Event('workspacechange'));
    });

    modeButton.onclick = () => {
        const restore = studioTab;
        setMode(mode === 'studio' ? 'player' : 'studio');
        activateTab(mode === 'player' ? 'player' : restore);
    };
    return {
        activate(id: string, focus = false) {
            if (id !== 'player' && mode === 'player') setMode('studio');
            activateTab(id === 'library' ? 'player' : id, focus);
        },
        restore() {
            const saved = readWorkspacePreference('tab');
            const query = new URLSearchParams(location.search);
            const selectedMode = query.has('example') ? 'studio'
                : query.get('mode') ?? readWorkspacePreference('mode') ?? workspace.dataset.workspaceMode;
            setMode(selectedMode === 'player' ? 'player' : 'studio');
            if (mode === 'player') { activateTab('player'); return; }
            const view = readWorkspacePreference('view');
            if (view === 'instruments' || view === 'visualizer') saveWorkspacePreference('view', '');
            if (view === 'instruments' && (!saved || saved === 'editor')) {
                activateTab('instruments');
                return;
            }
            const initial = workspace.dataset.defaultWorkspace === 'editor' ? 'editor' : 'player';
            const target = saved === 'library' ? 'player' : saved;
            activateTab(target && document.getElementById('tab-' + target)?.parentElement === tablist ? target : initial);
        },
    };
}
