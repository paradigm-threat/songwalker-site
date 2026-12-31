type WorkspacePreference = 'tab' | 'view' | 'visualizer-dock' | 'meter-idle' | 'meter-view' | 'meter-slide' | 'meter-height' | 'meter-width' | 'piano-dock';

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
    const tabs = [...tablist.querySelectorAll<HTMLButtonElement>(':scope > [role="tab"]')];

    function activate(id: string, focus = false) {
        if (!tabs.some(tab => tab.id === prefix + id)) return;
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
    const editorTools = workspace.querySelector<HTMLElement>('.editor-tools')!;
    const presets = document.querySelector<HTMLElement>('#preset-btn')!;
    let studioTab = 'editor';
    let studioContext = false;
    const sessionKey = workspaceKey('tab') + '_session';
    const linkedExample = new URLSearchParams(location.search).get('example');

    function notify() {
        editorTools.hidden = workspace.dataset.workspaceMode !== 'studio' || studioTab !== 'editor';
        presets.hidden = !studioContext;
        document.dispatchEvent(new Event('workspacechange'));
    }

    function remember() {
        try {
            sessionStorage.setItem(sessionKey, JSON.stringify({
                mode: workspace.dataset.workspaceMode, studioTab, studioContext, linkedExample,
            }));
        } catch { /* Keep the active view when session storage is unavailable. */ }
    }

    const showStudio = mountTabs(workspace.querySelector('#panel-studio > .workspace-tabs')!, 'tab-', id => {
        studioTab = id;
        remember();
        notify();
    });
    const showMode = mountTabs(document.querySelector('.workspace-navigation > .workspace-tabs')!, 'tab-', id => {
        workspace.dataset.workspaceMode = id;
        if (id !== 'library') studioContext = id === 'studio';
        remember();
        notify();
    });

    function activate(id: string, focus = false) {
        if (id === 'player' || id === 'library' || id === 'studio') {
            showMode(id, focus);
        } else if (workspace.dataset.workspaceMode === 'studio') {
            showStudio(id, focus);
        } else {
            showStudio(id);
            showMode('studio');
            if (focus) document.getElementById('tab-' + id)?.focus();
        }
    }

    document.querySelector<HTMLButtonElement>('#song-player-library')!.onclick = () => activate('library', true);
    document.querySelector<HTMLButtonElement>('#song-player-studio')!.onclick = () => activate('studio', true);

    return {
        activate,
        restore() {
            let saved: { mode?: string; studioTab?: string; studioContext?: boolean; linkedExample?: string | null } = {};
            try { saved = JSON.parse(sessionStorage.getItem(sessionKey) || '{}') || {}; }
            catch { /* A malformed or inaccessible preference starts in Player. */ }
            if (saved.studioTab) showStudio(saved.studioTab);
            studioContext = saved.studioContext === true;
            const mode = saved.mode === 'studio' || saved.mode === 'library' ? saved.mode : 'player';
            showMode(linkedExample && linkedExample !== saved.linkedExample ? 'studio' : mode);
        },
    };
}
