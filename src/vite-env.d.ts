/// <reference types="vite/client" />

interface ImportMetaEnv {
    readonly VITE_LIBRARY_URL: string;
    readonly VITE_SONG_STORAGE_KEY: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}

declare const __SW_DEFAULT_EXAMPLE__: string;
declare const __SW_EXAMPLE_PATHS__: Readonly<Record<string, string | undefined>>;


declare const __SW_SOUND_BANK__: import('./sound-bank').SoundBank | null;
