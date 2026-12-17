import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { zipSync } from 'fflate';

const origin = process.argv[2];
const output = process.argv[3] ?? 'dist/listings';
if (!origin || !URL.canParse(origin) || new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin) {
    throw new Error('Supply the approved HTTPS origin without a path or trailing slash.');
}

await build({
    bundle: true,
    format: 'iife',
    target: 'es2022',
    entryPoints: { listing: 'examples/listings/index.ts', settings: 'examples/settings/index.ts' },
    define: { partnerOrigin: JSON.stringify(origin) },
    minify: true,
    outdir: output,
});

const archive = zipSync({
    'manifest.json': await readFile('examples/listings/manifest.json'),
    'listing.js': await readFile(`${output}/listing.js`),
    'settings.js': await readFile(`${output}/settings.js`),
});
await writeFile(`${output}/extension.zip`, archive);
