export {};

declare global {
    var ClevertreeTransportRange: {
        readonly VOLUME_STEP_RATIO: number;
        readonly SEEK_SECONDS: number;
        readonly SEEK_DELAY_MS: number;
        bind(input: HTMLInputElement, options: { amount: number | (() => number); delay?: number }): {
            readonly pending: boolean;
            cancel(): void;
        };
    };
}
