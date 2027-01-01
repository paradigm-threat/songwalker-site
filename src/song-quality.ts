import type { QualityRequest } from './song-quality.worker';
import type { Snapshot } from './song-workspace';

type Note = { beat: number; pitch: string; track: string | null; source_start: number; source_end: number };
type Finding = {
    kind: string;
    level: 'listen_here' | 'warning';
    start_seconds: number;
    end_seconds: number;
    channel: number | null;
    note: Note | null;
    detail: string;
};
type Report = {
    findings: Finding[];
    coverage: {
        analyzed_seconds: number;
        spectrum_windows: number;
        inconclusive_windows: number;
        pitch_comparisons: number;
        truncated: boolean;
    };
    sample_peak_dbfs: number | null;
    true_peak_dbtp: number | null;
    integrated_lufs: number | null;
    score_notes: number | null;
    harmony_rules: number | null;
};

type Options = {
    prepare(snapshot: Snapshot, signal: AbortSignal): Promise<Extract<QualityRequest, { kind: 'render' }>>;
    seek(seconds: number, snapshot: Snapshot): void;
    reveal(note: Note, snapshot: Snapshot): void;
};

const kinds: Record<string, string> = {
    audible_clash: 'Close pitches in audio',
    close_score_pitches: 'Close pitches in notation',
    harmony_rule: 'Harmony rule',
    tuning_mismatch: 'Tuning mismatch',
    clipping: 'Clipping evidence',
    true_peak_over: 'True peak over 0 dBTP',
    dropout: 'Possible dropout',
};

function clock(seconds: number) {
    const centiseconds = Math.round(seconds * 100);
    return Math.floor(centiseconds / 6000) + ':' + ((centiseconds % 6000) / 100).toFixed(2).padStart(5, '0');
}

function run(request: QualityRequest, signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<Report>((resolve, reject) => {
        const worker = new Worker(new URL('./song-quality.worker.ts', import.meta.url), { type: 'module' });
        const cleanup = () => {
            signal.removeEventListener('abort', abort);
            worker.terminate();
        };
        const abort = () => {
            cleanup();
            reject(new DOMException('Cancelled', 'AbortError'));
        };
        signal.addEventListener('abort', abort, { once: true });
        worker.onmessage = ({ data }) => {
            cleanup();
            if (data.error) reject(new Error(data.error));
            else {
                try { resolve(JSON.parse(data.report) as Report); }
                catch (error) { reject(error); }
            }
        };
        worker.onerror = event => {
            cleanup();
            reject(new Error(event.message || 'The audio analysis worker could not start.'));
        };
        worker.onmessageerror = () => {
            cleanup();
            reject(new Error('The audio analysis response could not be read.'));
        };
        try {
            worker.postMessage(request, 'bytes' in request ? [request.bytes] : []);
        } catch (error) {
            cleanup();
            reject(error);
        }
    });
}

export function mountSongQuality(options: Options) {
    const panel = document.querySelector<HTMLElement>('#panel-quality')!;
    const count = document.querySelector<HTMLElement>('#qa-tab-count')!;
    const scoreStatus = document.querySelector<HTMLElement>('#qa-score-status')!;
    const status = document.querySelector<HTMLElement>('#qa-audio-status')!;
    const scoreList = document.querySelector<HTMLOListElement>('#qa-score-findings')!;
    const audioList = document.querySelector<HTMLOListElement>('#qa-audio-findings')!;
    const rules = document.querySelector<HTMLTextAreaElement>('#qa-rules')!;
    const check = document.querySelector<HTMLButtonElement>('#qa-check')!;
    const render = document.querySelector<HTMLButtonElement>('#qa-render')!;
    const cancel = document.querySelector<HTMLButtonElement>('#qa-cancel')!;
    const wav = document.querySelector<HTMLInputElement>('#qa-wav')!;
    const preview = document.querySelector<HTMLAudioElement>('#qa-preview')!;
    const share = document.querySelector<HTMLButtonElement>('#qa-share-summary')!;
    const sharePreview = document.getElementById('qa-share-preview')!;
    const shareText = document.querySelector<HTMLTextAreaElement>('#qa-share-text')!;
    let shareSummary = '';
    let snapshot: Snapshot | undefined;
    let scoreRequest: AbortController | undefined;
    let checkedRevision: Snapshot | undefined;
    let audioRequest: AbortController | undefined;
    let audioSource: 'song' | 'local' | undefined;
    let previewUrl: string | undefined;
    let timer: number | undefined;
    let hasEditedRules = false;

    function updateCount() {
        const total = scoreList.childElementCount + audioList.childElementCount;
        count.textContent = total ? ' (' + total + ')' : '';
        count.hidden = !total;
    }

    function list(target: HTMLOListElement, report: Report, revision?: Snapshot) {
        target.replaceChildren();
        for (const [index, finding] of report.findings.entries()) {
            const li = document.createElement('li');
            const title = document.createElement('strong');
            const time = clock(finding.start_seconds);
            title.textContent = (finding.level === 'warning' ? 'Warning' : 'Listen here') + ' · '
                + (kinds[finding.kind] ?? finding.kind) + ' · ' + time + '–' + clock(finding.end_seconds);
            const detail = document.createElement('p');
            const note = finding.note;
            detail.textContent = [finding.detail, note?.track ? 'Track ' + note.track + '.' : '',
                note ? 'Beat ' + (note.beat + 1).toFixed(2) + '.' : '',
                finding.channel ? 'Channel ' + finding.channel + '.' : ''].filter(Boolean).join(' ');
            li.append(title, detail);
            const play = document.createElement('button');
            play.type = 'button';
            play.textContent = 'Play at ' + time;
            play.setAttribute('aria-label', play.textContent + ', finding ' + (index + 1));
            play.onclick = () => {
                if (revision && snapshot === revision) options.seek(finding.start_seconds, revision);
                if (!revision && previewUrl) {
                    preview.currentTime = finding.start_seconds;
                    void preview.play().catch(error => { status.textContent = String(error); });
                }
            };
            li.append(play);
            if (note && revision && revision.source === revision.playbackSource) {
                const source = document.createElement('button');
                source.type = 'button';
                source.textContent = 'Go to source';
                source.setAttribute('aria-label', 'Go to source for ' + note.pitch + ', finding ' + (index + 1));
                source.onclick = () => {
                    if (snapshot === revision) options.reveal(note, revision);
                };
                li.append(source);
            }
            target.append(li);
        }
        updateCount();
    }

    function cancelAudio() {
        const pending = audioRequest;
        pending?.abort();
        audioRequest = undefined;
        cancel.setAttribute('aria-disabled', 'true');
        if (document.activeElement === cancel) {
            (audioSource === 'local' ? wav : render).focus();
        }
        render.setAttribute('aria-disabled', String(!snapshot));
        if (pending) status.textContent = 'Audio check cancelled.';
    }

    function resetShareSummary() {
        shareSummary = '';
        sharePreview.hidden = true;
        share.hidden = true;
        shareText.value = '';
        share.setAttribute('aria-expanded', 'false');
    }

    share.onclick = () => {
        if (!shareSummary) return;
        shareText.value = shareSummary;
        sharePreview.hidden = false;
        share.setAttribute('aria-expanded', 'true');
        shareText.focus();
        shareText.select();
    };

    function clearPreview() {
        preview.pause();
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = undefined;
        preview.removeAttribute('src');
        preview.hidden = true;
    }

    async function analyzeAudio(
        request: (signal: AbortSignal) => Promise<QualityRequest>,
        context: string,
        revision?: Snapshot,
    ) {
        cancelAudio();
        resetShareSummary();
        const controller = new AbortController();
        audioSource = revision ? 'song' : 'local';
        audioRequest = controller;
        cancel.setAttribute('aria-disabled', 'false');
        audioList.replaceChildren();
        updateCount();
        status.textContent = 'Checking ' + context + '…';
        try {
            const report = await run(await request(controller.signal), controller.signal);
            if (controller.signal.aborted) return;
            list(audioList, report, revision);
            const coverage = report.coverage;
            const metric = (value: number | null, unit: string) => value === null ? '' : value.toFixed(2) + ' ' + unit;
            status.textContent = [
                context + ' checked for ' + coverage.analyzed_seconds.toFixed(2) + ' seconds.',
                metric(report.integrated_lufs, 'LUFS'),
                metric(report.true_peak_dbtp, 'dBTP'),
                metric(report.sample_peak_dbfs, 'dBFS sample peak'),
                report.findings.length + ' findings.',
                coverage.inconclusive_windows + ' of ' + coverage.spectrum_windows + ' pitch windows inconclusive.',
                revision ? coverage.pitch_comparisons + ' score-to-audio pitch comparisons.' : '',
                coverage.truncated ? 'Partial report.' : '',
            ].filter(Boolean).join(' ');
            if (revision) {
                const findings = report.findings.slice(0, 4).map(finding =>
                    (kinds[finding.kind] ?? finding.kind) + ' at ' + clock(finding.start_seconds));
                shareSummary = [
                    'Songwalker Audio QA',
                    coverage.analyzed_seconds.toFixed(1) + ' seconds checked' + (coverage.truncated ? ' (partial).' : '.'),
                    metric(report.integrated_lufs, 'LUFS'),
                    metric(report.true_peak_dbtp, 'dBTP'),
                    findings.length ? 'Listen at these markers: ' + findings.join(', ') + '.' : 'No findings in the checked range.',
                ].filter(Boolean).join(' ');
                share.hidden = false;
            }
        } catch (error) {
            if (!controller.signal.aborted) status.textContent = 'Audio check failed. ' + String(error);
        } finally {
            if (audioRequest === controller) {
                audioRequest = undefined;
                cancelAudio();
            }
        }
    }

    async function checkScore() {
        const revision = snapshot;
        if (!revision) return;
        scoreRequest?.abort();
        const controller = new AbortController();
        scoreRequest = controller;
        scoreList.replaceChildren();
        updateCount();
        scoreStatus.textContent = 'Checking notation…';
        try {
            const report = await run({ kind: 'score', source: revision.playbackSource, rules: rules.value.trim() || '[]' }, controller.signal);
            if (controller.signal.aborted || snapshot !== revision) return;
            checkedRevision = revision;
            rules.removeAttribute('aria-invalid');
            list(scoreList, report, revision);
            scoreStatus.textContent = report.score_notes + ' pitched note events. '
                + (report.harmony_rules ? report.harmony_rules + ' rules checked. ' + report.findings.length + ' findings.'
                    : report.findings.length + ' passages to review. Add harmony rules to check allowed pitches.')
                + (report.coverage.truncated ? ' Partial report.' : '');
        } catch (error) {
            if (controller.signal.aborted) return;
            rules.setAttribute('aria-invalid', 'true');
            scoreStatus.textContent = 'Notation check failed. ' + String(error);
        } finally {
            if (scoreRequest === controller) scoreRequest = undefined;
        }
    }

    function scheduleScore() {
        window.clearTimeout(timer);
        if (!hasEditedRules && snapshot && snapshot !== checkedRevision && !scoreRequest) {
            timer = window.setTimeout(() => void checkScore(), 500);
        }
    }

    panel.addEventListener('workspaceactivate', scheduleScore);
    rules.addEventListener('input', () => {
        scoreRequest?.abort();
        scoreRequest = undefined;
        checkedRevision = undefined;
        rules.removeAttribute('aria-invalid');
        scoreList.replaceChildren();
        hasEditedRules = true;
        updateCount();
        scoreStatus.textContent = 'Check notation to use the updated rules.';
    });
    check.onclick = () => {
        if (!snapshot) return;
        window.clearTimeout(timer);
        hasEditedRules = false;
        void checkScore();
    };
    render.onclick = () => {
        const revision = snapshot;
        if (!revision) return;
        clearPreview();
        void analyzeAudio(signal => options.prepare(revision, signal), 'Song render', revision);
    };
    cancel.onclick = cancelAudio;
    wav.onchange = () => {
        const file = wav.files?.[0];
        clearPreview();
        if (!file) {
            if (audioSource === 'local') {
                cancelAudio();
                audioList.replaceChildren();
                updateCount();
                status.textContent = '';
            }
            return;
        }
        if (file.size > 96 * 1024 * 1024) {
            cancelAudio();
            audioList.replaceChildren();
            updateCount();
            status.textContent = 'Choose a WAV under 96 MiB or use the batch CLI.';
            return;
        }
        previewUrl = URL.createObjectURL(file);
        preview.src = previewUrl;
        preview.hidden = false;
        void analyzeAudio(async () => ({ kind: 'wav', bytes: await file.arrayBuffer() }), file.name);
    };
    return {
        change(next: Snapshot | undefined) {
            if (snapshot === next) return;
            snapshot = next;
            resetShareSummary();
            scoreRequest?.abort();
            scoreRequest = undefined;
            checkedRevision = undefined;
            window.clearTimeout(timer);
            scoreList.replaceChildren();
            if (audioSource === 'song') {
                cancelAudio();
                audioList.replaceChildren();
                status.textContent = 'The song changed. Check the new render.';
            }
            check.setAttribute('aria-disabled', String(!next));
            render.setAttribute('aria-disabled', String(!next));
            scoreStatus.textContent = next ? 'Notation changed.' : 'Open or fix a song to check its notation.';
            updateCount();
            scheduleScore();
        },
        exported(revision: Snapshot, bytes: Uint8Array) {
            if (snapshot !== revision) return;
            clearPreview();
            void analyzeAudio(async () => ({
                kind: 'export', source: revision.playbackSource, bytes: new Uint8Array(bytes).buffer,
            }), 'Exported WAV', revision);
        },
    };
}
