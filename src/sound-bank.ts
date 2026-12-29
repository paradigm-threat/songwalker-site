import type { SampleLibrary } from 'songwalker-js';
import type { EffectKey } from './sound-edit';

export type SoundBank = {
    alias: string;
    url: string;
    digest: string;
    presets: { name: string; description: string; tags: string[] }[];
    mixes: { name: string; settings: Partial<Record<EffectKey, number>> }[];
};

export function factoryLibrary(bank: SoundBank): SampleLibrary {
    return { alias: bank.alias, index: bank.url, sha256: bank.digest };
}

async function verify(bytes: Uint8Array<ArrayBuffer>, expected: string) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hex = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    if (hex !== expected) throw Error('A preset file differs from the reviewed factory bank.');
}

export async function factoryArchiveAssets(library: SampleLibrary) {
    const index = new URL(library.index, document.baseURI);
    async function read(url: URL, expected: string) {
        const response = await fetch(url);
        if (!response.ok) throw Error('The factory bank could not be loaded.');
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > 64 * 1024) throw Error('A factory preset file exceeds its size limit.');
        await verify(bytes, expected);
        const path = url.pathname.slice(1);
        return { path, reference: './' + path, bytes };
    }

    const pinned = await read(index, library.sha256);
    const manifest: { integrity: Record<string, string> } = JSON.parse(new TextDecoder().decode(pinned.bytes));
    return [pinned, ...await Promise.all(Object.entries(manifest.integrity)
        .map(([path, hash]) => read(new URL(path, index), hash)))];
}

export function mountSoundBank(
    bank: SoundBank,
    host: {
        select?: (name: string) => void;
        preview: (library: SampleLibrary, name: string, signal: AbortSignal) => Promise<string>;
        apply: (library: SampleLibrary, name: string) => Promise<boolean>;
        mix: (values: Partial<Record<EffectKey, number>>) => boolean;
    },
) {
    const panel = document.getElementById('song-factory-bank')!;
    const family = panel.querySelector<HTMLSelectElement>('#song-factory-family')!;
    const picker = panel.querySelector<HTMLSelectElement>('#song-factory-preset')!;
    const mix = panel.querySelector<HTMLSelectElement>('#song-factory-mix')!;
    const description = panel.querySelector<HTMLElement>('#song-factory-description')!;
    const status = panel.querySelector<HTMLElement>('#song-factory-status')!;
    const preview = panel.querySelector<HTMLButtonElement>('#song-factory-preview')!;
    const use = panel.querySelector<HTMLButtonElement>('#song-factory-use')!;
    const applyMix = panel.querySelector<HTMLButtonElement>('#song-factory-apply-mix')!;
    const library = factoryLibrary(bank);
    for (const tag of [...new Set(bank.presets.flatMap(preset => preset.tags))].sort()) {
        family.add(new Option(tag[0].toUpperCase() + tag.slice(1), tag));
    }
    bank.mixes.forEach((recipe, index) => mix.add(new Option(recipe.name, String(index))));
    let pending: AbortController | undefined;
    function renderDescription() {
        description.textContent = bank.presets.find(preset => preset.name === picker.value)?.description ?? '';
    }
    function list() {
        const previous = picker.value;
        const visible = bank.presets.filter(preset => !family.value || preset.tags.includes(family.value));
        picker.replaceChildren(...visible.map(preset => new Option(preset.name)));
        if (visible.some(preset => preset.name === previous)) picker.value = previous;
        renderDescription();
    }
    family.onchange = () => { list(); host.select?.(picker.value); };
    picker.onchange = () => { renderDescription(); host.select?.(picker.value); };
    preview.onclick = async () => {
        pending?.abort();
        const request = new AbortController();
        pending = request;
        status.textContent = 'Preparing preview…';
        try {
            const message = await host.preview(library, picker.value, request.signal);
            if (!request.signal.aborted) status.textContent = message;
        } catch (error) {
            if (!request.signal.aborted) status.textContent = String(error);
        }
    };
    use.onclick = async () => {
        if (use.hasAttribute('aria-disabled')) return;
        use.setAttribute('aria-disabled', 'true');
        const name = picker.value;
        try {
            if (await host.apply(library, name)) status.textContent = 'Applied ' + name + '.';
            else status.textContent = 'Select an editable sounding part to apply this preset.';
        } catch (error) {
            status.textContent = String(error);
        } finally {
            use.removeAttribute('aria-disabled');
        }
    };
    applyMix.onclick = () => {
        const recipe = bank.mixes[Number(mix.value)];
        status.textContent = host.mix(recipe.settings) ? 'Applied ' + recipe.name + '.' : 'The mix did not change.';
    };
    list();
    panel.hidden = false;
}
