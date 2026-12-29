import { copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const checkout = process.argv[2];
if (!checkout) throw new Error('Pass the Clevertree Components checkout with visualizer-signal.js.');
const directory = new URL('../public/_songwalker-visualizer/', import.meta.url);
await mkdir(directory, { recursive: true });
await copyFile(resolve(checkout, 'apps/music-tauri/ui/assets/music/visualizer-signal.js'),
    new URL('visualizer-signal.js', directory));

const bindings = process.argv[3];
if (!bindings) throw new Error('Pass the built ct-music-wasm artifact directory.');
for (const filename of ['ct_music_core.js', 'ct_music_core_bg.wasm']) {
    await copyFile(resolve(bindings, filename), new URL(filename, directory));
}
