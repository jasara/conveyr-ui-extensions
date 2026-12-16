import { build, context } from 'esbuild';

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
        entryPoints: { packing: 'examples/packing/index.ts', preferences: 'examples/preferences/index.ts' },
        define: { partnerOrigin: JSON.stringify('http://127.0.0.1:4389') },
        outdir: 'dist/dev',
        outfile: undefined,
        write: false,
    });
    await server.serve({ host: '127.0.0.1', port: 4387, cors: { origin: ['*'] } });
    process.stdout.write('Packing extension available at http://127.0.0.1:4387/packing.js\n');
} else if (process.argv[2] === '--preferences') {
    const origin = process.argv[3];
    if (!origin || !URL.canParse(origin) || new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin) {
        throw new Error('Supply the approved HTTPS origin without a path or trailing slash.');
    }

    await build({
        ...options,
        entryPoints: ['examples/preferences/index.ts'],
        define: { partnerOrigin: JSON.stringify(origin) },
        minify: true,
        outfile: 'dist/preferences/preferences.js',
    });
} else {
    await build({ ...options, minify: true });
}
