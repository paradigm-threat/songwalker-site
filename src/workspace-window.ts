const fullWindowParameter = 'full-window';
const expandedClass = 'songwalker-expanded';

export function mountWorkspaceWindow(button: HTMLButtonElement, layout: () => void) {
    const page = document.documentElement;

    function sync() {
        const expanded = new URLSearchParams(location.search).get(fullWindowParameter) === '1';
        page.classList.toggle(expandedClass, expanded);
        button.textContent = expanded ? 'Exit full window' : 'Full window';
        requestAnimationFrame(layout);
    }

    function setExpanded(expanded: boolean) {
        const url = new URL(location.href);
        if (expanded) url.searchParams.set(fullWindowParameter, '1');
        else url.searchParams.delete(fullWindowParameter);
        history.replaceState(history.state, '', url);
        sync();
    }

    button.addEventListener('click', () => setExpanded(!page.classList.contains(expandedClass)));
    window.addEventListener('popstate', sync);
    window.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]') ||
            !page.classList.contains(expandedClass)) return;
        setExpanded(false);
    });
    sync();
}
