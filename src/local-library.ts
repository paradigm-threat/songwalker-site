type SavedSong = { id: string; name: string; source: string };
const key = 'songwalker.projects.v1';

export function mountLocalLibrary(readSource: () => string, openSource: (source: string) => void) {
    const library = document.querySelector<HTMLDetailsElement>('#song-library')!;
    const name = library.querySelector<HTMLInputElement>('#song-project-name')!;
    const picker = library.querySelector<HTMLSelectElement>('#song-projects')!;
    const save = library.querySelector<HTMLButtonElement>('#song-project-save')!;
    const open = library.querySelector<HTMLButtonElement>('#song-project-open')!;
    const status = library.querySelector<HTMLElement>('#song-project-status')!;

    function read(): SavedSong[] {
        const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
        if (!Array.isArray(value)) return [];
        return value.filter((entry): entry is SavedSong =>
            entry !== null && typeof entry === 'object' && typeof entry.id === 'string' &&
            typeof entry.name === 'string' && typeof entry.source === 'string');
    }

    function render(songs: SavedSong[], selected?: string) {
        picker.replaceChildren(new Option('Choose a song', ''));
        for (const song of songs) picker.add(new Option(song.name, song.id));
        if (selected) picker.value = selected;
        open.disabled = !picker.value;
    }

    picker.onchange = () => { open.disabled = !picker.value; };
    library.addEventListener('toggle', () => {
        if (!library.open) return;
        try { render(read(), picker.value); } catch { status.textContent = 'Saved songs could not be read.'; }
    });
    save.onclick = () => {
        try {
            const songs = read();
            if (songs.length >= 50) throw Error('Storage limit reached. Export this song as a file.');
            const base = name.value.trim() || 'Song ' + (songs.length + 1);
            const names = new Set(songs.map(song => song.name));
            let value = base;
            for (let suffix = 2; names.has(value); suffix++) value = base + ' (' + suffix + ')';
            const id = Date.now().toString(36) + '-' + (songs.length + 1);
            const next = [{ id, name: value, source: readSource() }, ...songs];
            localStorage.setItem(key, JSON.stringify(next));
            render(next, id);
            status.textContent = 'Saved ' + value + ' on this device.';
        } catch (error) {
            status.textContent = 'Could not save song. ' + String(error);
        }
    };
    open.onclick = () => {
        try {
            const song = read().find(entry => entry.id === picker.value);
            if (!song) return;
            openSource(song.source);
            status.textContent = 'Opened ' + song.name + '.';
        } catch { status.textContent = 'Could not open song.'; }
    };
}
