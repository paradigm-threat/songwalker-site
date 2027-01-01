import { StereoTruePeak, truePeakDelay } from './true-peak';
import type { CalibrationRequest, CalibrationResult } from './audition-calibration';

declare class AudioWorkletProcessor {
    readonly port: MessagePort;
}
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

type Capture = {
    token: number;
    detector: StereoTruePeak;
    elapsed: number;
    captured: number;
    peak: number;
};

// Stereo-linked lookahead on the song and audition mix. Input 1 is a meter-only tap from audition.
class SongwalkerListeningLimiter extends AudioWorkletProcessor {
    static get parameterDescriptors() {
        return [{ name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }];
    }

    // Leave a small margin for gain transitions and peaks between the oversampled points.
    private readonly ceiling: number;
    private readonly limitTarget: number;
    private readonly length = Math.max(truePeakDelay * 2, Math.round(sampleRate * 0.004));
    private readonly left = new Float32Array(this.length);
    private readonly right = new Float32Array(this.length);
    private readonly inputPeaks = new Float64Array(this.length);
    private readonly inputDetector = new StereoTruePeak();
    private readonly outputDetector = new StereoTruePeak();
    private readonly maxima = new Float64Array(this.length + 2);
    private readonly indices = new Float64Array(this.length + 2);
    private head = 0;
    private tail = 0;
    private index = 0;
    private gain = 1;
    private peak = 0;
    private inputPeak = 0;
    private minGain = 1;
    private readonly reportEvery = Math.round(sampleRate * 0.05);
    private nextReport = this.reportEvery;
    private sequence = 0;
    private readonly release = Math.exp(-1 / (sampleRate * 0.065));
    private capture?: Capture;

    constructor(options?: AudioWorkletNodeOptions) {
        super();
        this.ceiling = 10 ** (((options?.processorOptions?.ceilingDbtp as number | undefined) ?? -2) / 20);
        this.limitTarget = this.ceiling * 10 ** (-0.35 / 20);
        this.port.onmessage = (event: MessageEvent<CalibrationRequest>) => {
            const { kind, token } = event.data;
            if (kind === 'calibrate') {
                this.capture = { token, detector: new StereoTruePeak(), elapsed: 0, captured: 0, peak: 0 };
            } else if (this.capture?.token === token) {
                this.capture = undefined;
            }
        };
    }

    private calibrate(capture: Capture, left: number, right: number) {
        const peak = capture.detector.push(left, right);
        capture.elapsed++;
        if (peak >= 0.001 || capture.captured > 0) {
            capture.peak = Math.max(capture.peak, peak);
            capture.captured++;
        }
        if (capture.captured < sampleRate * 2.5 && capture.elapsed < sampleRate * 15) return;
        const result: CalibrationResult = { kind: 'calibration-result', token: capture.token, peak: capture.peak };
        this.port.postMessage(result);
        this.capture = undefined;
    }

    process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>) {
        const mix = inputs[0];
        const audition = inputs[1];
        const output = outputs[0];
        const linked = parameters.enabled[0] > 0.5;
        const size = this.maxima.length;
        for (let i = 0; i < output[0].length; i++, this.index++) {
            const slot = this.index % this.length;
            const left = mix[0]?.[i] ?? 0;
            const right = mix[1]?.[i] ?? left;
            const peak = this.inputDetector.push(left, right);
            if (this.capture) {
                const auditionLeft = audition?.[0]?.[i] ?? 0;
                this.calibrate(this.capture, auditionLeft, audition?.[1]?.[i] ?? auditionLeft);
            }
            // Each queued reconstructed peak covers the FIR window around the outgoing sample.
            while (this.head !== this.tail && this.indices[this.head] < this.index - this.length) {
                this.head = (this.head + 1) % size;
            }
            while (this.head !== this.tail) {
                const previous = (this.tail + size - 1) % size;
                if (this.maxima[previous] > peak) break;
                this.tail = previous;
            }
            this.maxima[this.tail] = peak;
            this.indices[this.tail] = this.index;
            this.tail = (this.tail + 1) % size;
            const detected = this.maxima[this.head];
            const required = linked && detected > this.ceiling
                ? this.limitTarget / detected : 1;
            this.gain = Math.min(required, 1 - this.release * (1 - this.gain));
            const outLeft = this.left[slot] * this.gain;
            const outRight = this.right[slot] * this.gain;
            output[0][i] = outLeft;
            output[1][i] = outRight;
            this.peak = Math.max(this.peak, this.outputDetector.push(outLeft, outRight));
            this.inputPeak = Math.max(this.inputPeak, this.inputPeaks[slot]);
            this.minGain = Math.min(this.minGain, this.gain);
            this.left[slot] = left;
            this.right[slot] = right;
            this.inputPeaks[slot] = peak;
            if (this.index + 1 === this.nextReport) {
                this.port.postMessage({
                    sequence: this.sequence++, input: this.inputPeak, output: this.peak,
                    reduction: -20 * Math.log10(this.minGain), limited: linked,
                });
                this.nextReport += this.reportEvery;
                this.peak = this.inputPeak = 0;
                this.minGain = 1;
            }
        }
        return true;
    }
}
registerProcessor('songwalker-listening-limiter', SongwalkerListeningLimiter);
