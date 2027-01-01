import { instrumentHook, validateEditor, type EditorField, type EditorSchema, type EditorTemplate, type EditorValues } from './instrument-hook';
import { midiPitch, type Instrument } from './song-edit';
import { mountPresetRackEditor, type PresetRackTarget } from './preset-rack-editor';
import type { KitAlias } from 'songwalker-js';

export type InstrumentDraft = {
    fields: EditorValues;
    mappings: EditorValues[];
    aliases?: Record<string, KitAlias>;
    renamed: Map<string, string>;
};

export type InstrumentEditorTarget = {
    name: string;
    template?: EditorTemplate;
    config: Instrument;
    fields?: EditorValues;
    editable?: ReadonlySet<string>;
    tracks?: string[];
    mappings?: { label: string; values: EditorValues; oneKey: boolean }[];
    aliases?: Record<string, KitAlias>;
    detail?: string;
    rack?: PresetRackTarget;
    inspectChip?: (file: string, signal: AbortSignal) => Promise<{ voices: string[]; samples: string[] }>;
    apply?: (draft: InstrumentDraft, signal: AbortSignal) => Promise<void> | void;
    duplicate?: () => void;
    existing?: () => void;
    samples?: () => void;
    effects?: () => void;
};

type Input = HTMLInputElement | HTMLSelectElement;
type AliasRow = { name: Input; note: Input; original?: string; voice?: string };
const spans = (tag: string, text: string) => Object.assign(document.createElement(tag), { textContent: text });

export function fieldControl(field: EditorField, value: unknown, locked: boolean) {
    const choices = field.choices ?? [];
    const label = document.createElement('label');
    label.append(spans('span', field.label));
    let control: Input;
    if (field.control === 'select' || field.control === 'asset') {
        const select = document.createElement('select');
        for (const [id, text] of choices) select.add(new Option(text, id));
        if (!choices.some(([id]) => id === value)) select.add(new Option(String(value || 'Choose a sample'), String(value ?? '')));
        select.value = String(value ?? '');
        control = select;
    } else {
        const input = document.createElement('input');
        if (field.control === 'checkbox') {
            input.type = 'checkbox';
            input.checked = value === true;
        } else if (field.control === 'number' || field.control === 'integer') {
            input.type = 'number';
            input.min = String(field.min);
            input.max = String(field.max);
            input.step = field.control === 'integer' ? '1' : 'any';
            input.required = true;
            input.value = String(value);
        } else {
            input.value = Array.isArray(value) ? value.join(', ') : String(value ?? '');
        }
        control = input;
    }
    control.dataset.instrumentField = field.id;
    control.disabled = locked;
    label.append(control);
    function read(): unknown {
        if (!control.validity.valid) throw Error('Check ' + field.label + '.');
        switch (field.control) {
            case 'number':
            case 'integer': return (control as HTMLInputElement).valueAsNumber;
            case 'checkbox': return (control as HTMLInputElement).checked;
            case 'numbers': return control.value.trim() ? control.value.split(/[,\s]+/).map(Number) : [];
            default: return control.value;
        }
    }
    return { control, label, read };
}

function action(label: string, run: () => void) {
    const button = spans('button', label) as HTMLButtonElement;
    button.type = 'button';
    button.onclick = run;
    return button;
}

export function mountInstrumentEditor(root: HTMLElement, host: {
    revision: () => number;
    changed: () => void;
}) {
    let selection = '';
    let revision = -1;
    let request: AbortController | undefined;
    let readDraft: (() => InstrumentDraft) | undefined;
    let dirty = false;
    let stale = false;
    let report: HTMLElement | undefined;
    let reload: (() => void) | undefined;
    let recheck: (() => void) | undefined;

    function draw(target: InstrumentEditorTarget, schema: EditorSchema | undefined, signal: AbortSignal, hookUnavailable = false) {
        readDraft = undefined;
        dirty = false;
        stale = false;
        root.replaceChildren();
        const title = spans('h3', target.name);
        title.id = 'song-selected-instrument-title';
        title.tabIndex = -1;
        const description = spans('p', hookUnavailable
            ? 'Visual settings could not load. Reload the page to try again.'
            : target.detail ?? (target.apply ? 'Edit the selected instrument and audition the draft.' : 'This instrument is available for preview.'));
        if (hookUnavailable) description.setAttribute('role', 'alert');
        const status = spans('p', '');
        status.setAttribute('role', 'status');
        report = status;
        const controls = document.createElement('div');
        controls.className = 'instrument-editor-fields';
        const actions = document.createElement('div');
        actions.className = 'sound-actions';
        root.append(title, description);
        if (target.apply && target.tracks) {
            const tracks = target.tracks.length;
            root.append(spans('p', tracks ? 'Shared instrument · ' + tracks + (tracks === 1 ? ' track' : ' tracks') : 'Unused in this song'));
        }
        if (schema && target.editable && schema.fields.some(field => !target.editable?.has(field.id))) {
            root.append(spans('p', 'Computed fields can be edited in Code.'));
        }
        root.append(controls, actions, status);
        if (target.existing) actions.append(action('Open source editor', target.existing));
        if (target.samples) actions.append(action('Sample tools', target.samples));
        if (target.effects) actions.append(action('Track effects', target.effects));
        const duplicate = target.duplicate && action('Duplicate for this track', target.duplicate);
        if (duplicate) actions.append(duplicate);
        if (target.rack) mountPresetRackEditor(controls, target.rack, signal, fieldControl);
        if (!schema) return;

        const template = schema.template;
        const base = target.fields ?? {};
        const simple = new Map<string, ReturnType<typeof fieldControl>>();
        const rows: AliasRow[] = [];
        let changeAliases = false;
        let muted = Array.isArray(base.mute) ? [...base.mute] as string[] : [];
        let detectedFile = '';
        let detectedSamples: string[] = [];
        let inspection: AbortController | undefined;
        const zoneControls: Array<Map<string, ReturnType<typeof fieldControl>>> = [];
        const editable = Boolean(target.apply);
        let busy = false;
        const apply = action('Apply', () => { void save(); });
        const cancel = action('Cancel', () => {
            if (stale && reload) { reload(); return; }
            inspection?.abort();
            host.changed();
            draw(target, schema, signal);
            root.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), button')?.focus();
        });

        function changed() {
            if (!editable || stale || busy) return;
            dirty = true;
            status.textContent = '';
            apply.disabled = false;
            cancel.disabled = false;
            if (duplicate) duplicate.disabled = true;
            host.changed();
        }

        function appendField(container: HTMLElement, field: EditorField, value: unknown, locked: boolean) {
            const row = fieldControl(field, value ?? field.default, !editable || locked);
            row.control.addEventListener('input', changed);
            row.control.addEventListener('change', () => {
                changed();
                if (root.closest('.instrument-rack-settings') && (template === 'oscillator' || template === 'voice')) void save();
            });
            container.append(row.label);
            return row;
        }

        if (template === 'sampler' && target.mappings?.length) {
            const picker = document.createElement('select');
            const label = document.createElement('label');
            label.append('Sample zone ', picker);
            controls.append(label);
            const groups = target.mappings.map((zone, index) => {
                picker.add(new Option(zone.label, String(index)));
                const group = document.createElement('fieldset');
                group.append(spans('legend', zone.label));
                const fields = new Map(schema.fields.map(field =>
                    [field.id, appendField(group, field, zone.values[field.id], zone.oneKey && (field.id === 'low' || field.id === 'high'))]));
                zoneControls.push(fields);
                group.hidden = index !== 0;
                controls.append(group);
                return group;
            });
            picker.onchange = () => groups.forEach((group, index) => group.hidden = index !== Number(picker.value));
        } else if (template === 'kit') {
            const list = document.createElement('div');
            controls.append(list);
            function aliasRow(original: string | undefined, hit?: KitAlias) {
                const panel = document.createElement('div');
                panel.className = 'instrument-kit-row';
                const name = appendField(panel, { id: 'alias', label: 'Hit alias', control: 'text', default: '' }, original, false).control;
                const note = appendField(panel, { id: 'note', label: 'Trigger note', control: 'text', default: 'C2' }, hit?.note, Boolean(hit?.voice_id)).control;
                const row = { name, note, original, voice: hit?.voice_id };
                rows.push(row);
                panel.addEventListener('input', () => { changeAliases = true; });
                if (hit?.voice_id) panel.append(spans('span', 'Voice ' + hit.voice_id));
                if (editable && !hit?.voice_id) {
                    panel.append(action('Remove hit', () => {
                        rows.splice(rows.indexOf(row), 1);
                        panel.remove();
                        changeAliases = true;
                        changed();
                        add.focus();
                    }));
                }
                list.append(panel);
                return name;
            }
            const add = action('Add hit', () => { changeAliases = true; changed(); aliasRow(undefined).focus(); });
            for (const [name, hit] of Object.entries(target.aliases ?? {})) aliasRow(name, hit);
            if (editable) controls.append(add);
        } else if (template !== 'sampler') {
            for (const field of schema.fields) {
                if (field.control === 'tags') continue;
                simple.set(field.id, appendField(controls, field, base[field.id], target.editable?.has(field.id) === false));
            }
        }

        if (schema.actions.includes('inspect-chip') && target.inspectChip) {
            const file = simple.get('file')?.control;
            const mode = simple.get('mode')?.control;
            const sample = simple.get('sample')?.control as HTMLSelectElement | undefined;
            const list = document.createElement('fieldset');
            list.append(spans('legend', 'Mute voices'));
            const voiceRows = document.createElement('div');
            list.append(voiceRows);
            controls.append(list);
            function showMode() {
                if (sample?.parentElement) sample.parentElement.hidden = mode?.value !== 'sample';
                list.hidden = mode?.value === 'sample' || !voiceRows.childElementCount;
            }
            function showVoices(voices: string[]) {
                voiceRows.replaceChildren(...[...new Set([...voices, ...muted])].map(name => {
                    const label = document.createElement('label');
                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.checked = muted.includes(name);
                    checkbox.disabled = !editable || target.editable?.has('mute') === false;
                    checkbox.onchange = () => {
                        muted = checkbox.checked ? [...new Set([...muted, name])] : muted.filter(item => item !== name);
                        changed();
                    };
                    label.append(checkbox, name);
                    return label;
                }));
                showMode();
            }
            const inspect = action('Detect voices and samples', () => {
                if (!file?.value.trim()) { status.textContent = 'Enter a chip file first.'; return; }
                inspection?.abort();
                const controller = new AbortController();
                inspection = controller;
                const cancelInspection = () => controller.abort();
                signal.addEventListener('abort', cancelInspection, { once: true });
                const path = file.value.trim();
                status.textContent = 'Detecting voices and samples…';
                void target.inspectChip!(path, controller.signal).then(result => {
                    if (controller.signal.aborted) return;
                    detectedFile = path;
                    detectedSamples = result.samples;
                    if (sample) {
                        const current = sample.value;
                        sample.replaceChildren(new Option('Choose a sample', ''), ...result.samples.map(name => new Option(name, name)));
                        if (current && !result.samples.includes(current)) sample.add(new Option(current, current));
                        sample.value = current;
                    }
                    showVoices(result.voices);
                    status.textContent = 'Detected ' + result.voices.length + ' voices and ' + result.samples.length + ' samples.';
                }).catch(error => {
                    if (!controller.signal.aborted) status.textContent = String(error);
                }).finally(() => signal.removeEventListener('abort', cancelInspection));
            });
            actions.prepend(inspect);
            mode?.addEventListener('change', showMode);
            file?.addEventListener('input', () => {
                inspection?.abort();
                detectedFile = '';
                detectedSamples = [];
                showVoices([]);
            });
            showVoices([]);
        }

        function values(): InstrumentDraft {
            if (stale) throw Error('The song changed. Cancel and reopen this instrument.');
            const fields: EditorValues = {};
            for (const [id, row] of simple) {
                if (row.control.disabled) continue;
                const value = row.read();
                const field = schema!.fields.find(item => item.id === id)!;
                if (JSON.stringify(value) !== JSON.stringify(base[id] ?? field.default)) fields[id] = value;
            }
            if (template === 'chip') {
                if (JSON.stringify(muted) !== JSON.stringify(base.mute ?? [])) fields.mute = muted;
                const result = { ...base, ...fields };
                if (!result.file) throw Error('Enter a chip file.');
                if (result.mode === 'sample' && (!result.sample || (fields.file !== undefined || fields.sample !== undefined) &&
                    (detectedFile !== result.file || !detectedSamples.includes(String(result.sample))))) {
                    throw Error('Detect the chip file and choose one of its samples.');
                }
            }
            const mappings = zoneControls.map(fields => {
                const mapping = Object.fromEntries([...fields].map(([id, row]) => [id, row.read()]));
                validateEditor('sampler', mapping);
                return mapping;
            });
            const renamed = new Map<string, string>();
            let aliases: Record<string, KitAlias> | undefined;
            if (template === 'kit' && changeAliases) {
                aliases = Object.create(null) as Record<string, KitAlias>;
                for (const row of rows) {
                    const name = row.name.value.trim();
                    const note = row.note.value.trim();
                    const midi = midiPitch(note);
                    if (!name || !Number.isFinite(midi)) throw Error('Give every hit an alias and a valid note such as C2.');
                    if (Object.hasOwn(aliases, name)) throw Error('Hit aliases must be unique.');
                    aliases[name] = { note, midi, voice_id: row.voice };
                    if (row.original && row.original !== name) renamed.set(row.original, name);
                }
                validateEditor('kit', { aliases });
            } else if (template !== 'sampler') validateEditor(template, fields);
            return { fields, mappings, aliases, renamed };
        }
        async function save() {
            if (!target.apply || busy || !dirty || signal.aborted) return;
            busy = true;
            apply.disabled = cancel.disabled = true;
            controls.inert = true;
            try {
                if (host.revision() !== revision) throw Error('The song changed. Cancel and reopen this instrument.');
                const draft = values();
                dirty = false;
                await target.apply(draft, signal);
                if (signal.aborted) return;
                status.textContent = 'Instrument updated.';
                host.changed();
            } catch (error) {
                if (!signal.aborted) {
                    dirty = true;
                    status.textContent = String(error);
                }
            } finally {
                busy = false;
                controls.inert = false;
                recheck?.();
            }
        }
        readDraft = () => dirty && !busy ? values() : { fields: {}, mappings: [], renamed: new Map() };
        if (editable) actions.append(apply, cancel);
        recheck = () => {
            apply.disabled = busy || stale || !dirty;
            cancel.disabled = busy || !dirty;
            if (duplicate) duplicate.disabled = dirty || busy;
        };
        recheck();
    }

    function select(id: string, version: number, resolve: (signal: AbortSignal) => Promise<InstrumentEditorTarget | undefined>) {
        if (selection === id && revision === version) return;
        if (selection === id && dirty && !request?.signal.aborted) {
            stale = true;
            reload = () => { dirty = false; select(id, version, resolve); };
            if (report) report.textContent = 'Code changed. Cancel to reload the instrument.';
            recheck?.();
            return;
        }
        request?.abort();
        request = new AbortController();
        const signal = request.signal;
        selection = id;
        revision = version;
        dirty = stale = false;
        readDraft = reload = recheck = undefined;
        const restoreFocus = root.contains(document.activeElement);
        const focusField = restoreFocus && document.activeElement instanceof HTMLElement
            ? document.activeElement.dataset.instrumentField : undefined;
        root.hidden = !id;
        root.replaceChildren();
        if (!id) return;
        root.append(spans('p', 'Loading instrument editor…'));
        void resolve(signal).then(async target => {
            if (signal.aborted || !target) return;
            const schema = target.template ? await instrumentHook(target.template).catch(() => undefined) : undefined;
            if (signal.aborted) return;
            draw(target, schema, signal, Boolean(target.template && !schema));
            if (restoreFocus && document.activeElement === document.body) {
                (focusField ? root.querySelector<HTMLElement>('[data-instrument-field="' + CSS.escape(focusField) + '"]')
                    : root.querySelector<HTMLElement>('h3'))?.focus({ preventScroll: true });
            }
        }).catch(error => {
            if (!signal.aborted) {
                const status = spans('p', String(error));
                status.setAttribute('role', 'status');
                root.replaceChildren(status);
            }
        });
    }

    return {
        select,
        draft: () => readDraft?.(),
    };
}
