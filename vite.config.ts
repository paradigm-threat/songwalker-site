import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homepageExamples, homepageExamplesPlugin } from './scripts/homepage-choir.mjs';
import { addVocalExamples } from './scripts/vocal-examples.mjs';
import { bundledExamples } from './scripts/example-list.mjs';
import { addModernEssentials, modernExamples } from './scripts/modern-essentials.mjs';
import { addReleaseSampleCatalog } from './scripts/release-sample-catalog.mjs';
import { writeSiteRelease } from './scripts/site-release.mjs';
import { editorTemplates, readInstrumentEditor } from './src/instrument-hook-contract';

const examples = homepageExamples();
const rootDirectory = fileURLToPath(new URL('.', import.meta.url));
const sdkDirectory = process.env.SONGWALKER_JS_DIST || resolve(rootDirectory, 'node_modules/songwalker-js/dist');
const coreBindings = await import(/* @vite-ignore */ pathToFileURL(resolve(sdkDirectory, 'wasm/songwalker_core.js')).href);
if (typeof coreBindings.supports_single_timing_model !== 'function') {
    throw Error('Build with a Songwalker SDK that supports the current timing model. Set SONGWALKER_JS_DIST to its dist directory.');
}
if (typeof coreBindings.supports_vocal_instrument !== 'function') {
    throw Error('Build with the Voice-enabled Songwalker SDK. Set SONGWALKER_JS_DIST to its dist directory.');
}
if (typeof coreBindings.supports_chip_instrument !== 'function') {
    throw Error('Build with the Chip-enabled Songwalker SDK. Set SONGWALKER_JS_DIST to its dist directory.');
}

if (typeof coreBindings.MidiVoice !== 'function') {
    throw Error('Build with the MIDI-enabled Songwalker SDK and set SONGWALKER_JS_DIST to its dist directory.');
}

if (typeof coreBindings.SongDocument.prototype.arrangement !== 'function' ||
    typeof coreBindings.SongDocument.prototype.edit_arrangement !== 'function') {
    throw Error('Build with the shared Arrange Core through npm run build, or set SONGWALKER_JS_DIST to a compatible SDK.');
}

if (typeof coreBindings.SongDocument.format_source !== 'function') {
    throw Error('Build with the shared source formatter through npm run build.');
}

if (typeof coreBindings.SongDocument.prototype.mastering_stream !== 'function') {
    throw Error('Build the Songwalker SDK with the mastering-enabled Core and set SONGWALKER_JS_DIST to its dist directory.');
}

if (typeof coreBindings.SongDocument.prototype.without_instrument_solo !== 'function' ||
    typeof coreBindings.SongDocument.prototype.stream_with_tail !== 'function') {
    throw Error('Build the Songwalker SDK with first-call audition support and set SONGWALKER_JS_DIST to its dist directory.');
}

await coreBindings.default({ module_or_path: readFileSync(resolve(sdkDirectory, 'wasm/songwalker_core_bg.wasm')) });
const rackSdk = await import(/* @vite-ignore */ pathToFileURL(resolve(sdkDirectory, 'index.js')).href);
if (typeof rackSdk.PresetLoader.prototype.loadLinkedPreset !== 'function') {
    throw Error('Build with the linked-preset Songwalker SDK. Set SONGWALKER_JS_DIST to its dist directory.');
}
try {
    const probe = new coreBindings.SongDocument('const pad = Muted(Oscillator());');
    probe.free();
} catch {
    throw Error('Build the Songwalker SDK with the silent-binding Core and set SONGWALKER_JS_DIST to its dist directory.');
}
const auditionBanks = [
    ['Audition', 'songwalker-audition/v1/index.json'],
    ['Analog808', 'songwalker-808/v1/index.json'],
    ['Live808', 'songwalker-live-808/v1/index.json'],
    ['Hybrid909', 'songwalker-909/v1/index.json'],
].map(([alias, path]) => {
    const bytes = examples.assets.get(path)![1];
    return {
        alias, index: './' + path,
        digest: createHash('sha256').update(bytes).digest('hex'),
        presets: JSON.parse(bytes.toString()).entries as Array<{ name: string; tags: string[]; previewNote?: number }>,
    };
});

const modern = await addModernEssentials(examples.assets,
    process.env.SONGWALKER_MODERN_CATALOG || process.env.SONGWALKER_EXAMPLE_CATALOG);

const exampleDirectory = resolve(rootDirectory, 'src/examples');
const sampleCatalog = process.env.SONGWALKER_EXAMPLE_CATALOG;
if (process.env.SONGWALKER_MODERN_CATALOG && !modern) throw Error('Modern Essentials catalog is missing');

const exampleList = [
    ...bundledExamples,
    ...(modern ? modernExamples.map(([slug, name]) => [slug, name]) : []),
].filter(([, , needsCatalog]) => !needsCatalog || sampleCatalog) as [string, string, boolean?][];

const exampleCatalog: Record<string, unknown> = {};

async function examplePlugin(build: boolean) {
    const slugs = exampleList.map(([slug]) => slug);
    examples.assets.set('licenses/CMUDICT-LICENSE.txt', [
        'text/plain; charset=utf-8', readFileSync(resolve(sdkDirectory, 'wasm/CMUDICT-LICENSE')),
    ]);
    await addVocalExamples(examples.assets, rackSdk, resolve(rootDirectory, 'public'));
    if (sampleCatalog) await addReleaseSampleCatalog(examples, sampleCatalog, exampleDirectory, sdkDirectory);
    for (const slug of slugs) {
        const key = `songs/${slug}.sw`;
        if (!examples.assets.has(key)) {
            examples.assets.set(key, ['text/plain; charset=utf-8', readFileSync(resolve(exampleDirectory, slug + '.sw'))]);
        }
        const asset = examples.assets.get(key);
        if (asset && typeof coreBindings.inspect_song_metadata === 'function') {
            const bytes = typeof asset[1] === 'string' ? Buffer.from(asset[1]) : asset[1];
            const info = JSON.parse(coreBindings.inspect_song_metadata(bytes));
            if (info.catalog) exampleCatalog[slug] = info.catalog;
        }
    }
    return homepageExamplesPlugin(examples, sdkDirectory, build, slugs);
}

const isSnesology = process.env.VITE_SITE_VARIANT === 'snesology';
const siteArticle = isSnesology ? `
    <article class="publication-article site-chrome" id="about" aria-labelledby="about-title">
        <h2 id="about-title">About SNESology</h2>
        <p>Explore retro instruments, listen to playable examples, and compose with the Songwalker engine in your browser.</p>
        <div class="publication-features">
            <section><h3>Retro presets</h3><p>Browse the SNESology preset library from Instruments and audition sounds with the piano keyboard.</p></section>
            <section><h3>Composer</h3><p>Switch between the piano roll, tracker, and source while you work on the same song.</p></section>
            <section><h3>WAV export</h3><p>Render a composition locally using the same engine that plays it in Studio.</p></section>
        </div>
        <p><a href="/keyboard.html">Keyboard reference</a> · <a href="https://songwalker.net/">Songwalker</a></p>
    </article>` : `
    <article class="publication-article site-chrome" id="about" aria-labelledby="about-title">
        <h2 id="about-title">About Songwalker</h2>
        <p>Songwalker is a music language and a browser Studio. Start with an example, sketch notes visually, or write a track in code.</p>
        <div class="publication-features">
            <section><h3>Notation and code</h3><p>See authored notes in the piano roll or tracker and edit the underlying Songwalker source.</p></section>
            <section><h3>Tracks and loops</h3><p>Reuse track functions, play several parts together, and audition sections with the full song available.</p></section>
            <section><h3>Local playback and export</h3><p>Rust and WebAssembly render the song in your browser. Export audio, MIDI, or an editable Songwalker project.</p></section>
        </div>
        <p><a href="/about.html">Learn Songwalker</a> · <a href="/keyboard.html">Keyboard reference</a> · <a href="/vsti.html">Downloads</a></p>
    </article>`;

function siteBranding(): Plugin {
    const app = JSON.parse(readFileSync(resolve(rootDirectory, 'public/songwalker.webmanifest'), 'utf8'));
    const values = {
        NAME: isSnesology ? 'SNESology' : app.short_name,
        BRAND: isSnesology ? 'snesology' : 'songwalker',
        LOGO: isSnesology ? '/logos/logo-text.png' : '/logo-text.png',
        CHAT_CHANNEL: isSnesology ? '#snesology' : '#songwalker',
        INTRO: isSnesology ? 'A browser player and composer for retro sounds.' :
            'Play, edit, and write songs in your browser with Songwalker Studio.',
        WORKSPACE: isSnesology ? 'Editor' : 'Studio',
        WORKSPACE_MODE: isSnesology ? 'studio' : 'player',
        TITLE: isSnesology ? 'SNESology — Retro Music Composer' : `${app.name} — Media Player and DAW`,
        DESCRIPTION: isSnesology
            ? 'Compose retro music in the browser with Songwalker and the SNESology instrument library.'
            : 'Play and compose music in the browser with SongWalker Studio, a media player and digital audio workstation.',
        URL: isSnesology ? 'https://snesology.org/' : 'https://songwalker.net/',
        ICON: isSnesology ? '/logos/icon.ico' : '/icon.ico',
    };

    return {
        name: 'songwalker-site-branding',
        transformIndexHtml: {
            order: 'pre',
            handler(html, context) {
                if (context.path !== '/index.html' && context.path !== '/') return html;
                return html.replace(/%SITE_(NAME|TITLE|DESCRIPTION|URL|ICON|WORKSPACE|WORKSPACE_MODE|BRAND|LOGO|CHAT_CHANNEL|INTRO)%/g,
                    (_, field: keyof typeof values) => values[field])
                    .replace('<!-- site-wordmark -->', isSnesology ? values.NAME :
                        `<img class="site-wordmark" src="/songwalker-wordmark.png" width="503" height="75" alt="${values.NAME}">`)
                    .replace('<!-- bundled-examples -->', exampleList.map(([slug, name]) =>
                        `<option value="${slug}">${name}</option>`).join(''))
                    .replace('<!-- site-app-links -->', isSnesology ? '' :
                        '<link rel="manifest" href="/songwalker.webmanifest"><link rel="apple-touch-icon" href="/app-icon-192.png">')
                    .replaceAll('<!-- site-learn-link -->',
                        `<a href="${isSnesology ? 'https://songwalker.net' : ''}/about.html" class="nav-link">Learn</a>`)
                    .replaceAll('<!-- site-downloads-link -->', isSnesology ? '' :
                        '<a href="/vsti.html" class="nav-link">Downloads</a>')
                    .replace('<!-- site-footer-link -->', isSnesology
                        ? 'Powered by <a href="https://songwalker.net/">SongWalker</a>'
                        : '<a href="https://songwalker.net/">songwalker.net</a>')
                    .replace('<!-- site-article -->', siteArticle);
            },
        },
    };
}

function verifySiteInstrumentRuntime(archivePaths: Record<string, string>): Plugin {
    return {
        name: 'verify-site-instrument-runtime',
        apply: 'build',
        async writeBundle({ dir }) {
            const pinnedMusicRevision = readFileSync(resolve(rootDirectory, 'scripts/music-ui.rev'), 'utf8').trim();
            const sharedMusicDirectory = resolve(dir!, 'shared-music');
            try {
                const stagedMusicRevision = readFileSync(resolve(sharedMusicDirectory, 'source-revision.txt'), 'utf8').trim();
                if (stagedMusicRevision !== pinnedMusicRevision) throw Error('The staged Music player revision does not match.');
                for (const file of ['ct-music.js', 'media-controller.js', 'music-studio.js', 'wasm/ct_music_core_bg.wasm']) {
                    readFileSync(resolve(sharedMusicDirectory, file));
                }
            } catch (error) {
                throw new Error('Stage the pinned shared Music player with scripts/stage-shared-player.sh before building the site.', { cause: error });
            }
            const runtimeDirectory = resolve(dir!, '_songwalker-relay');
            try {
                const loader = pathToFileURL(resolve(runtimeDirectory, 'relay_runtime.js'));
                const bytes = readFileSync(resolve(runtimeDirectory, 'relay_runtime_bg.wasm'));
                const relay = await import(/* @vite-ignore */ loader.href);
                await relay.default({ module_or_path: bytes });
                if (typeof rackSdk.instrument_editor_schema !== 'function' ||
                    typeof rackSdk.validate_instrument_editor !== 'function') {
                    throw Error('The Songwalker SDK does not export the instrument editor contract.');
                }
                for (const template of editorTemplates) {
                    const file = resolve(rootDirectory, 'src/instrument-hooks', template + '.jsx');
                    readInstrumentEditor(template, relay.run_hook_with_file(readFileSync(file, 'utf8'), file),
                        rackSdk.instrument_editor_schema(template));
                }
            } catch (error) {
                throw new Error('The site instrument editor could not load from the release package. ' +
                    'Run npm run build:instrument-hooks before building the site. ' + String(error), { cause: error });
            }
            await writeSiteRelease(rootDirectory, dir!, isSnesology ? 'snesology' : 'songwalker', pinnedMusicRevision, archivePaths);
        },
    };
}

export default defineConfig(async ({ command, mode }) => {
    const { plugin, archivePaths } = await examplePlugin(command === 'build');
    return {
        root: '.',
        publicDir: 'public',
        plugins: [siteBranding(), plugin, ...(mode === 'site-release' ? [verifySiteInstrumentRuntime(archivePaths)] : [])],
        define: {
            __SW_DEFAULT_EXAMPLE__: JSON.stringify(examples.source),
            __SW_EXAMPLE_CATALOG__: JSON.stringify(exampleCatalog),
            __SW_SOUND_BANK__: JSON.stringify(modern),
            __SW_AUDITION_BANKS__: JSON.stringify(auditionBanks),
            __SW_EXAMPLE_PATHS__: JSON.stringify(archivePaths),
            'import.meta.env.VITE_LIBRARY_URL': JSON.stringify(process.env.VITE_LIBRARY_URL ||
                (isSnesology ? 'https://snesology-daa154.gitlab.io' : 'https://clevertree.github.io/songwalker-library')),
            'import.meta.env.VITE_SNESOLOGY_CATALOG_URL': JSON.stringify(process.env.VITE_SNESOLOGY_CATALOG_URL ??
                'https://snesology-daa154.gitlab.io/index.json'),
            'import.meta.env.VITE_SONGWALKER_CATALOG_URL': JSON.stringify(process.env.VITE_SONGWALKER_CATALOG_URL ?? ''),
            'import.meta.env.VITE_SONG_STORAGE_KEY': JSON.stringify(isSnesology ? 'snesology_source' : 'songwalker_source'),
        },
        resolve: {
            alias: [
                // Songwalker registers its own language. Keep Monaco's editor features without the bundled language services.
                { find: /^monaco-editor$/, replacement: 'monaco-editor/esm/vs/editor/edcore.main.js' },
                ...(process.env.SONGWALKER_JS_DIST ? [
                    { find: 'songwalker-js/monaco', replacement: resolve(process.env.SONGWALKER_JS_DIST, 'monaco.js') },
                    { find: 'songwalker-js', replacement: resolve(process.env.SONGWALKER_JS_DIST, 'index.js') },
                ] : []),
            ],
        },
        optimizeDeps: {
            // Don't pre-bundle songwalker-js — esbuild breaks the WASM import.meta.url resolution
            exclude: ['songwalker-js'],
        },
        build: {
            outDir: 'dist',
            target: 'es2022',
            rollupOptions: {
                input: {
                    main: resolve(rootDirectory, 'index.html'),
                    about: resolve(rootDirectory, 'about.html'),
                    keyboard: resolve(rootDirectory, 'keyboard.html'),
                    vsti: resolve(rootDirectory, 'vsti.html'),
                },
                output: {
                    manualChunks: {
                        'monaco-editor': ['monaco-editor'],
                    },
                },
            },
        },
        server: {
            port: 3000,
            headers: {
                // Required for SharedArrayBuffer (AudioWorklet)
                'Cross-Origin-Opener-Policy': 'same-origin',
                'Cross-Origin-Embedder-Policy': 'require-corp',
            },
            fs: {
                // Allow serving files from symlinked songwalker-js (for npm link)
                allow: ['..'],
            },
        },
    };
});
