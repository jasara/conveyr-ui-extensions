import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { RemoteReceiver } from '@remote-dom/core/receivers';
import { build } from 'esbuild';

async function worker(source) {
    const { outputFiles } = await build({
        stdin: { contents: source, resolveDir: process.cwd(), loader: 'ts' },
        bundle: true, format: 'iife', write: false,
    });
    const receiver = new RemoteReceiver();
    const messages = [];
    const handlers = [];
    const self = {
        addEventListener: (_, handler) => handlers.push(handler),
        postMessage: (message) => {
            const copy = structuredClone(message);
            if (copy.type === 'mutate') receiver.connection.mutate(copy.records);
            else messages.push(copy);
        },
    };
    runInNewContext(outputFiles[0].text, { self });
    const send = data => Promise.all(handlers.map(handler => handler({ data })));

    await send({ type: 'start' });

    return { receiver, send, messages };
}

test('nested inputs and named slot actions stay inside the worker and update the same remote nodes', async () => {
    const source = await readFile('examples/components/index.ts', 'utf8');
    const { receiver, send, messages } = await worker(source);
    const badge = receiver.get({ id: 'result' });

    assert.equal(badge.properties.text, 'Standard');
    assert.equal(receiver.get({ id: 'heading' }).attributes.slot, 'header');
    assert.equal(receiver.get({ id: 'apply' }).attributes.slot, 'footer');

    await send({ type: 'input', id: 'wrap', value: 'false' });
    assert.equal(badge.properties.text, 'Standard');

    await send({ type: 'input', id: 'wrap', value: true });
    await send({ type: 'click', id: 'apply', request: 5 });

    assert.equal(badge.properties.text, 'Wrapped');
    assert.equal(receiver.get({ id: 'apply' }).properties.trigger, 'Applied');
    assert.deepEqual(messages, [{ type: 'complete', request: 5 }]);
});

test('replaces a changed subtree and stops dispatching to removed controls', async () => {
    const { receiver, send, messages } = await worker(`
        import { definePartnerExtension } from './src/index.ts';
        definePartnerExtension(() => {
            let visible = true;
            return () => [{
                id: 'box', element: 'Box', properties: {},
                children: visible ? [{
                    id: 'remove', element: 'PlainButton', properties: { text: 'Remove' },
                    onClick() { visible = false; },
                }] : [],
            }];
        });
    `);

    await send({ type: 'click', id: 'remove', request: 1 });
    await send({ type: 'click', id: 'remove', request: 2 });

    assert.equal(receiver.get({ id: 'box' }).children.length, 0);
    assert.deepEqual(messages, [{ type: 'complete', request: 1 }]);
});
