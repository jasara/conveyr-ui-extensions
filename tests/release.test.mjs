import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import test from 'node:test';
import { unzipSync } from 'fflate';

test('one release places the approved-origin worker on two pages', async (context) => {
    const output = await mkdtemp('dist/test-listings-');
    context.after(() => rm(output, { recursive: true, force: true }));
    const origin = 'https://partner.example';
    execFileSync(process.execPath, ['scripts/packing.mjs', '--listings', origin, output]);

    const files = unzipSync(await readFile(`${output}/extension.zip`));
    const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));

    assert.deepEqual(Object.keys(files).sort(), ['listings.js', 'manifest.json']);
    assert.equal(manifest.protocol_version, 1);
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.deepEqual(manifest.extensions, [
        { target: 'listing.details', entry: 'listings.js' },
        { target: 'dashboard', entry: 'listings.js' },
    ]);
    assert.deepEqual(Buffer.from(files['listings.js']), await readFile(`${output}/listings.js`));
    assert.ok(new TextDecoder().decode(files['listings.js']).includes(origin));
});
