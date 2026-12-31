import { analyzeEmbeddedSample, autoAnalyzeNewSamples } from './note-detection';
import type { OpenSongArchive, PhraseSettings, SampleLibrary } from 'songwalker-js';
import { addSampleInstrument, appendKitSample, changeSampleMappings, findKit, importSample, mappingError, noteName,
    projectInstruments, projectSample, phraseSettings, sampleZones, type ImportedSample, type SampleArchiveChange, type SampleMapping } from './archive-samples';
import { mountSampleMappingForm } from './sample-mapping-form';
import type { PianoZone } from './piano-dock';

type Context = { source: string; archive?: OpenSongArchive; libraries: SampleLibrary[]; references: string[]; instrument?: string; assignedTrack: boolean };
type Hooks = {
    current: () => Context;
    publish: (change: SampleArchiveChange) => void;
    editPhrase: (trigger: HTMLButtonElement, context: Context, reference: string, settings: PhraseSettings) => void;
    preview: (reference: string, mapping?: SampleMapping) => Promise<string | undefined>;
    previewDraft: (change: SampleArchiveChange, mapping: SampleMapping, signal: AbortSignal) => Promise<string | undefined>;
    stopPreview: () => void;
    assign: (reference: string) => void;
    copyLinked: (context: Context, reference: string) => Promise<SampleArchiveChange>;
    rekeyAliases: (reference: string, moves: ReadonlyMap<number, number>) => string;
    audioContext: () => AudioContext;
    showSamples: () => void;
    keyboardChanged: () => void;
    instrumentDropTarget?: HTMLElement;
};

type Draft = { context: Context; index: number; mappings: SampleMapping[]; title: string } & (
    { kind: 'new'; sample: ImportedSample } | { kind: 'append'; sample: ImportedSample } |
    { kind: 'edit'; reference: string; zones: ReturnType<typeof sampleZones> }
);

const dragType = 'application/x-songwalker-sample';

export function mountArchiveSampleControls(root: HTMLElement, hooks: Hooks) {
    const el = <T extends HTMLElement>(name: string) => root.querySelector<T>('#song-sample-' + name)!;
    const btn = (name: string) => el<HTMLButtonElement>(name);
    const picker = el<HTMLInputElement>('file');
    const kitPicker = el<HTMLInputElement>('kit-file');
    const drop = el('drop');
    const output = el('status');
    const list = el<HTMLSelectElement>('instruments');
    const preview = btn('preview');
    const assign = btn('assign');
    const append = btn('append');
    const edit = btn('edit');
    const copy = btn('copy');
    const staged = el('staged');
    const confirm = btn('confirm');
    const cancel = btn('cancel');
    const chooseKit = btn('kit-import');
    const handle = btn('drag');
    const importButton = btn('import');
    const message = el('mapping');
    const error = el('error');
    const previewDraft = btn('draft-preview');
    const stop = btn('stop-preview');
    const zones = el<HTMLSelectElement>('zones');
    const zoneField = el('zone-field');
    let pending: Draft | undefined;
    let working = false;
    let pendingPreview: AbortController | undefined;
    let previous: Context | undefined;
    let selectedReference = '';
    let samplerInputs = '';
    let canCopy = false;
    let kit: ReturnType<typeof findKit>;
    let keyboardSampler: { archive?: OpenSongArchive; reference: string; zones: ReturnType<typeof sampleZones> } | undefined;

    const form = mountSampleMappingForm(staged, mapping => {
        if (!pending) return;
        pending.mappings[pending.index] = mapping;
        updateDraft();
    });

    function validation(draft: Draft) {
        const existing = draft.kind === 'append'
            ? sampleZones(draft.context.archive, draft.context.libraries, draft.context.instrument).map(zone => zone.mapping)
            : [];
        return mappingError([...existing, ...draft.mappings],
            draft.kind === 'edit' ? draft.zones.map(zone => zone.velocity) : undefined);
    }
    function updateDraft() {
        const conflict = pending ? validation(pending) : '';
        error.textContent = conflict;
        confirm.disabled = previewDraft.disabled = working || !pending || Boolean(conflict);
        if (pending?.kind === 'append') {
            const {low} = pending.mappings[0];
            message.textContent = `Add ${pending.sample.label} to ${kit?.preset.name ?? 'sampler'} at ${noteName(low)} (MIDI ${low})`;
        }
        hooks.keyboardChanged();
    }

    function state() {
        const context = hooks.current();
        const signature = JSON.stringify([context.libraries.map(entry => entry.sha256), context.references]);
        if (!previous || previous.archive !== context.archive || previous.instrument !== context.instrument || signature !== samplerInputs) {
            samplerInputs = signature;
            list.replaceChildren(new Option('Choose a sample instrument', ''));
            const items = new Map(projectInstruments(context.archive, context.libraries)
                .map(item => [item.reference, item.name]));
            const referenced = new Set([context.instrument, ...context.references]);
            for (const reference of referenced) {
                if (reference && !items.has(reference) && sampleZones(context.archive, context.libraries, reference).length) {
                    items.set(reference, reference);
                }
            }
            for (const [reference, name] of items) list.add(new Option(name, reference));
            list.value = items.has(selectedReference) ? selectedReference : '';
            kit = findKit(context.archive, context.libraries, context.instrument);
            canCopy = Boolean(context.instrument && !items.has(context.instrument));
        }
        if (pending && !working && !current(pending.context, pending.kind === 'append')) {
            clearPending();
            output.textContent = 'The song or sampler changed. Open the sample again.';
        }
        previous = context;
        const busy = working || Boolean(pending);
        preview.disabled = busy || !list.value;
        edit.disabled = busy || !list.value;
        const phrase = phraseSettings(context.archive, context.libraries, list.value);
        edit.textContent = phrase ? 'Edit Phrase settings' : 'Edit sample mapping';
        copy.hidden = !canCopy;
        copy.disabled = busy;
        assign.disabled = busy || !list.value || !context.assignedTrack;
        handle.disabled = append.disabled = busy || !list.value.startsWith('ProjectSamples/');
        chooseKit.disabled = importButton.disabled = list.disabled = busy;
        drop.hidden = !kit;
        zones.disabled = working;
        cancel.disabled = working;
        updateDraft();
    }

    function current(context: Context, requireTarget = false) {
        const now = hooks.current();
        return now.source === context.source && now.archive === context.archive &&
            (!requireTarget || now.instrument === context.instrument);
    }

    function cancelPreview() {
        pendingPreview?.abort();
        hooks.stopPreview();
    }

    function clearPending() {
        pending = undefined;
        form.reset();
        cancelPreview();
        staged.hidden = true;
    }

    async function run(action: () => Promise<void>) {
        if (working) return;
        working = true;
        state();
        try { await action(); }
        catch (error) { output.textContent = error instanceof Error ? error.message : String(error); }
        finally { working = false; state(); }
    }

    function displayZone(draft: Draft) {
        const zone = draft.kind === 'edit' ? draft.zones[draft.index] : undefined;
        form.show(draft.mappings[draft.index], async () => {
            const bytes = draft.kind === 'edit' ? draft.zones[draft.index].sample().bytes : draft.sample.bytes;
            return hooks.audioContext().decodeAudioData(bytes.slice().buffer);
        }, { oneKey: draft.kind === 'append' || zone?.oneKey, prefill: draft.kind === 'new' });
    }

    function show(draft: Draft) {
        pending = draft;
        hooks.showSamples();
        staged.hidden = false;
        message.textContent = draft.title;
        zoneField.hidden = draft.kind !== 'edit';
        if (draft.kind === 'edit') {
            zones.replaceChildren(...draft.zones.map((zone, index) => new Option(zone.label, String(index))));
        }
        displayZone(draft);
        updateDraft();
        message.tabIndex = -1;
        message.focus();
    }

    function stage(context: Context, sample: ImportedSample, intoKit = false) {
        if (!current(context, intoKit)) throw Error('The song or target sampler changed. Choose the sample again.');
        const target = intoKit && findKit(context.archive, context.libraries, context.instrument);
        if (intoKit && !target) throw Error('Choose a sampler with an available note.');
        show({
            kind: intoKit ? 'append' : 'new', context, sample, index: 0,
            mappings: target ? [{low:target.note, high:target.note, root:target.note, cents:0, fixedPitch:true }]
                : [{low:0, high:127, root:60, cents:0, fixedPitch:false }],
            title: 'Map ' + sample.label,
        });
    }

    async function build(draft: Draft, mappingOnly = false) {
        const { context, mappings } = draft;
        if (!current(context, draft.kind === 'append')) throw Error('The song changed. Open the sample again.');
        const analysis = draft.kind !== 'edit' && autoAnalyzeNewSamples()
            ? await analyzeEmbeddedSample(draft.sample.bytes) : undefined;
        if (!current(context, draft.kind === 'append')) throw Error('The song changed during analysis.');
        if (draft.kind === 'new') return addSampleInstrument(context.source, context.archive, context.libraries,
            draft.sample, mappings[0], undefined, analysis?.analysis, analysis?.frames);
        if (!context.archive) throw Error('The archive is no longer open.');
        if (draft.kind === 'append') {
            const target = findKit(context.archive, context.libraries, context.instrument);
            if (!target) throw Error('Choose a sampler with an available note.');
            return appendKitSample(context.source, context.archive, target, draft.sample, mappings[0], analysis);
        }
        const moves = new Map<number, number>();
        draft.zones.forEach((zone, i) => {
            if (zone.mapping.low === zone.mapping.high && zone.mapping.low !== mappings[i].low) {
                moves.set(zone.mapping.low, mappings[i].low);
            }
        });
        const source = mappingOnly || !moves.size ? context.source : hooks.rekeyAliases(draft.reference, moves);
        return changeSampleMappings(source, context.archive, context.libraries, draft.reference, mappings);
    }

    importButton.onclick = () => picker.click();
    chooseKit.onclick = () => kitPicker.click();
    for (const fileInput of [picker, kitPicker]) {
        fileInput.onchange = () => {
            const file = fileInput.files?.[0];
            fileInput.value = '';
            const context = hooks.current();
            if (file) void run(async () => stage(context, await importSample(file, hooks.audioContext()), fileInput === kitPicker));
        };
    }
    list.onchange = () => { selectedReference = list.value; state(); };
    copy.onclick = () => {
        const context = hooks.current();
        const reference = context.instrument;
        if (!reference) return;
        void run(async () => {
            const candidate = await hooks.copyLinked(context, reference);
            if (!current(context, true)) throw Error('The song or target sampler changed. Choose the sampler again.');
            hooks.publish(candidate);
            selectedReference = candidate.reference;
            previous = undefined;
            output.textContent = 'Copied the sampler into the song. Select Edit sample mapping to tune it or assign it to your track.';
        }).then(() => { if (list.value) list.focus(); });
    };
    edit.onclick = () => {
        const context = hooks.current();
        const phrase = phraseSettings(context.archive, context.libraries, list.value);
        if (phrase) { hooks.editPhrase(edit, context, list.value, phrase); return; }
        const sampleList = sampleZones(context.archive, context.libraries, list.value);
        if (sampleList.length) show({ kind:'edit', title:'Edit ' + list.selectedOptions[0].text, context,
            index:0, reference:list.value, zones:sampleList, mappings:sampleList.map(zone => zone.mapping) });
        state();
    };
    zones.onchange = () => {
        if (!pending || pending.kind !== 'edit') return;
        pending.index = Number(zones.value);
        displayZone(pending);
        updateDraft();
    };
    preview.onclick = () => {
        const current = hooks.current();
        const mapping = sampleZones(current.archive, current.libraries, list.value)[0]?.mapping;
        void run(async () => {
            const status = await hooks.preview(list.value, mapping);
            if (status) output.textContent = status;
        });
    };
    assign.onclick = () => {
        hooks.assign(list.value);
        output.textContent = 'Assigned the sample instrument to the selected track.';
    };
    append.onclick = () => {
        const context = hooks.current();
        if (context.archive) void run(async () => stage(context, projectSample(context.archive!, context.libraries, list.value), true));
    };
    function dragOver(event: DragEvent) {
        if (event.dataTransfer?.types.some(type => type === 'Files' || type === dragType)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = kit && !working && !pending ? 'copy' : 'none';
        }
    }
    function acceptDrop(event: DragEvent) {
        if (!event.dataTransfer?.types.some(type => type === 'Files' || type === dragType)) return;
        event.preventDefault();
        if (!kit || working || pending) {
            output.textContent = 'Choose a sampler with an available note before dropping a sample.';
            return;
        }
        const context = hooks.current();
        const file = event.dataTransfer.files[0];
        const reference = event.dataTransfer.getData(dragType);
        if (file) void run(async () => stage(context, await importSample(file, hooks.audioContext()), true));
        else if (context.archive && reference) void run(async () =>
            stage(context, projectSample(context.archive!, context.libraries, reference), true));
    }
    const dropTargets = hooks.instrumentDropTarget ? [drop, hooks.instrumentDropTarget] : [drop];
    for (const target of dropTargets) {
        target.addEventListener('dragover', dragOver);
        target.addEventListener('drop', acceptDrop);
    }
    handle.ondragstart = event => {
        if (!list.value || !event.dataTransfer) { event.preventDefault(); return; }
        event.dataTransfer.setData(dragType, list.value);
        event.dataTransfer.effectAllowed = 'copy';
    };
    handle.onclick = () => append.click();
    function returnFocus(draft: Draft) {
        (draft.kind === 'append' && !chooseKit.disabled ? chooseKit : draft.kind === 'edit' && !edit.disabled ? edit : list).focus();
    }
    cancel.onclick = () => {
        const draft = pending;
        if (!draft) return;
        clearPending();
        state();
        output.textContent = 'Sample change canceled.';
        returnFocus(draft);
    };
    confirm.onclick = () => {
        const draft = pending;
        if (!draft || validation(draft)) return;
        void run(async () => {
            const candidate = await build(draft);
            if (!current(draft.context, draft.kind === 'append')) throw Error('The song changed. Open the sample again.');
            hooks.publish(candidate);
            selectedReference = draft.kind === 'append' ? selectedReference : candidate.reference;
            clearPending();
            previous = undefined;
            output.textContent = draft.kind === 'edit' ? 'Sample mapping updated.' : draft.kind === 'new'
                ? `Created ${draft.sample.label} as a sample instrument.` : `Added ${draft.sample.label} at ${noteName(draft.mappings[0].low)}.`;
        }).then(() => { if (staged.hidden) returnFocus(draft); });
    };
    previewDraft.onclick = () => {
        const draft = pending;
        if (!draft || validation(draft)) return;
        cancelPreview();
        const request = new AbortController();
        pendingPreview = request;
        void run(async () => {
            const candidate = await build(draft, true);
            if (!request.signal.aborted && current(draft.context, draft.kind === 'append')) {
                const status = await hooks.previewDraft(candidate, draft.mappings[draft.index], request.signal);
                if (!request.signal.aborted && status) output.textContent = status;
            }
        });
    };
    stop.onclick = cancelPreview;

    return {
        piano() {
            const draft = pending;
            const reference = draft?.kind === 'edit' ? draft.reference
                : draft?.kind === 'append' ? draft.context.instrument : list.value;
            const name = draft && draft.kind !== 'edit' ? draft.title : list.selectedOptions[0]?.text;
            if (draft) {
                const pianoZones: PianoZone[] = draft.mappings.map((mapping, index) => {
                    const zone = draft.kind === 'edit' ? draft.zones[index] : undefined;
                    return { ...mapping, label: zone?.label ?? (draft.kind === 'edit' ? name : draft.sample.label) ?? 'Sample',
                        velocity: zone?.velocity, oneKey: zone?.oneKey ?? draft.kind === 'append' };
                });
                if (draft.kind === 'append') {
                    pianoZones.push(...sampleZones(draft.context.archive, draft.context.libraries, reference)
                        .map(zone => ({ ...zone.mapping, label: zone.label, velocity: zone.velocity, locked: true })));
                }
                const conflict = validation(draft);
                return { reference, name, zones: pianoZones, selected: draft.index, move: !working,
                    conflict, draft: () => build(draft, true) };
            }
            if (!reference || !previous) return;
            if (keyboardSampler?.reference !== reference || keyboardSampler.archive !== previous.archive) {
                keyboardSampler = { reference, archive: previous.archive, zones: sampleZones(previous.archive, previous.libraries, reference) };
            }
            return { reference, name, zones: keyboardSampler.zones.map(zone =>
                ({ ...zone.mapping, label: zone.label, velocity: zone.velocity })), edit: !edit.disabled };
        },
        pianoEdit() { if (!edit.disabled) edit.click(); },
        pianoRange(index: number, low: number, high: number) {
            if (!pending || working || !pending.mappings[index]) return;
            const mapping = pending.mappings[index];
            if (!Number.isInteger(mapping.low) || !Number.isInteger(mapping.high) || mapping.low > mapping.high) return;
            if (pending.index !== index) {
                if (pending.kind !== 'edit') return;
                pending.index = index;
                zones.value = String(index);
                displayZone(pending);
            }
            form.setRange(low, high);
        },
        selectInstrument(reference: string) {
            state();
            if (![...list.options].some(option => option.value === reference)) return false;
            selectedReference = reference;
            list.value = reference;
            state();
            return true;
        },
        refresh: state,
        reset() { clearPending(); selectedReference = ''; previous = undefined; state(); },
        destroy() {
            clearPending();
            form.destroy();
            for (const target of dropTargets) {
                target.removeEventListener('dragover', dragOver);
                target.removeEventListener('drop', acceptDrop);
            }
            for (const button of root.querySelectorAll('button')) button.onclick = null;
            picker.onchange = kitPicker.onchange = list.onchange = zones.onchange = null;
            handle.ondragstart = null;
        },
    };
}
