import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const checkout = process.argv[2];
if (!checkout) throw new Error('Pass the path to the reviewed conveyr-ui checkout.');

const path = 'resources/js/uiExtensions/schemaV1.ts';
const source = await readFile(join(checkout, path), 'utf8');
const output = new URL('../src/schemaV1.ts', import.meta.url);
const snapshot = `// Generated from conveyr-ui/${path} by npm run sync:schema. Do not edit.\n${source}`;

if (process.argv.includes('--check')) {
    if (await readFile(output, 'utf8') !== snapshot) throw new Error('The SDK schema is stale.');
} else {
    await writeFile(output, snapshot);
}
