import { verifySiteRelease } from './site-release.mjs';

const [target, revision, artifact] = process.argv.slice(2);
if (!target || !/^[0-9a-f]{40}$/.test(revision ?? '')) {
    console.error('Usage: npm run verify:release -- DIRECTORY_OR_SITE_URL FULL_COMMIT [LOCAL_ARTIFACT_DIRECTORY]');
    process.exit(2);
}
try {
    const release = await verifySiteRelease(target, revision, artifact);
    console.log(`Verified ${release.site} source ${release.editor}, ${release.examples.length} examples, and ${Object.keys(release.assets).length} runtime files.`);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
