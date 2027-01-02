type Host = {
    samplerAnalysis: (review: boolean) => void;
    arranging: () => boolean;
    recording: () => boolean;
    showTab: (id: string, focus?: boolean) => void;
    showView: (id: string, focus?: boolean) => void;
    showCode: () => void;
    formatSource: () => void;
    browseSongProjects: (playlist: string) => void;
    codeOutline: () => Pick<Command, 'label' | 'run'>[];
};

type Command = {
    label: string;
    group: string;
    run: () => void;
    key?: string;
    scope?: 'arrange' | 'visual';
    control?: string;
    enabled?: () => boolean;
};

export function mountSongCommands(host: Host) {
    const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const panel = get('panel-commands');
    const query = get<HTMLInputElement>('song-command-query');
    const results = get('song-command-results');
    const launcher = get<HTMLButtonElement>('tab-commands');
    const reference = get('song-shortcuts');
    const status = get('song-command-status');
    let opener: HTMLElement | undefined;
    let previousTab = 'editor';
    const arranging = () => previousTab === 'editor' && host.arranging();

    function available(id: string) {
        const control = get(id);
        return Boolean(control && !control.matches(':disabled, [aria-disabled="true"]'));
    }
    function reveal(id: string) {
        const control = get(id);
        for (let parent = control?.parentElement; parent; parent = parent.parentElement) {
            if (parent instanceof HTMLDetailsElement) parent.open = true;
        }
        return control;
    }
    const click = (id: string) => () => { if (available(id)) reveal(id)?.click(); };
    const focus = (id: string) => () => { if (available(id)) reveal(id)?.focus(); };
    function choose(id: string, value: string) {
        const control = get<HTMLSelectElement>(id);
        control.value = value;
        control.dispatchEvent(new Event('change', { bubbles: true }));
    }
    function control(group: string, label: string, id: string, key?: string, scope?: Command['scope']): Command {
        return { label, group, key, scope, control: id, run: click(id), enabled: () => available(id) };
    }
    function arrange(label: string, id: string, key?: string, edit = false): Command {
        return {
            label, group: 'Arrange', key, scope: 'arrange', control: id,
            enabled: () => !edit || arranging() && available(id) && !host.recording(),
            run: () => { if (!arranging()) host.showView('arrange'); click(id)(); },
        };
    }
    function setting(label: string, id: string, act = click(id)): Command {
        return { label, group: 'MIDI and settings', run: () => { host.showTab('settings'); act(); } };
    }
    function library(label: string, id: string, act = click(id)): Command {
        return { label, group: 'Songs', run: () => { host.showTab('library'); act(); }, enabled: () => !host.recording() };
    }

    const commands: Command[] = [
        control('Transport', 'Play or pause', 'play-btn', 'Space', 'visual'),
        control('Transport', 'Stop', 'stop-btn', 'S'),
        arrange('Rewind', 'arrange-rewind', 'Home'),
        { label: 'Go to beat', group: 'Transport', key: 'G', run: () => {
            if (!arranging()) host.showView('arrange');
            focus('arrange-position')();
        } },
        control('Transport', 'Play from beginning', 'song-play-start'),
        control('Transport', 'Play from here', 'song-play-from', 'P'),
        { ...control('Transport', 'Play full mix', 'song-play-full'), enabled: () => !get('song-play-full').hidden },
        { label: 'Toggle visualizer dock', group: 'Views', run: click('song-visualizer-dock-toggle') },
        { label: 'Toggle piano dock', group: 'Views', run: click('song-piano-dock-toggle') },
        control('Transport', 'Audition selected track', 'song-audition'),
        control('Transport', 'Play selected call', 'song-play-call'),
        control('Transport', 'Loop selected call', 'song-loop-call'),
        control('Transport', 'Play first call of selected track', 'song-play-first-call'),
        control('Transport', 'Loop first call of selected track', 'song-loop-first-call'),
        { label: 'Set playback volume', group: 'Transport', run: focus('song-volume') },
        control('Recording', 'Start or finish recording', 'song-record', 'R'),
        control('Recording', 'Toggle recording quantize', 'song-record-quantize', 'Q'),
        control('Recording', 'Toggle MIDI Edit', 'song-midi-edit', 'D'),
        { label: 'Set MIDI note length quantization', group: 'Recording', run: focus('song-midi-length'),
            enabled: () => !get('song-midi-length-control').hidden },
        setting('Toggle recording count-in', 'song-record-countin'),
        setting('Toggle automation recording', 'song-midi-write'),
        setting('Connect MIDI device', 'song-midi-connect', () => {
            focus('song-midi-connect')();
            click('song-midi-connect')();
        }),
        setting('Open MIDI settings', 'song-midi-connect', () => get('song-midi-connect').focus()),
        setting('Select MIDI device', 'song-midi-input', focus('song-midi-input')),
        setting('MIDI Learn', 'song-midi-learn'),
        ...[['audition', 'MIDI Audition'], ['step', 'MIDI Step Entry'], ['replace', 'MIDI Replace']]
            .map(([value, label]) => setting(label, 'song-midi-mode', () => {
                choose('song-midi-mode', value);
                if (value !== 'audition') host.showView('tracker', true);
            })),
        ...[['arrange', 'Arrange', 'A'], ['tracker', 'Tracker', 'T'], ['piano', 'Piano Roll', 'N'],
            ['events', 'Event List', 'E']]
            .map(([id, label, key]) => ({ label: 'Show ' + label, key, group: 'Views', run: () => host.showView(id, true) })),
        { label: 'Focus Code', group: 'Views', key: 'C', run: host.showCode },
        { label: 'Show Instruments', group: 'Views', key: 'I', run: () => host.showTab('instruments', true) },
        { label: 'Show Player', group: 'Views', run: () => host.showTab('player', true) },
        { label: 'Analyze sampler waveform', group: 'Recording', run: () => host.samplerAnalysis(false), enabled: () => !host.recording() },
        { label: 'Insert notes from analysis', group: 'Recording', run: () => host.samplerAnalysis(true), enabled: () => !host.recording() },
        { label: 'Detect Notes', group: 'Recording', run: () => { host.showTab('editor'); click('song-detect-notes')(); }, enabled: () => !host.recording() },
        { label: 'Show Settings', group: 'Views', run: () => host.showTab('settings', true) },
        { label: 'Show Help', group: 'Views', run: () => host.showTab('help', true) },
        { label: 'Choose phrase to place', group: 'Arrange', run: () => {
            if (!arranging()) host.showView('arrange');
            focus('arrange-phrase')();
        } },
        arrange('Place phrase at position', 'arrange-place', 'Enter', true),
        arrange('Move selected clip to position', 'arrange-move', 'M', true),
        arrange('Set playhead at position', 'arrange-seek'),
        { label: 'Choose snap', group: 'Arrange', run: () => {
            if (!arranging()) host.showView('arrange');
            focus('arrange-snap')();
        } },
        arrange('Set loop start at playhead', 'arrange-set-a', '['),
        arrange('Set loop end at playhead', 'arrange-set-b', ']'),
        arrange('Toggle loop range', 'arrange-loop', 'L'),
        arrange('Clear loop range', 'arrange-clear-loop'),
        { label: 'Format SongWalker source', group: 'Edit', run: host.formatSource, enabled: () => !host.recording() },
        control('Edit', 'Undo', 'song-undo', 'Z', 'visual'),
        control('Edit', 'Redo', 'song-redo', 'Y', 'visual'),
        control('Edit', 'Add note', 'song-add'),
        { label: 'Edit selected note', group: 'Edit', run: focus('song-pitch'), enabled: () => available('song-note-apply') },
        control('Edit', 'Delete selected note', 'song-note-delete'),
        control('Edit', 'Add track', 'song-new-phrase'),
        control('Edit', 'Make selected clip unique', 'song-unique'),
        control('Edit', 'Open clip notes', 'song-clip-notes'),
        control('Edit', 'Edit clip instrument', 'song-clip-instrument'),
        control('Edit', 'Go to selected call in Code', 'song-clip-source'),
        control('Edit', 'Go to track function in Code', 'song-function-source'),
        control('Edit', 'Go to note in Code', 'song-note-source'),
        control('Edit', 'Fold instrument configuration', 'song-fold-settings'),
        control('Edit', 'Expand instrument configuration', 'song-expand-settings'),
        ...[['Project instruments', 'sound-tab-instruments'], ['Samples', 'sound-tab-samples'], ['Effects', 'sound-tab-effects']]
            .map(([label, id]) => ({ label, group: 'Sounds', run: () => { host.showTab('instruments'); click(id)(); focus(id)(); } })),
        { label: 'Select preview instrument', group: 'Sounds', run: () => {
            host.showTab('instruments');
            click('sound-tab-instruments')();
            document.querySelector<HTMLButtonElement>('#song-instrument-rack button')?.focus();
        } },
        control('Sounds', 'Preview selected instrument', 'song-preview-midi'),
        control('Sounds', 'Go to selected instrument code', 'song-preview-source'),
        control('Sounds', 'Import sample instrument', 'song-sample-import'),
        control('Sounds', 'Preview selected sample', 'song-sample-preview'),
        control('Sounds', 'Apply sample mapping', 'song-sample-confirm'),
        control('Sounds', 'Assign factory preset to track', 'song-factory-use'),
        control('Sounds', 'Append track effect', 'song-track-effect-add'),
        library('Browse presets', 'preset-btn'),
        library('New song', 'new-btn'),
        library('Open song or MIDI', 'open-btn'),
        library('Analyze audio file…', 'analyze-wave-btn'),
        document.body.dataset.siteWorkspace === 'player'
            ? { label: 'Browse SongWalker Examples', group: 'Songs', run: () => host.browseSongProjects('SongWalker Examples') }
            : library('Choose an example song', 'song-select', focus('song-select')),
        library('Save to My Songs', 'song-project-save'),
        ...(document.body.dataset.siteWorkspace === 'player'
            ? [{ label: 'Browse My Songs', group: 'Songs', run: () => host.browseSongProjects('My Songs') }]
            : [library('Choose a saved song', 'song-projects', focus('song-projects')),
                library('Play selected saved song', 'song-project-open')]),
        library('Export song or archive', 'save-btn'),
        library('Export WAV', 'export-btn'),
    ];

    const keyCodes: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight' };
    const direct = new Map(commands.filter(command => command.key).map(command =>
        [keyCodes[command.key!] ?? (command.key!.length === 1 ? 'Key' + command.key : command.key!), command] as const));
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const chord = (key: string) => key === 'Space' ? 'Space' : `${mac ? 'Option' : 'Alt'}+Shift+${key}`;
    const isFormShortcut = (element: Element | null) => Boolean(element?.closest('dialog, input, textarea, select, [contenteditable], [role=menu], .monaco-editor'));

    function render() {
        const search = query.value.trim().toLowerCase();
        const outline: Command[] = host.codeOutline().map(entry => ({ ...entry, group: 'Code outline' }));
        const matches = [...commands, ...outline].filter(command =>
            (command.label + ' ' + command.group).toLowerCase().includes(search));
        results.replaceChildren(...matches.map(command => {
            const row = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.disabled = command.enabled?.() === false;
            button.append(command.label);
            if (command.key) {
                const keys = document.createElement('kbd');
                keys.textContent = chord(command.key);
                button.append(keys);
            }
            button.onclick = () => {
                if (command.enabled?.() === false) return;
                host.showTab(previousTab, true);
                command.run();
            };
            row.append(button);
            return row;
        }));
        status.textContent = matches.length ? '' : 'No commands found.';
    }

    function open() {
        opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
        host.showTab('commands');
        query.focus();
    }
    function leave() {
        host.showTab(previousTab, true);
        if (opener?.isConnected && !opener.closest('[hidden]')) opener.focus();
        opener = undefined;
    }
    function workspaceChanged() {
        const tab = document.querySelector(
            '#song-editor[data-workspace-mode="studio"] #panel-studio > [role="tablist"] > [aria-selected="true"]',
        ) ?? document.querySelector('.workspace-navigation [aria-selected="true"]');
        if (tab === launcher) render();
        else if (tab) previousTab = tab.id.slice('tab-'.length);
    }
    document.addEventListener('workspacechange', workspaceChanged);
    workspaceChanged();
    launcher.addEventListener('click', () => { opener = undefined; query.focus(); });
    query.oninput = render;
    panel.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); leave(); return; }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' &&
            !(event.key === 'Enter' && document.activeElement === query)) return;
        const buttons = [...results.querySelectorAll<HTMLButtonElement>('button:enabled')];
        if (!buttons.length) return;
        event.preventDefault();
        if (event.key === 'Enter') { buttons[0].click(); return; }
        const index = buttons.findIndex(button => button === document.activeElement);
        if (event.key === 'ArrowUp' && index === 0) query.focus();
        else buttons[Math.min(buttons.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)))].focus();
    });
    window.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing || event.repeat) return;
        const target = event.target instanceof Element ? event.target : null;
        const modified = event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey;
        if (modified && event.code === 'KeyK') {
            event.preventDefault();
            if (!panel.hidden) leave();
            else if (!(target?.closest('dialog'))) open();
            return;
        }
        if (!panel.hidden || target?.closest('dialog') || isFormShortcut(target)) return;
        const space = event.code === 'Space' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
        if (space && (host.recording() || target?.closest('button, summary, a, [role=tab], #tracker-grid, #song-grid'))) return;
        const command = (modified || space) && direct.get(event.code);
        if (!command || command.enabled?.() === false || command.scope === 'arrange' && !arranging() ||
            command.scope === 'visual' && !target?.closest('#song-editor')) return;
        event.preventDefault();
        command.run();
    });
    launcher.setAttribute('aria-keyshortcuts', 'Alt+Shift+K');
    launcher.title = chord('K');
    for (const command of commands) {
        if (!command.control || !command.key) continue;
        const control = get(command.control);
        const hint = chord(command.key);
        control.setAttribute('aria-keyshortcuts', command.key === 'Space' ? 'Space' : 'Alt+Shift+' + command.key);
        control.title = control.title ? control.title + ' (' + hint + ')' : hint;
    }
    const list = document.createElement('dl');
    function binding(label: string, key: string) {
        const term = document.createElement('dt'), description = document.createElement('dd');
        term.textContent = label;
        description.textContent = key;
        list.append(term, description);
    }
    binding('Open Commands', chord('K'));
    binding('Code outline', 'Search for outline in Commands');
    for (const command of direct.values()) {
        binding(command.label, chord(command.key!) + (command.scope === 'arrange' ? ' in Arrange' :
            command.key === 'Space' ? ' outside editing controls' : ''));
    }
    binding('Play or pause from Code', mac ? 'Command+Enter' : 'Ctrl+Enter');
    reference.append(list);
}
