import { KeyCode, KeyMod, editor as monaco } from 'monaco-editor';
import { inspectChipFile, kitVoices, type IndexEntry, type PresetDescriptor, type SampleLibrary } from 'songwalker-js';
import type { Edit, VoiceConfig } from './song-edit';
import { configurationFoldDelimiters, inlineInstrumentFold, type SoundConfiguration, type SoundSource } from './sound-edit';

type Session = { site: SoundConfiguration; source: SoundSource; text: string; libraries: SampleLibrary[]; panel: HTMLElement };
type Host = {
    openSampler?: (reference: string) => boolean;
    current: () => { source: SoundSource; libraries?: SampleLibrary[] } | undefined;
    showTab: (id: string) => void;
    setResizeVisible: (visible: boolean) => void;
    narrow: () => boolean;
    soundChanged: () => void;
    restoreLayout: () => void;
    soundEdits: () => Edit[];
    apply: (edits: Edit[], label: string, renamedLibrary?: string) => boolean;
    showSource: (offset: number) => void;
    describePreset: (name: string, libraries?: SampleLibrary[]) => Promise<PresetDescriptor>;
    listLibrary: (library: SampleLibrary, path: string[], editedIndex?: boolean) => Promise<IndexEntry[]>;
    browseCatalog: (choose: (name: string) => void) => void;
    closeCatalog: () => void;
    canEditLibrary: () => boolean;
    readChipFile: (path: string, signal: AbortSignal) => Promise<Uint8Array>;
    previewVoice: (settings: VoiceConfig) => Promise<void>;
    stopVoice: () => void;
};
const element = (id: string) => document.getElementById(id)!;

function button(text: string, action: () => void) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = text;
    node.onclick = action;
    return node;
}

function field(label: string, value: string, type: 'input' | 'textarea' = 'input') {
    const control = document.createElement(type);
    control.value = value;
    const wrapper = document.createElement('label');
    wrapper.append(label, control);
    return { control, wrapper };
}

export function mountConfigurationEditor(editor: monaco.IStandaloneCodeEditor, host: Host) {
    const model = editor.getModel()!;
    const code = element('song-code');
    const original = document.createComment('song-code-position');
    code.before(original);
    const instrument = element('song-instrument-fields');
    const instrumentHome = document.createComment('instrument-form-position');
    instrument.before(instrumentHome);
    const shell = document.createElement('div');
    shell.className = 'configuration-layout';
    const form = document.createElement('section');
    form.className = 'configuration-form';
    form.setAttribute('aria-labelledby', 'configuration-title');
    const title = document.createElement('h2');
    title.id = 'configuration-title';
    title.tabIndex = -1;
    const body = document.createElement('div');
    body.className = 'configuration-fields';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const actions = document.createElement('div');
    actions.className = 'sound-actions';
    const apply = button('Apply', () => void save());
    actions.append(apply, button('Cancel', () => close(true)));
    form.append(title, body, status, actions);
    shell.append(form);

    let session: Session | undefined;
    let chipInspectionRequest: AbortController | undefined;
    let getEdits: () => Promise<{ edits: Edit[]; renamedLibrary?: string }>;
    type LineFold = { toggle: HTMLButtonElement; delimiters: HTMLSpanElement[]; line: number };
    type InlineFold = { toggle: HTMLButtonElement; range: monaco.IModelDeltaDecoration['range']; key: string };
    let widgets: monaco.IContentWidget[] = [];
    let lineFolds: LineFold[] = [];
    const inlineFolds = new Map<number, InlineFold[]>();
    const inlineDecorations = editor.createDecorationsCollection();
    const inlineOverrides = new Map<string, boolean>();
    let foldInlineByDefault = true;
    let busy = false;
    function currentSession() { return session; }

    function refreshLayout() {
        if (!session) return;
        const narrow = host.narrow();
        if (narrow && code.contains(document.activeElement)) title.focus();
        if (session.panel.id === 'song-visual') {
            code.hidden = narrow;
            element('song-workspace').classList.toggle('single-panel', narrow);
            host.setResizeVisible(!narrow);
        } else {
            if (narrow) original.after(code);
            else {
                if (code.parentElement !== shell) shell.append(code);
                code.hidden = false;
            }
            shell.classList.toggle('configuration-wide', !narrow);
        }
        if (!narrow) {
            const active = session;
            requestAnimationFrame(() => {
                if (session !== active || host.narrow()) return;
                editor.layout();
                editor.revealLineInCenterIfOutsideViewport(model.getPositionAt(active.site.start).lineNumber);
            });
        }
        element('song-code-toggle').hidden = true;
    }

    function close(restore: boolean) {
        if (!session) return;
        const active = session;
        session = undefined;
        chipInspectionRequest?.abort();
        chipInspectionRequest = undefined;
        host.closeCatalog();
        if (active.site.kind === 'voice') host.stopVoice();
        busy = false;
        body.inert = false;
        apply.disabled = false;
        active.panel.classList.remove('configuration-active');
        if (original.nextSibling !== code) original.after(code);
        if (instrumentHome.nextSibling !== instrument) instrumentHome.after(instrument);
        shell.remove();
        host.soundChanged();
        if (restore) host.showSource(Math.min(active.site.start, model.getValueLength()));
        else host.restoreLayout();
    }

    shell.onkeydown = event => {
        if (event.key !== 'Escape' || !form.contains(event.target as Node)) return;
        event.preventDefault();
        close(true);
    };
    function onWorkspaceChange() {
        if (session && !session.panel.getClientRects().length) close(false);
    }
    document.addEventListener('workspacechange', onWorkspaceChange);

    function open(site: SoundConfiguration) {
        if (site.kind === 'preset' && site.binding?.preset && host.openSampler?.(site.binding.preset)) return;
        const current = host.current();
        if (!current) return;
        if (session) {
            if (session.site.start !== site.start) status.textContent = 'Apply or cancel the open configuration first.';
            title.focus();
            return;
        }
        const sounds = site.kind === 'oscillator' || site.kind === 'kit';
        const instrumentConfig = sounds || site.kind === 'voice' || site.kind === 'chip';
        const panel = element(instrumentConfig ? 'song-visual' : 'panel-library');
        if (instrumentConfig) {
            host.showTab('editor');
            panel.hidden = false;
        }
        const active = { site, source: current.source, text: model.getValue(), libraries: current.libraries ?? [], panel };
        session = active;
        title.textContent = 'Edit ' + site.label;
        status.textContent = '';
        body.replaceChildren();
        panel.classList.add('configuration-active');
        panel.append(shell);
        if (!instrumentConfig) host.showTab('library');
        if (sounds) {
            body.append(instrument);
            host.soundChanged();
            getEdits = async () => ({ edits: host.soundEdits() });
        } else if (site.kind === 'voice') {
            setupVoice(active);
        } else if (site.kind === 'chip') {
            setupChip(active);
        } else if (site.library) {
            setupLibrary(active, site.library);
        } else {
            setupPreset(active, site.binding?.preset);
        }
        refreshLayout();
        title.focus({ preventScroll: true });
    }

    function setupChip(active: Session) {
        const fields = new Map(active.site.expression?.FunctionCall?.args.find(arg => arg.ObjectLit)?.ObjectLit ?? []);
        const initial = {
            file: fields.get('file')?.StringLit ?? '',
            mode: fields.get('mode')?.StringLit ?? 'song',
            track: fields.get('track')?.Number ?? active.site.binding?.config.chip?.track ?? 1,
            mute: fields.get('mute')?.Array?.flatMap(entry => entry.StringLit === undefined ? [] : [entry.StringLit]) ?? [],
            sample: fields.get('sample')?.StringLit ?? '',
            overlap: fields.get('overlap')?.StringLit ?? 'polyphonic',
            release: fields.get('release')?.StringLit ?? 'natural',
        };
        const file = field('Chip file', initial.file);
        file.control.required = true;
        file.control.maxLength = 512;
        file.control.readOnly = fields.has('file') && fields.get('file')?.StringLit === undefined;
        file.control.setAttribute('aria-describedby', 'chip-file-help chip-detection-status');
        const help = document.createElement('p');
        help.id = 'chip-file-help';
        help.textContent = file.control.readOnly ? 'Edit the computed file path in Code.' :
            'Enter a path inside the open archive or a direct HTTPS link to an SPC or NSF file.';
        const notice = document.createElement('p');
        notice.id = 'chip-detection-status';
        notice.setAttribute('role', 'status');
        const track = field('Subsong number', String(initial.track));
        const trackInput = track.control as HTMLInputElement;
        trackInput.type = 'number';
        trackInput.min = '1';
        trackInput.max = '256';
        trackInput.required = true;
        trackInput.readOnly = fields.has('track') && fields.get('track')?.Number === undefined;

        function choice(label: string, value: string, choices: Array<[string, string]>) {
            const control = document.createElement('select');
            for (const [key, name] of choices) control.add(new Option(name, key));
            control.value = value;
            const wrapper = document.createElement('label');
            wrapper.append(label, control);
            return { control, wrapper };
        }
        const mode = choice('Render mode', initial.mode, [['song', 'Song'], ['sample', 'Sample']]);
        const overlap = choice('Overlap', initial.overlap, [['polyphonic', 'Polyphonic'], ['retrigger', 'Retrigger']]);
        const release = choice('End of note', initial.release, [['natural', 'Let playback finish'], ['gate', 'Stop at note end']]);
        const sample = choice('Sample', '', []);
        sample.control.required = true;
        const mute = document.createElement('fieldset');
        mute.className = 'chip-voices';
        const legend = document.createElement('legend');
        legend.textContent = 'Mute voices';
        const voiceList = document.createElement('div');
        mute.append(legend, voiceList);
        const muted = new Set(initial.mute);
        let inspection: Awaited<ReturnType<typeof inspectChipFile>> | undefined;
        const detect = button('Detect voices and samples', () => void inspect());
        detect.disabled = !initial.file;

        function showOptions() {
            const songMode = mode.control.value === 'song';
            mute.hidden = !songMode || !voiceList.childElementCount;
            sample.wrapper.hidden = songMode;
        }

        function updateDetectedControls() {
            const selected = sample.control.value || initial.sample;
            const samples = inspection?.samples ?? [];
            sample.control.replaceChildren(new Option('Choose a sample', ''));
            for (const name of samples) sample.control.add(new Option(name, name));
            if (selected && !samples.includes(selected)) {
                sample.control.add(new Option(selected + ' (from Code)', selected));
            }
            sample.control.value = selected;
            voiceList.replaceChildren();
            for (const name of new Set([...(inspection?.voices ?? []), ...muted])) {
                const control = document.createElement('input');
                control.type = 'checkbox';
                control.checked = muted.has(name);
                control.onchange = () => { if (control.checked) muted.add(name); else muted.delete(name); };
                const label = document.createElement('label');
                label.append(control, name);
                voiceList.append(label);
            }
            showOptions();
        }

        async function inspect() {
            const path = file.control.value.trim();
            if (!path) return;
            chipInspectionRequest?.abort();
            const request = new AbortController();
            chipInspectionRequest = request;
            notice.textContent = 'Detecting chip voices and samples…';
            try {
                const bytes = await host.readChipFile(path, request.signal);
                if (request.signal.aborted) return;
                const result = await inspectChipFile(bytes);
                if (request.signal.aborted) return;
                inspection = result;
                updateDetectedControls();
                notice.textContent = `Detected ${result.voices.length} voices and ${result.samples.length} samples.`;
            } catch (error) {
                if (!request.signal.aborted) notice.textContent = `Detection failed. Check the file path and try again. ${String(error)}`;
            }
        }

        mode.control.onchange = showOptions;
        file.control.oninput = () => {
            chipInspectionRequest?.abort();
            inspection = undefined;
            notice.textContent = '';
            detect.disabled = !file.control.value.trim();
            sample.control.value = '';
            updateDetectedControls();
        };
        body.append(file.wrapper, help, detect, notice, mode.wrapper, track.wrapper, mute, sample.wrapper, overlap.wrapper, release.wrapper);
        updateDetectedControls();
        if (initial.file) void inspect();
        getEdits = async () => {
            const path = file.control.value.trim();
            const selected = sample.control.value;
            if (!path && !file.control.readOnly) {
                file.control.focus();
                throw Error('Enter a chip file path.');
            }
            if (!trackInput.reportValidity()) throw Error('Enter a subsong number from 1 to 256.');
            if (mode.control.value === 'sample' && (!selected || ((path !== initial.file || selected !== initial.sample) &&
                !inspection?.samples.includes(selected)))) {
                sample.control.focus();
                throw Error('Detect the chip file and choose one of its samples.');
            }
            const draft = { file: path, mode: mode.control.value, track: trackInput.valueAsNumber,
                mute: [...muted], sample: selected, overlap: overlap.control.value, release: release.control.value };
            const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) =>
                JSON.stringify(value) !== JSON.stringify(initial[key as keyof typeof initial])));
            return { edits: active.source.chipEdits(active.site, changes) };
        };
    }

    function setupVoice(active: Session) {
        const settings = active.site.binding!.config.voice!;
        const fields = [
            { key: 'preset', label: 'Starter voice', choices: [['soft', 'Soft'], ['bright', 'Bright'], ['robot', 'Retro robot']] },
            { key: 'overlap', label: 'Overlap', choices: [['polyphonic', 'Polyphonic'], ['hold', 'Bend held voice'], ['retrigger', 'Retrigger and bend']] },
            { key: 'release', label: 'Word ending', choices: [['natural', 'Natural release'], ['gate', 'Fit inside the gate']] },
        ] as const;
        const choices = fields.map(({ key, label, choices: options }) => {
            const select = document.createElement('select');
            for (const [value, text] of options) select.add(new Option(text, value));
            select.value = settings[key];
            const wrapper = document.createElement('label');
            wrapper.append(label, select);
            body.append(wrapper);
            if (key === 'preset') {
                const hint = document.createElement('p');
                hint.id = 'configuration-starter-voice-hint';
                hint.textContent = 'Starter voices are built-in defaults. You can switch them, and their sound may change in future updates.';
                select.setAttribute('aria-describedby', hint.id);
                body.append(hint);
            }
            return [key, select] as const;
        });
        const numbers = [
            ['gain', 'Voice gain', 0, 1], ['formant_scale', 'Formant scale', 0.75, 1.35], ['breath', 'Breath', 0, 2],
        ] as const;
        const controls = numbers.map(([key, label, min, max]) => {
            const {control, wrapper} = field(label, String(settings[key]));
            const input = control as HTMLInputElement;
            input.type = 'number';
            input.min = String(min);
            input.max = String(max);
            input.step = 'any';
            input.required = true;
            body.append(wrapper);
            return [key, input] as const;
        });
        const transcript = document.createElement('p');
        transcript.textContent = 'Preview words: “Take a breath. Hello.”';
        const readDraft = () => {
            const draft = { ...settings };
            for (const [key, control] of choices) {
                // Each select only exposes the values for its setting.
                Object.assign(draft, { [key]: control.value });
            }
            for (const [key, input] of controls) {
                if (!input.reportValidity()) throw Error('Check the range for the highlighted field.');
                draft[key] = input.valueAsNumber;
            }
            return draft;
        };
        body.append(transcript, button('Preview voice', () => {
            status.textContent = '';
            void Promise.resolve().then(() => host.previewVoice(readDraft()))
                .then(() => { if (session === active) status.textContent = 'Playing voice preview.'; })
                .catch(error => { if (session === active) status.textContent = String(error); });
        }), button('Stop preview', () => { host.stopVoice(); status.textContent = 'Voice preview stopped.'; }));
        getEdits = async () => {
            const draft = readDraft();
            const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) =>
                settings[key as keyof VoiceConfig] !== value));
            return { edits: active.source.voiceEdits(active.site, changes) };
        };
    }

    function setupLibrary(active: Session, library: SampleLibrary) {
        const alias = field('Library alias', library.alias);
        const index = field('Index URL', library.index);
        const digest = field('Index SHA-256', library.sha256);
        const mirrors = field('Mirror URLs, one per line', library.mirrors?.join('\n') ?? '', 'textarea');
        const impact = document.createElement('p');
        const names = [...new Set(active.source.libraryReferences(library.alias).map(reference => reference.name))];
        impact.textContent = names.length
            ? 'Uses this library: ' + names.join(', ') + '. Renaming the alias updates those preset references.'
            : 'This library has no literal preset references.';
        body.append(alias.wrapper, index.wrapper, digest.wrapper, mirrors.wrapper, impact);
        const fixedAssets = !host.canEditLibrary();
        if (fixedAssets) {
            for (const { control } of [index, digest, mirrors]) control.readOnly = true;
            alias.control.readOnly = library.alias === 'ProjectSamples';
            status.textContent = 'This archive retains the published sample files and their pin. ' +
                (alias.control.readOnly ? 'ProjectSamples is reserved for sample imports.' : 'You can rename the alias.');
        }
        getEdits = async () => {
            const next: SampleLibrary = { alias: alias.control.value.trim(), index: index.control.value.trim(),
                sha256: digest.control.value.trim().toLowerCase(), mirrors: mirrors.control.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean) };
            if (!/^[\w-]{1,64}$/.test(next.alias) || !/^[a-f0-9]{64}$/.test(next.sha256)) {
                throw Error('Enter a library alias and a 64-character SHA-256 digest.');
            }
            if (!next.index || ![next.index, ...next.mirrors!].every(value => {
                const url = new URL(value, document.baseURI);
                return !url.username && !url.password && (url.protocol === 'https:' || url.origin === location.origin);
            })) throw Error('Use an HTTPS index URL or a relative URL on this site.');
            if (next.alias !== library.alias && active.libraries.some(item => item.alias === next.alias)) {
                throw Error('That library alias is already in use.');
            }
            const edits = active.source.changeLibrary(active.site, next);
            const indexChanged = next.index !== library.index || next.sha256 !== library.sha256
                || next.mirrors!.join('\n') !== (library.mirrors ?? []).join('\n');
            if (fixedAssets && (indexChanged || (alias.control.readOnly && next.alias !== library.alias))) {
                throw Error('This change requires editing the sample archive.');
            }
            if (indexChanged) {
                status.textContent = 'Verifying the pinned library…';
                await host.listLibrary(next, [], true);
                const libraries = active.libraries.map(item => item.alias === library.alias ? next : item);
                for (const name of names) await host.describePreset(next.alias + name.slice(library.alias.length), libraries);
            }
            return { edits, renamedLibrary: next.alias === library.alias ? undefined : library.alias };
        };
    }

    function setupPreset(active: Session, reference: string | undefined) {
        if (!reference) {
            status.textContent = 'This preset is computed. Edit the expression in Code.';
            apply.disabled = true;
            return;
        }
        const selected = field('Preset reference', reference);
        const library = document.createElement('select');
        library.add(new Option('Configured catalog', ''));
        for (const item of active.libraries) library.add(new Option(item.alias, item.alias));
        library.value = active.libraries.find(item => reference.startsWith(item.alias + '/'))?.alias ?? '';
        const libraryLabel = document.createElement('label');
        libraryLabel.append('Browse library', library);
        const options = document.createElement('select');
        const optionsLabel = document.createElement('label');
        optionsLabel.append('Available presets and folders', options);
        const path: string[] = [];
        const result = document.createElement('p');
        result.setAttribute('role', 'status');
        let request = 0;
        const catalog = button('Browse configured catalog', () => host.browseCatalog(name => {
            if (session === active) {
                selected.control.value = name;
                selected.control.focus();
            }
        }));
        const choose = button('Choose entry', () => {
            const item = entries[Number(options.value)];
            if (!item) return;
            if (item.type === 'index') {
                path.push(item.name);
                void browse();
            } else {
                selected.control.value = [library.value, ...path, item.name].join('/');
                selected.control.focus();
            }
        });
        const back = button('Back to parent folder', () => { path.pop(); void browse(); });
        let entries: IndexEntry[] = [];
        async function browse() {
            const id = ++request;
            const item = active.libraries.find(value => value.alias === library.value);
            catalog.hidden = Boolean(item);
            optionsLabel.hidden = choose.hidden = !item;
            back.hidden = !item || !path.length;
            options.replaceChildren();
            entries = [];
            choose.disabled = true;
            result.textContent = '';
            if (!item) return;
            result.textContent = 'Loading ' + [item.alias, ...path].join(' / ') + '…';
            try {
                const loaded = await host.listLibrary(item, [...path]);
                if (session !== active || request !== id) return;
                entries = loaded;
                for (const [index, entry] of entries.entries()) {
                    options.add(new Option(entry.name + (entry.type === 'index' ? ' (folder)' : ''), String(index)));
                }
                choose.disabled = !entries.length;
                result.textContent = entries.length ? String(entries.length) + ' entries available.' : 'No entries in this folder.';
            } catch (error) {
                if (session === active && request === id) result.textContent = String(error);
            }
        }
        library.onchange = () => { path.length = 0; void browse(); };
        body.append(selected.wrapper, libraryLabel, catalog, optionsLabel, choose, back, result);
        void browse();
        getEdits = async () => {
            const next = selected.control.value.trim();
            if (!next) throw Error('Choose a preset.');
            if (next === reference) return { edits: [] };
            status.textContent = 'Checking the preset…';
            const descriptor = await host.describePreset(next, active.libraries);
            const aliases = active.site.binding ? active.source.kitAliases(active.site.binding) : {};
            const voices = kitVoices(descriptor);
            const unresolved = Object.entries(aliases).filter(([, hit]) => hit.voice_id
                ? !voices.some(voice => voice.id === hit.voice_id && voice.note === hit.midi)
                : !voices.some(voice => voice.note === hit.midi));
            if (unresolved.length) throw Error('Review the kit upgrade in Instruments and Effects before changing voices for ' +
                unresolved.map(([name]) => name).join(', ') + '.');
            return { edits: active.source.changePresetReference(active.site, next) };
        };
    }

    async function save() {
        const active = session;
        if (!active || busy) return;
        if (model.getValue() !== active.text) {
            status.textContent = 'Code changed. Cancel and reopen this configuration before applying.';
            return;
        }
        busy = true;
        apply.disabled = true;
        // Keep validation actionable before making the draft inert during a catalog request.
        const pending = getEdits();
        if (active.site.kind === 'library' || active.site.kind === 'preset') body.inert = true;
        try {
            const { edits, renamedLibrary } = await pending;
            if (session !== active) return;
            if (model.getValue() !== active.text) throw Error('Code changed. Cancel and reopen this configuration before applying.');
            if (edits.length && !host.apply(edits, active.site.label + ' updated.', renamedLibrary)) {
                throw Error('The source edit could not be applied. Review the source error.');
            }
            close(true);
        } catch (error) {
            if (session === active) status.textContent = String(error);
        } finally {
            if (session === active) {
                busy = false;
                apply.disabled = false;
                body.inert = false;
            }
        }
    }

    const folded = (line: number) => editor.getTopForLineNumber(line + 1) <= editor.getTopForLineNumber(line);
    function paintFoldButton(toggle: HTMLButtonElement, closed: boolean, foldedLabel: string) {
        toggle.setAttribute('aria-expanded', String(!closed));
        toggle.textContent = closed ? foldedLabel : '▾';
    }

    function refreshFoldButtons() {
        for (const { toggle, delimiters, line } of lineFolds) {
            const closed = folded(line);
            paintFoldButton(toggle, closed, '▸ …');
            for (const delimiter of delimiters) delimiter.hidden = !closed;
        }
    }

    const inlineClosed = ({ key }: InlineFold) => inlineOverrides.get(key) ?? foldInlineByDefault;
    function refreshInlineFolds() {
        const decorations: monaco.IModelDeltaDecoration[] = [];
        for (const group of inlineFolds.values()) {
            for (const fold of group) {
                const closed = inlineClosed(fold);
                paintFoldButton(fold.toggle, closed, '▸');
                if (closed) decorations.push({ range: fold.range, options: {
                    inlineClassName: 'configuration-fold-hidden',
                    inlineClassNameAffectsLetterSpacing: true,
                    before: { content: ' … ', cursorStops: monaco.InjectedTextCursorStops.None },
                } });
            }
        }
        inlineDecorations.set(decorations);
    }

    function setInlineFolding(closed: boolean) {
        foldInlineByDefault = closed;
        inlineOverrides.clear();
        refreshInlineFolds();
    }

    function foldButton(site: SoundConfiguration, action: () => void) {
        const toggle = button('▾', action);
        toggle.setAttribute('aria-label', 'Source for ' + site.label);
        toggle.title = 'Source for ' + site.label;
        return toggle;
    }

    function refresh(sites: SoundConfiguration[]) {
        for (const widget of widgets) editor.removeContentWidget(widget);
        widgets = [];
        lineFolds = [];
        inlineFolds.clear();
        const byLine = new Map<number, SoundConfiguration[]>();
        for (const site of sites) {
            const line = model.getPositionAt(site.start).lineNumber;
            const group = byLine.get(line) ?? [];
            group.push(site);
            byLine.set(line, group);
        }
        const source = model.getValue();
        for (const [line, group] of byLine) {
            const lineEnd = model.getOffsetAt({ lineNumber: line, column: model.getLineMaxColumn(line) });
            const inlineGroup: InlineFold[] = [];
            const widgetNode = document.createElement('div');
            const node = document.createElement('span');
            node.className = 'configuration-inline';
            // Monaco controls the widget root's display. Keep inline layout on its child.
            widgetNode.append(node);
            // Monaco also handles Enter and Space for editing. Keep activation on the focused inline button.
            node.onkeydown = event => {
                if (!(event.target instanceof HTMLButtonElement) || !['Enter', ' '].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) event.target.click();
            };
            for (const site of group) {
                if (model.getPositionAt(site.end).lineNumber > line) {
                    const disclose = foldButton(site, () => {
                        editor.trigger('songwalker-config', folded(line) ? 'editor.unfold' : 'editor.fold', { selectionLines: [line - 1] });
                    });
                    const { opening, closing } = configurationFoldDelimiters(source, site, lineEnd);
                    const delimiters: HTMLSpanElement[] = [];
                    const appendDelimiter = (text: string, side: 'opening' | 'closing') => {
                        if (!text) return;
                        const delimiter = document.createElement('span');
                        delimiter.className = 'configuration-fold-delimiter';
                        delimiter.dataset.foldDelimiter = side;
                        delimiter.textContent = text;
                        delimiter.setAttribute('aria-hidden', 'true');
                        delimiters.push(delimiter);
                        node.append(delimiter);
                    };
                    appendDelimiter(opening, 'opening');
                    node.append(disclose);
                    appendDelimiter(closing, 'closing');
                    lineFolds.push({ toggle: disclose, delimiters, line });
                } else {
                    const interior = inlineInstrumentFold(source, site);
                    if (interior) {
                        const start = model.getPositionAt(interior.start);
                        const end = model.getPositionAt(interior.end);
                        const toggle = foldButton(site, () => {
                            inlineOverrides.set(fold.key, !inlineClosed(fold));
                            refreshInlineFolds();
                        });
                        const fold: InlineFold = { toggle, key: site.label + ':' + inlineGroup.length + ':' + line,
                            range: { startLineNumber: line, startColumn: start.column, endLineNumber: line, endColumn: end.column } };
                        inlineGroup.push(fold);
                        node.append(toggle);
                    }
                }
                const edit = button('⚙', () => open(site));
                edit.setAttribute('aria-label', 'Edit ' + site.label);
                edit.title = 'Edit ' + site.label;
                node.append(edit);
            }
            const widget: monaco.IContentWidget = {
                getId: () => 'songwalker.configuration.' + line,
                getDomNode: () => widgetNode,
                getPosition: () => ({ position: { lineNumber: line, column: model.getLineMaxColumn(line) }, preference: [0] }),
            };
            if (inlineGroup.length) inlineFolds.set(line, inlineGroup);
            widgets.push(widget);
            editor.addContentWidget(widget);
        }
        refreshFoldButtons();
        refreshInlineFolds();
    }

    const folds = editor.onDidChangeHiddenAreas(refreshFoldButtons);
    const caret = editor.onDidChangeCursorPosition(({ position }) => {
        if (!editor.hasTextFocus()) return;
        const fold = inlineFolds.get(position.lineNumber)?.find(entry => inlineClosed(entry) &&
            position.column >= entry.range.startColumn && position.column < entry.range.endColumn);
        if (!fold) return;
        inlineOverrides.set(fold.key, false);
        refreshInlineFolds();
    });
    const command = editor.addAction({
        id: 'songwalker.editConfiguration', label: 'Edit configuration at cursor',
        keybindings: [KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Enter],
        contextMenuGroupId: 'navigation',
        run: () => {
            const cursor = editor.getPosition();
            if (!cursor) return;
            const sites = host.current()?.source.configurations() ?? [];
            const at = model.getOffsetAt(cursor);
            const site = sites.find(item => item.start <= at && item.end >= at) ?? sites.find(item =>
                model.getPositionAt(item.start).lineNumber === cursor.lineNumber);
            if (site) open(site);
        },
    });
    editor.onDidDispose(() => {
        close(false);
        document.removeEventListener('workspacechange', onWorkspaceChange);
        folds.dispose();
        caret.dispose();
        command.dispose();
    });
    return { currentSession, refreshLayout, refresh, close, open, setInlineFolding };
}
