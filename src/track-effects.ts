import type { Assignment, Edit, Inspection, PlottedNote, Track } from './song-edit';

type Context = { song: Inspection; track: Track; source: string; offset: (byte: number) => number; note?: PlottedNote };
type Host = { current: () => Context | undefined; reveal: (range: EditRange) => void; apply: (edit: Edit) => boolean };
type EditRange = Pick<Edit, 'start' | 'end'>;

const byId = <T extends HTMLElement>(id: string) => document.getElementById('song-track-effect-' + id) as T;

function initialChain(track: Track) {
    for (const statement of track.body) {
        if (statement.NoteEvent || statement.Chord || statement.Rest || statement.TrackCall ||
            statement.ForLoop || statement.Assignment?.target === 'track.effects.push') break;
        if (statement.Assignment?.target === 'track.effects') return statement.Assignment;
    }
}

function definitions(song: Inspection) {
    return song.program.statements.flatMap(({ ConstDecl }) => {
        const type = ConstDecl?.value.FunctionCall?.function;
        return ConstDecl && (type === 'Delay' || type === 'Reverb' || type === 'Compressor') ? [{ name: ConstDecl.name, type }] : [];
    });
}

export function mountTrackEffects(host: Host) {
    const fieldset = byId<HTMLFieldSetElement>('fields');
    const context = byId('context');
    const playing = byId('playing');
    const chain = byId<HTMLOListElement>('chain');
    const choice = byId<HTMLSelectElement>('choice');
    const append = byId<HTMLButtonElement>('add');
    const clear = byId<HTMLButtonElement>('clear');
    const apply = byId<HTMLButtonElement>('apply');
    const reveal = byId<HTMLButtonElement>('source');
    const status = byId('status');
    let previousSource: string | undefined;
    let previousTrack: string | undefined;
    let original: Assignment | undefined;
    let saved: string[] = [];
    let draft: string[] = [];
    let named = new Set<string>();
    let editable = false;

    function rowButton(label: string, name: string, action: () => void, disabled = false) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.setAttribute('aria-label', label + ' ' + name);
        button.disabled = disabled;
        button.onclick = action;
        return button;
    }

    function render(focus?: number) {
        chain.replaceChildren();
        for (const [index, name] of draft.entries()) {
            const item = document.createElement('li');
            item.tabIndex = -1;
            const label = document.createElement('span');
            label.textContent = name;
            const move = (to: number) => {
                [draft[index], draft[to]] = [draft[to], draft[index]];
                render(to);
            };
            item.append(label,
                rowButton('Move up', name, () => move(index - 1), index === 0),
                rowButton('Move down', name, () => move(index + 1), index === draft.length - 1),
                rowButton('Remove', name, () => { draft.splice(index, 1); render(Math.min(index, draft.length - 1)); }));
            chain.append(item);
        }
        if (focus !== undefined) {
            (chain.children[focus] as HTMLElement | undefined ?? choice).focus({ preventScroll: true });
        }
        choice.disabled = !editable || !choice.options.length;
        append.disabled = choice.disabled || draft.length >= 8;
        clear.disabled = !editable || draft.length === 0;
        apply.disabled = !editable || (draft.length === saved.length && draft.every((name, index) => name === saved[index]));
    }

    function refresh() {
        const current = host.current();
        fieldset.hidden = !current;
        if (!current) return;
        const route = current.note?.state?.effect_route;
        const stages = route === undefined ? undefined : current.song.score.events.find(({ kind }) =>
            kind.EffectRoute?.id === route)?.kind.EffectRoute?.effects;
        const labels = stages?.map(effect => {
            if (effect.Sidechain) return 'Compressor keyed by ' + effect.Sidechain.bus;
            if (effect.Compressor) return 'Compressor';
            return effect.Delay ? 'Delay' : 'Reverb';
        });
        const send = current.note?.state?.send;
        playing.textContent = current.note
            ? 'Selected note · ' + (labels?.join(' → ') || 'Dry') + (send ? ' · Sends to ' + send : '')
            : '';

        if (previousSource === current.source && previousTrack === current.track.name) return;
        previousSource = current.source;
        previousTrack = current.track.name;
        original = initialChain(current.track);
        const available = definitions(current.song);
        named = new Set(available.map(effect => effect.name));
        const entries = original?.value.Array;
        editable = !original || Boolean(entries?.every(effect => effect.Identifier && named.has(effect.Identifier)));
        saved = editable ? entries?.flatMap(effect => effect.Identifier ? [effect.Identifier] : []) ?? [] : [];
        draft = [...saved];
        choice.replaceChildren(...available.map(effect => new Option(effect.name + ' · ' + effect.type, effect.name)));
        context.textContent = current.track.name + '() · edits apply to the initial chain of every call to this function.';
        status.textContent = !editable
            ? 'Edit this chain in Code. The visual editor accepts chains of named effects.'
            : saved.length === 0 && !available.length
                ? 'Define a named Compressor, Delay, or Reverb in Code to add it here.'
                : '';
        render();
    }

    append.onclick = () => {
        if (!editable || !named.has(choice.value) || draft.length >= 8) return;
        draft.push(choice.value);
        render();
        status.textContent = choice.value + ' appended to the draft.';
    };
    clear.onclick = () => {
        draft = [];
        render();
        status.textContent = 'Initial chain cleared in the draft.';
    };
    reveal.onclick = () => {
        const current = host.current();
        if (!current) return;
        const span = original ?? current.track.body.find(({ Assignment }) => Assignment?.target === 'track.effects.push')?.Assignment ?? current.track;
        host.reveal({ start: current.offset(span.span_start), end: current.offset(span.span_end) });
    };
    apply.onclick = () => {
        const current = host.current();
        if (!current || !editable || current.source !== previousSource || current.track.name !== previousTrack) return;
        const assignment = 'track.effects = [' + draft.join(', ') + ']';
        const start = original ? current.offset(original.span_start) : current.source.indexOf('{', current.offset(current.track.span_start)) + 1;
        if (!original && start <= 0) return;
        const edit = original ? { start, end: current.offset(original.span_end), text: assignment }
            : { start, end: start, text: '\n    ' + assignment + ';\n' };
        if (host.apply(edit)) {
            status.textContent = 'Initial effect chain applied.';
            reveal.focus();
        }
    };
    return { refresh };
}
