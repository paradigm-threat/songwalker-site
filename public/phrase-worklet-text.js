// Chromium's AudioWorkletGlobalScope lacks TextDecoder. wasm-bindgen only
// needs this for messages from Rust, so keep it outside the DSP process path.
if (typeof globalThis.TextDecoder === 'undefined') {
    globalThis.TextDecoder = class {
        decode(bytes = []) {
            return decodeURIComponent(Array.from(bytes, byte => '%' + byte.toString(16).padStart(2, '0')).join(''));
        }
    };
}
