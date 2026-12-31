import * as monaco from 'monaco-editor';
import { LANGUAGE_ID, registerSongwalkerLanguage } from 'songwalker-js/monaco';

let configured = false;

export function applySongSourceTheme(root: HTMLElement) {
    const styles = getComputedStyle(root);
    const colors = Object.fromEntries(Object.entries({
        'editor.background': '--ct-surface-app',
        'editor.foreground': '--ct-content-primary',
        'editorGutter.background': '--ct-surface-panel',
        'editorLineNumber.foreground': '--ct-content-secondary',
        'editorCursor.foreground': '--ct-focus-ring',
        'editor.selectionBackground': '--ct-selection-fill',
        'editorWidget.background': '--ct-surface-panel',
        'focusBorder': '--ct-focus-ring',
    }).flatMap(([role, token]) => {
        const color = styles.getPropertyValue(token).trim();
        return /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(color) ? [[role, color]] : [];
    }));
    const light = root.dataset.theme === 'light';
    const contrast = root.dataset.ctTheme === 'high-contrast';
    monaco.editor.defineTheme('songwalker-player', {
        base: contrast ? (light ? 'hc-light' : 'hc-black') : (light ? 'vs' : 'vs-dark'),
        inherit: true,
        rules: [],
        colors,
    });
    monaco.editor.setTheme('songwalker-player');
}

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
