// Regenerate the offline copy from the Clevertree Music components checkout.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const check = args[0] === '--check';
const [checkout, ...extra] = check ? args.slice(1) : args;
if (!checkout || extra.length) throw Error('Usage: node scripts/sync-transport-range.mjs [--check] <clevertree-components checkout>');

const from = resolve(checkout, 'apps/music-tauri/ui/assets/shared/transport-range.js');
const to = new URL('../src/vendor/transport-range.js', import.meta.url);
const source = readFileSync(from);
if (check) {
    if (!source.equals(readFileSync(to))) throw Error('The Songwalker transport helper differs from the Clevertree Music source.');
} else {
    writeFileSync(to, source);
}
