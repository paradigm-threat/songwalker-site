export type CalibrationRequest = { kind: 'calibrate' | 'cancel-calibration'; token: number };
export type CalibrationResult = { kind: 'calibration-result'; token: number; peak: number };
type Capture = { token: number; node?: AudioWorkletNode; timeout?: number };

export function mountAuditionCalibration(options: {
    start: () => Promise<AudioWorkletNode | undefined>;
    apply: (percent: number) => void;
    ceiling: number;
    maximum: number;
}) {
    const button = document.querySelector<HTMLButtonElement>('#song-audition-calibrate')!;
    const status = document.getElementById('song-audition-calibration-status')!;
    let capture: Capture | undefined;
    let nextToken = 0;

    function finish(message: string) {
        if (capture) {
            const request: CalibrationRequest = { kind: 'cancel-calibration', token: capture.token };
            capture.node?.port.postMessage(request);
            window.clearTimeout(capture.timeout);
            capture = undefined;
        }
        button.textContent = 'Calibrate with a chord';
        status.textContent = message;
    }

    button.onclick = async () => {
        if (capture) {
            finish('Calibration canceled.');
            return;
        }
        const current: Capture = { token: ++nextToken };
        capture = current;
        button.textContent = 'Cancel calibration';
        status.textContent = 'Preparing the audition meter…';
        try {
            const node = await options.start();
            if (capture !== current) return;
            if (!node) {
                finish('Calibration requires an active listening limiter.');
                return;
            }
            current.node = node;
            // The worklet measures audio time. This also handles a suspended or closed context.
            current.timeout = window.setTimeout(() => finish('No chord measured. Start calibration and play again.'), 17_000);
            status.textContent = 'Play and hold your loudest chord for about three seconds.';
            const request: CalibrationRequest = { kind: 'calibrate', token: current.token };
            node.port.postMessage(request);
        } catch (error) {
            if (capture === current) {
                finish(error instanceof Error ? error.message : 'The audition meter could not start.');
            }
        }
    };
    return {
        accept(result: CalibrationResult) {
            if (capture?.token !== result.token) return;
            if (!(result.peak > 0) || !Number.isFinite(result.peak)) {
                finish('No chord measured. Start calibration and play again.');
                return;
            }
            const target = options.ceiling - 2;
            const trim = Math.floor(100 * 10 ** (target / 20) / result.peak);
            const percent = Math.min(options.maximum, Math.max(1, trim));
            options.apply(percent);
            finish(percent === options.maximum
                ? 'Set audition gain to ' + percent + '% (maximum).'
                : 'Set audition gain to ' + percent + '% for this chord.');
        },
        cancel(message: string) {
            if (capture) finish(message);
        },
    };
}
