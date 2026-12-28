export function mountWorkspaceTabs() {
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('.workspace-tabs [role="tab"]')];

    function activate(id: string, focus = false) {
        document.querySelector<HTMLElement>('.editor-tools')!.hidden = id !== 'editor';
        for (const tab of tabs) {
            const active = tab.id === `tab-${id}`;
            const panel = document.getElementById(tab.getAttribute('aria-controls')!)!;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
            const opening = active && panel.hidden;
            panel.hidden = !active;
            if (opening) panel.dispatchEvent(new Event('workspaceactivate'));
            if (active && focus) tab.focus();
        }
        document.dispatchEvent(new Event('workspacechange'));
    }

    tabs.forEach((tab, index) => {
        tab.onclick = () => activate(tab.id.slice(4));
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
            activate(tabs[next].id.slice(4), true);
        };
    });
    return activate;
}
