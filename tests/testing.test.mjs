import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestHost } from '../dist/sdk/node/testing.js';

const origin = 'https://partner.example';
const signed = { body: '{"signed":true}', signature: 'v1=' + 'a'.repeat(64) };
const settings = { define: { partnerOrigin: JSON.stringify(origin) } };

const entities = {
    listing: { title: 'Blue mug', sku: 'MUG', status: 'synced' },
    order: { id: 42, orderId: 'ORD-1001', status: 'processing' },
    inventory: { id: 7, title: 'Blue mug', merchantSku: 'MUG-1' },
    inboundShipment: { id: '15', name: 'Inbound 15', status: 'receiving' },
    outboundShipment: { id: 9, name: null, status: 'shipped' },
};

test('mounts a JSX entry, applies mutations and awaits clicks', async () => {
    const host = await createTestHost('examples/orders/index.tsx', { target: 'order.details' });
    assert.deepEqual(host.tree(), []);

    await host.start({ order: entities.order });
    const [card] = host.tree();
    assert.equal(card.element, 'Card');
    assert.equal(card.properties.title, 'Order ORD-1001');
    assert.equal(host.findAll('Badge')[0].slot, 'actions');
    assert.equal(host.props('add-note').disabled, true);

    const [textarea] = host.findAll('Textarea');
    await host.input(textarea.id, 'Fragile');
    await host.input(textarea.id, 42);
    assert.equal(host.props(textarea.id).modelValue, 'Fragile');
    assert.equal(host.props('add-note').disabled, false);

    await host.click('add-note');
    assert.deepEqual(host.messages, [{ type: 'complete', request: 1 }]);
    assert.equal(host.findAll('Alert')[0].properties.description, 'Fragile');
    assert.ok(host.mutations.length >= 3);
});

test('narrows each target and delivers every entity context', async () => {
    for (const [target, key] of [['listing.details', 'listing'], ['order.details', 'order'], ['inventory.details', 'inventory'],
        ['inbound_shipment.details', 'inboundShipment'], ['outbound_shipment.details', 'outboundShipment'], ['dashboard', undefined]]) {
        const host = await createTestHost({ contents: `
            import { defineExtension } from './src/index.ts';
            defineExtension(${JSON.stringify(target)}, context => () => [
                { id: 'context', element: 'Alert', properties: { title: 'Context', description: JSON.stringify(context), tone: 'info' } },
            ]);
        ` });
        await host.start(entities);
        assert.deepEqual(JSON.parse(host.props('context').description), key ? { [key]: entities[key] } : {}, target);
    }

    const all = await createTestHost({ contents: `
        import { definePartnerExtension } from './src/index.ts';
        definePartnerExtension(context => () => [
            { id: 'context', element: 'Alert', properties: { title: 'Context', description: JSON.stringify(context), tone: 'info' } },
        ]);
    ` });
    await all.start(entities);
    assert.deepEqual(JSON.parse(all.props('context').description), entities);
});

test('stubs declined and approved signatures and the partner request', async () => {
    const requests = [];
    const host = await createTestHost('examples/settings/index.tsx', {
        ...settings,
        globals: {
            async fetch(url, options) {
                requests.push({ url, ...options });
                return new Response(null, { status: 204 });
            },
        },
    });
    await host.start();
    await host.input('instructions', 'Use paper');

    await host.click('save');
    assert.equal(requests.length, 0);
    assert.deepEqual(host.signatureRequests, [
        { request: 1, method: 'POST', url: `${origin}/v1/settings/update`, payload: { packingInstructions: 'Use paper' } },
    ]);
    assert.match(host.props('details').description, /Could not complete/);
    assert.equal(host.props('save').disabled, false);

    host.sign(async ({ payload }) => ({ ...signed, body: JSON.stringify({ payload }) }));
    await host.click('save');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body, '{"payload":{"packingInstructions":"Use paper"}}');
    assert.equal(requests[0].headers['Conveyr-Signature'], signed.signature);
    assert.equal(host.props('details').tone, 'success');
    assert.deepEqual(host.messages.filter(message => message.type === 'complete'), [
        { type: 'complete', request: 1 }, { type: 'complete', request: 2 },
    ]);
});

test('network requests fail unless fetch is supplied', async () => {
    const host = await createTestHost('examples/settings/index.tsx', { ...settings, sign: () => signed });
    await host.start();
    await host.input('instructions', 'Use paper');
    await host.click('save');

    assert.equal(host.signatureRequests.length, 1);
    assert.match(host.props('details').description, /Could not complete/);
});

test('reports unknown components, unhandled clicks, handler errors and failing responders', async () => {
    const host = await createTestHost({ contents: `
        import { definePartnerExtension, fetchConveyrSignature } from './src/index.ts';
        definePartnerExtension(() => () => [
            { id: 'label', element: 'Badge', properties: { text: 'Label' } },
            { id: 'fail', element: 'PlainButton', properties: { text: 'Fail' }, onClick() { throw new Error('Broken'); } },
            { id: 'sign', element: 'PlainButton', properties: { text: 'Sign' },
                onClick: () => fetchConveyrSignature({ method: 'POST', url: 'https://partner.example/a', payload: {} }).then(() => {}) },
        ]);
    ` });
    await host.start();

    await assert.rejects(host.click('missing'), /No component with ID missing/);
    assert.throws(() => host.props('missing'), /No component with ID missing/);
    await assert.rejects(host.click('label'), /did not handle the click/);
    await assert.rejects(host.click('fail'), /Broken/);
    assert.deepEqual(host.messages.at(-1), { type: 'error' });

    host.sign(() => { throw new Error('Responder failed'); });
    await assert.rejects(host.click('sign'), /Responder failed/);
});
