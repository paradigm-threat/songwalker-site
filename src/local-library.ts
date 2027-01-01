import { inspectSongMetadata, type SongCatalog } from 'songwalker-js';

export type SongContent = { source: string } | { archive: Uint8Array };
export type SavedSong = SongContent & { id: string; name: string; created?: number; autosaved?: boolean; catalog?: SongCatalog | null };
const legacyKey = 'songwalker.projects.v1';
const storeName = 'songs';

export function localSongId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
        byte.toString(16).padStart(2, '0')).join('');
}

function legacySongs(): SavedSong[] {
    let value: unknown;
    try { value = JSON.parse(localStorage.getItem(legacyKey) ?? '[]'); } catch { return []; }
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is SavedSong =>
        entry !== null && typeof entry === 'object' && typeof entry.id === 'string' &&
        typeof entry.name === 'string' && typeof entry.source === 'string');
}

async function withLibrary<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('songwalker.projects', 1);
        request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? Error('Could not open browser song storage.'));
        request.onblocked = () => reject(Error('Close other copies of the editor and try again.'));
    });
    try {
        return await new Promise<T>((resolve, reject) => {
            const transaction = database.transaction(storeName, mode);
            const request = operation(transaction.objectStore(storeName));
            transaction.oncomplete = () => resolve(request.result);
            transaction.onabort = () => reject(transaction.error ?? request.error ?? Error('Browser storage did not save the song.'));
        });
    } finally {
        database.close();
    }
}

const indexedCatalogs = new Map<string, SongCatalog | null>();

function songCatalog(content: SongContent): SongCatalog | null {
    try { return inspectSongMetadata('source' in content ? content.source : content.archive).catalog; }
    catch { return null; }
}

function indexSong(song: SavedSong): SavedSong {
    if (song.catalog !== undefined) return song;
    const key = song.created === undefined && 'source' in song ? song.id + ':' + song.source : song.id + ':' + song.created;
    if (!indexedCatalogs.has(key)) {
        if (indexedCatalogs.size >= 100) indexedCatalogs.clear();
        indexedCatalogs.set(key, songCatalog(song));
    }
    return { ...song, catalog: indexedCatalogs.get(key) ?? null };
}

async function readSongs() {
    try {
        const saved = await withLibrary<SavedSong[]>('readonly', store => store.getAll());
        saved.sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
        return [...saved, ...legacySongs()].map(indexSong);
    } catch (error) {
        const legacy = legacySongs();
        if (!legacy.length) throw error;
        return legacy.map(indexSong);
    }
}

export function saveLocalDraft(id: string, name: string, content: SongContent) {
    return withLibrary('readwrite', store => store.put({
        ...content, id, name, created: Date.now(), autosaved: true, catalog: songCatalog(content),
    } satisfies SavedSong));
}

export async function readLocalSong(id: string) {
    const legacy = legacySongs().find(song => song.id === id);
    return legacy ?? await withLibrary<SavedSong | undefined>('readonly', store => store.get(id));
}

export function mountLocalLibrary(readContent: () => { content: SongContent; persisted: () => void },
    trackSave: <T>(save: () => Promise<T>) => Promise<T>) {
    const library = document.querySelector<HTMLElement>('#panel-saved')!;
    const name = library.querySelector<HTMLInputElement>('#song-project-name')!;
    const picker = library.querySelector<HTMLSelectElement>('#song-projects')!;
    const save = library.querySelector<HTMLButtonElement>('#song-project-save')!;
    const play = library.querySelector<HTMLButtonElement>('#song-project-open')!;
    const queue = library.querySelector<HTMLButtonElement>('#song-project-queue')!;
    const status = library.querySelector<HTMLElement>('#song-project-status')!;
    const empty = library.querySelector<HTMLElement>('#song-saved-empty')!;
    const search = library.querySelector<HTMLInputElement>('#song-project-search')!;
    let songs: SavedSong[] = [];
    let selected = '';
    let busy = false;
    let readToken = 0;

    function updateButtons() {
        play.disabled = queue.disabled = busy || !picker.value;
        save.disabled = busy;
    }

    function render() {
        const query = search.value.trim().toLocaleLowerCase();
        const matches = songs.filter(song => [
            song.name, song.catalog?.title, song.catalog?.artist, song.catalog?.description, ...song.catalog?.tags ?? [],
        ].some(value => value?.toLocaleLowerCase().includes(query)));
        const scroll = picker.scrollTop;
        picker.replaceChildren(...matches.map(song => new Option((song.catalog?.title || song.name) + (song.autosaved ? ' (Autosaved)' : ''), song.id)));
        picker.value = selected;
        picker.scrollTop = scroll;
        updateButtons();
        empty.hidden = matches.length > 0;
        empty.textContent = songs.length ? 'No matching saved songs.' : 'No songs saved on this device.';
    }

    picker.onchange = () => { selected = picker.value; updateButtons(); };
    search.addEventListener('input', render);
    async function refresh() {
        if (busy) return;
        const token = ++readToken;
        try {
            const saved = await readSongs();
            if (!busy && token === readToken) {
                songs = saved;
                render();
                picker.dispatchEvent(new Event('saved-songs-change'));
            }
        } catch {
            if (!busy && token === readToken) status.textContent = 'Saved songs could not be read.';
        }
    }
    render();
    void refresh();
    document.querySelector('#panel-player')!.addEventListener('workspaceactivate', () => void refresh());
    const drawer = document.querySelector<HTMLDetailsElement>('#song-file-drawer')!;
    drawer.addEventListener('toggle', () => {
        if (drawer.open) void refresh();
    });
    save.onclick = () => void trackSave(async () => {
        if (busy) return;
        busy = true;
        ++readToken;
        updateButtons();
        try {
            const { content, persisted } = readContent();
            const existing = await readSongs();
            if (existing.filter(song => !song.autosaved).length >= 50) {
                throw Error('Storage limit reached. Export this song as a file.');
            }
            const base = name.value.trim() || 'Song ' + (existing.length + 1);
            const names = new Set(existing.map(song => song.name));
            let value = base;
            for (let suffix = 2; names.has(value); suffix++) value = base + ' (' + suffix + ')';
            const id = localSongId();
            const song = { id, name: value, created: Date.now(), ...content, catalog: songCatalog(content) };
            await withLibrary('readwrite', store => store.add(song));
            persisted();
            selected = id;
            status.textContent = 'Saved ' + value + ' on this device.';
        } catch (error) {
            status.textContent = 'Could not save song. ' + String(error);
        } finally {
            busy = false;
            await refresh();
            updateButtons();
        }
    });
    return { picker, play, queue, refresh, tracks: () => songs, name: (id: string) => songs.find(song => song.id === id)?.name };
}
