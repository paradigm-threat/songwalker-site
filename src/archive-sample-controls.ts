import type { OpenSongArchive, SampleLibrary } from 'songwalker-js';
import { addSampleInstrument, appendKitSample, findKit, importSample, noteName, projectInstruments, projectSample, type ImportedSample, type SampleArchiveChange } from './archive-samples';

type Context = { source: string; archive?: OpenSongArchive; libraries: SampleLibrary[]; instrument?: string; assignedTrack: boolean };
type Hooks = {
    current: () => Context;
    publish: (change: SampleArchiveChange) => void;
    preview: (reference: string) => Promise<void>;
    assign: (reference: string) => void;
    audioContext: () => AudioContext;
};

const dragType = 'application/x-songwalker-sample';

export function mountArchiveSampleControls(hooks: Hooks) {
    const el = <T extends HTMLElement>(name: string) => document.getElementById('song-sample-' + name) as T;
    const picker = el<HTMLInputElement>('file');
    const kitPicker = el<HTMLInputElement>('kit-file');
    const drop = el('drop');
    const instrumentPanel = document.getElementById('song-instrument-fields')!;
    const output = el('status');
    const list = el<HTMLSelectElement>('instruments');
    const preview = el<HTMLButtonElement>('preview');
    const assign = el<HTMLButtonElement>('assign');
    const append = el<HTMLButtonElement>('append');
    const staged = el('staged');
    const confirm = el<HTMLButtonElement>('confirm');
    const cancel = el<HTMLButtonElement>('cancel');
    const chooseKit = el<HTMLButtonElement>('kit-import');
    const handle = el<HTMLButtonElement>('drag');
    const importButton = el<HTMLButtonElement>('import');
    const message = el('mapping');
    let pending: { context: Context; sample: ImportedSample; note: number } | undefined;
    let working = false;
    let previous: Context | undefined;
    let selectedReference = '';
    let libraryPins = '';
    let kit: ReturnType<typeof findKit>;

    function state() {
        const context = hooks.current();
        const pins = context.libraries.map(entry => entry.sha256).join(':');
        const changed = previous?.archive !== context.archive || previous?.instrument !== context.instrument || pins !== libraryPins;
        if (changed || !previous) {
            libraryPins = pins;
            list.replaceChildren(new Option('Choose a sample instrument', ''));
            for (const item of projectInstruments(context.archive, context.libraries)) {
                list.add(new Option(item.name, item.reference));
            }
            list.value = [...list.options].some(option => option.value === selectedReference) ? selectedReference : '';
            kit = findKit(context.archive, context.libraries, context.instrument);
        }
        if (pending && !working && !current(pending.context, true)) {
            clearPending();
            output.textContent = 'The sampler selection changed. Choose a sample again.';
        }
        previous = context;
        preview.disabled = working || !list.value;
        assign.disabled = working || !list.value || !context.assignedTrack;
        handle.disabled = append.disabled = working || !list.value;
        chooseKit.disabled = working;
        importButton.disabled = working;
        drop.hidden = !kit;
        confirm.disabled = working;
    }

    function current(context: Context, requireTarget = false) {
        const now = hooks.current();
        return now.source === context.source && now.archive === context.archive &&
            (!requireTarget || now.instrument === context.instrument);
    }

    function clearPending() {
        pending = undefined;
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

    async function add(file: File) {
        clearPending();
        const context = hooks.current();
        const sample = await importSample(file, hooks.audioContext());
        const candidate = await addSampleInstrument(context.source, context.archive, context.libraries, sample);
        if (!current(context)) throw Error('The song changed while importing. Try again.');
        hooks.publish(candidate);
        previous = undefined;
        selectedReference = candidate.reference;
        output.textContent = `Created ${candidate.reference.split('/').slice(1).join('/')} as a sample instrument.`;
    }

    function stage(context: Context, sample: ImportedSample) {
        if (!current(context, true)) throw Error('The selected instrument changed. Choose a sampler and try again.');
        const target = findKit(context.archive, context.libraries, context.instrument);
        if (!target) throw Error('Choose a sampler with an available note.');
        pending = { context, sample, note: target.note };
        message.textContent = `Add ${sample.label} to ${target.preset.name} at ${noteName(target.note)} (MIDI ${target.note})?`;
        staged.hidden = false;
        output.textContent = message.textContent;
    }

    importButton.onclick = () => picker.click();
    chooseKit.onclick = () => kitPicker.click();
    picker.onchange = () => {
        const file = picker.files?.[0];
        picker.value = '';
        if (file) void run(() => add(file)).then(() => { if (list.value) list.focus(); });
    };
    kitPicker.onchange = () => {
        const file = kitPicker.files?.[0];
        kitPicker.value = '';
        const context = hooks.current();
        if (file) void run(async () => stage(context, await importSample(file, hooks.audioContext())));
    };
    list.onchange = () => {
        selectedReference = list.value;
        state();
    };
    preview.onclick = () => { void run(() => hooks.preview(list.value)); };
    assign.onclick = () => {
        hooks.assign(list.value);
        output.textContent = 'Assigned the sample instrument to the selected track.';
    };
    append.onclick = () => {
        const context = hooks.current();
        if (context.archive) void run(async () => stage(context, projectSample(context.archive!, context.libraries, list.value)));
    };
    function dragOver(event: DragEvent) {
        if (event.dataTransfer?.types.some(type => type === 'Files' || type === dragType)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = kit && !working ? 'copy' : 'none';
        }
    }
    function acceptDrop(event: DragEvent) {
        if (!event.dataTransfer?.types.some(type => type === 'Files' || type === dragType)) return;
        event.preventDefault();
        if (!kit || working) {
            output.textContent = 'Choose a sampler with an available note before dropping a sample.';
            return;
        }
        const context = hooks.current();
        const file = event.dataTransfer.files[0];
        const reference = event.dataTransfer.getData(dragType);
        if (file) void run(async () => stage(context, await importSample(file, hooks.audioContext())));
        else if (context.archive && reference) void run(async () =>
            stage(context, projectSample(context.archive!, context.libraries, reference)));
    }
    for (const target of [drop, instrumentPanel]) {
        target.addEventListener('dragover', dragOver);
        target.addEventListener('drop', acceptDrop);
    }
    handle.ondragstart = event => {
        if (!list.value || !event.dataTransfer) { event.preventDefault(); return; }
        event.dataTransfer.setData(dragType, list.value);
        event.dataTransfer.effectAllowed = 'copy';
        output.textContent = `Drag ${list.selectedOptions[0].text} to a sampler that has an available note.`;
    };
    handle.onclick = () => append.click();
    cancel.onclick = () => {
        clearPending();
        output.textContent = 'Sample addition canceled.';
        chooseKit.focus();
    };
    confirm.onclick = () => {
        const choice = pending;
        if (!choice) return;
        void run(async () => {
            const { context, sample, note } = choice;
            if (!current(context, true) || !context.archive) throw Error('The target changed. Choose the sample again.');
            const target = findKit(context.archive, context.libraries, context.instrument);
            if (!target || target.note !== note) throw Error('That note is no longer available.');
            const candidate = await appendKitSample(context.source, context.archive, target, sample);
            if (!current(context, true)) throw Error('The song changed while importing. Try again.');
            hooks.publish(candidate);
            clearPending();
            output.textContent = `Added ${sample.label} to ${target.preset.name} at ${noteName(note)}.`;
            previous = undefined;
        }).then(() => { if (staged.hidden) chooseKit.focus(); });
    };

    return { refresh: state, reset() { clearPending(); selectedReference = ''; previous = undefined; state(); } };
}
