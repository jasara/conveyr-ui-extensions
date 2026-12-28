#!/usr/bin/env node
import { relative } from 'node:path';
import { parseArgs } from 'node:util';
import { pack, ReleaseError } from './pack.js';

const usage = `Usage: conveyr-ext pack [options]

Bundles each entry in a version 1 release manifest into a classic Web Worker and writes an upload-ready ZIP.

Options:
  --manifest <path>          Release manifest (default: manifest.json)
  --out <dir>                Output directory (default: dist)
  --archive <name>           Archive file name (default: extension.zip)
  --source <entry=path>      Source module for an entry, e.g. listing.js=src/listing.tsx. Repeatable.
  --define <name=json>       Replace a global identifier with a JSON value. Repeatable.
  --tsconfig <path>          tsconfig.json for the bundler
  --max-entry-bytes <n>      Maximum size of each bundled entry
  --max-total-bytes <n>      Maximum combined size of the bundled entries
  --max-archive-bytes <n>    Maximum size of the archive
  --no-minify                Keep the bundles readable
  -h, --help                 Show this help`;

function pairs(values: string[] | undefined, option: string): Record<string, string> {
    return Object.fromEntries((values ?? []).map((value) => {
        const separator = value.indexOf('=');
        if (separator < 1) throw new ReleaseError(`--${option} expects name=value, received ${value}.`);

        return [value.slice(0, separator), value.slice(separator + 1)];
    }));
}

function bytes(value: string | undefined, option: string): number | undefined {
    if (value === undefined) return undefined;
    if (!/^[1-9]\d*$/.test(value)) throw new ReleaseError(`--${option} expects a positive whole number of bytes.`);

    return Number(value);
}

async function main(argv: string[]): Promise<void> {
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            'manifest': { type: 'string' },
            'out': { type: 'string' },
            'archive': { type: 'string' },
            'source': { type: 'string', multiple: true },
            'define': { type: 'string', multiple: true },
            'tsconfig': { type: 'string' },
            'max-entry-bytes': { type: 'string' },
            'max-total-bytes': { type: 'string' },
            'max-archive-bytes': { type: 'string' },
            'no-minify': { type: 'boolean' },
            'help': { type: 'boolean', short: 'h' },
        },
    });

    const [command, ...rest] = positionals;
    if (values.help || !command) {
        console.log(usage);
        return;
    }
    if (command !== 'pack') throw new ReleaseError(`Unknown command ${command}.\n\n${usage}`);
    if (rest.length) throw new ReleaseError(`Unexpected argument ${rest[0]}.`);

    const define = pairs(values.define, 'define');
    for (const [name, value] of Object.entries(define)) {
        try {
            JSON.parse(value);
        } catch {
            throw new ReleaseError(`--define ${name} must be a JSON value, e.g. ${name}='"https://api.partner.example"'.`);
        }
    }

    const result = await pack({
        manifest: values.manifest,
        outDir: values.out,
        archive: values.archive,
        sources: pairs(values.source, 'source'),
        define,
        tsconfig: values.tsconfig,
        minify: !values['no-minify'],
        maxEntryBytes: bytes(values['max-entry-bytes'], 'max-entry-bytes'),
        maxTotalEntryBytes: bytes(values['max-total-bytes'], 'max-total-bytes'),
        maxArchiveBytes: bytes(values['max-archive-bytes'], 'max-archive-bytes'),
    });

    for (const file of result.files) console.log(`${file.sha256}  ${file.name} (${file.bytes} bytes)`);
    console.log(`${result.sha256}  ${relative(process.cwd(), result.archive) || result.archive} (${result.bytes} bytes)`);
}

main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`conveyr-ext: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
});
