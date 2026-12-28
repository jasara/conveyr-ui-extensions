import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { zipSync } from 'fflate';
import { bundleWorkerFiles } from './bundle.js';

export const targets = [
    'dashboard', 'listing.details', 'order.details', 'inventory.details', 'inbound_shipment.details',
    'outbound_shipment.details', 'orders.index', 'inventory.index', 'app.settings',
] as const;

export type ReleaseTarget = typeof targets[number];

export interface ReleaseManifest {
    version: string
    protocol_version: 1
    extensions: { target: ReleaseTarget, entry: string }[]
}

// Conveyr's release limits, checked before upload. Conveyr validates every release again when it is submitted.
export const limits = {
    manifestBytes: 16 * 1024,
    entryBytes: 1024 * 1024,
    totalEntryBytes: 3 * 1024 * 1024,
    archiveBytes: 1024 * 1024,
};

export interface PackOptions {
    // Path to the release manifest.json. Defaults to manifest.json in the working directory.
    manifest?: string
    // Directory for the bundled entries and archive. Defaults to dist.
    outDir?: string
    // Archive file name ending in .zip inside outDir. Defaults to extension.zip.
    archive?: string
    // Source module for an entry, keyed by the manifest entry name. Defaults to a .ts, .tsx or .js file
    // with the entry's name, or an index file in a directory with that name, beside the manifest.
    sources?: Record<string, string>
    define?: Record<string, string>
    tsconfig?: string
    minify?: boolean
    // Overrides the default size limits in bytes.
    maxEntryBytes?: number
    maxTotalEntryBytes?: number
    maxArchiveBytes?: number
}

export interface PackedFile {
    name: string
    bytes: number
    sha256: string
    source?: string
}

export interface PackResult {
    archive: string
    files: PackedFile[]
    bytes: number
    sha256: string
}

export class ReleaseError extends Error {}

// Conveyr accepts numeric x.y.z versions of at most 32 characters.
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const entryName = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}\.js$/;
const manifestKeys = ['version', 'protocol_version', 'extensions'];
const extensionKeys = ['target', 'entry'];
const sourceExtensions = ['.ts', '.tsx', '.js'];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateManifest(value: unknown): ReleaseManifest {
    if (!isRecord(value)) throw new ReleaseError('The manifest must be a JSON object.');

    const { version, protocol_version: protocol, extensions } = value;
    const unknown = Object.keys(value).find(key => !manifestKeys.includes(key));
    if (unknown !== undefined) throw new ReleaseError(`The manifest has an unsupported key ${unknown}.`);
    if (protocol !== 1) throw new ReleaseError('The manifest protocol_version must be 1.');
    if (typeof version !== 'string' || version.length > 32 || !semver.test(version)) {
        throw new ReleaseError('The manifest version must be a numeric x.y.z version such as 1.0.0, at most 32 characters.');
    }
    if (!Array.isArray(extensions) || !extensions.length) throw new ReleaseError('The manifest must declare at least one extension.');

    const seen = new Set<string>();
    for (const [index, extension] of extensions.entries()) {
        if (!isRecord(extension)) throw new ReleaseError(`Extension ${index + 1} must be an object.`);

        const { target, entry } = extension;
        const unknownKey = Object.keys(extension).find(key => !extensionKeys.includes(key));
        if (unknownKey !== undefined) throw new ReleaseError(`Extension ${index + 1} has an unsupported key ${unknownKey}.`);
        if (typeof target !== 'string' || !(targets as readonly string[]).includes(target)) {
            throw new ReleaseError(`Extension ${index + 1} has an unknown target. Use one of: ${targets.join(', ')}.`);
        }
        if (seen.has(target)) throw new ReleaseError(`The target ${target} is declared more than once.`);
        if (typeof entry !== 'string' || !entryName.test(entry)) {
            throw new ReleaseError(`The ${target} entry must be a .js file name at the archive root of at most 120 letters, digits, hyphens or underscores, starting with a letter or digit.`);
        }

        seen.add(target);
    }

    return value as unknown as ReleaseManifest;
}

function findSource(directory: string, entry: string): string {
    const name = entry.slice(0, -'.js'.length);
    const candidates = [
        ...sourceExtensions.map(extension => join(directory, name + extension)),
        ...sourceExtensions.map(extension => join(directory, name, 'index' + extension)),
    ].filter(path => existsSync(path));

    const [source] = candidates;
    if (!source) throw new ReleaseError(`No source found for ${entry}. Add ${name}.ts, ${name}.tsx or ${name}.js beside the manifest, or pass --source ${entry}=<path>.`);
    if (candidates.length > 1) throw new ReleaseError(`Several sources match ${entry}: ${candidates.join(', ')}. Pass --source ${entry}=<path>.`);

    return source;
}

// esbuild reads tsconfig.json, jsconfig.json and package.json files above each input without listing them in its
// metafile, so they are protected too.
function configFiles(path: string): string[] {
    const files: string[] = [];
    for (let directory = dirname(path); ; directory = dirname(directory)) {
        files.push(...['tsconfig.json', 'jsconfig.json', 'package.json'].map(name => join(directory, name)));
        if (dirname(directory) === directory) return files;
    }
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

// Identifies the file a path names, so symlinks, hard links and case-insensitive names compare equal.
async function fileId(path: string): Promise<string | undefined> {
    try {
        const { dev, ino } = await stat(path, { bigint: true });
        return `${dev}:${ino}`;
    } catch (error) {
        // Inputs from a non-file namespace, such as <stdin>, name no file.
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined;
        throw error;
    }
}

export async function pack(options: PackOptions = {}): Promise<PackResult> {
    const manifestPath = resolve(options.manifest ?? 'manifest.json');
    const outDir = resolve(options.outDir ?? 'dist');
    const archiveName = options.archive ?? 'extension.zip';
    const archivePath = join(outDir, archiveName);
    const sources = options.sources ?? {};
    const maxEntryBytes = options.maxEntryBytes ?? limits.entryBytes;
    const maxTotalEntryBytes = options.maxTotalEntryBytes ?? limits.totalEntryBytes;
    const maxArchiveBytes = options.maxArchiveBytes ?? limits.archiveBytes;

    const manifestBytes = await readFile(manifestPath);
    if (manifestBytes.byteLength > limits.manifestBytes) {
        throw new ReleaseError(`manifest.json is ${manifestBytes.byteLength} bytes. The manifest must not exceed ${limits.manifestBytes} bytes.`);
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
    } catch {
        throw new ReleaseError(`${manifestPath} is not valid UTF-8 JSON.`);
    }

    const manifest = validateManifest(parsed);
    const entries = [...new Set(manifest.extensions.map(({ entry }) => entry))];
    for (const name of Object.keys(sources)) {
        if (!entries.includes(name)) throw new ReleaseError(`The manifest has no entry named ${name}.`);
    }

    // A .zip name cannot be an entry, a source module or a configuration file such as tsconfig.json or package.json.
    if (basename(archiveName) !== archiveName || !/^[^.].*\.zip$/i.test(archiveName)) {
        throw new ReleaseError(`The archive name ${archiveName} must be a .zip file name in the output directory.`);
    }

    // Entry names that differ only in case name one file on a case-insensitive file system, so the second write would
    // replace the first. Reject them before anything is written.
    const folded = new Map<string, string>();
    for (const entry of entries) {
        const other = folded.get(entry.toLowerCase());
        if (other !== undefined) throw new ReleaseError(`The entries ${other} and ${entry} differ only in case. Give each entry a distinct name.`);
        folded.set(entry.toLowerCase(), entry);
    }

    const resolved = entries.map(entry => sources[entry] ? resolve(sources[entry]) : findSource(dirname(manifestPath), entry));

    // Bundle every entry before writing anything, so the outputs can be checked against every file the build read.
    const bundles: Uint8Array[] = [];
    const inputs = new Set([manifestPath, ...(options.tsconfig ? [resolve(options.tsconfig)] : [])]);
    let totalEntryBytes = 0;
    for (const [index, entry] of entries.entries()) {
        const source = resolved[index]!;
        if (!sourceExtensions.some(extension => source.endsWith(extension))) throw new ReleaseError(`The source for ${entry} must be a .ts, .tsx or .js file.`);

        const { contents, inputs: read } = await bundleWorkerFiles(source, { define: options.define, tsconfig: options.tsconfig, minify: options.minify ?? true });
        if (contents.byteLength > maxEntryBytes) {
            throw new ReleaseError(`${entry} is ${contents.byteLength} bytes. Entries must not exceed ${maxEntryBytes} bytes.`);
        }

        totalEntryBytes += contents.byteLength;
        if (totalEntryBytes > maxTotalEntryBytes) {
            throw new ReleaseError(`The entries total at least ${totalEntryBytes} bytes. Together they must not exceed ${maxTotalEntryBytes} bytes.`);
        }

        bundles.push(contents);
        for (const path of [source, ...read]) {
            inputs.add(path);
            for (const config of configFiles(path)) inputs.add(config);
        }
    }

    const archive: Record<string, Uint8Array> = { 'manifest.json': manifestBytes };
    const files: PackedFile[] = [{ name: 'manifest.json', bytes: manifestBytes.byteLength, sha256: sha256(manifestBytes) }];
    for (const [index, entry] of entries.entries()) {
        archive[entry] = bundles[index]!;
        files.push({ name: entry, bytes: bundles[index]!.byteLength, sha256: sha256(bundles[index]!), source: resolved[index]! });
    }

    // ZIP times are local, so use local midnight to stay inside the ZIP date range in every time zone.
    const zip = zipSync(archive, { mtime: new Date(1980, 0, 1) });
    if (zip.byteLength > maxArchiveBytes) {
        throw new ReleaseError(`${basename(archivePath)} is ${zip.byteLength} bytes. Archives must not exceed ${maxArchiveBytes} bytes.`);
    }

    // Compare files rather than path strings, so no output can replace an input or another output through a symlink,
    // hard link or case-insensitive name.
    const outputs: [string, Uint8Array][] = [...entries.map((entry, index): [string, Uint8Array] => [join(outDir, entry), bundles[index]!]), [archivePath, zip]];
    const protectedIds = new Set<string>();
    for (const path of inputs) {
        const id = await fileId(path);
        if (id) protectedIds.add(id);
    }
    const overwrites = async (path: string, written: Set<string>): Promise<boolean> => {
        const id = await fileId(path);
        return id !== undefined && (protectedIds.has(id) || written.has(id));
    };
    for (const [path] of outputs) {
        if (await overwrites(path, new Set())) throw new ReleaseError(`Packing would overwrite ${path}. Choose another output directory or archive name.`);
    }

    await mkdir(outDir, { recursive: true });

    const written = new Set<string>();
    for (const [path, bytes] of outputs) {
        if (await overwrites(path, written)) throw new ReleaseError(`Packing would overwrite ${path}. Choose another output directory or archive name.`);
        // Renaming a new file into place replaces a symlink at the destination rather than writing through it.
        const temporary = join(outDir, `.${basename(path)}.${randomUUID()}.tmp`);
        try {
            await writeFile(temporary, bytes, { flag: 'wx' });
            await rename(temporary, path);
        } catch (error) {
            await rm(temporary, { force: true });
            throw error;
        }
        written.add((await fileId(path))!);
    }

    return { archive: archivePath, files, bytes: zip.byteLength, sha256: sha256(zip) };
}
