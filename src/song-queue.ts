export type QueueSong = { kind: 'example' | 'saved'; id: string; name: string };

export function mountSongQueue(start: (song: QueueSong) => Promise<boolean>) {
    const next = document.querySelector<HTMLButtonElement>('#song-queue-next')!;
    const clear = document.querySelector<HTMLButtonElement>('#song-queue-clear')!;
    const empty = document.querySelector<HTMLElement>('#song-queue-empty')!;
    const list = document.querySelector<HTMLOListElement>('#song-queue-list')!;
    const status = document.querySelector<HTMLElement>('#song-queue-status')!;
    let upcoming: QueueSong[] = [];
    let busy = false;

    function render() {
        next.disabled = clear.disabled = upcoming.length === 0;
        for (const button of [next, clear]) {
            if (busy && !button.disabled) button.setAttribute('aria-disabled', 'true');
            else button.removeAttribute('aria-disabled');
        }
        empty.hidden = upcoming.length > 0;
        list.replaceChildren(...upcoming.map((song, index) => {
            const row = document.createElement('li');
            const title = document.createElement('span');
            title.textContent = song.name;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = 'Remove';
            remove.setAttribute('aria-label', 'Remove ' + song.name + ' from the queue');
            remove.disabled = busy;
            remove.onclick = () => {
                upcoming.splice(index, 1);
                render();
                const another = list.children[Math.min(index, upcoming.length - 1)]?.querySelector('button');
                (another ?? document.getElementById('song-example-queue') ?? list).focus();
                status.textContent = 'Removed ' + song.name + ' from the queue.';
            };
            row.append(title, remove);
            return row;
        }));
    }

    async function play(song: QueueSong, replacement: QueueSong[]) {
        if (busy) return;
        const focused = document.activeElement;
        busy = true;
        render();
        status.textContent = '';
        try {
            if (await start(song)) {
                upcoming = replacement;
            } else {
                status.textContent = song.name + ' is still available to play.';
            }
        } catch (error) {
            status.textContent = 'Could not play ' + song.name + '. ' + String(error);
        } finally {
            busy = false;
            render();
            if (focused === next && (document.activeElement === next || document.activeElement === document.body)) {
                (next.disabled ? document.getElementById('song-player-edit') : next)?.focus({ preventScroll: true });
            }
        }
    }

    function advance() {
        if (upcoming.length) void play(upcoming[0], upcoming.slice(1));
    }

    next.onclick = advance;
    clear.onclick = () => {
        if (busy) return;
        upcoming = [];
        render();
        document.getElementById('song-player-edit')?.focus();
        status.textContent = 'Queue cleared.';
    };
    return {
        play,
        advance,
        add(song: QueueSong) {
            if (busy) return;
            upcoming.push(song);
            render();
            status.textContent = 'Added ' + song.name + ' to the queue.';
        },
    };
}
