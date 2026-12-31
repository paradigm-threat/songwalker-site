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
    const activate = mountTabs(document.querySelector('.workspace-navigation > .workspace-tabs')!, 'tab-', id => {
        saveWorkspacePreference('tab', id);
        document.querySelector<HTMLElement>('.editor-tools')!.hidden = id !== 'editor';
        document.dispatchEvent(new Event('workspacechange'));
    });
    return {
        activate,
        restore() {
            const saved = readWorkspacePreference('tab');
            const view = readWorkspacePreference('view');
            if (view === 'instruments' || view === 'visualizer') saveWorkspacePreference('view', '');
            if (view === 'instruments' && (!saved || saved === 'editor')) activate('instruments');
            else if (saved) activate(saved);
        },
    };
}
