import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { RemoteReceiver } from '@remote-dom/core/receivers';
import { unzipSync } from 'fflate';

const origin = 'https://partner.example';
const sources = { 'listing.js': 'examples/listings/index.tsx', 'settings.js': 'examples/settings/index.tsx' };
const signed = { body: '{ "signed": true }', signature: 'v1=' + 'a'.repeat(64) };

async function buildRelease(context, destination = origin) {
    const output = await mkdtemp('dist/test-listings-');
    context.after(() => rm(output, { recursive: true, force: true }));
    execFileSync(process.execPath, ['scripts/build-listings.mjs', destination, output]);

    const files = unzipSync(await readFile(`${output}/extension.zip`));
    for (const name of ['listing.js', 'settings.js']) {
        assert.deepEqual(Buffer.from(files[name]), await readFile(`${output}/${name}`));
    }

    return files;
}

function startWorker(bundle) {
    const receiver = new RemoteReceiver();
    const handlers = new Set();
    const messages = [];
    const requests = [];

    runInNewContext(new TextDecoder().decode(bundle), {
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
            return new Response(null, { status: 204 });
        },
    });
    const send = data => Promise.all([...handlers].map(handle => handle({ data })));
    const props = id => receiver.get({ id }).properties;
    const roots = () => receiver.root.children.map(({ id, element }) => [id, element]);

    return { send, props, roots, messages, requests, receiver };
}

test('the release separates the read-only listing from partner settings', async (context) => {
    const files = await buildRelease(context);
    const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));

    assert.deepEqual(Object.keys(files).sort(), ['listing.js', 'manifest.json', 'settings.js']);
    assert.equal(manifest.protocol_version, 1);
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.deepEqual(manifest.extensions, [
        { target: 'listing.details', entry: 'listing.js' },
        { target: 'app.settings', entry: 'settings.js' },
    ]);

    for (const { target, entry } of manifest.extensions) {
        assert.ok((await readFile(sources[entry], 'utf8')).includes(`defineExtension('${target}',`), `${entry} renders ${target}`);
    }

    const { send, props, roots, messages, requests } = startWorker(files['listing.js']);
    await send({ type: 'start', listing: { sku: 'MUG', title: 'Blue mug', status: 'synced' } });

    assert.deepEqual(roots(), [['listing', 'Alert']]);
    assert.equal(props('listing').title, 'Blue mug');
    assert.match(props('listing').description, /MUG.*synced/);
    assert.deepEqual(messages, []);
    assert.deepEqual(requests, []);

    const restricted = startWorker(files['listing.js']);
    await restricted.send({ type: 'start' });
    assert.match(restricted.props('listing').description, /listing access/);
});

test('the settings worker retains declined edits and forwards only the signed setting', async (context) => {
    const files = await buildRelease(context);
    const { send, props, roots, messages, requests } = startWorker(files['settings.js']);
    await send({ type: 'start' });
    assert.deepEqual(roots(), [['details', 'Alert'], ['instructions', 'Input'], ['save', 'PrimaryButton']]);
    assert.equal(props('save').disabled, true);
    await send({ type: 'input', id: 'instructions', value: 'a'.repeat(201) });
    assert.equal(props('save').disabled, true);
    await send({ type: 'input', id: 'instructions', value: 'Use paper' });

    const saving = send({ type: 'click', id: 'save', request: 10 });

    assert.equal(props('instructions').disabled, true);
    assert.deepEqual(messages, [
        { type: 'sign', method: 'POST', url: origin + '/v1/settings/update', request: 1, payload: { packingInstructions: 'Use paper' } },
    ]);
    await send({ type: 'signature', request: 1 });
    await saving;

    assert.equal(requests.length, 0);
    assert.equal(props('instructions').modelValue, 'Use paper');
    assert.equal(props('save').disabled, false);
    assert.deepEqual(messages.at(-1), { type: 'complete', request: 10 });

    const retry = send({ type: 'click', id: 'save', request: 11 });
    await send({ type: 'signature', request: 2, signed });
    await retry;

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, origin + '/v1/settings/update');
    assert.equal(requests[0].body, signed.body);
    assert.equal(requests[0].headers['Conveyr-Signature'], signed.signature);
    assert.equal(requests[0].credentials, 'omit');
    assert.equal(requests[0].redirect, 'error');
    assert.equal(props('details').tone, 'success');
    assert.deepEqual(messages.at(-1), { type: 'complete', request: 11 });
});

test('the seed simulates a save after signing and never contacts a partner', async (context) => {
    const files = await buildRelease(context, 'https://api.partner.example');
    const { send, props, messages, requests } = startWorker(files['settings.js']);
    await send({ type: 'start' });
    await send({ type: 'input', id: 'instructions', value: 'Use paper' });

    const saving = send({ type: 'click', id: 'save', request: 1 });
    assert.equal(messages[0].url, 'https://api.partner.example/v1/settings/update');
    await send({ type: 'signature', request: 1, signed });
    await saving;

    assert.equal(props('save').text, 'Simulate save');
    assert.match(props('details').description, /No changes were saved/);
    assert.deepEqual(requests, []);
});
