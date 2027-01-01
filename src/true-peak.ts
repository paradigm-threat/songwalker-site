// Four phases at the original sample and three fractional positions.
const taps = 24;
export const truePeakDelay = taps / 2;
const phases = [0.25, 0.5, 0.75].map(fraction => {
    const weights = Float64Array.from({ length: taps }, (_, tap) => {
        const offset = tap - (truePeakDelay - 1) - fraction;
        const window = 0.5 + 0.5 * Math.cos(Math.PI * offset / truePeakDelay);
        return Math.sin(Math.PI * offset) / (Math.PI * offset) * window;
    });
    const sum = weights.reduce((total, weight) => total + weight, 0);
    return weights.map(weight => weight / sum);
});

/** Linked stereo sample and inter-sample peak, centered truePeakDelay frames back. */
export class StereoTruePeak {
    private readonly left = new Float64Array(taps * 2);
    private readonly right = new Float64Array(taps * 2);
    private cursor = 0;
    private quietFrames = taps;

    push(left: number, right: number) {
        if (left === 0 && right === 0) {
            if (this.quietFrames >= taps) return 0;
            this.quietFrames++;
        } else {
            this.quietFrames = 0;
        }
        const { cursor } = this;
        this.left[cursor] = this.left[cursor + taps] = left;
        this.right[cursor] = this.right[cursor + taps] = right;
        const oldest = this.cursor = (cursor + 1) % taps;
        const center = oldest + truePeakDelay - 1;
        let peak = Math.max(Math.abs(this.left[center]), Math.abs(this.right[center]));
        for (const weights of phases) {
            let betweenLeft = 0;
            let betweenRight = 0;
            for (let tap = 0; tap < taps; tap++) {
                betweenLeft += weights[tap] * this.left[oldest + tap];
                betweenRight += weights[tap] * this.right[oldest + tap];
            }
            peak = Math.max(peak, Math.abs(betweenLeft), Math.abs(betweenRight));
        }
        return peak;
    }
}
