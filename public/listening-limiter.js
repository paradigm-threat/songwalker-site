// Stereo-linked peak limiter for the listening bus. Playback and audition share this bus.
class SongwalkerListeningLimiter extends AudioWorkletProcessor {
    static get parameterDescriptors() {
        return [{ name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }];
    }

    constructor() {
        super();
        const length = Math.max(1, Math.round(sampleRate * 0.004));
        this.left = new Float32Array(length);
        this.right = new Float32Array(length);
        this.maxima = new Float32Array(length + 2);
        this.indices = new Float64Array(length + 2);
        this.head = 0;
        this.tail = 0;
        this.index = 0;
        this.gain = 1;
        this.release = Math.exp(-1 / (sampleRate * 0.065));
    }

    process(inputs, outputs, parameters) {
        const input = inputs[0];
        const output = outputs[0];
        const linked = parameters.enabled[0] > 0.5;
        // Leave headroom for inter-sample peaks on the listening bus.
        const ceiling = 10 ** (-2 / 20);
        const length = this.left.length;
        const size = this.maxima.length;
        for (let i = 0; i < output[0].length; i++, this.index++) {
            const slot = this.index % length;
            const left = input[0]?.[i] ?? 0;
            const right = input[1]?.[i] ?? left;
            const peak = Math.max(Math.abs(left), Math.abs(right));
            while (this.head !== this.tail && this.indices[this.head] < this.index - length) {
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
            const required = linked ? Math.min(1, ceiling / this.maxima[this.head]) : 1;
            this.gain = Math.min(required, 1 - this.release * (1 - this.gain));
            output[0][i] = this.left[slot] * this.gain;
            output[1][i] = this.right[slot] * this.gain;
            this.left[slot] = left;
            this.right[slot] = right;
        }
        return true;
    }
}
registerProcessor('songwalker-listening-limiter', SongwalkerListeningLimiter);
