import { openSongArchive, SONG_ARCHIVE_LIMIT } from 'songwalker-js';
import { writeArchive } from './archive-samples';
import {
    archiveInventory,
    CHIP_EXTENSIONS,
    chipExtension,
    chipSeconds,
    convertChipSong,
    listChipSongs,
    wrapChipSong,
} from './chip-convert';

const AUDIO_EXTENSIONS = ['.wav', '.mp3', '.flac'];
const SONG_EXTENSIONS = ['.sw', '.swa', '.txt', '.mid', '.midi', ...CHIP_EXTENSIONS, ...AUDIO_EXTENSIONS];

type Host = {
    snapshot: () => () => boolean;
    busy: () => boolean;
    currentSong: () => { name: string; source: string; archive?: Uint8Array };
    open: (name: string, draft: string | Uint8Array, current: () => boolean) => Promise<boolean>;
    finish: () => void;
    analyzeAudio: (file: File) => void;
    importMidi: (file: File) => Promise<void>;
    status: (message: string) => void;
};

type Choice = 'keep' | 'wrap' | 'analyze';

export function mountSongConvert(host: Host) {
    const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const button = get<HTMLButtonElement>('convert-btn');
    const dialog = get<HTMLDialogElement>('song-convert');
    const form = get<HTMLFormElement>('song-convert-form');
    const cancel = get<HTMLButtonElement>('song-convert-cancel');
    const choose = get<HTMLButtonElement>('song-convert-choose');
    const keep = get<HTMLButtonElement>('song-convert-keep');
    const wrap = get<HTMLButtonElement>('song-convert-wrap');
    const analyze = get<HTMLButtonElement>('song-convert-analyze');
    const fileLabel = get('song-convert-file');
    const status = get('song-convert-status');
    const detail = get('song-convert-detail');
    const songs = get<HTMLSelectElement>('song-convert-song');
    const songLabel = get('song-convert-song-label');
    const result = get('song-convert-result');
    let file: File | undefined;
    let bytes: Uint8Array | undefined;
    let current = () => false;
    let choosing = false;

    function close() {
        file = undefined;
        bytes = undefined;
        if (dialog.open) dialog.close();
    }

    function dismiss() {
        close();
        button.focus();
    }

    cancel.addEventListener('click', dismiss);
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });

    button.addEventListener('click', () => {
        if (choosing || host.busy()) return;
        current = host.snapshot();
        const song = host.currentSong();
        file = undefined;
        bytes = song.archive;
        fileLabel.textContent = song.archive ? `Open song: ${song.name}` : `Open song: ${song.name}`;
        detail.textContent = describeOpenSong(song);
        songs.hidden = songLabel.hidden = true;
        result.hidden = true;
        keep.hidden = false;
        wrap.hidden = !song.archive && !song.source;
        wrap.textContent = song.archive ? 'Keep this Songwalker archive' : 'Wrap as Songwalker archive';
        analyze.hidden = false;
        analyze.textContent = 'Analyze notes';
        status.textContent = 'Convert this song, or choose another file. Keeping it leaves the current song unchanged.';
        dialog.showModal();
    });

    choose.addEventListener('click', async () => {
        if (choosing) return;
        choosing = true;
        try {
            const picked = await pickSong();
            if (!picked) return;
            await showFile(picked);
        } catch (error) {
            status.textContent = error instanceof Error ? error.message : String(error);
        } finally {
            choosing = false;
        }
    });

    keep.addEventListener('click', () => {
        host.status('Kept the song as it is.');
        dismiss();
    });

    wrap.addEventListener('click', () => void run('wrap'));
    analyze.addEventListener('click', () => void run('analyze'));
    form.addEventListener('submit', event => event.preventDefault());

    async function showFile(picked: File) {
        file = picked;
        bytes = new Uint8Array(await picked.arrayBuffer());
        fileLabel.textContent = picked.name;
        result.hidden = true;
        songs.hidden = songLabel.hidden = true;
        const extension = chipExtension(picked.name);
        keep.hidden = false;
        if (extension) {
            wrap.hidden = false;
            wrap.textContent = 'Open wrapped chip song';
            analyze.hidden = false;
            analyze.textContent = 'Analyze notes';
            detail.textContent = platformDetail(extension);
            try {
                const names = await listChipSongs(bytes, picked.name);
                if (names.length > 1) {
                    songs.replaceChildren(...names.map((name, index) => {
                        const option = document.createElement('option');
                        option.value = String(index);
                        option.textContent = name;
                        return option;
                    }));
                    songs.hidden = songLabel.hidden = false;
                }
            } catch (error) {
                detail.textContent += ' ' + (error instanceof Error ? error.message : String(error));
            }
            status.textContent = 'This chip file can stay wrapped for the original playback, or notes can be analyzed.';
            return;
        }
        if (/\.midi?$/i.test(picked.name)) {
            wrap.hidden = true;
            analyze.hidden = false;
            analyze.textContent = 'Import MIDI notes';
            detail.textContent = 'MIDI already opens as editable notes. Instruments and samples are not recovered from the MIDI file.';
            status.textContent = 'Import the MIDI notes, or keep the current song.';
            return;
        }
        if (AUDIO_EXTENSIONS.some(extension => picked.name.toLowerCase().endsWith(extension))) {
            wrap.hidden = true;
            analyze.hidden = false;
            analyze.textContent = 'Analyze audio notes';
            detail.textContent = 'Audio analysis extracts notes and timing where the recording allows it. Instruments and samples are not recovered.';
            status.textContent = 'Analyze the recording, or keep the current song.';
            return;
        }
        if (/\.swa$/i.test(picked.name) || /\.(sw|txt)$/i.test(picked.name)) {
            wrap.hidden = false;
            wrap.textContent = /\.swa$/i.test(picked.name) ? 'Open this Songwalker archive' : 'Wrap as Songwalker archive';
            analyze.hidden = false;
            detail.textContent = 'Songwalker files already contain their notes. Wrapping keeps that score in an archive.';
            status.textContent = 'Open the Songwalker song, analyze its notes, or keep the current song.';
            return;
        }
        wrap.hidden = true;
        analyze.hidden = true;
        detail.textContent = 'Choose a Songwalker song, MIDI, audio recording, or chip music file.';
        status.textContent = 'This file is not a song Songwalker can convert.';
    }

    async function run(choice: Choice) {
        if (!current()) {
            status.textContent = 'The song changed. Open conversion again when ready.';
            return;
        }
        analyze.disabled = wrap.disabled = keep.disabled = true;
        try {
            if (!file) {
                await convertOpenSong(choice);
                return;
            }
            if (chipExtension(file.name) && bytes) {
                await convertChip(choice);
                return;
            }
            if (/\.midi?$/i.test(file.name)) {
                const picked = file;
                close();
                await host.importMidi(picked);
                return;
            }
            if (AUDIO_EXTENSIONS.some(extension => file!.name.toLowerCase().endsWith(extension))) {
                const picked = file;
                close();
                host.analyzeAudio(picked);
                host.status('Audio analysis extracts notes and timing. Instruments and samples are not recovered.');
                return;
            }
            await convertSongFile(choice);
        } catch (error) {
            status.textContent = error instanceof Error ? error.message : String(error);
            if (!dialog.open) dialog.showModal();
        } finally {
            analyze.disabled = wrap.disabled = keep.disabled = false;
        }
    }

    async function convertChip(choice: Choice) {
        if (!file || !bytes) return;
        const songIndex = songs.hidden ? 0 : Number(songs.value || 0);
        status.textContent = choice === 'analyze' ? 'Analyzing chip notes…' : 'Wrapping chip playback…';
        let seconds = 20;
        try { seconds = Math.min(600, await chipSeconds(bytes, songIndex + 1)); } catch { /* The converter can use its own length. */ }
        if (choice === 'wrap') {
            const archive = wrapChipSong(bytes, file.name, seconds);
            await openResult(file.name.replace(/\.[^.]+$/, '') || 'Chip song', archive, 'Wrapped the chip file. Original playback is kept. Notes were not extracted.');
            return;
        }
        const converted = await convertChipSong(bytes, file.name, songIndex, seconds);
        const archive = openSongArchive(converted.archive);
        try {
            const inventory = archiveInventory(archive);
            showInventory(converted.report, inventory);
        } finally {
            archive.free();
        }
        await openResult(
            converted.report.song || file.name.replace(/\.[^.]+$/, '') || 'Converted song',
            converted.archive,
            `Analyzed ${converted.report.note_events} notes with the ${converted.report.format} procedure.`,
        );
    }

    async function convertOpenSong(choice: Choice) {
        const song = host.currentSong();
        if (choice === 'wrap') {
            if (song.archive) {
                host.status('This song is already a Songwalker archive.');
                dismiss();
                return;
            }
            const archive = writeArchive(song.source, undefined, []);
            await openResult(song.name, archive, 'Wrapped the current song as a Songwalker archive.');
            return;
        }
        if (song.archive) {
            const archive = openSongArchive(song.archive);
            let sourcePath: string | undefined;
            let sourceBytes: Uint8Array | undefined;
            try {
                const inventory = archiveInventory(archive);
                if (inventory.report) {
                    showInventory(inventory.report, inventory);
                    status.textContent = `This archive already has ${inventory.report.note_events} analyzed notes.`;
                    return;
                }
                sourcePath = inventory.paths.find(path => path.startsWith('source/') && chipExtension(path));
                if (sourcePath) sourceBytes = archive.embeddedFile(sourcePath);
            } finally {
                archive.free();
            }
            if (sourcePath && sourceBytes) {
                status.textContent = 'Analyzing notes from the wrapped chip file…';
                let seconds = 20;
                try { seconds = Math.min(600, await chipSeconds(sourceBytes)); } catch { /* The converter can use its own length. */ }
                const converted = await convertChipSong(sourceBytes, sourcePath.split('/').pop() || sourcePath, 0, seconds);
                const opened = openSongArchive(converted.archive);
                try { showInventory(converted.report, archiveInventory(opened)); }
                finally { opened.free(); }
                await openResult(converted.report.song || song.name, converted.archive, `Analyzed ${converted.report.note_events} notes with the ${converted.report.format} procedure.`);
                return;
            }
            status.textContent = 'Notes are in the open Songwalker song. Instruments recovered by an earlier conversion stay in the archive.';
            return;
        }
        status.textContent = 'The open Songwalker score already contains its notes. Wrap it to keep an archive.';
    }

    async function convertSongFile(choice: Choice) {
        if (!file || !bytes) return;
        if (/\.swa$/i.test(file.name)) {
            if (bytes.byteLength >= SONG_ARCHIVE_LIMIT) throw Error('This archive exceeds the 5 MB download limit.');
            if (choice === 'analyze') {
                const archive = openSongArchive(bytes);
                try { showInventory(archiveInventory(archive).report, archiveInventory(archive)); }
                finally { archive.free(); }
            }
            await openResult(file.name.replace(/\.[^.]+$/, '') || 'Song', bytes, 'Opened the Songwalker archive.');
            return;
        }
        const source = new TextDecoder().decode(bytes);
        const archive = writeArchive(source, undefined, []);
        await openResult(file.name.replace(/\.[^.]+$/, '') || 'Song', archive, 'Wrapped the Songwalker score as an archive.');
    }

    async function openResult(name: string, draft: Uint8Array, message: string) {
        const operation = current;
        if (!await host.open(name, draft, operation)) {
            status.textContent = 'The current song was kept.';
            return;
        }
        host.status(message);
        host.finish();
        if (result.hidden) close();
        else status.textContent = message;
    }

    function showInventory(report: ConversionReport | undefined, inventory: ReturnType<typeof archiveInventory>) {
        const lines = [
            report ? `${report.format} · ${report.note_events} notes · ${report.voices.join(', ') || 'no named voices'}` : 'Songwalker archive',
            inventory.instruments.length ? `Instruments: ${inventory.instruments.join(', ')}` : 'No extracted instrument files.',
            inventory.samples.length ? `Samples: ${inventory.samples.join(', ')}` : 'No extracted sample files.',
            ...(report?.warnings ?? []),
        ];
        result.hidden = false;
        result.replaceChildren(...lines.map(line => {
            const item = document.createElement('li');
            item.textContent = line;
            return item;
        }));
    }
}

function describeOpenSong(song: { name: string; source: string; archive?: Uint8Array }) {
    if (song.archive) {
        try {
            const archive = openSongArchive(song.archive);
            try {
                const inventory = archiveInventory(archive);
                if (inventory.report) return `${inventory.report.format} conversion is open. Analyze notes to review tracks, instruments, and samples.`;
                if (inventory.paths.some(path => path.startsWith('source/'))) return 'This song is wrapped. Analyze notes to extract an editable score.';
            } finally {
                archive.free();
            }
        } catch { /* The open archive is described from the source instead. */ }
    }
    return 'The open Songwalker score can be wrapped as an archive. Note analysis for other music does not claim recovered instruments.';
}

function platformDetail(extension: string) {
    if (extension === '.spc' || extension === '.sp2') return 'SPC procedure: extract BRR samples, DSP voices, and note timing. Echo and the original chip playback stay on the wrapped chip track.';
    if (extension === '.nsf' || extension === '.nsfe') return 'NSF procedure: log the 2A03 channels, keep pulse, triangle, noise, and DMC samples when present. Expansion chips stay on the chip track.';
    if (extension === '.vgm' || extension === '.vgz') return 'VGM procedure: read chip register writes, then fall back to isolated voices when the log has no notes.';
    return `${extension.slice(1).toUpperCase()} procedure: transcribe isolated chip voices. The original chip playback stays available for the accurate listen.`;
}

async function pickSong() {
    return await new Promise<File | undefined>(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = SONG_EXTENSIONS.join(',');
        input.addEventListener('change', () => { resolve(input.files?.[0]); input.remove(); }, { once: true });
        input.addEventListener('cancel', () => { resolve(undefined); input.remove(); }, { once: true });
        input.hidden = true;
        document.body.append(input);
        input.click();
    });
}

type ConversionReport = {
    format: string;
    song: string;
    note_events: number;
    voices: string[];
    warnings: string[];
};
