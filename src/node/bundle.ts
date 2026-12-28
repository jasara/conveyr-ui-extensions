import { resolve } from 'node:path';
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

export interface BundledWorker {
    contents: Uint8Array
    // Absolute paths of every file esbuild read to build the worker.
    inputs: string[]
}

export async function bundleWorkerFiles(source: WorkerSource, options: BundleOptions = {}): Promise<BundledWorker> {
    const input: BuildOptions = typeof source === 'string'
        ? { entryPoints: [source] }
        : { stdin: { contents: source.contents, resolveDir: source.resolveDir ?? process.cwd(), loader: source.loader ?? 'tsx', sourcefile: 'worker.tsx' } };
    const { outputFiles = [], metafile } = await build({ ...workerOptions(options), ...input, outdir: 'out', metafile: true });
    const [output] = outputFiles;
    if (!output || outputFiles.length !== 1) throw new Error('The worker must bundle into a single file.');

    // Metafile inputs are relative to the working directory; namespaced inputs such as <stdin> are not files.
    const inputs = Object.keys(metafile?.inputs ?? {}).filter(path => !/^[\w-]{2,}:/.test(path) && path !== '<stdin>').map(path => resolve(path));

    return { contents: output.contents, inputs };
}

export async function bundleWorker(source: WorkerSource, options: BundleOptions = {}): Promise<Uint8Array> {
    return (await bundleWorkerFiles(source, options)).contents;
}
