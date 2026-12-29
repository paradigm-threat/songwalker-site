// BS.1770 integrated stereo loudness and 4× windowed-sinc peak estimation at 48 kHz.
export const masteringRate = 48_000;
export const targetLufs = -16;
export const ceilingDbtp = -1;
const peakMarginDb = 0.2;

type Filter = (value: number) => number;

function filter(b0: number, b1: number, b2: number, a1: number, a2: number): Filter {
    let first = 0;
    let second = 0;
    return value => {
        const result = b0 * value + first;
        first = b1 * value - a1 * result + second;
        second = b2 * value - a2 * result;
        return result;
    };
}

function weighting(rate: number): Filter {
    // BS.1770 K-weighting, with its pole frequencies preserved across render rates.
    const shelfK = Math.tan(Math.PI * 1681.974450955533 / rate);
    const shelfQ = 0.7071752369554196;
    const high = 10 ** (3.999843853973347 / 20);
    const middle = high ** 0.4996667741545416;
    const shelfDenominator = 1 + shelfK / shelfQ + shelfK ** 2;
    const shelf = filter(
        (high + middle * shelfK / shelfQ + shelfK ** 2) / shelfDenominator,
        2 * (shelfK ** 2 - high) / shelfDenominator,
        (high - middle * shelfK / shelfQ + shelfK ** 2) / shelfDenominator,
        2 * (shelfK ** 2 - 1) / shelfDenominator,
        (1 - shelfK / shelfQ + shelfK ** 2) / shelfDenominator,
    );
    const passK = Math.tan(Math.PI * 38.13547087602444 / rate);
    const passQ = 0.5003270373238773;
    const passDenominator = 1 + passK / passQ + passK ** 2;
    const highPass = filter(1, -2, 1, 2 * (passK ** 2 - 1) / passDenominator,
        (1 - passK / passQ + passK ** 2) / passDenominator);
    return value => highPass(shelf(value));
}

const taps = 24;
const phases = [0.25, 0.5, 0.75].map(fraction => {
    const weights = Array.from({ length: taps }, (_, tap) => {
        const offset = tap - (taps / 2 - 1) - fraction;
        const window = 0.5 + 0.5 * Math.cos(Math.PI * offset / (taps / 2));
        return Math.sin(Math.PI * offset) / (Math.PI * offset) * window;
    });
    const sum = weights.reduce((total, weight) => total + weight, 0);
    return weights.map(weight => weight / sum);
});

function peakMeasure() {
    const left = new Float64Array(taps * 2);
    const right = new Float64Array(taps * 2);
    let cursor = 0;
    let peak = 0;
    return {
        push(l: number, r: number) {
            left[cursor] = left[cursor + taps] = l;
            right[cursor] = right[cursor + taps] = r;
            cursor = (cursor + 1) % taps;
            peak = Math.max(peak, Math.abs(l), Math.abs(r));
            for (const weights of phases) {
                let betweenLeft = 0;
                let betweenRight = 0;
                for (let tap = 0; tap < taps; tap++) {
                    betweenLeft += weights[tap] * left[cursor + tap];
                    betweenRight += weights[tap] * right[cursor + tap];
                }
                peak = Math.max(peak, Math.abs(betweenLeft), Math.abs(betweenRight));
            }
        },
        get peak() { return peak; },
    };
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const lufs = (power: number) => -0.691 + 10 * Math.log10(power);

export class MasteringMeter {
    private readonly left: Filter;
    private readonly right: Filter;
    private readonly hopSize: number;
    private readonly peak = peakMeasure();
    private readonly windows: number[] = [];
    private readonly hops = new Float64Array(4);
    private hop = 0;
    private frames = 0;
    private power = 0;
    private result?: { lufs: number; dbtp: number };

    constructor(rate = masteringRate) {
        this.left = weighting(rate);
        this.right = weighting(rate);
        this.hopSize = Math.round(rate / 10);
    }

    push(interleaved: Float32Array) {
        if (this.result) throw Error('This loudness scan has already finished.');
        for (let i = 0; i < interleaved.length; i += 2) {
            const left = interleaved[i];
            const right = interleaved[i + 1];
            this.peak.push(left, right);
            this.power += this.left(left) ** 2 + this.right(right) ** 2;
            this.frames++;
            if (this.frames % this.hopSize !== 0) continue;
            this.hops[this.hop] = this.power / this.hopSize;
            this.hop = (this.hop + 1) % this.hops.length;
            this.power = 0;
            if (this.frames >= this.hopSize * this.hops.length) {
                this.windows.push(this.hops.reduce((sum, value) => sum + value, 0) / this.hops.length);
            }
        }
    }

    finish() {
        if (this.result) return this.result;
        for (let i = 0; i < taps / 2 + 1; i++) this.peak.push(0, 0);
        const absolute = this.windows.filter(power => lufs(power) >= -70);
        const relative = mean(absolute) * 0.1;
        const gated = absolute.filter(power => power >= relative);
        this.result = {
            lufs: gated.length ? lufs(mean(gated)) : -Infinity,
            dbtp: 20 * Math.log10(this.peak.peak),
        };
        return this.result;
    }
}

export function normalizationGain(measurement: { lufs: number; dbtp: number }) {
    if (!Number.isFinite(measurement.lufs) || !Number.isFinite(measurement.dbtp)) {
        throw Error('Loudness is unavailable for silence or audio shorter than 400 ms.');
    }
    const gain = Math.min(24, targetLufs - measurement.lufs, ceilingDbtp - peakMarginDb + 1 - measurement.dbtp);
    return Math.floor(gain * 100) / 100;
}
