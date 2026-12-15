import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { MUTATION_TYPE_UPDATE_PROPERTY } from '@remote-dom/core';
import { RemoteReceiver } from '@remote-dom/core/receivers';

const bundle = await readFile(new URL('../dist/packing/packing.js', import.meta.url), 'utf8');

function mount() {
    const messages = [];
    const handlers = [];
    const receiver = new RemoteReceiver();
    const save = Promise.withResolvers();

    runInNewContext(bundle, {
        self: {
            addEventListener(event, handler) {
                if (event === 'message') handlers.push(handler);
            },
            postMessage(message) {
                messages.push(structuredClone(message));
                if (message.type === 'mutate') receiver.connection.mutate(message.records);
            },
        },
        setTimeout(handler) {
            save.promise.then(handler);
        },
    });

    return {
        messages,
        receiver,
        finishSave: save.resolve,
        send: data => Promise.all(handlers.map(handler => handler({ data }))),
    };
}

const first = { number: '#10', destination: 'Toronto', items: 3 };
const second = { number: '#11', destination: 'Ottawa', items: 5 };

test('the built example sends only changed props and waits for a save before acknowledging it', async () => {
    const worker = mount();
    await worker.send({ type: 'context', order: first });

    await worker.send({ type: 'input', id: 'note', value: 'Wrap' });

    assert.deepEqual(worker.messages.at(-1).records, [
        [MUTATION_TYPE_UPDATE_PROPERTY, 'note', 'hint', '4 of 500 characters'],
        [MUTATION_TYPE_UPDATE_PROPERTY, 'save', 'disabled', false],
    ]);

    const saving = worker.send({ type: 'click', id: 'save', request: 1 });
    await worker.send({ type: 'input', id: 'note', value: 'New draft' });
    assert.equal(worker.messages.some(message => message.type === 'complete'), false);

    worker.finishSave();
    await saving;

    assert.equal(worker.receiver.get({ id: 'summary' }).properties.description, 'Saved in this demo: Wrap');
    assert.equal(worker.receiver.get({ id: 'save' }).properties.disabled, false);
    assert.deepEqual(worker.messages.at(-1), { type: 'complete', request: 1 });
});

test('an old save cannot update a new order', async () => {
    const worker = mount();
    await worker.send({ type: 'context', order: first });
    await worker.send({ type: 'input', id: 'note', value: 'Wrap' });

    const saving = worker.send({ type: 'click', id: 'save', request: 9 });
    await worker.send({ type: 'context', order: second });
    worker.finishSave();
    await saving;

    assert.equal(worker.receiver.get({ id: 'summary' }).properties.title, 'Order #11 · Ottawa');
    assert.equal(worker.receiver.get({ id: 'summary' }).properties.tone, 'info');
    assert.equal(worker.receiver.get({ id: 'save' }).properties.disabled, true);
    assert.deepEqual(worker.messages.at(-1), { type: 'complete', request: 9 });
});
