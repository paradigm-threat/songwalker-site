import { initWasm, openSongArchive, SongDocument, SONG_ARCHIVE_LIMIT, type OpenSongArchive } from 'songwalker-js';
import { applySongSourceTheme, createSongSourceEditor } from './source-editor';

type Host = { save(data: Blob, filename: string): Promise<void> };

export function mountSongSourcePanel(container: HTMLElement, host: Host) {
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.sw,.swa';
    file.hidden = true;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'ct-btn';
    open.textContent = 'Open SongWalker file';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'ct-btn';
    save.textContent = 'Save song copy';
    save.disabled = true;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const surface = document.createElement('div');
    surface.style.minHeight = '16rem';
    surface.style.height = 'min(50vh, 32rem)';
    surface.hidden = true;
    container.append(file, open, save, status, surface);
    let editor: ReturnType<typeof createSongSourceEditor> | undefined;
    let archive: OpenSongArchive | undefined;
    let filename: string | undefined;
    let savedSource = '';
    let revision = 0;
    const root = document.documentElement;
    const theme = new MutationObserver(() => { if (editor) applySongSourceTheme(root); });
    theme.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-ct-theme', 'style'] });

    async function openFile(selected: File) {
        if (editor && editor.getValue() !== savedSource && !confirm('Open another song and discard this draft?')) return;
        const request = ++revision;
        const packed = selected.name.toLowerCase().endsWith('.swa');
        if (!packed && !selected.name.toLowerCase().endsWith('.sw')) throw Error('Choose a .sw or .swa file.');
        if (selected.size > (packed ? SONG_ARCHIVE_LIMIT - 1 : 256 * 1024)) throw Error('This Songwalker file is too large.');
        await initWasm();
        const bytes = await selected.arrayBuffer();
        if (request !== revision) return;
        const next = packed ? openSongArchive(new Uint8Array(bytes)) : undefined;
        try {
            const source = next?.source() ?? new TextDecoder('utf-8', {fatal: true}).decode(bytes);
            new SongDocument(next?.playbackSource(source) ?? source).free();
            surface.hidden = false;
            if (!editor) {
                editor = createSongSourceEditor(surface, source);
                applySongSourceTheme(root);
            }
            editor.setValue(source);
            archive?.free();
            archive = next;
            savedSource = source;
            filename = selected.name;
            save.disabled = false;
            status.textContent = 'Opened ' + filename + '.';
            editor.focus();
        } catch (error) {
            next?.free();
            throw error;
        }
    }

    const report = (error: unknown) => { status.textContent = error instanceof Error ? error.message : String(error); };
    open.onclick = () => file.click();
    file.onchange = () => {
        const selected = file.files?.[0];
        file.value = '';
        if (selected) void openFile(selected).catch(report);
    };
    save.onclick = async () => {
        if (!editor || !filename || save.disabled) return;
        const source = editor.getValue();
        const request = revision;
        save.disabled = true;
        try {
            new SongDocument(archive?.playbackSource(source) ?? source).free();
            const data = archive ? new Blob([archive.save(source).slice().buffer]) : new Blob([source], {type:'text/plain'});
            await host.save(data, filename);
            if (request === revision) {
                savedSource = source;
                status.textContent = 'Saved ' + filename + '.';
            }
        } catch (error) {
            if (request === revision) report(error);
        } finally {
            if (request === revision) save.disabled = false;
        }
    };

    return {
        openFile,
        focus() { if (editor) editor.focus(); else open.focus(); },
        dispose() {
            revision++;
            theme.disconnect();
            const model = editor?.getModel();
            editor?.dispose();
            model?.dispose();
            archive?.free();
            container.replaceChildren();
        },
    };
}
