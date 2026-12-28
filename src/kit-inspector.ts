import { kitPitch, kitVoices, previewKitUpgrade, suggestKitAliases, type KitAlias, type PresetDescriptor, type SampleLibrary } from 'songwalker-js';
import { midiPitch, type Edit } from './song-edit';
import type { SoundBinding, SoundSource } from './sound-edit';

type Selection = { source: SoundSource; binding?: SoundBinding; libraries?: SampleLibrary[] };

type Host = {
    current: () => Selection | undefined;
    describePreset: (name: string, libraries?: SampleLibrary[], external?: boolean) => Promise<PresetDescriptor>;
    canUpgrade: () => boolean;
    inlineMode: () => 'kit' | 'oscillator' | undefined;
    apply: (edits: Edit[], message: string) => boolean;
};

export function mountKitInspector(host: Host) {
    const section = document.querySelector<HTMLDetailsElement>('#song-kit-aliases')!;
    const rows = document.querySelector<HTMLElement>('#song-kit-rows')!;
    const review = document.querySelector<HTMLElement>('#song-kit-review')!;
    const status = document.querySelector<HTMLElement>('#song-kit-status')!;
    const add = document.querySelector<HTMLButtonElement>('#song-kit-add')!;
    const suggest = document.querySelector<HTMLButtonElement>('#song-kit-suggest')!;
    const save = document.querySelector<HTMLButtonElement>('#song-kit-save')!;
    const inspect = document.querySelector<HTMLButtonElement>('#song-kit-inspect-upgrade')!;
    const apply = document.querySelector<HTMLButtonElement>('#song-kit-apply-upgrade')!;
    const url = document.querySelector<HTMLInputElement>('#song-kit-url')!;
    const digest = document.querySelector<HTMLInputElement>('#song-kit-digest')!;
    const presetName = document.querySelector<HTMLInputElement>('#song-kit-next-preset')!;
    const upgrade = url.closest('details')!;
    const voicesSummary = document.createElement('p');
    voicesSummary.setAttribute('role', 'status');
    const unused = document.createElement('select');
    const unusedLabel = document.createElement('label');
    unusedLabel.append('Unmapped sample voices', unused);
    const addVoice = document.createElement('button');
    addVoice.type = 'button';
    addVoice.textContent = 'Add voice';
    const voiceTools = document.createElement('div');
    voiceTools.className = 'sound-actions';
    voiceTools.append(unusedLabel, addVoice);
    rows.before(voicesSummary, voiceTools);
    let selection: Selection | undefined;
    let generation = 0;
    let draft: Array<{ original?: string; name: HTMLInputElement; note: HTMLInputElement; voice?: string; pick: HTMLSelectElement }> = [];
    let voices: ReturnType<typeof kitVoices> = [];
    let applyUpgrade: (() => void) | undefined;

    function updateVoices() {
        const occupied = new Set(draft.map(row => row.voice ?? voices.find(voice => voice.note === midiPitch(row.note.value))?.id));
        const available = voices.filter(voice => !occupied.has(voice.id));
        const prior = unused.value;
        unused.replaceChildren(...available.map(voice => new Option((voice.label ?? voice.id) + ' · ' + kitPitch(voice.note), voice.id)));
        if (available.some(voice => voice.id === prior)) unused.value = prior;
        voiceTools.hidden = host.inlineMode() !== 'kit' || !available.length;
        for (const row of draft) {
            const existing = row.voice;
            row.pick.replaceChildren(new Option(existing && !voices.some(voice => voice.id === existing)
                ? 'Current voice ' + existing : 'Use a pitch', ''));
            for (const voice of voices) {
                row.pick.add(new Option((voice.label ?? voice.id) + ' · ' + kitPitch(voice.note) +
                    (occupied.has(voice.id) ? ' · mapped' : ' · unmapped'), voice.id));
            }
            row.pick.value = existing && voices.some(voice => voice.id === existing) ? existing : '';
            row.pick.parentElement!.hidden = !voices.length || host.inlineMode() !== 'kit';
        }
        voicesSummary.textContent = voices.length
            ? voices.filter(voice => occupied.has(voice.id)).length + ' mapped voices · ' +
                available.length + ' unmapped voices.'
            : '';
    }

    function addRow(alias: string, hit?: KitAlias, original?: string, focus = false) {
        const container = document.createElement('div');
        container.className = 'sound-actions';
        const name = document.createElement('input');
        const note = document.createElement('input');
        name.required = note.required = true;
        name.pattern = '[a-z][a-z0-9_]*';
        name.value = alias;
        note.value = hit?.note ?? '';
        note.readOnly = Boolean(hit?.voice_id);
        const nameLabel = document.createElement('label'), noteLabel = document.createElement('label');
        nameLabel.append('Hit alias', name);
        noteLabel.append('Pitch', note);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = 'Remove alias';
        remove.setAttribute('aria-label', 'Remove alias ' + (alias || 'row'));
        const pick = document.createElement('select');
        const voiceLabel = document.createElement('label');
        voiceLabel.append('Sample voice', pick);
        const row = { original, name, note, voice: hit?.voice_id, pick };
        pick.onchange = () => {
            const voice = voices.find(item => item.id === pick.value);
            row.voice = voice?.id;
            note.readOnly = Boolean(voice);
            if (voice) note.value = kitPitch(voice.note);
            updateVoices();
        };
        note.onchange = updateVoices;
        remove.onclick = () => {
            draft = draft.filter(item => item !== row);
            container.remove();
            updateVoices();
            add.focus();
        };
        container.append(nameLabel, voiceLabel, noteLabel);
        if (hit?.voice_id && host.inlineMode() !== 'kit') container.append('Voice ' + hit.voice_id);
        container.append(remove);
        rows.append(container);
        draft.push(row);
        updateVoices();
        if (focus) name.focus();
    }

    addVoice.onclick = () => {
        const voice = voices.find(item => item.id === unused.value);
        if (!voice) return;
        const base = voice.alias ?? '';
        const alias = draft.some(row => row.name.value === base) ? '' : base;
        addRow(alias, { voice_id: voice.id, note: kitPitch(voice.note), midi: voice.note }, undefined, true);
    };

    function invalidateReview() {
        generation++;
        review.replaceChildren();
        applyUpgrade = undefined;
        apply.hidden = true;
    }

    function refresh() {
        const current = host.current();
        const name = current?.binding?.name;
        const preset = current?.binding?.preset;
        const mapping = current?.binding ? current.source.kitAliases(current.binding) : {};
        const mode = host.inlineMode();
        section.hidden = mode === 'oscillator' || !name || (!preset && !Object.keys(mapping).length && mode !== 'kit');
        save.hidden = upgrade.hidden = mode === 'kit';
        if (mode === 'kit') section.open = true;
        if (selection?.source === current?.source && selection?.binding?.name === name) return;
        selection = current;
        invalidateReview();
        rows.replaceChildren();
        draft = [];
        voices = [];
        updateVoices();
        status.textContent = '';
        if (!current?.binding || !name) return;
        for (const [alias, hit] of Object.entries(mapping)) addRow(alias, hit, alias);
        suggest.disabled = !preset;
        presetName.value = preset?.slice(preset.indexOf('/') + 1) ?? '';
        inspect.disabled = !preset || !host.canUpgrade();
        if (preset && inspect.disabled) status.textContent = 'Kit upgrades are available when editing the song source outside an archive.';
        if (mode === 'kit' && preset) {
            const request = generation;
            status.textContent = 'Loading kit voices…';
            void host.describePreset(preset, current.libraries).then(descriptor => {
                if (generation !== request) return;
                voices = kitVoices(descriptor);
                updateVoices();
                status.textContent = voices.length ? '' : 'This kit has no named voices. Enter a pitch for each alias.';
            }).catch(error => { if (generation === request) status.textContent = String(error); });
        }
    }

    function draftEdits(): Edit[] {
        const context = host.current();
        const data = aliases();
        if (!context?.binding || !data) throw Error('Review the kit aliases before applying.');
        return context.source.changeKitAliases(context.binding, data.mappings, data.rename);
    }

    function aliases() {
        const mappings: Record<string, KitAlias> = Object.create(null);
        const rename = new Map<string, string>();
        for (const row of draft) {
            if (!row.name.reportValidity() || !row.note.reportValidity()) return;
            const alias = row.name.value.trim();
            const midi = midiPitch(row.note.value.trim());
            if (!Number.isInteger(midi) || midi < 0 || midi > 127 || Object.hasOwn(mappings, alias)) {
                status.textContent = 'Each alias needs a unique name and a pitch from C-1 through G9.';
                return;
            }
            mappings[alias] = { note: kitPitch(midi), midi, voice_id: row.voice };
            if (row.original && row.original !== alias) rename.set(row.original, alias);
        }
        return { mappings, rename };
    }

    add.onclick = () => addRow('', undefined, undefined, true);
    save.onclick = () => {
        const context = host.current();
        const data = aliases();
        if (!context?.binding || !data) return;
        try {
            if (host.apply(context.source.changeKitAliases(context.binding, data.mappings, data.rename), 'Kit aliases updated.')) {
                status.textContent = 'Kit aliases saved.';
                save.focus();
            } else status.textContent = 'Check the editor status. The alias map was not changed.';
        } catch (error) { status.textContent = String(error); }
    };

    suggest.onclick = async () => {
        const request = ++generation;
        const context = host.current();
        if (!context?.binding?.preset) return;
        status.textContent = 'Reading kit voices…';
        try {
            const preset = await host.describePreset(context.binding.preset, context.libraries);
            if (generation !== request) return;
            const suggested = Object.entries(suggestKitAliases(preset));
            const occupied = new Set(draft.map(row => row.name.value));
            const usedVoices = new Set(draft.flatMap(row => row.voice ? [row.voice] : []));
            for (const [name, hit] of suggested) {
                if (usedVoices.has(hit.voice_id!)) continue;
                let alias = name;
                for (let suffix = 2; occupied.has(alias); suffix++) alias = name + '_' + suffix;
                addRow(alias, hit);
                occupied.add(alias);
            }
            status.textContent = suggested.length ? 'Review the suggested names, then save aliases.' : 'This kit has no published voice names. Add a pitch mapping.';
        } catch (error) { if (generation === request) status.textContent = String(error); }
    };

    for (const field of [url, digest, presetName]) field.oninput = invalidateReview;
    inspect.onclick = async () => {
        invalidateReview();
        const request = generation;
        const context = host.current();
        if (!context?.binding?.preset || !host.canUpgrade()) return;
        if (![url, digest, presetName].every(field => field.reportValidity())) return;
        let index: URL;
        try {
            index = new URL(url.value);
            if (index.protocol !== 'https:' || index.username || index.password) throw new Error();
        } catch {
            status.textContent = 'Enter an HTTPS index URL.';
            return;
        }
        const existing = new Set(context.libraries?.map(library => library.alias));
        const base = context.binding.name + '_kit';
        let alias = base;
        for (let suffix = 2; existing.has(alias); suffix++) alias = base + '_' + suffix;
        const library = { alias, index: index.href, sha256: digest.value.toLowerCase() };
        const name = presetName.value.trim();
        if (!name) return;
        status.textContent = 'Comparing kit versions…';
        try {
            const [current, next] = await Promise.all([
                host.describePreset(context.binding.preset, context.libraries),
                host.describePreset(library.alias + '/' + name, [library], true),
            ]);
            if (request !== generation) return;
            const voices = kitVoices(next);
            const changes = previewKitUpgrade(current, next, context.source.kitAliases(context.binding));
            if (!changes.length || !voices.length) throw Error('The upgrade needs existing aliases and a kit with voice IDs.');
            const choices = changes.map(change => {
                const select = document.createElement('select');
                select.required = true;
                select.add(new Option('Choose a replacement voice', ''));
                for (const voice of voices) select.add(new Option((voice.label ?? voice.id) + ' · ' + kitPitch(voice.note), voice.id));
                select.value = change.replacement?.id ?? '';
                const description = change.changedSample ? ' · sample changes' : '';
                const label = document.createElement('label');
                label.append(change.alias + ' · ' + change.old.note + description, select);
                review.append(label);
                return { alias: change.alias, select };
            });
            apply.hidden = false;
            status.textContent = 'Review the resulting keys and samples before applying.';
            applyUpgrade = () => {
                if (host.current()?.source !== context.source || !choices.every(choice => choice.select.reportValidity())) return;
                const updated = Object.fromEntries(choices.map(({alias, select}) => {
                    const voice = voices.find(voice => voice.id === select.value)!;
                    return [alias, { note: kitPitch(voice.note), midi: voice.note, voice_id: voice.id }];
                }));
                if (host.apply(context.source.upgradeKit(context.binding!, library, name, updated), 'Kit version and aliases updated.')) {
                    status.textContent = 'Kit update applied.';
                    inspect.focus();
                } else status.textContent = 'Check the editor status. The kit was not changed.';
            };
        } catch (error) { if (generation === request) status.textContent = String(error); }
    };
    apply.onclick = () => {
        try { applyUpgrade?.(); } catch (error) { status.textContent = String(error); }
    };

    return { refresh, draftEdits };
}
