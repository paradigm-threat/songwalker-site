type SongContent = { source: string } | { archive: Uint8Array };
type SavedSong = SongContent & { id: string; name: string; created?: number };
const legacyKey = 'songwalker.projects.v1';
const storeName = 'songs';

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

async function readSongs() {
    try {
        const saved = await withLibrary<SavedSong[]>('readonly', store => store.getAll());
        saved.sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
        return [...saved, ...legacySongs()];
    } catch (error) {
        const legacy = legacySongs();
        if (!legacy.length) throw error;
        return legacy;
    }
}

export function mountLocalLibrary(readContent: () => { content: SongContent; persisted: () => void }, openContent: (content: SavedSong) => boolean) {
    const library = document.querySelector<HTMLElement>('#panel-saved')!;
    const name = library.querySelector<HTMLInputElement>('#song-project-name')!;
    const picker = library.querySelector<HTMLSelectElement>('#song-projects')!;
    const save = library.querySelector<HTMLButtonElement>('#song-project-save')!;
    const open = library.querySelector<HTMLButtonElement>('#song-project-open')!;
    const status = library.querySelector<HTMLElement>('#song-project-status')!;
    const empty = library.querySelector<HTMLElement>('#song-saved-empty')!;
    const search = document.querySelector<HTMLInputElement>('#song-library-search')!;
    let songs: SavedSong[] = [];
    let selected = '';
    let busy = false;

    function render() {
        const query = search.value.trim().toLocaleLowerCase();
        const matches = songs.filter(song => song.name.toLocaleLowerCase().includes(query));
        picker.replaceChildren(...matches.map(song => new Option(song.name, song.id)));
        picker.value = selected;
        open.disabled = busy || !picker.value;
        save.disabled = busy;
        empty.hidden = matches.length > 0;
        empty.textContent = songs.length ? 'No matching saved songs.' : 'No songs saved on this device.';
    }

    picker.onchange = () => {
        selected = picker.value;
        open.disabled = busy || !selected;
    };
    search.addEventListener('input', render);
    busy = true;
    render();
    void readSongs().then(saved => { songs = saved; })
        .catch(() => { status.textContent = 'Saved songs could not be read.'; })
        .finally(() => { busy = false; render(); });
    library.closest('#panel-library')!.addEventListener('songlibraryopen', async () => {
        if (busy) return;
        try {
            const saved = await readSongs();
            if (!busy) { songs = saved; render(); }
        } catch { status.textContent = 'Saved songs could not be read.'; }
    });
    save.onclick = async () => {
        if (busy) return;
        busy = true;
        render();
        try {
            const { content, persisted } = readContent();
            const existing = await readSongs();
            if (existing.length >= 50) throw Error('Storage limit reached. Export this song as a file.');
            const base = name.value.trim() || 'Song ' + (existing.length + 1);
            const names = new Set(existing.map(song => song.name));
            let value = base;
            for (let suffix = 2; names.has(value); suffix++) value = base + ' (' + suffix + ')';
            const id = crypto.randomUUID();
            const song = { id, name: value, created: Date.now(), ...content };
            await withLibrary('readwrite', store => store.add(song));
            persisted();
            songs = [song, ...existing];
            selected = id;
            status.textContent = 'Saved ' + value + ' on this device.';
        } catch (error) {
            status.textContent = 'Could not save song. ' + String(error);
        } finally {
            busy = false;
            render();
        }
    };
    open.onclick = () => {
        try {
            const song = songs.find(entry => entry.id === picker.value);
            if (!song) return;
            if (openContent(song)) status.textContent = 'Opened ' + song.name + '.';
        } catch (error) {
            status.textContent = 'Could not open song. ' + String(error);
        }
    };
}
