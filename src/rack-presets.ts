import { PresetLoader, type SampleLibrary } from 'songwalker-js';
import type { Instrument } from './song-edit';

type Catalog = 'Songwalker' | 'SNESology';
export type RackPreset = {
    catalog: Catalog;
    mirrored?: Catalog;
    name: string;
    reference: string;
    config?: Instrument;
    library?: SampleLibrary;
    tags?: string[];
    previewNote?: number;
    collection?: string;
};

type Folder = { catalog: Catalog; name: string; url: string; collection?: string; tags?: string[] };
type Entry = RackPreset | Folder;
type Host = {
    select(preset: RackPreset): Promise<void>;
    clear(): void;
    add(preset: RackPreset): boolean;
};

const rowsPerPage = 35;

export function mountRackPresets(panel: HTMLElement, trigger: HTMLButtonElement, defaults: RackPreset[],
    catalogs: Array<{ catalog: Catalog; index: string }>, first: Catalog, host: Host) {
    const query = panel.querySelector<HTMLInputElement>('input[type=search]')!;
    const library = panel.querySelector<HTMLSelectElement>('select')!;
    const results = panel.querySelector<HTMLUListElement>('ul')!;
    const status = panel.querySelector<HTMLElement>('[data-preset-status]')!;
    const active = panel.querySelector<HTMLElement>('[data-preset-active]')!;
    const add = panel.querySelector<HTMLButtonElement>('[data-preset-add]')!;
    const more = panel.querySelector<HTMLButtonElement>('[data-preset-more]')!;
    const retry = panel.querySelector<HTMLButtonElement>('[data-preset-retry]')!;
    const roots: Entry[] = [...defaults];
    const indexes = new Map<string, Promise<Entry[]>>();
    let folder: Folder | undefined;
    let selected: RackPreset | undefined;
    let entries: Entry[] = roots;
    let count = rowsPerPage;
    let loading = false;
    let started = false;
    let request = 0;
    let failed = new Set<Catalog>();

    function read(from: Folder): Promise<Entry[]> {
        let pending = indexes.get(from.url);
        if (!pending) {
            const root = new URL(from.url, document.baseURI);
            const loader = new PresetLoader(new URL('.', root).href, { indexUrl: root.href });
            pending = loader.listIndexedPresets().then(found => found.flatMap((item): Entry[] => {
                if (typeof item.name !== 'string' || typeof item.path !== 'string') return [];
                const url = new URL(item.path, root);
                if (url.origin !== root.origin || url.username || url.password || url.hash || url.search ||
                    !url.pathname.endsWith('.json')) return [];
                const fields = { catalog: from.catalog, name: item.name, collection: from.name, tags: item.tags };
                return item.type === 'index' ? [{ ...fields, url: url.href }]
                    : item.type === 'preset' && item.category !== 'effect' ? [{ ...fields, reference: url.href }] : [];
            })).catch(error => {
                indexes.delete(from.url);
                throw error;
            });
            indexes.set(from.url, pending);
        }
        return pending;
    }

    function render() {
        const words = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
        const term = words.join(' ');
        const visible = entries.filter(entry => {
            const mirror = 'mirrored' in entry ? entry.mirrored : undefined;
            const text = [entry.name, entry.catalog, mirror, entry.collection, ...(entry.tags ?? [])].join(' ').toLowerCase();
            return (folder || !library.value || entry.catalog === library.value || mirror === library.value) && words.every(word => text.includes(word));
        });
        function rank(entry: Entry) {
            const name = entry.name.toLowerCase();
            const match = !term ? 0 : name === term ? 4 : name.startsWith(term) ? 2 : name.includes(term) ? 1 : 0;
            return 2 * match + (entry.catalog === first ? 1 : 0);
        }
        visible.sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name));
        results.replaceChildren(...visible.slice(0, count).map(entry => {
            const row = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = entry.name;
            const label = document.createElement('small');
            const catalog = 'mirrored' in entry && entry.mirrored
                ? library.value || [entry.catalog, entry.mirrored].join(' / ') : entry.catalog;
            label.textContent = [catalog, entry.collection, 'url' in entry ? 'Collection' : 'Preset'].filter(Boolean).join(' · ');
            if ('url' in entry) {
                button.onclick = () => void browse(entry);
            } else {
                button.setAttribute('aria-pressed', String(selected?.reference === entry.reference));
                button.onclick = () => void choose(entry, button);
            }
            row.append(button, label);
            return row;
        }));
        more.hidden = visible.length <= count;
        retry.hidden = loading || failed.size === 0;
        if (!loading) status.textContent = visible.length + ' results' +
            (failed.size ? ' · Could not load ' + [...failed].join(', ') + '.' : '');
    }

    async function load() {
        if (loading) return;
        started = true;
        loading = true;
        status.textContent = 'Loading catalog metadata…';
        const wanted = failed.size ? catalogs.filter(catalog => failed.has(catalog.catalog)) : catalogs;
        const gathered = await Promise.allSettled(wanted.map(async catalog => {
            const root = await read({ ...catalog, name: catalog.catalog, url: catalog.index });
            const sections = root.filter((entry): entry is Folder => 'url' in entry);
            // Search collection names and tags up front. Load individual presets when a collection opens.
            const children = await Promise.allSettled(sections.slice(0, 16).map(read));
            return [...root, ...children.flatMap(result => result.status === 'fulfilled' ? result.value : [])];
        }));
        gathered.forEach((result, index) => {
            const { catalog } = wanted[index];
            if (result.status === 'fulfilled') {
                failed.delete(catalog);
                const seen = new Set(roots.map(entry => 'url' in entry ? entry.url : entry.reference));
                for (const entry of result.value) {
                    const key = 'url' in entry ? entry.url : entry.reference;
                    if (!seen.has(key)) {
                        roots.push(entry);
                        seen.add(key);
                    }
                }
            } else failed.add(catalog);
        });
        loading = false;
        render();
    }

    async function browse(next?: Folder) {
        const version = ++request;
        folder = next;
        count = rowsPerPage;
        query.value = '';
        if (!next) {
            entries = roots;
            render();
            query.focus();
            return;
        }
        status.textContent = 'Loading ' + next.name + '…';
        try {
            const children = await read(next);
            if (version !== request) return;
            entries = children;
            render();
            query.focus();
        } catch (error) {
            if (version === request) status.textContent = String(error);
        }
    }

    async function choose(preset: RackPreset, button: HTMLButtonElement) {
        selected = preset;
        results.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
        button.setAttribute('aria-pressed', 'true');
        active.textContent = 'Preparing ' + preset.name + '…';
        add.disabled = true;
        try {
            await host.select(preset);
            if (selected === preset) {
                active.textContent = 'Play ' + preset.name + ' from MIDI or the piano.';
                add.disabled = false;
            }
        } catch (error) {
            if (selected === preset) active.textContent = String(error);
        }
    }

    function open() {
        panel.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        query.focus();
        if (!started) void load();
        else render();
    }

    function close(restore = false) {
        ++request;
        if (panel.hidden) return;
        panel.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        selected = undefined;
        add.disabled = true;
        active.textContent = '';
        host.clear();
        if (restore) trigger.focus();
    }

    trigger.onclick = () => { if (panel.hidden) open(); else close(true); };
    query.oninput = () => { count = rowsPerPage; render(); };
    library.onchange = () => void browse();
    more.onclick = () => { count += rowsPerPage; render(); results.querySelector<HTMLButtonElement>('li:nth-child(' + (count - rowsPerPage + 1) + ') button')?.focus(); };
    retry.onclick = () => void load();
    panel.querySelector<HTMLButtonElement>('[data-preset-home]')!.onclick = () => void browse();
    panel.onkeydown = event => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            event.preventDefault();
            close(true);
        }
    };
    add.onclick = () => {
        if (selected && host.add(selected)) active.textContent = 'Added ' + selected.name + ' to the song.';
    };
    render();
    return { open, close };
}
