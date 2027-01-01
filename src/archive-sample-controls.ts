import { analyzeEmbeddedSample, autoAnalyzeNewSamples, phraseFields } from './note-detection';
import type { OpenSongArchive, PhraseSettings, SampleLibrary } from 'songwalker-js';
import { addSampleInstrument, appendKitSample, changeSampleZones, findKit, importSample, isEditableSampler, mappingError, noteName,
    projectInstruments, projectSample, phraseSettings, sampleZones, unusedProjectRecordings, type ImportedSample, type SampleArchiveChange, type SampleMapping, type SampleZoneEdit } from './archive-samples';
import { mountSampleMappingForm } from './sample-mapping-form';
import type { PianoZone } from './piano-dock';
import { availableSampleRange, mountSampleKeyMap } from './sample-key-map';
import { readWorkspacePreference, saveWorkspacePreference } from './workspace-tabs';

type Context = { source: string; archive?: OpenSongArchive; libraries: SampleLibrary[]; references: string[]; instrument?: string; assignedTrack: boolean };
type Hooks = {
    current: () => Context;
    publish: (change: SampleArchiveChange) => void;
    preview: (reference: string, mapping?: SampleMapping) => Promise<string | undefined>;
    previewDraft: (change: SampleArchiveChange, mapping: SampleMapping, signal: AbortSignal) => Promise<string | undefined>;
    stopPreview: () => void;
    assign: (reference: string) => void;
    copyLinked: (context: Context, reference: string) => Promise<SampleArchiveChange>;
    rekeyAliases: (reference: string, moves: ReadonlyMap<number, number>) => string;
    audioContext: () => AudioContext;
    showSamples: () => void;
    showRack: () => void;
    restoreEntry: (workspace: string, trigger: HTMLElement) => void;
    keyboardChanged: () => void;
    instrumentDropTarget?: HTMLElement;
};

type OriginalZone = ReturnType<typeof sampleZones>[number];
type ZoneDraft = Omit<SampleZoneEdit, 'mapping'> & {
    zone?: OriginalZone;
    sample?: ImportedSample;
    label: string;
};
type Draft = { context: Context; index: number; mappings: SampleMapping[]; title: string } & (
    { kind: 'new'; sample: ImportedSample } | { kind: 'append'; sample: ImportedSample } |
    { kind: 'edit'; reference: string; zones: ZoneDraft[]; removedEmbeddedZone?: boolean; phrase?: PhraseSettings }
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
    const cleanup = el('cleanup');
    const cleanupSetting = document.querySelector<HTMLInputElement>('#song-remove-unused-recordings')!;
    cleanupSetting.checked = readWorkspacePreference('sampler-remove-unused') === 'on';
    cleanupSetting.onchange = () => {
        saveWorkspacePreference('sampler-remove-unused', cleanupSetting.checked ? 'on' : 'off');
        refreshCleanup();
    };
    const chooseKit = btn('kit-import');
    const handle = btn('drag');
    const importButton = btn('import');
    const message = el('mapping');
    const error = el('error');
    const previewDraft = btn('draft-preview');
    const stop = btn('stop-preview');
    const zones = el<HTMLSelectElement>('zones');
    const zoneField = el('zone-field');
    const mapPicker = el<HTMLInputElement>('map-file');
    const replacePicker = el<HTMLInputElement>('replace-file');
    const keyInput = el<HTMLInputElement>('map-key');
    const mappingForm = root.querySelector<HTMLElement>('.sample-mapping-form')!;
    const draftBody = root.querySelector<HTMLElement>('.sampler-draft-body')!;
    const replaceAll = el<HTMLDetailsElement>('replace-all');
    const advanced = el<HTMLDetailsElement>('advanced');
    const number = (name: string) => el<HTMLInputElement>(name);
    const velocityLow = number('velocity-low');
    const velocityHigh = number('velocity-high');
    const loop = number('loop');
    const loopStart = number('loop-start');
    const loopEnd = number('loop-end');
    let originalAudio: AudioBufferSourceNode | undefined;
    let replaceEverywhere = false;
    let entry: { trigger: HTMLElement; workspace: string } | undefined;
    let showingSamples = false;
    let mapSignature = '';
    let draftRevision = 0;
    const keyMap = mountSampleKeyMap(el('keymap'), {
        select(index) {
            if (!pending && !edit.disabled) edit.click();
            selectZone(index, true);
        },
        range(index, low, high) { setRange(index, low, high); },
        target(note) {
            keyInput.value = String(note);
            keyInput.oninput?.(new Event('input'));
        },
        accepts(event) { return !working && (pending === undefined || pending.kind === 'edit') && hasDrop(event); },
        drop(event, note) {
            const files = Array.from(event.dataTransfer?.files ?? []);
            const reference = event.dataTransfer?.getData(dragType);
            const context = hooks.current();
            if (files.length) void run(() => mapFiles(files, note, context));
            else if (reference && context.archive) void run(async () =>
                mapSamples([projectSample(context.archive!, context.libraries, reference)], note, context));
        },
    });
    keyInput.oninput = () => {
        const key = keyInput.valueAsNumber;
        el('map-note').textContent = keyInput.validity.valid && Number.isInteger(key) ? noteName(key) : '';
        keyMap.target(key);
    };
    let pending: Draft | undefined;
    let working = false;
    let pendingPreview: AbortController | undefined;
    let previous: Context | undefined;
    let selectedReference = '';
    let linkedReference: string | undefined;
    let samplerInputs = '';
    let canCopy = false;
    let kit: ReturnType<typeof findKit>;
    let keyboardSampler: { archive?: OpenSongArchive; reference: string; zones: ReturnType<typeof sampleZones> } | undefined;

    const form = mountSampleMappingForm(staged, mapping => {
        if (!pending) return;
        pending.mappings[pending.index] = mapping;
        draftRevision++;
        updateDraft();
    });

    function validation(draft: Draft) {
        const existing = draft.kind === 'append'
            ? sampleZones(draft.context.archive, draft.context.libraries, draft.context.instrument).map(zone => zone.mapping)
            : [];
        const invalidMapping = mappingError([...existing, ...draft.mappings],
            draft.kind === 'edit' ? draft.zones.map(zone => zone.velocity) : undefined);
        if (invalidMapping) return invalidMapping;
        if (draft.kind === 'edit') {
            if (draft.zones.some((zone, i) => zone.zone?.oneKey && draft.mappings[i].low !== draft.mappings[i].high)) {
                return 'Assign one note to each named drum hit.';
            }
            if (draft.zones.some(zone => zone.editLoop && zone.loop &&
                (!Number.isInteger(zone.loop.start) || !Number.isInteger(zone.loop.end) || zone.loop.start < 0 ||
                    zone.loop.end <= zone.loop.start || zone.sample && zone.loop.end > (zone.sample.bytes.length - 44) / 2))) {
                return 'Choose a valid loop start and end inside the recording.';
            }
            if (draft.phrase && !Array.from(el('phrase-host').querySelectorAll<HTMLInputElement>('input')).every(input => input.validity.valid)) {
                return 'Check the highlighted Phrase settings.';
            }
        }
        return '';
    }
    function updateDraft() {
        const conflict = pending ? validation(pending) : '';
        error.textContent = conflict;
        confirm.disabled = working || !pending || Boolean(conflict);
        previewDraft.disabled = confirm.disabled || !pending?.mappings.length;
        if (pending?.kind === 'append') {
            const {low} = pending.mappings[0];
            message.textContent = `Add ${pending.sample.label} to ${kit?.preset.name ?? 'sampler'} at ${noteName(low)} (MIDI ${low})`;
        }
        const view = pianoData();
        const signature = JSON.stringify([view?.zones, view?.selected, view?.move]);
        if (mapSignature !== signature) {
            mapSignature = signature;
            keyMap.update(view?.zones ?? [], view?.selected ?? -1, Boolean(view?.move), true);
        }
        const draft = pending;
        const row = draft?.kind === 'edit' ? draft.zones[draft.index] : undefined;
        const matches = draft?.kind === 'edit' ? matchingZones(draft) : [];
        draftBody.hidden = !draft?.mappings.length;
        btn('fill').disabled = !view?.move || !availableSampleRange(view.zones, view.selected ?? -1);
        btn('replace').hidden = !row;
        btn('remove').hidden = !row || Boolean(draft?.kind === 'edit' && draft.phrase);
        btn('remove').disabled = Boolean(row?.zone?.oneKey);
        btn('remove').title = row?.zone?.oneKey ? 'Remove the named hit from the kit before removing its zone.' : '';
        btn('replace').disabled = btn('original').disabled = working;
        replaceAll.hidden = matches.length < 2 || Boolean(draft?.kind === 'edit' && draft.phrase);
        if (!replaceAll.hidden) {
            el('replace-summary').textContent = 'Affected zones: ' + matches.map(zone => zone.label).join(', ') + '.';
        }
        hooks.keyboardChanged();
    }

    function refreshCleanup() {
        const draft = pending;
        cleanup.hidden = !cleanupSetting.checked || draft?.kind !== 'edit' || !draft.removedEmbeddedZone;
        if (cleanup.hidden || draft?.kind !== 'edit' || !draft.context.archive) {
            cleanup.textContent = '';
            return;
        }
        const { archive, libraries, source } = draft.context;
        const unused = unusedProjectRecordings(source, archive, libraries, draft.reference, draft.zones);
        cleanup.textContent = unused.length
            ? 'Apply will also remove unused recordings for the removed zones at ' +
                unused.flatMap(recording => recording.notes).join(', ') + '.'
            : 'The archive will keep the recordings from the removed zones.';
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
                if (reference && !items.has(reference) && isEditableSampler(context.archive, context.libraries, reference)) {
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
        copy.hidden = !canCopy && !linkedReference;
        btn('map-add').disabled = working || (pending !== undefined && pending.kind !== 'edit') || Boolean(pending?.kind === 'edit' && pending.phrase);
        el('phrase').hidden = !phrase || pending?.kind !== 'edit';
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
        originalAudio?.stop();
        originalAudio = undefined;
        hooks.stopPreview();
    }

    function clearPending() {
        pending = undefined;
        form.reset();
        cancelPreview();
        staged.hidden = true;
        refreshCleanup();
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
        const row = draft.kind === 'edit' ? draft.zones[draft.index] : undefined;
        const mapping = draft.mappings[draft.index];
        mappingForm.hidden = !mapping;
        if (!mapping) { form.reset(); return; }
        form.show(mapping, async () => hooks.audioContext().decodeAudioData(sampleFor(draft).bytes.slice().buffer), {
            oneKey: draft.kind === 'append' || row?.zone?.oneKey,
            prefill: draft.kind === 'new' || Boolean(row && row.original === undefined),
        });
        advanced.hidden = !row || Boolean(draft.kind === 'edit' && draft.phrase);
        velocityLow.value = String(row?.velocity?.low ?? 0);
        velocityHigh.value = String(row?.velocity?.high ?? 127);
        loop.checked = Boolean(row?.loop);
        loopStart.value = String(row?.loop?.start ?? 0);
        loopEnd.value = String(row?.loop?.end ?? 1);
        loopStart.disabled = loopEnd.disabled = !loop.checked;
    }

    function sampleFor(draft: Draft) {
        if (draft.kind !== 'edit') return draft.sample;
        const row = draft.zones[draft.index];
        const sample = row?.sample ?? row?.zone?.sample();
        if (!sample) throw Error('The recording is unavailable.');
        return sample;
    }

    function renderPhrase(draft: Draft) {
        const target = el('phrase-host');
        target.replaceChildren();
        if (draft.kind !== 'edit' || !draft.phrase) return;
        const config = draft.phrase;
        const grid = document.createElement('div');
        grid.className = 'sample-mapping-fields';
        const add = (label: string, key: keyof PhraseSettings, input: HTMLInputElement | HTMLSelectElement) => {
            const wrap = document.createElement('label');
            wrap.append(label, input);
            grid.append(wrap);
            if (input instanceof HTMLInputElement) {
                input.required = input.type !== 'checkbox';
                if (input.type === 'checkbox') input.checked = config[key] === true;
                else input.value = String(config[key] ?? input.value);
            } else input.value = String(config[key] ?? '');
            input.oninput = () => {
                if (input.validity.valid) {
                    const next = input instanceof HTMLSelectElement ? input.value || undefined
                        : input.type === 'checkbox' ? input.checked : input.valueAsNumber;
                    Object.assign(config, { [key]: next });
                    draftRevision++;
                }
                updateDraft();
            };
        };
        for (const field of phraseFields) {
            const input = document.createElement('input');
            input.type = typeof field.value === 'boolean' ? 'checkbox' : 'number';
            if ('min' in field) {
                input.min = String(field.min);
                input.max = String(field.max);
                input.step = String(field.step);
            }
            input.value = String(field.value);
            add(field.label, field.key, input);
        }
        const tuning = document.createElement('select');
        for (const [value, label] of [['', 'Use preset default'], ['off', 'Off'], ['halfStep', 'Semitones'], ['quarterStep', 'Quarter tones']]) {
            tuning.add(new Option(label, value));
        }
        add('Pitch correction', 'autoTune', tuning);
        for (const [key, label, value, low, high] of [
            ['retuneMs', 'Retune (ms)', 65, 0, 500], ['pitchOffsetCents', 'Pitch offset (cents)', 0, -1200, 1200],
        ] as const) {
            const input = document.createElement('input');
            input.type = 'number';
            input.min = String(low);
            input.max = String(high);
            input.value = String(value);
            add(label, key, input);
        }
        const clock = document.createElement('input');
        clock.type = 'checkbox';
        add('Follow source clock', 'followSourceClock', clock);
        target.append(grid);
    }

    function refreshZones(draft: Draft) {
        zoneField.hidden = draft.kind !== 'edit';
        if (draft.kind === 'edit') {
            zones.replaceChildren(...draft.zones.map((zone, index) => new Option(zone.label, String(index))));
            zones.value = String(draft.index);
        }
    }

    function show(draft: Draft) {
        pending = draft;
        draftRevision++;
        if (!showingSamples) {
            showingSamples = true;
            hooks.showSamples();
            showingSamples = false;
        }
        staged.hidden = false;
        message.textContent = draft.title;
        refreshZones(draft);
        renderPhrase(draft);
        refreshCleanup();
        displayZone(draft);
        updateDraft();
        state();
        message.tabIndex = -1;
        message.focus();
    }

    function editDraft(context: Context, reference: string): Extract<Draft, { kind: 'edit' }> {
        const sampleList = sampleZones(context.archive, context.libraries, reference);
        const phrase = phraseSettings(context.archive, context.libraries, reference);
        return { kind: 'edit', title: list.selectedOptions[0]?.text || reference, context,
            index: 0, reference, phrase: phrase && { ...phrase },
            zones: sampleList.map((zone, original) => ({ zone, label: zone.label, original, velocity: zone.velocity, loop: zone.loop })),
            mappings: sampleList.map(zone => zone.mapping) };
    }

    function selectZone(index: number, focus = false) {
        if (working || !pending) return;
        if (pending.kind === 'edit' && pending.mappings[index]) {
            cancelPreview();
            pending.index = index;
            zones.value = String(index);
            displayZone(pending);
            updateDraft();
        }
        if (focus && !zoneField.hidden) zones.focus({ preventScroll: true });
    }

    function setRange(index: number, low: number, high: number) {
        if (working || !pending?.mappings[index]) return;
        const view = pianoData();
        if (view?.zones[index]?.oneKey && low !== high) return;
        if (pending.index !== index) selectZone(index);
        form.setRange(low, high);
    }

    function mapSamples(samples: ImportedSample[], start: number, context: Context) {
        if (!samples.length || !current(context)) throw Error('The song changed. Choose the sample again.');
        if (!Number.isInteger(start) || start < 0 || start + samples.length > 128) throw Error('Choose keys within MIDI notes 0–127.');
        const reference = pending?.kind === 'edit' ? pending.reference : list.value;
        const existing = pending?.kind === 'edit' ? pending : reference && isEditableSampler(context.archive, context.libraries, reference)
            ? editDraft(context, reference) : undefined;
        if (!existing) {
            if (samples.length !== 1) throw Error('Create a sampler with one recording first, then add the other recordings.');
            const sample = samples[0];
            show({ kind: 'new', context, index: 0, sample, title: 'Map ' + sample.label,
                mappings: [{ low: start, high: start, root: start, cents: 0, fixedPitch: false }] });
            return;
        }
        if (existing.phrase) throw Error('A Phrase sampler uses one analyzed recording.');
        if (existing.zones.length + samples.length > 128) throw Error('A sampler can have up to 128 zones.');
        existing.index = existing.zones.length;
        samples.forEach((sample, offset) => {
            const key = start + offset;
            existing.zones.push({ sample, label: sample.label });
            existing.mappings.push({ low: key, high: key, root: key, cents: 0, fixedPitch: false });
        });
        show(existing);
    }

    async function mapFiles(files: File[], start: number, context: Context) {
        const samples: ImportedSample[] = [];
        for (const file of files) samples.push(await importSample(file, hooks.audioContext()));
        mapSamples(samples, start, context);
    }

    function matchingZones(draft: Extract<Draft, { kind: 'edit' }>) {
        const row = draft.zones[draft.index];
        if (!row) return [];
        return draft.zones.filter(zone => zone === row || (row.sample
            ? zone.sample === row.sample : !zone.sample && row.zone?.asset !== undefined && row.zone.asset === zone.zone?.asset));
    }

    function pianoData() {
        const draft = pending;
        const reference = draft?.kind === 'edit' ? draft.reference
            : draft?.kind === 'append' ? draft.context.instrument : list.value;
        const name = draft && draft.kind !== 'edit' ? draft.title : list.selectedOptions[0]?.text;
        if (draft) {
            const pianoZones: PianoZone[] = draft.mappings.map((mapping, index) => {
                const row = draft.kind === 'edit' ? draft.zones[index] : undefined;
                return { ...mapping, label: row?.label ?? (draft.kind === 'edit' ? name : draft.sample.label) ?? 'Sample',
                    velocity: row?.velocity, oneKey: row?.zone?.oneKey ?? draft.kind === 'append' };
            });
            if (draft.kind === 'append') {
                pianoZones.push(...sampleZones(draft.context.archive, draft.context.libraries, reference)
                    .map(zone => ({ ...zone.mapping, label: zone.label, velocity: zone.velocity, locked: true })));
            }
            const conflict = validation(draft);
            return { reference, name, zones: pianoZones, selected: draft.index, move: !working,
                conflict, revision: draftRevision, draft: () => build(draft, true) };
        }
        if (!reference || !previous) return;
        if (keyboardSampler?.reference !== reference || keyboardSampler.archive !== previous.archive) {
            keyboardSampler = { reference, archive: previous.archive, zones: sampleZones(previous.archive, previous.libraries, reference) };
        }
        return { reference, name, zones: keyboardSampler.zones.map(zone =>
            ({ ...zone.mapping, label: zone.label, velocity: zone.velocity, oneKey: zone.oneKey })), edit: !edit.disabled };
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
        draft.zones.forEach((row, i) => {
            const zone = row.zone;
            if (zone?.oneKey && zone.mapping.low !== mappings[i].low) moves.set(zone.mapping.low, mappings[i].low);
        });
        const source = mappingOnly || !moves.size ? context.source : hooks.rekeyAliases(draft.reference, moves);
        return changeSampleZones(source, context.archive, context.libraries, draft.reference,
            draft.zones.map((zone, i) => ({ ...zone, mapping: mappings[i] })), draft.phrase,
            !mappingOnly && cleanupSetting.checked && Boolean(draft.removedEmbeddedZone));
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
        const reference = linkedReference ?? context.instrument;
        if (!reference) return;
        void run(async () => {
            const candidate = await hooks.copyLinked(context, reference);
            if (!current(context)) throw Error('The song or target sampler changed. Choose the sampler again.');
            hooks.publish(candidate);
            selectedReference = candidate.reference;
            linkedReference = undefined;
            previous = undefined;
            output.textContent = 'Copied the sampler into the song. Select Edit sample mapping to tune it or assign it to your track.';
        }).then(() => { if (list.value && selectedReference === list.value) edit.click(); });
    };
    edit.onclick = () => {
        const context = hooks.current();
        const draft = editDraft(context, list.value);
        if (!draft.zones.length) {
            output.textContent = 'Choose a key and add a recording to map this sampler.';
            keyInput.focus();
            return;
        }
        show(draft);
    };
    zones.onchange = () => selectZone(Number(zones.value));
    btn('map-add').onclick = () => { if (keyInput.reportValidity()) mapPicker.click(); };
    mapPicker.onchange = () => {
        const files = Array.from(mapPicker.files ?? []);
        mapPicker.value = '';
        if (!files.length || !keyInput.reportValidity()) return;
        const context = hooks.current();
        void run(() => mapFiles(files, keyInput.valueAsNumber, context));
    };
    btn('fill').onclick = () => {
        const view = pianoData();
        if (!view || view.selected === undefined) return;
        const range = availableSampleRange(view.zones, view.selected);
        if (range) setRange(view.selected, range.low, range.high);
    };
    btn('original').onclick = () => {
        if (!pending) return;
        cancelPreview();
        const draft = pending;
        const request = new AbortController();
        pendingPreview = request;
        void run(async () => {
            const context = hooks.audioContext();
            await context.resume();
            const buffer = await context.decodeAudioData(sampleFor(draft).bytes.slice().buffer);
            if (request.signal.aborted || pending !== draft) return;
            const source = context.createBufferSource();
            const gain = context.createGain();
            gain.gain.value = .25;
            source.buffer = buffer;
            source.connect(gain).connect(context.destination);
            originalAudio = source;
            source.onended = () => {
                source.disconnect();
                gain.disconnect();
                if (originalAudio === source) originalAudio = undefined;
            };
            source.start();
        });
    };
    btn('replace').onclick = () => { replaceEverywhere = false; replacePicker.click(); };
    btn('replace-confirm').onclick = () => { replaceEverywhere = true; replacePicker.click(); };
    replacePicker.onchange = () => {
        const file = replacePicker.files?.[0];
        replacePicker.value = '';
        const draft = pending;
        if (!file || draft?.kind !== 'edit') return;
        const affected = replaceEverywhere ? matchingZones(draft) : [draft.zones[draft.index]];
        const all = replaceEverywhere;
        void run(async () => {
            const sample = await importSample(file, draft.phrase ? new OfflineAudioContext(1, 1, 22050) : hooks.audioContext());
            let analysis;
            if (draft.phrase) {
                output.textContent = 'Analyzing the replacement for Phrase playback…';
                analysis = await analyzeEmbeddedSample(sample.bytes);
                if (!analysis?.analysis.contour.length) throw Error('Could not find a stable phrase in the replacement. The original recording is still selected.');
            }
            if (pending !== draft || !current(draft.context)) throw Error('The song or sampler changed. Open it again.');
            for (const row of affected) {
                row.sample = sample;
                row.analysis = analysis;
                row.loop = undefined;
                row.editLoop = true;
            }
            draftRevision++;
            cancelPreview();
            displayZone(draft);
            if (all) replaceAll.open = false;
            refreshCleanup();
            output.textContent = 'Replacement ready for ' + affected.length + (affected.length === 1 ? ' zone.' : ' zones.');
        }).then(() => { if (all) replaceAll.querySelector('summary')?.focus(); else btn('replace').focus(); });
    };
    btn('remove').onclick = () => {
        const draft = pending;
        if (draft?.kind !== 'edit' || !draft.zones[draft.index] || draft.zones[draft.index].zone?.oneKey) return;
        cancelPreview();
        const [row] = draft.zones.splice(draft.index, 1);
        draft.mappings.splice(draft.index, 1);
        draft.removedEmbeddedZone ||= row.original !== undefined;
        refreshCleanup();
        const count = draft.zones.filter(zone => row.sample ? zone.sample === row.sample
            : !zone.sample && row.zone?.asset !== undefined && row.zone.asset === zone.zone?.asset).length;
        draft.index = Math.max(0, Math.min(draft.index, draft.zones.length - 1));
        refreshZones(draft);
        displayZone(draft);
        updateDraft();
        output.textContent = count ? 'Removed the zone. ' + count + ' other zones still use its recording.' : 'Removed ' + row.label + ' from the mapping draft.';
        (draft.zones.length ? zones : confirm).focus({ preventScroll: true });
    };
    function editAdvanced() {
        if (pending?.kind !== 'edit') return;
        const row = pending.zones[pending.index];
        if (!row) return;
        const low = velocityLow.valueAsNumber;
        const high = velocityHigh.valueAsNumber;
        row.velocity = low === 0 && high === 127 ? undefined : { low, high };
        row.editLoop = true;
        draftRevision++;
        row.loop = loop.checked ? { start: loopStart.valueAsNumber, end: loopEnd.valueAsNumber } : undefined;
        loopStart.disabled = loopEnd.disabled = !loop.checked;
        updateDraft();
    }
    for (const input of [velocityLow, velocityHigh, loop, loopStart, loopEnd]) input.oninput = editAdvanced;
    btn('back').onclick = () => {
        if (pending) { message.focus(); output.textContent = 'Apply or cancel the current mapping before returning to the rack.'; return; }
        const origin = entry;
        entry = undefined;
        if (origin?.trigger.isConnected) hooks.restoreEntry(origin.workspace, origin.trigger);
        else hooks.showRack();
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
    function hasDrop(event: DragEvent) {
        return event.dataTransfer?.types.some(type => type === 'Files' || type === dragType) ?? false;
    }
    function dragOver(event: DragEvent) {
        if (event.defaultPrevented) return;
        if (hasDrop(event) && event.dataTransfer) {
            event.preventDefault();
            event.dataTransfer.dropEffect = kit && !working && !pending ? 'copy' : 'none';
        }
    }
    function acceptDrop(event: DragEvent) {
        if (event.defaultPrevented || !hasDrop(event) || !event.dataTransfer) return;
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
        const origin = entry;
        entry = undefined;
        if (origin?.trigger.isConnected) {
            hooks.restoreEntry(origin.workspace, origin.trigger);
            return;
        }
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
            const removed = candidate.removedRecordings ?? 0;
            output.textContent = draft.kind === 'edit'
                ? removed ? `Sample mapping updated. Removed ${removed} unused ${removed === 1 ? 'recording' : 'recordings'}.` : 'Sample mapping updated.'
                : draft.kind === 'new' ? `Created ${draft.sample.label} as a sample instrument.`
                : `Added ${draft.sample.label} at ${noteName(draft.mappings[0].low)}.`;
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
        piano: pianoData,
        pianoEdit() { if (!edit.disabled) edit.click(); },
        pianoRange: setRange,
        openInstrument(reference: string, trigger?: HTMLElement) {
            if (pending || working) {
                hooks.showSamples();
                output.textContent = 'Apply or cancel the current mapping before opening another sampler.';
                message.focus();
                return true;
            }
            if (trigger) entry = { trigger, workspace: document.body.dataset.songActiveWorkspace ?? 'instruments' };
            hooks.showSamples();
            const selected = this.selectInstrument(reference);
            if (selected) {
                if (pending) message.focus();
                else this.pianoEdit();
            } else {
                linkedReference = reference;
                state();
                if (!copy.hidden) copy.focus();
            }
            return selected || !copy.hidden;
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
        reset() { clearPending(); selectedReference = ''; linkedReference = undefined; previous = undefined; state(); },
        destroy() {
            clearPending();
            cleanupSetting.onchange = null;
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
