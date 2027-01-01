import { readWorkspacePreference, saveWorkspacePreference } from './workspace-tabs';

const apiBase = 'https://api.clevertree.chat';
const roomBase = apiBase + '/fronts/room/';
const roomChannel = new Set(['#songwalker', '#snesology']);

type ChatRoom = { destroy(): void };
type RoomLibrary = { mount(host: HTMLElement, options: Record<string, unknown>): ChatRoom };

const loadedAssets = new Map<string, Promise<void>>();
function loadAsset(file: string, style = false) {
    const existing = loadedAssets.get(file);
    if (existing) return existing;
    const pending = new Promise<void>((resolve, reject) => {
        const element = style ? document.createElement('link') : document.createElement('script');
        if (element instanceof HTMLLinkElement) {
            element.rel = 'stylesheet';
            element.href = roomBase + file;
        } else element.src = roomBase + file;
        const timeout = window.setTimeout(fail, 15_000);
        function fail() {
            window.clearTimeout(timeout);
            element.remove();
            reject(new Error('Chat assets could not be loaded.'));
        }
        element.onerror = fail;
        element.onload = () => {
            window.clearTimeout(timeout);
            resolve();
        };
        document.head.append(element);
    }).catch(error => {
        loadedAssets.delete(file);
        throw error;
    });
    loadedAssets.set(file, pending);
    return pending;
}

async function loadRoom() {
    await Promise.all([
        loadAsset('tokens.css', true),
        loadAsset('themes/index.css', true),
        loadAsset('clevertree-room.css?v=chatif2', true),
    ]);
    await loadAsset('context-tags.js');
    await loadAsset('clevertree-room.js?v=chatif2');
    const library = (window as Window & { CleverTreeRoom?: RoomLibrary }).CleverTreeRoom;
    if (!library) throw new Error('The shared chat client did not initialize.');
    return library;
}

export function mountStudioChat(openPrivateReview: () => void, openSettings: () => void) {
    const tab = document.querySelector<HTMLButtonElement>('#tab-chat')!;
    const enabledSetting = document.querySelector<HTMLInputElement>('#song-chat-enabled')!;
    const panel = document.getElementById('panel-chat')!;
    const host = document.getElementById('song-chat-room')!;
    const retry = document.querySelector<HTMLButtonElement>('#song-chat-retry')!;
    const status = document.getElementById('song-chat-status')!;
    const assistant = document.getElementById('song-chat-assistant')!;
    const channel = document.body.dataset.chatChannel ?? '';
    const title = channel === '#snesology' ? 'SNESology' : 'Songwalker';
    const review = document.querySelector<HTMLButtonElement>('#song-private-review')!;
    let active = false;
    let attempt = 0;
    let connection: ChatRoom | undefined;
    let readingPosition: { id: string; offset: number } | undefined;
    let readerObserver: MutationObserver | undefined;
    let assistantCheck: AbortController | undefined;

    async function checkAssistant() {
        const check = new AbortController();
        assistantCheck = check;
        try {
            // The service checks provider readiness before validating input.
            // An empty request cannot invoke a model or send a room message.
            const response = await fetch(apiBase + '/api/chat', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'text_complete' }), signal: check.signal,
            });
            const result: { error?: string } = await response.json();
            if (check.signal.aborted) return;
            if (response.status === 503 && result.error === 'live_ai_disabled') {
                assistant.textContent = 'Public assistant replies are currently unavailable. You can still ask the community.';
            } else if (response.status === 400 && result.error === 'messages_or_prompt_required') {
                assistant.textContent = 'Send !question followed by your question to ask the room assistant in public.';
            }
        } catch { /* The public room works independently of the assistant. */ }
    }

    function recordReadingPosition(event: Event) {
        const history = event.target;
        if (!(history instanceof HTMLElement) || history.dataset.role !== 'history') return;
        const top = history.getBoundingClientRect().top;
        const line = [...history.querySelectorAll<HTMLElement>('.msg-line[data-msg-id]')]
            .find(item => item.getBoundingClientRect().bottom > top);
        readingPosition = line && history.scrollHeight - history.scrollTop - history.clientHeight > 24
            ? { id: line.dataset.msgId!, offset: line.getBoundingClientRect().top - top } : undefined;
    }
    host.addEventListener('scroll', recordReadingPosition, { capture: true });

    function close() {
        active = false;
        attempt++;
        readerObserver?.disconnect();
        assistantCheck?.abort();
        assistant.textContent = 'Use this room for public discussion and support.';
        connection?.destroy();
        connection = undefined;
        host.replaceChildren();
        status.textContent = '';
        retry.hidden = true;
    }

    async function open() {
        if (active || !roomChannel.has(channel)) return;
        active = true;
        const current = ++attempt;
        retry.hidden = true;
        status.textContent = 'Opening the public room…';
        try {
            const room = await loadRoom();
            if (attempt !== current) return;
            const surface = document.createElement('div');
            host.replaceChildren(surface);
            connection = room.mount(surface, {
                mode: 'embed',
                shell: 'web',
                channel,
                title,
                apiBase,
                lockChannel: true,
                showNetworker: false,
                mirrors: [apiBase.replace('https:', 'wss:') + '/api/chat/ws?topic=' + encodeURIComponent(channel.slice(1))],
            });
            status.textContent = '';
            void checkAssistant();
            if (readingPosition) {
                const { id, offset } = readingPosition;
                readerObserver = new MutationObserver(() => {
                    const history = surface.querySelector<HTMLElement>('[data-role="history"]');
                    const line = history?.querySelector<HTMLElement>('.msg-line[data-msg-id="' + CSS.escape(id) + '"]');
                    if (!history || !line) return;
                    history.scrollTop += line.getBoundingClientRect().top - history.getBoundingClientRect().top - offset;
                    readerObserver?.disconnect();
                });
                readerObserver.observe(surface, { childList: true, subtree: true });
            }
        } catch {
            if (attempt !== current) return;
            active = false;
            status.textContent = 'Chat could not connect. Try again.';
            retry.hidden = false;
        }
    }

    let visible = false;
    const visibility = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        sync();
    });
    visibility.observe(document.getElementById('studio')!);

    function sync() {
        const selected = visible && enabledSetting.checked && !tab.hidden && !panel.hidden && !document.hidden &&
            document.body.dataset.songActiveWorkspace === 'chat';
        if (selected) {
            if (retry.hidden) void open();
        } else if (active || !retry.hidden) close();
    }

    enabledSetting.checked = roomChannel.has(channel) && readWorkspacePreference('chat-enabled') !== 'off';
    tab.hidden = !enabledSetting.checked;
    enabledSetting.disabled = !roomChannel.has(channel);
    enabledSetting.onchange = () => {
        saveWorkspacePreference('chat-enabled', enabledSetting.checked ? 'on' : 'off');
        if (!enabledSetting.checked && document.body.dataset.songActiveWorkspace === 'chat') openSettings();
        tab.hidden = !enabledSetting.checked;
        sync();
    };
    retry.onclick = () => void open();
    review.onclick = openPrivateReview;
    if (new URLSearchParams(location.search).get('tab') === 'chat' && !tab.hidden && !location.hash) {
        requestAnimationFrame(() => tab.scrollIntoView({ block: 'nearest' }));
    }
    document.addEventListener('workspacechange', sync);
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', close);
    window.addEventListener('pageshow', sync);
    sync();
}
