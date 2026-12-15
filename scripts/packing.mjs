import { build, context } from 'esbuild';

const options = {
    entryPoints: ['examples/packing/index.ts'],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: 'dist/packing/packing.js',
};

if (process.argv.includes('--serve')) {
    const server = await context({ ...options, write: false });
    await server.serve({ host: '127.0.0.1', port: 4387, cors: { origin: ['*'] } });
    process.stdout.write('Packing extension available at http://127.0.0.1:4387/packing.js\n');
} else {
    await build({ ...options, minify: true });
}
