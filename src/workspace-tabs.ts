type WorkspacePreference = 'tab' | 'studio-tab' | 'view' | 'visualizer-dock' | 'meter-idle' | 'meter-view' | 'meter-slide' | 'meter-height' | 'meter-width' | 'piano-dock' | 'chat-enabled' | 'sampler-remove-unused' | 'format-style';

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
                const summary = tab.closest('details:not([open])')?.querySelector('summary');
                (summary ?? tab).focus({ preventScroll: true });
                if (!summary) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
        }
        changed?.(id);
    }

    tabs.forEach(tab => {
        tab.onclick = () => activate(tab.id.slice(prefix.length));
        tab.onkeydown = event => {
            const available = tabs.filter(item => !item.hidden);
            const position = available.indexOf(tab);
            const vertical = tablist.getAttribute('aria-orientation') === 'vertical';
            let next: HTMLButtonElement;
            switch (event.key) {
                case vertical ? 'ArrowUp' : 'ArrowLeft': next = available[(position + available.length - 1) % available.length]; break;
                case vertical ? 'ArrowDown' : 'ArrowRight': next = available[(position + 1) % available.length]; break;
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
    const tablist = document.querySelector<HTMLElement>('.workspace-navigation > .workspace-tabs')!;
    const navigation = tablist.parentElement!;
    const menu = document.querySelector<HTMLDetailsElement>('#workspace-menu')!;
    const menuToggle = menu.querySelector('summary')!;
    const menuItems = menu.querySelector<HTMLElement>('.workspace-menu-items')!;
    const transportOptions = document.querySelector<HTMLElement>('#workspace-transport-options')!;
    const transportActions = transportOptions.parentElement!;
    const phone = matchMedia('(max-width: 760px)');

    function placeNavigation() {
        const focused = document.activeElement as HTMLElement | null;
        const wasMenuFocused = menu.contains(focused);
        const wasControlFocused = tablist.contains(focused) || transportOptions.contains(focused);
        if (phone.matches) {
            menu.hidden = false;
            menuItems.append(tablist, transportOptions);
            tablist.setAttribute('aria-orientation', 'vertical');
            if (wasControlFocused) menuToggle.focus({ preventScroll: true });
        } else {
            navigation.insertBefore(tablist, menu);
            transportActions.append(transportOptions);
            tablist.removeAttribute('aria-orientation');
            menu.open = false;
            menu.hidden = true;
            if (wasControlFocused) focused?.focus({ preventScroll: true });
            else if (wasMenuFocused) tablist.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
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
        if (button && tablist.contains(button)) closeMenu(true);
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

    const fileDrawer = document.querySelector<HTMLDetailsElement>('#song-file-drawer')!;
    const scrollPositions = new Map<string, number>();
    let currentTab = 'editor';
    const editorTools = document.querySelector<HTMLElement>('.editor-tools')!;

    tablist.addEventListener('beforeworkspaceactivate', () => scrollPositions.set(currentTab, scroll.scrollTop));
    const activateTab = mountTabs(tablist, 'tab-', id => {
        currentTab = id;
        saveWorkspacePreference('tab', id);
        document.body.dataset.songActiveWorkspace = id;
        transportOptions.hidden = id === 'player';
        editorTools.hidden = id !== 'editor';
        document.dispatchEvent(new Event('workspacechange'));
        if (id !== 'player') scroll.scrollTop = scrollPositions.get(id) ?? 0;
    });

    function back() {
        if (currentTab !== 'player') activateTab('player', true);
    }
    document.addEventListener('songwalker-workspace-back', back);
    tablist.addEventListener('keydown', event => {
        if (document.documentElement.classList.contains('songwalker-expanded') || currentTab === 'player' || event.key !== 'Escape' || event.defaultPrevented || menu.open || document.querySelector('dialog[open]')) return;
        event.preventDefault();
        back();
    });
    return {
        activate(id: string, focus = false) {
            if (id === 'library') {
                activateTab('editor', focus);
                fileDrawer.open = true;
                return;
            }
            activateTab(id, focus);
        },
        restore() {
            const saved = readWorkspacePreference('tab');
            const query = new URLSearchParams(location.search);
            if (!query.has('example') && (query.get('mode') === 'player' || query.get('tab') === 'player')) {
                activateTab('player');
                return;
            }
            if (!query.has('example') && query.get('tab') === 'chat' &&
                !document.getElementById('tab-chat')?.hidden) {
                activateTab('chat');
                return;
            }
            const view = readWorkspacePreference('view');
            if (view === 'instruments' || view === 'visualizer') saveWorkspacePreference('view', '');
            const prior = saved ?? readWorkspacePreference('studio-tab');
            const priorTab = prior && document.getElementById('tab-' + prior);
            const remembered = prior !== 'chat' && priorTab && !priorTab.hidden && tablist.contains(priorTab) ? prior : null;
            const initial = query.has('example') || query.get('mode') === 'studio' ? 'editor'
                : view === 'instruments' && (!remembered || remembered === 'editor') ? 'instruments'
                : remembered ? remembered
                : document.body.dataset.siteWorkspace === 'player' ? 'player' : 'editor';
            activateTab(initial);
        },
    };
}
