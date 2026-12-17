import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { RemoteReceiver } from '@remote-dom/core/receivers';
import { unzipSync } from 'fflate';

const origin = 'https://partner.example';

async function buildRelease(context) {
    const output = await mkdtemp('dist/test-listings-');
    context.after(() => rm(output, { recursive: true, force: true }));
    execFileSync(process.execPath, ['scripts/build-listings.mjs', origin, output]);

    const files = unzipSync(await readFile(`${output}/extension.zip`));
    assert.deepEqual(Buffer.from(files['listings.js']), await readFile(`${output}/listings.js`));

    return files;
}

test('one release places the approved-origin worker on two pages', async (context) => {
    const files = await buildRelease(context);
    const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));

    assert.deepEqual(Object.keys(files).sort(), ['listings.js', 'manifest.json']);
    assert.equal(manifest.protocol_version, 1);
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.deepEqual(manifest.extensions, [
        { target: 'listing.details', entry: 'listings.js' },
        { target: 'dashboard', entry: 'listings.js' },
    ]);
    assert.ok(new TextDecoder().decode(files['listings.js']).includes(origin));
});

test('the packaged worker waits for signed partner requests and preserves declined edits', async (context) => {
    const files = await buildRelease(context);
    const receiver = new RemoteReceiver();
    const handlers = new Set();
    const messages = [];
    const requests = [];
    const listing = { id: '123', sku: 'MUG', title: 'Blue mug' };

    runInNewContext(new TextDecoder().decode(files['listings.js']), {
        self: {
            addEventListener: (_, handle) => handlers.add(handle),
            removeEventListener: (_, handle) => handlers.delete(handle),
            postMessage(message) {
                if (message.type === 'mutate') receiver.connection.mutate(message.records);
                else messages.push(structuredClone(message));
            },
        },
        setTimeout, clearTimeout, AbortSignal, DOMException,
        async fetch(url, options) {
            requests.push({ url, ...options });
            return Response.json({ listings: [listing] });
        },
    });
    const send = data => Promise.all([...handlers].map(handle => handle({ data })));
    const props = id => receiver.get({ id }).properties;

    await send({ type: 'start' });
    const loading = send({ type: 'click', id: 'load', request: 10 });

    assert.equal(props('load').disabled, true);
    assert.deepEqual(messages, [
        { type: 'sign', method: 'POST', url: origin + '/v1/listings/list', request: 1, payload: { limit: 20 } },
    ]);
    assert.equal(requests.length, 0);

    const signed = { body: '{ "signed": true }', signature: 'v1=' + 'a'.repeat(64) };
    await send({ type: 'signature', request: 1, signed });
    await loading;

    assert.equal(requests[0].url, origin + '/v1/listings/list');
    assert.equal(requests[0].body, signed.body);
    assert.equal(requests[0].headers['Conveyr-Signature'], signed.signature);
    assert.equal(requests[0].credentials, 'omit');
    assert.equal(requests[0].redirect, 'error');
    assert.deepEqual(messages.at(-1), { type: 'complete', request: 10 });
    assert.equal(props('title').modelValue, listing.title);

    await send({ type: 'input', id: 'title', value: 'Green mug' });
    const saving = send({ type: 'click', id: 'save', request: 11 });
    assert.deepEqual(messages.at(-1).payload, { id: listing.id, title: 'Green mug' });
    await send({ type: 'signature', request: 2 });
    await saving;

    assert.equal(requests.length, 1);
    assert.equal(props('title').modelValue, 'Green mug');
    assert.equal(props('save').disabled, false);
    assert.deepEqual(messages.at(-1), { type: 'complete', request: 11 });
});
