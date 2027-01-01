const fullWindowParameter = 'full-window';
const expandedClass = 'songwalker-expanded';

export function mountWorkspaceWindow(button: HTMLButtonElement, layout: () => void) {
    const page = document.documentElement;
    const siteHeading = document.getElementById('publication-title');
    let articleScroll: number | undefined;

    function sync() {
        const expanded = new URLSearchParams(location.search).get(fullWindowParameter) === '1';
        page.classList.toggle(expandedClass, expanded);
        button.textContent = expanded ? 'Back to site' : 'Full window';
        button.setAttribute('aria-pressed', String(expanded));
        requestAnimationFrame(layout);
    }

    function setExpanded(expanded: boolean) {
        if (expanded) articleScroll = window.scrollY;
        const url = new URL(location.href);
        if (expanded) url.searchParams.set(fullWindowParameter, '1');
        else url.searchParams.delete(fullWindowParameter);
        history.replaceState(history.state, '', url);
        sync();

        if (expanded) {
            window.scrollTo(0, 0);
            return;
        }
        const returningFromArticle = articleScroll !== undefined;
        window.scrollTo(0, articleScroll ?? 0);
        (returningFromArticle ? button : siteHeading)?.focus({ preventScroll: true });
        articleScroll = undefined;
    }

    button.addEventListener('click', () => setExpanded(!page.classList.contains(expandedClass)));
    window.addEventListener('popstate', sync);
    window.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]') ||
            !page.classList.contains(expandedClass)) return;
        event.preventDefault();
        setExpanded(false);
    });
    sync();
}
