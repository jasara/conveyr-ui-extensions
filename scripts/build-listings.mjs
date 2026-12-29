import { pack } from '../dist/sdk/node/pack.js';

const origin = process.argv[2];
const output = process.argv[3] ?? 'dist/listings';
if (!origin || !URL.canParse(origin) || new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin) {
    throw new Error('Supply the approved HTTPS origin without a path or trailing slash.');
}

await pack({
    manifest: 'examples/listings/manifest.json',
    outDir: output,
    sources: { 'listing.js': 'examples/listings/index.tsx', 'settings.js': 'examples/settings/index.tsx' },
    define: { partnerOrigin: JSON.stringify(origin) },
    tsconfig: 'tsconfig.json',
});
