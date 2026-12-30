import * as monaco from 'monaco-editor';
import { LANGUAGE_ID, registerSongwalkerLanguage } from 'songwalker-js/monaco';

let configured = false;

export function createSongSourceEditor(container: HTMLElement, value: string) {
    if (!configured) {
        self.MonacoEnvironment ??= {
            getWorker() {
                return new Worker(new URL('monaco-editor/esm/vs/editor/editor.worker.js', import.meta.url),
                    { type: 'module' });
            },
        };
        registerSongwalkerLanguage(monaco);
        configured = true;
    }

    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    return monaco.editor.create(container, {
        value,
        ariaLabel: 'Songwalker source',
        language: LANGUAGE_ID,
        theme: 'songwalker-dark',
        fontSize: 14,
        fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace",
        lineNumbers: 'on',
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        tabSize: 4,
        insertSpaces: true,
        wordWrap: 'off',
        renderWhitespace: 'none',
        cursorBlinking: reduceMotion ? 'solid' : 'blink',
        cursorSmoothCaretAnimation: 'off',
        smoothScrolling: !reduceMotion,
        padding: { top: 16, bottom: 16 },
        bracketPairColorization: { enabled: true },
        suggest: { showKeywords: true, showSnippets: true },
    });
}
