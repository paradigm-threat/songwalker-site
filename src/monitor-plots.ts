export type PeakFrame = {
    sequence: number;
    input: number;
    output: number;
    reduction: number;
    limited: boolean;
};

export type PeakSample = Pick<PeakFrame, 'input' | 'output'>;

const pixelsPerPeak = 2;
export const msPerPeak = 50;

export function fitPlot(canvas: HTMLCanvasElement) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (!width || !height) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
    }
    context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    context.clearRect(0, 0, width, height);
    return { context, width, height };
}

export const peakDb = (peak: number) => 20 * Math.log10(peak);

export function drawHistory(
    canvas: HTMLCanvasElement,
    frames: PeakSample[],
    frameCount: number,
    ceiling?: number,
) {
    const plot = fitPlot(canvas);
    if (!plot) return;
    const { context, width, height } = plot;
    const y = (db: number) => height * (6 - Math.max(-48, Math.min(6, db))) / 54;
    const styles = getComputedStyle(canvas);
    const colors = ['--error', '--subtext', '--accent'].map(name => styles.getPropertyValue(name).trim());
    const [clip, input, output] = colors;
    const columns = Math.floor(width / pixelsPerPeak);
    for (let column = 0; column < Math.min(columns, frameCount, frames.length); column++) {
        const frame = frames[(frameCount - 1 - column) % frames.length];
        if (frame.input === 0 && frame.output === 0) continue;
        const x = width - (column + 1) * pixelsPerPeak;
        const outputY = y(peakDb(frame.output));
        const inputY = y(peakDb(frame.input));
        context.fillStyle = frame.output >= 1 ? clip : output;
        context.fillRect(x, outputY, pixelsPerPeak, height - outputY);
        if (outputY - inputY >= 1) {
            context.fillStyle = input;
            context.fillRect(x, inputY, pixelsPerPeak, outputY - inputY);
        }
    }
    if (ceiling !== undefined) {
        context.lineWidth = 1;
        context.strokeStyle = input;
        context.setLineDash([3, 3]);
        context.beginPath();
        context.moveTo(0, y(ceiling));
        context.lineTo(width, y(ceiling));
        context.stroke();
        context.setLineDash([]);
    }
    return columns * msPerPeak / 1000;
}

export function drawSpectrum(canvas: HTMLCanvasElement, bins: Float32Array | undefined, nyquist: number) {
    const plot = fitPlot(canvas);
    if (!plot) return;
    const { context, width, height } = plot;
    context.strokeStyle = getComputedStyle(canvas).color;
    context.lineWidth = 1.5;
    context.beginPath();
    const low = 20;
    const high = Math.min(nyquist, 20_000);
    for (let x = 0; x <= width; x++) {
        let db = -96;
        if (bins && high > low) {
            const start = Math.floor(low * (high / low) ** (x / width) * bins.length / nyquist);
            const end = Math.min(bins.length, Math.ceil(low * (high / low) ** ((x + 1) / width) * bins.length / nyquist));
            for (let bin = start; bin < end; bin++) db = Math.max(db, bins[bin]);
        }
        const y = (1 - Math.min(1, (db + 96) / 96)) * (height - 1) + 0.5;
        if (x) context.lineTo(x, y);
        else context.moveTo(x, y);
    }
    context.stroke();
}
