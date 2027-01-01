import type { SongCatalog, SongDisplay } from 'songwalker-js';

export type ProjectTrack = {
    id: string;
    title: string;
    artist?: string;
    tags?: string[];
    url: string;
    playlists?: string[];
    duration_ms?: number;
};

type PlayResult = { ok: boolean; error?: string; superseded?: boolean };
type MediaState = { active?: boolean; playing?: boolean; following?: boolean; url?: string };
type StartOptions = { owner: HTMLElement; volume?: number; onended?: () => void };
type MediaElement = { paused: boolean; currentTime: number; duration: number; currentSrc?: string };
type MediaController = {
    play(url: string, options: StartOptions): Promise<PlayResult>;
    pause(): unknown;
    resume(): unknown;
    stop(): unknown;
    seek(ms: number): unknown;
    setVolume(volume: number): unknown;
    getVolume(): number;
    isActiveFor(owner: HTMLElement, url?: string): boolean;
    getState(): MediaState;
    getElement(): MediaElement | null;
    getPositionMs(): number;
    subscribe(listener: () => void): () => void;
    preload?(url: string, options?: unknown): unknown;
};
type MusicPlayer = HTMLElement & {
    musicReady: Promise<void>;
    getPlaybackAnalyser(): AnalyserNode | null;
    beforeTrackChange: () => boolean | Promise<boolean>;
    hasUnsavedProject: () => boolean;
    currentTrack(): ProjectTrack | null;
    playTracks(tracks: ProjectTrack[], index?: number): Promise<PlayResult> | undefined;
    playTrack(track: ProjectTrack, options?: { sameDocument: boolean }): Promise<PlayResult> | undefined;
    addTracks(tracks: ProjectTrack[]): void;
    togglePlayback(): void;
    setListeningVolume(gain: number): void;
    setProjectTracks(tracks: ProjectTrack[]): void;
};

type ProjectEngine = {
    play(url: string, stillCurrent: () => boolean): Promise<boolean>;
    pause(): void;
    resume(): Promise<unknown>;
    stop(): void;
    seek(seconds: number): Promise<unknown>;
    volume(gain: number): void;
};

const root = globalThis as typeof globalThis & {
    ClevertreeMediaController?: MediaController;
};

const prefix = 'songwalker:';
// The pinned ct-music component stores a record even when a listener clears their queue.
const queueStorageKey = 'clevertree.music.queue.v1';

function hasSavedQueue() {
    try { return localStorage.getItem(queueStorageKey) !== null; }
    catch { return false; }
}
export function projectTrack(kind: string, id: string, title: string, catalog?: SongCatalog): ProjectTrack {
    const url = prefix + kind + '/' + encodeURIComponent(id);
    return {
        id: url, title: catalog?.title || title, artist: catalog?.artist, tags: catalog?.tags, url,
        playlists: [kind === 'example' ? 'SongWalker Examples' : 'My Songs'],
    };
}

let loading: Promise<void> | undefined;
function loadScript(path: string) {
    return new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = new URL('./shared-music/' + path, document.baseURI).href;
        script.onload = () => resolve();
        script.onerror = () => reject(Error('Could not load the Music player assets.'));
        document.head.append(script);
    });
}

async function loadAssets() {
    if (!root.ClevertreeMediaController) await loadScript('media-controller.js');
    for (const name of ['music-capabilities', 'music-core', 'music-channel', 'music-library',
        'music-local', 'music-vgm', 'music-soulseek', 'music-output', 'music-studio', 'ct-music']) {
        await loadScript(name + '.js');
    }
    await customElements.whenDefined('ct-music');
}

export async function mountSharedPlayer(host: HTMLElement, engine: ProjectEngine, options: {
    beforeTrackChange: MusicPlayer['beforeTrackChange'];
    hasUnsavedProject: MusicPlayer['hasUnsavedProject'];
    change(state: MediaState): void;
    themeChanged?(theme: HTMLElement): void;
    editCurrent(): void;
    initialQueue?: ProjectTrack[];
}) {
    loading ??= loadAssets();
    await loading;
    const media = root.ClevertreeMediaController!;
    const listeners = new Set<() => void>();
    let active: { url: string; options: StartOptions } | undefined;
    let request = 0;
    let level = media.getVolume();
    let now: { playing: boolean; position: number; duration: number; display?: SongDisplay } =
        { playing: false, position: 0, duration: 0 };
    let publishedDisplay = '';
    const notify = () => {
        for (const listener of listeners) listener();
        options.change(controller.getState());
    };
    function stopProject() {
        if (!active) return;
        active = undefined;
        engine.stop();
    }
    const controller: MediaController = {
        ...media,
        async play(url, options) {
            const id = ++request;
            stopProject();
            if (!url.startsWith(prefix)) return media.play(url, options);
            media.stop();
            active = { url, options };
            now = { playing: false, position: 0, duration: 0 };
            engine.volume(options.volume ?? level);
            try {
                if (!await engine.play(url, () => id === request)) {
                    if (id !== request) return { ok: false, superseded: true };
                    stopProject();
                    notify();
                    return { ok: false, error: 'SongWalker project could not play.' };
                }
                return id === request ? { ok: true } : { ok: false, superseded: true };
            } catch (error) {
                if (id !== request) return { ok: false, superseded: true };
                stopProject();
                notify();
                return { ok: false, error: String(error) };
            }
        },
        pause() { return active ? engine.pause() : media.pause(); },
        resume() {
            if (!active) return media.resume();
            return now.duration > 0 && now.position >= now.duration - 0.001
                ? controller.play(active.url, active.options) : engine.resume();
        },
        stop() {
            ++request;
            if (!active) return media.stop();
            stopProject();
            notify();
        },
        seek(ms) { return active ? engine.seek(ms / 1000) : media.seek(ms); },
        setVolume(gain) {
            level = gain;
            if (active) return engine.volume(gain);
            return media.setVolume(gain);
        },
        getVolume() { return level; },
        getState() {
            return active ? { active: true, playing: now.playing, url: active.url } : media.getState();
        },
        getElement() {
            return active ? { paused: !now.playing, duration: now.duration, currentTime: now.position, currentSrc: active.url }
                : media.getElement();
        },
        getPositionMs() { return active ? now.position * 1000 : media.getPositionMs(); },
        isActiveFor(owner, url) {
            return active ? active.options.owner === owner && (!url || url === active.url) : media.isActiveFor(owner, url);
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        preload(url, options) {
            if (!url.startsWith(prefix)) return media.preload?.(url, options);
        },
    };
    media.subscribe(() => { if (!active) notify(); });
    root.ClevertreeMediaController = controller;
    const player = document.createElement('ct-music') as MusicPlayer;
    player.setAttribute('layout', 'player');
    player.setAttribute('data-host-visualizer', '');
    player.setAttribute('open', 'embed');
    player.setAttribute('studio', 'songwalker-media-studio');
    player.beforeTrackChange = options.beforeTrackChange;
    player.hasUnsavedProject = options.hasUnsavedProject;
    host.replaceChildren(player);
    if (document.body.dataset.siteWorkspace === 'player') {
        const root = document.documentElement;
        const syncTheme = () => {
            for (const attr of ['data-theme', 'data-ct-theme']) {
                const value = player.getAttribute(attr);
                if (value) root.setAttribute(attr, value);
                else root.removeAttribute(attr);
            }
            for (const property of Array.from(player.style)) {
                if (property.startsWith('--ct-')) root.style.setProperty(property, player.style.getPropertyValue(property));
            }
            for (const property of Array.from(root.style)) {
                if (property.startsWith('--ct-') && !player.style.getPropertyValue(property)) root.style.removeProperty(property);
            }
            options.themeChanged?.(root);
        };
        new MutationObserver(syncTheme).observe(player, {
            attributes: true, attributeFilter: ['data-theme', 'data-ct-theme', 'style'],
        });
        syncTheme();
    }
    await player.musicReady;
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.id = 'song-player-edit';
    edit.className = 'ct-btn ct-icon';
    edit.setAttribute('aria-label', 'Edit current song');
    edit.setAttribute('aria-controls', 'panel-editor');
    edit.title = 'Edit current song';
    edit.innerHTML = '<svg aria-hidden="true"><use href="/editor-icons.svg#edit"></use></svg>';
    edit.onclick = options.editCurrent;
    player.querySelector('.ct-music-top')?.append(edit);
    function updateDisplay() {
        if (!active || !now.display) {
            publishedDisplay = '';
            return;
        }
        const track = player.currentTrack();
        const title = now.display.title || track?.title || '';
        const artist = now.display.artist ?? track?.artist ?? '';
        const details = now.display.description ?? '';
        const titleNode = player.querySelector<HTMLElement>('[data-ct="now"]:not(.is-error):not(.is-status)');
        const artistNode = player.querySelector<HTMLElement>('[data-ct="artist"]');
        if (titleNode && title && titleNode.textContent !== title) titleNode.textContent = title;
        if (artistNode && artistNode.textContent !== artist) artistNode.textContent = artist;
        if (titleNode && titleNode.title !== details) titleNode.title = details;
        const key = JSON.stringify([active.url, title, artist, details]);
        if (publishedDisplay !== key && 'mediaSession' in navigator && typeof MediaMetadata === 'function') {
            navigator.mediaSession.metadata = new MediaMetadata({
                title, artist, artwork: navigator.mediaSession.metadata?.artwork ?? [],
            });
            publishedDisplay = key;
        }
    }

    if (options.initialQueue?.length && !player.currentTrack() && !hasSavedQueue()) {
        player.addTracks(options.initialQueue);
    }
    return {
        player,
        controls: controller,
        projectActive: () => Boolean(active),
        update(state: typeof now, ended: boolean) {
            if (!active) return;
            const finished = active;
            now = state;
            notify();
            updateDisplay();
            if (ended && active === finished) finished.options.onended?.();
        },
    };
}
