import type { EmbeddedMidiHost } from './embedded-midi';
import type { mountSongSourcePanel } from './source-panel';
export { enableRemoteNavigation } from './tv-navigation';

const editorSite = 'https://songwalker.net/';
type Editor = ReturnType<typeof mountSongSourcePanel>;
type View = { dialog: HTMLDialogElement; editor?: Editor; opener: HTMLElement; status: HTMLElement; ready?: Promise<Editor | undefined> };

export async function downloadSongwalkerCopy(data: Blob, name: string) {
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function attachSongwalkerPanel(root: ParentNode, midi?: EmbeddedMidiHost) {
    const player = () => root.querySelector<HTMLElement>('ct-music');
    let view: View | undefined;
    async function openSongwalker(opener: HTMLElement, file?: File) {
        if (view) {
            view.opener = opener;
            if (!view.dialog.open) view.dialog.showModal();
            view.editor?.resume();
            view.editor?.focus();
            if (file) {
                try {
                    const editor = await view.ready;
                    await editor?.openFile(file);
                    view.status.textContent = '';
                } catch (error) {
                    view.status.textContent = String(error);
                }
            }
            return;
        }
        const dialog = document.createElement('dialog');
        const heading = document.createElement('h2');
        heading.textContent = 'Songwalker editor';
        heading.id = 'ct-songwalker-heading';
        dialog.setAttribute('aria-labelledby', heading.id);
        dialog.className = 'ct-import-dialog ct-songwalker-panel';
        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = 'Close editor';
        close.onclick = () => dialog.close();
        const full = document.createElement('a');
        full.href = editorSite;
        full.target = '_blank';
        full.rel = 'noopener noreferrer';
        full.textContent = 'Edit in Songwalker';
        const status = document.createElement('p');
        status.textContent = 'Opening the editor…';
        status.setAttribute('role', 'status');
        const body = document.createElement('section');
        dialog.append(heading, close, full, status, body);
        document.body.append(dialog);
        dialog.addEventListener('close', () => {
            current.editor?.suspend();
            const trigger = current.opener;
            const element = player();
            const more = element?.querySelector<HTMLElement>('[data-ct="more"]');
            const fallback = element?.querySelector<HTMLElement>('[data-player-tab][aria-selected="true"], [data-ct="play"]');
            const target = trigger.isConnected && trigger.getClientRects().length ? trigger
                : more?.getClientRects().length ? more : fallback;
            target?.focus();
        });
        const current: View = { dialog, opener, status };
        view = current;
        dialog.showModal();
        close.focus();

        current.ready = (async () => {
            try {
                const { mountSongSourcePanel } = await import('./source-panel');
                const style = document.createElement('link');
                style.rel = 'stylesheet';
                style.href = import.meta.url.replace(/[^/]*$/, 'source-panel.css');
                document.head.append(style);
                current.editor = mountSongSourcePanel(body, {
                    midi,
                    save: downloadSongwalkerCopy,
                });
                status.textContent = '';
                if (!dialog.open) current.editor.suspend();
                return current.editor;
            } catch {
                status.textContent = 'Open a .sw or .swa file in the full Songwalker editor.';
                return undefined;
            }
        })();
        if (file) {
            try { await (await current.ready)?.openFile(file); }
            catch (error) { status.textContent = String(error); }
        }
    }

    function attach(element: HTMLElement) {
        const more = element.querySelector<HTMLElement>('[data-ct="more-pop"]');
        if (!more || more.querySelector('[data-ct="songwalker-source"]')) return;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'ct-music-more-row';
        row.dataset.ct = 'songwalker-source';
        row.textContent = 'Open Songwalker file…';
        row.onclick = () => {
            more.hidden = true;
            element.querySelector('[data-ct="more"]')?.setAttribute('aria-expanded', 'false');
            void openSongwalker(row);
        };
        more.prepend(row);
        element.addEventListener('songwalker-edit', event => {
            const { file, opener } = (event as CustomEvent<{ file?: File; opener?: HTMLElement }>).detail ?? {};
            if (file instanceof File) void openSongwalker(opener instanceof HTMLElement ? opener : row, file);
        });
    }

    function attachCurrent() {
        const element = player();
        if (!element || !element.querySelector('[data-ct="more-pop"]')) return false;
        attach(element);
        return true;
    }

    if (!attachCurrent()) {
        const observe = new MutationObserver(() => {
            if (attachCurrent()) observe.disconnect();
        });
        observe.observe(root, { childList: true, subtree: true });
    }
}
