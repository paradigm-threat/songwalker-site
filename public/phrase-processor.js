import './phrase-worklet-text.js';
import init, { Phrase } from './_phrase-engine/songwalker_phrase_engine.js';

class PhraseProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.phrase = undefined;
        this.port.onmessage = async ({ data }) => {
            try {
                if (data.kind === 'load') {
                    await init({ module_or_path: data.module });
                    this.phrase?.free();
                    this.phrase = Phrase.create_with_reference(data.samples, data.contour, data.settings);
                    if (!this.phrase) throw Error('The phrase or instrument settings are invalid.');
                    this.port.postMessage({ kind: 'ready' });
                } else if (data.kind === 'on') {
                    this.phrase?.note_on(data.pitch, data.velocity);
                } else if (data.kind === 'off') {
                    this.phrase?.note_off(data.pitch);
                } else if (data.kind === 'reset') {
                    this.phrase?.reset();
                }
            } catch (error) {
                this.port.postMessage({ kind: 'error', message: String(error) });
            }
        };
    }

    process(_inputs, outputs) {
        const output = outputs[0]?.[0];
        if (output && this.phrase) this.phrase.render(output);
        return true;
    }
}

registerProcessor('songwalker-phrase', PhraseProcessor);
