// Resolve source imports to the same SDK that the tests initialize.
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.env.SONGWALKER_JS_DIST) {
    const entry = pathToFileURL(resolve(process.env.SONGWALKER_JS_DIST, 'index.js')).href;
    registerHooks({
        resolve(specifier, context, nextResolve) {
            return nextResolve(specifier === 'songwalker-js' ? entry : specifier, context);
        },
    });
}
