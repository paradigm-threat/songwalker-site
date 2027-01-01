import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const sdk = process.env.SONGWALKER_JS_DIST;
export default defineConfig({
    base: './',
    publicDir: false,
    plugins: [{
        name: 'shared-media-studio',
        generateBundle() {
            this.emitFile({
                type: 'asset',
                fileName: 'media-studio.js',
                source: readFileSync(new URL('./public/shared-music/music-studio.js', import.meta.url)),
            });
        },
    }],
    resolve: { alias: sdk ? [
        { find: 'songwalker-js/monaco', replacement: resolve(sdk, 'monaco.js') },
        { find: 'songwalker-js', replacement: resolve(sdk, 'index.js') },
    ] : [] },
    build: {
        outDir: 'dist-source-panel',
        assetsInlineLimit: 0,
        cssCodeSplit: false,
        rollupOptions: {
            input: {
                'source-panel': 'src/source-panel.ts',
                'source-panel-launcher': 'src/source-panel-launcher.ts',
            },
            // The desktop loads this entry point directly, without an HTML entry.
            preserveEntrySignatures: 'strict',
            output: {
                entryFileNames: '[name].js',
                assetFileNames: info => info.name?.endsWith('.css') ? 'source-panel.css' : 'assets/[name]-[hash][extname]',
            },
        },
    },
});
