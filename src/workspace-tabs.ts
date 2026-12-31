type WorkspacePreference = 'tab' | 'song-library' | 'view' | 'visualizer-dock' | 'meter-idle' | 'meter-view' | 'meter-slide' | 'meter-height' | 'meter-width' | 'piano-dock';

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
    const activateTab = mountTabs(document.querySelector('.workspace-navigation > .workspace-tabs')!, 'tab-', id => {
        saveWorkspacePreference('tab', id);
        document.querySelector<HTMLElement>('.editor-tools')!.hidden = id !== 'editor';
        if (mobileOpen) libraryScroll = scroll.scrollTop;
        const restoreEditorScroll = mobileOpen && id === 'editor';
        mobileOpen = false;
        renderLibrary();
        if (restoreEditorScroll) scroll.scrollTop = editorScroll;
    });
    const wide = matchMedia('(min-width: 1050px)');
    const panel = document.querySelector<HTMLElement>('#panel-library')!;
    const editor = document.querySelector<HTMLElement>('#studio-editor')!;
    const toggle = document.querySelector<HTMLButtonElement>('#tab-library')!;
    const search = document.querySelector<HTMLInputElement>('#song-library-search')!;
    let desktopOpen = readWorkspacePreference('song-library') !== 'closed';
    let mobileOpen = false;
    let editorScroll = 0;
    let libraryScroll = 0;

    function renderLibrary() {
        const open = wide.matches ? desktopOpen : mobileOpen;
        panel.hidden = !open;
        editor.hidden = !wide.matches && open;
        toggle.setAttribute('aria-expanded', String(open && !editor.parentElement!.hidden));
        document.dispatchEvent(new Event('workspacechange'));
    }

    function setLibrary(open: boolean, focus = false) {
        if (wide.matches) {
            desktopOpen = open;
            saveWorkspacePreference('song-library', open ? 'open' : 'closed');
        } else {
            if (open) editorScroll = scroll.scrollTop;
            else libraryScroll = scroll.scrollTop;
            mobileOpen = open;
        }
        renderLibrary();
        if (!wide.matches) scroll.scrollTop = open ? libraryScroll : editorScroll;
        if (open) panel.dispatchEvent(new Event('songlibraryopen'));
        if (focus) (open ? search : toggle).focus({ preventScroll: true });
    }

    function activate(id: string, focus = false) {
        if (id === 'library') {
            if (editor.parentElement!.hidden) activateTab('editor');
            setLibrary(true, focus);
        } else activateTab(id, focus);
    }

    toggle.onclick = () => {
        if (toggle.getAttribute('aria-expanded') === 'true') setLibrary(false, true);
        else activate('library', true);
    };
    document.querySelector<HTMLButtonElement>('#song-library-close')!.onclick = () => setLibrary(false, true);
    panel.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        setLibrary(false, true);
    });
    wide.addEventListener('change', () => {
        const focused = document.activeElement;
        if (wide.matches) mobileOpen = false;
        renderLibrary();
        if (panel.hidden && panel.contains(focused)) toggle.focus();
        if (editor.hidden && editor.contains(focused)) search.focus();
    });
    renderLibrary();

    return {
        activate,
        restore() {
            const saved = readWorkspacePreference('tab');
            const view = readWorkspacePreference('view');
            if (view === 'instruments' || view === 'visualizer') saveWorkspacePreference('view', '');
            if (view === 'instruments' && (!saved || saved === 'editor')) activate('instruments');
            else if (saved) activate(saved === 'library' ? 'editor' : saved);
        },
    };
}
