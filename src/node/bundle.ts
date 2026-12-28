import { build, type BuildOptions } from 'esbuild';

export interface BundleOptions {
    // Replace global identifiers with JSON values, e.g. { partnerOrigin: '"https://api.partner.example"' }.
    define?: Record<string, string>
    // Defaults to the nearest tsconfig.json, which esbuild discovers from each entry.
    tsconfig?: string
    minify?: boolean
}

export type WorkerSource = string | { contents: string, resolveDir?: string, loader?: 'ts' | 'tsx' | 'js' | 'jsx' };

// Conveyr loads each entry as a self-contained classic Web Worker. JSX uses the SDK's automatic runtime.
function workerOptions({ define, tsconfig, minify = false }: BundleOptions): BuildOptions {
    return {
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: 'es2022',
        jsx: 'automatic',
        jsxImportSource: '@prepbusiness/ui-extensions',
        write: false,
        logLevel: 'silent',
        minify,
        ...(define ? { define } : {}),
        ...(tsconfig ? { tsconfig } : {}),
    };
}

export async function bundleWorker(source: WorkerSource, options: BundleOptions = {}): Promise<Uint8Array> {
    const input: BuildOptions = typeof source === 'string'
        ? { entryPoints: [source] }
        : { stdin: { contents: source.contents, resolveDir: source.resolveDir ?? process.cwd(), loader: source.loader ?? 'tsx', sourcefile: 'worker.tsx' } };
    const { outputFiles = [] } = await build({ ...workerOptions(options), ...input, outdir: 'out' });
    const [output] = outputFiles;
    if (!output || outputFiles.length !== 1) throw new Error('The worker must bundle into a single file.');

    return output.contents;
}
