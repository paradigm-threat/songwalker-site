import { initWasm, openSongArchive, SongDocument, SONG_ARCHIVE_LIMIT, PresetLoader, SongPresetPreparation, SongPlayer, type PresetDescriptor, type OpenSongArchive } from 'songwalker-js';
import { applySongSourceTheme, createSongSourceEditor } from './source-editor';
import { applyEdits, pitchName, plottedNotes, tuningForSamplePreview, type Inspection } from './song-edit';
import { SoundSource } from './sound-edit';
import { saveRackPreset, sourcePins } from './archive-samples';
import { mountPresetRackEditor } from './preset-rack-editor';
import { fieldControl } from './instrument-editor';
import { rackMidiRouter } from './rack-midi';
import { browserMidiHost, mountEmbeddedMidi, type EmbeddedMidiHost } from './embedded-midi';
import { midiSignal } from './midi-automation';
import './source-panel.css';

type Host = { save(data: Blob, filename: string): Promise<void>; midi?: EmbeddedMidiHost };

export function mountSongSourcePanel(container: HTMLElement, host: Host) {
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.sw,.swa';
    file.hidden = true;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'ct-btn';
    open.textContent = 'Open SongWalker file';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'ct-btn';
    save.textContent = 'Save song copy';
    save.disabled = true;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const surface = document.createElement('div');
    surface.style.minHeight = '16rem';
    surface.style.height = 'min(50vh, 32rem)';
    surface.hidden = true;
    const tools = document.createElement('div');
    tools.className = 'songwalker-source-actions';
    tools.append(open, save);
    surface.className = 'songwalker-source-surface';
    container.append(file, tools, status, surface);
    const rack = document.createElement('section');
    rack.className = 'songwalker-embedded-rack';
    rack.hidden = true;
    rack.setAttribute('aria-label', 'Preset rack');
    const label = document.createElement('label');
    const presets = document.createElement('select');
    label.append('Song preset ', presets);
    const controls = document.createElement('div');
    rack.append(label, controls);
    container.append(rack);
    const loader = new PresetLoader(new URL('.', document.baseURI).href);
    const preparation = new SongPresetPreparation(loader);
    const audition = new SongPlayer();
    const archives = new Map<string, Uint8Array | undefined>();
    let displayedPins = '';
    let rackRequest: AbortController | undefined;
    let redraw: ReturnType<typeof setTimeout> | undefined;
    let audio: AudioContext | undefined;
    let updateSelection: (() => void) | undefined;
    presets.onchange = () => updateSelection?.();

    const midiRouter = rackMidiRouter();
    const heldMidi = new Map<number, symbol>();
    let auditionMidi: ((data: Uint8Array) => void) | undefined;
    function stopMidiNotes() {
        heldMidi.clear();
        audition.clearNotePreview();
    }
    const midiHost = host.midi ?? browserMidiHost();
    const midi = midiHost && mountEmbeddedMidi(tools, midiHost, () => audition.unlock(), data => auditionMidi?.(data), stopMidiNotes);

    let editor: ReturnType<typeof createSongSourceEditor> | undefined;
    let archive: OpenSongArchive | undefined;
    let filename: string | undefined;
    let savedSource = '';
    let revision = 0;
    const root = document.documentElement;
    const theme = new MutationObserver(() => { if (editor) applySongSourceTheme(root); });
    theme.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-ct-theme', 'style'] });

    function stopPreview() {
        rackRequest?.abort();
        audition.stop();
        stopMidiNotes();
        midiRouter.clear();
        auditionMidi = undefined;
    }

    function scheduleRack() {
        if (redraw !== undefined) clearTimeout(redraw);
        redraw = setTimeout(refreshRack, 160);
    }

    function refreshRack() {
        if (redraw !== undefined) clearTimeout(redraw);
        redraw = undefined;
        const source = editor?.getValue();
        if (!source || !editor) return;
        stopPreview();
        rack.hidden = true;
        controls.replaceChildren();
        let document: SongDocument | undefined;
        try {
            // Archive includes change source locations. The focused rack needs locations in the open entry.
            if (archive && archive.playbackSource(source) !== source) return;
            document = new SongDocument(source);
            const song = document.inspection() as Inspection;
            const notes = plottedNotes(song);
            const sounds = new SoundSource(source, song, notes);
            const choices = sounds.configurations().filter(site => site.kind === 'preset' && site.binding?.preset);
            if (!choices.length) return;
            const selection = presets.value;
            const key = (site: typeof choices[number]) => site.binding?.name ?? String(site.start);
            presets.replaceChildren(...choices.map(site => new Option(site.label, key(site), false, key(site) === selection)));
            rack.hidden = false;
            updateSelection = () => {
                stopPreview();
                const site = choices.find(choice => key(choice) === presets.value);
                if (!site?.binding?.preset) return;
                const reference = site.binding.preset;
                const tuning = tuningForSamplePreview(song, notes, notes.find(note => note.instrument.preset_ref === reference));
                const original = archive;
                const request = new AbortController();
                rackRequest = request;
                controls.textContent = 'Opening preset…';
                const options = { libraries: song.libraries, baseUrl: globalThis.document.baseURI, ...original?.assetOptions(request.signal),
                    signal: request.signal };
                const assertCurrent = () => {
                    request.signal.throwIfAborted();
                    if (editor?.getValue() !== source || original !== archive) throw Error('The song changed. Reopen the preset.');
                };
                const stage = async (draft: PresetDescriptor) => {
                    assertCurrent();
                    const copy = await preparation.rackPresetFiles(reference, draft, options);
                    assertCurrent();
                    return saveRackPreset(source, original, song.libraries ?? [], reference, copy.preset, copy.files,
                        next => applyEdits(source, sounds.changePresetReference(site, next)));
                };
                const prepare = async (candidate: Awaited<ReturnType<typeof stage>>) => {
                    const next = openSongArchive(candidate.bytes);
                    try {
                        audio ??= new AudioContext({ sampleRate: audition.sampleRate });
                        loader.setAudioContext(audio);
                        const parsed = new SongDocument(next.playbackSource());
                        try {
                            const inspection = parsed.inspection() as Inspection;
                            const loaded = await preparation.prepare([candidate.reference], {
                                libraries: inspection.libraries, ...next.assetOptions(request.signal), fallback: 'require-sample',
                            });
                            if (loaded.substitutions.length) throw Error(loaded.substitutions[0].reason);
                            assertCurrent();
                            return loaded.json;
                        } finally { parsed.free(); }
                    } finally { next.free(); }
                };
                void preparation.describePreset(reference, options).then(descriptor => {
                    if (request.signal.aborted) return;
                    controls.replaceChildren();
                    midiRouter.select(descriptor, () => !request.signal.aborted, (node, parameter, value) =>
                        audition.setRackMidiParameter(reference, node, parameter, value));
                    let loadedMidi: Promise<string> | undefined;
                    auditionMidi = data => {
                        const event = midiSignal(data);
                        if (event) { midiRouter.consume(event); return; }
                        if (data.length < 3) return;
                        const [status, pitch, velocity] = data;
                        const command = status & 240;
                        if (command !== 144 && command !== 128 || pitch > 127 || velocity > 127) return;
                        if (command === 128 || !velocity) {
                            heldMidi.delete(pitch);
                            audition.releaseMidiNote(pitch);
                            return;
                        }
                        const key = Symbol();
                        heldMidi.set(pitch, key);
                        loadedMidi ??= (async () => {
                            audio ??= new AudioContext({ sampleRate: audition.sampleRate });
                            loader.setAudioContext(audio);
                            const result = await preparation.prepare([reference], { ...options, fallback: 'require-sample' });
                            if (result.substitutions.length) throw Error(result.substitutions[0].reason);
                            assertCurrent();
                            return result.json;
                        })();
                        void loadedMidi.then(json => {
                            if (heldMidi.get(pitch) === key && !request.signal.aborted) {
                                audition.midiNote(pitch, pitchName(pitch), velocity, '{"waveform":"triangle"}', tuning, { name: reference, json });
                            }
                        }).catch(error => {
                            loadedMidi = undefined;
                            if (heldMidi.get(pitch) === key) heldMidi.delete(pitch);
                            if (!request.signal.aborted) report(error);
                        });
                    };
                    mountPresetRackEditor(controls, {
                        descriptor,
                        learnMidi: midi ? (signal, accept) => {
                            if (!midi.connected() || request.signal.aborted) return false;
                            midiRouter.arm(signal, accept);
                            return true;
                        } : undefined,
                        save: async draft => {
                            const candidate = await stage(draft);
                            await prepare(candidate);
                            assertCurrent();
                            archives.set(sourcePins(source), original?.save(source));
                            archives.set(sourcePins(candidate.source), candidate.bytes);
                            const model = editor!.getModel()!;
                            editor!.pushUndoStop();
                            editor!.executeEdits('songwalker-rack', [{ range: model.getFullModelRange(), text: candidate.source }]);
                            editor!.pushUndoStop();
                            refreshRack();
                            presets.focus();
                        },
                        preview: async draft => {
                            await audition.unlock();
                            const candidate = await stage(draft);
                            const runtime = await prepare(candidate);
                            const score = 'const preview = loadPreset(' + JSON.stringify(candidate.reference) + '); Play(); track Play() { track.instrument = preview; C4@1 2 }';
                            await audition.playSource(score, runtime);
                            if (request.signal.aborted) audition.stop();
                        },
                    }, request.signal, fieldControl);
                }).catch(error => {
                    if (!request.signal.aborted) {
                        controls.textContent = '';
                        report(error);
                    }
                });
            };
            updateSelection();
        } catch {
            // A source edit can be incomplete. Save and the editor report compile errors.
        } finally {
            document?.free();
        }
    }

    function contentChanged() {
        const source = editor?.getValue();
        if (source === undefined) return;
        const key = sourcePins(source);
        if (key !== displayedPins && archives.has(key)) {
            const bytes = archives.get(key);
            const next = bytes && openSongArchive(bytes);
            archive?.free();
            archive = next;
            displayedPins = key;
        }
        scheduleRack();
    }

    async function openFile(selected: File) {
        if (editor && editor.getValue() !== savedSource && !confirm('Open another song and discard this draft?')) return;
        const request = ++revision;
        const packed = selected.name.toLowerCase().endsWith('.swa');
        if (!packed && !selected.name.toLowerCase().endsWith('.sw')) throw Error('Choose a .sw or .swa file.');
        if (selected.size > (packed ? SONG_ARCHIVE_LIMIT - 1 : 256 * 1024)) throw Error('This Songwalker file is too large.');
        await initWasm();
        const bytes = await selected.arrayBuffer();
        if (request !== revision) return;
        const next = packed ? openSongArchive(new Uint8Array(bytes)) : undefined;
        try {
            const source = next?.source() ?? new TextDecoder('utf-8', {fatal: true}).decode(bytes);
            new SongDocument(next?.playbackSource(source) ?? source).free();
            surface.hidden = false;
            if (!editor) {
                editor = createSongSourceEditor(surface, source);
                applySongSourceTheme(root);
                editor.onDidChangeModelContent(contentChanged);
            }
            archives.clear();
            displayedPins = sourcePins(source);
            editor.setValue(source);
            archive?.free();
            archive = next;
            refreshRack();
            savedSource = source;
            filename = selected.name;
            save.disabled = false;
            status.textContent = 'Opened ' + filename + '.';
            editor.focus();
        } catch (error) {
            next?.free();
            throw error;
        }
    }

    async function openUrl(raw: string) {
        const url = new URL(raw);
        if (url.protocol !== 'https:' || url.username || url.password || url.search || !/\.swa?$/i.test(url.pathname)) {
            throw Error('Choose a local Songwalker project file.');
        }
        const result = await fetch(url, { credentials: 'omit', redirect: 'error' });
        if (!result.ok || !result.body) throw Error('Could not open this project. Try opening a local copy.');
        const limit = url.pathname.toLowerCase().endsWith('.swa') ? SONG_ARCHIVE_LIMIT - 1 : 256 * 1024;
        const parts: Uint8Array<ArrayBuffer>[] = [];
        const reader = result.body.getReader();
        let length = 0;
        try {
            for (;;) {
                const next = await reader.read();
                if (next.done) break;
                length += next.value.byteLength;
                if (length > limit) {
                    await reader.cancel();
                    throw Error('The Songwalker project exceeds its file size limit.');
                }
                parts.push(next.value.slice());
            }
        } finally {
            reader.releaseLock();
        }
        await openFile(new File(parts, decodeURIComponent(url.pathname.split('/').at(-1)!)));
    }

    const report = (error: unknown) => { status.textContent = error instanceof Error ? error.message : String(error); };
    open.onclick = () => file.click();
    file.onchange = () => {
        const selected = file.files?.[0];
        file.value = '';
        if (selected) void openFile(selected).catch(report);
    };
    save.onclick = async () => {
        if (!editor || !filename || save.disabled) return;
        const source = editor.getValue();
        const request = revision;
        save.disabled = true;
        try {
            new SongDocument(archive?.playbackSource(source) ?? source).free();
            const data = archive ? new Blob([archive.save(source).slice().buffer]) : new Blob([source], {type:'text/plain'});
            const name = archive ? filename.replace(/\.sw$/i, '.swa') : filename;
            await host.save(data, name);
            if (request === revision) {
                savedSource = source;
                status.textContent = 'Saved ' + name + '.';
            }
        } catch (error) {
            if (request === revision) report(error);
        } finally {
            if (request === revision) save.disabled = false;
        }
    };

    return {
        openFile,
        openUrl,
        focus() { if (editor) editor.focus(); else open.focus(); },
        suspend() { midi?.stop(); stopPreview(); if (redraw !== undefined) clearTimeout(redraw); },
        resume() { if (editor) refreshRack(); },
        dispose() {
            revision++;
            theme.disconnect();
            midi?.stop();
            stopPreview();
            if (redraw !== undefined) clearTimeout(redraw);
            if (audio && audio.state !== 'closed') void audio.close().catch(() => {});
            const model = editor?.getModel();
            editor?.dispose();
            model?.dispose();
            archive?.free();
            container.replaceChildren();
        },
    };
}
