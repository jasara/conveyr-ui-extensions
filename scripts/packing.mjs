import { readFile, writeFile } from 'node:fs/promises';
import { build, context } from 'esbuild';
import { zipSync } from 'fflate';

const options = {
    entryPoints: ['examples/packing/index.ts'],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: 'dist/packing/packing.js',
};

if (process.argv.includes('--serve')) {
    const { startDemoServices } = await import('./demo-services.mjs');
    startDemoServices();
    const server = await context({
        ...options,
        entryPoints: { packing: 'examples/packing/index.ts', listings: 'examples/listings/index.ts' },
        define: { partnerOrigin: JSON.stringify('http://127.0.0.1:4389') },
        outdir: 'dist/dev',
        outfile: undefined,
        write: false,
    });
    await server.serve({ host: '127.0.0.1', port: 4387, cors: { origin: ['*'] } });
    process.stdout.write('Packing extension available at http://127.0.0.1:4387/packing.js\n');
} else if (process.argv[2] === '--listings') {
    const origin = process.argv[3];
    const output = process.argv[4] ?? 'dist/listings';
    if (!origin || !URL.canParse(origin) || new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin) {
        throw new Error('Supply the approved HTTPS origin without a path or trailing slash.');
    }

    await build({
        ...options,
        entryPoints: ['examples/listings/index.ts'],
        define: { partnerOrigin: JSON.stringify(origin) },
        minify: true,
        outfile: `${output}/listings.js`,
    });

    const archive = zipSync({
        'manifest.json': await readFile('examples/listings/manifest.json'),
        'listings.js': await readFile(`${output}/listings.js`),
    });
    await writeFile(`${output}/extension.zip`, archive);
} else {
    await build({ ...options, minify: true });
}
