import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { MUTATION_TYPE_UPDATE_PROPERTY } from '@remote-dom/core';
import { RemoteReceiver } from '@remote-dom/core/receivers';
import { build } from 'esbuild';
import { schemaV1 } from '../dist/sdk/schemaV1.js';

const valid = /^[a-zA-Z0-9_-]{1,64}$/;

async function worker(source, start = {}) {
    const { outputFiles } = await build({
        stdin: { contents: source, resolveDir: process.cwd(), loader: 'tsx' },
        bundle: true, format: 'iife', write: false, tsconfig: 'tsconfig.json',
    });
    const receiver = new RemoteReceiver();
    const messages = [];
    const batches = [];
    const handlers = [];
    const self = {
        addEventListener: (_, handler) => handlers.push(handler),
        postMessage: (message) => {
            const copy = structuredClone(message);
            if (copy.type === 'mutate') {
                batches.push(copy.records);
                receiver.connection.mutate(copy.records);
            } else messages.push(copy);
        },
    };
    runInNewContext(outputFiles[0].text, { self });
    const send = data => Promise.all(handlers.map(handler => handler({ data })));

    await send({ type: 'start', ...start });

    return { receiver, send, messages, batches, ids: () => ids(receiver.root) };
}

function ids(node) {
    return node.children.map(child => ({ id: child.id, element: child.element, slot: child.attributes?.slot, children: ids(child) }));
}

function flatten(tree) {
    return tree.flatMap(node => [node, ...flatten(node.children)]);
}

const order = { id: 42, orderId: 'ORD-1001', status: 'processing' };
const entities = {
    listing: { title: 'Blue mug', sku: 'MUG', status: 'synced' },
    order,
    inventory: { id: 7, title: 'Blue mug', merchantSku: 'MUG-1' },
    inboundShipment: { id: '15', name: 'Inbound 15', status: 'receiving' },
    outboundShipment: { id: 9, name: null, status: 'shipped' },
};

test('the JSX order example renders slots, dispatches input and clicks and keeps its nodes', async () => {
    const source = await readFile('examples/orders/index.tsx', 'utf8');
    const { receiver, send, messages, batches, ids } = await worker(source, { order });
    const [card] = ids();
    const nodes = flatten(ids());

    assert.equal(card.element, 'Card');
    assert.equal(receiver.get(card).properties.title, 'Order ORD-1001');
    assert.ok(nodes.every(node => valid.test(node.id)));
    assert.deepEqual(nodes.filter(node => node.slot).map(node => [node.element, node.slot]), [
        ['DescriptionListItem', 'items'],
        ['Badge', 'actions'],
    ]);

    const textarea = nodes.find(node => node.element === 'Textarea');
    const button = receiver.get({ id: 'add-note' });
    assert.equal(button.properties.disabled, true);

    await send({ type: 'input', id: textarea.id, value: 42 });
    await send({ type: 'input', id: textarea.id, value: 'Fragile' });

    // Typing only updates properties, so the host keeps focus in the same textarea.
    assert.ok(batches.at(-1).every(([type]) => type === MUTATION_TYPE_UPDATE_PROPERTY));
    assert.equal(receiver.get(textarea).properties.modelValue, 'Fragile');
    assert.equal(button.properties.disabled, false);

    await send({ type: 'click', id: 'add-note', request: 3 });

    const alert = flatten(ids()).find(node => node.element === 'Alert');
    assert.equal(receiver.get(alert).properties.description, 'Fragile');
    assert.equal(flatten(ids()).find(node => node.element === 'Textarea').id, textarea.id);
    assert.deepEqual(messages, [{ type: 'complete', request: 3 }]);

    const restricted = await worker(source);
    assert.deepEqual(restricted.ids().map(node => node.element), ['Alert']);
    assert.match(restricted.receiver.get(restricted.ids()[0]).properties.description, /order access/);
});

test('automatic IDs are valid, deterministic and survive unrelated siblings', async () => {
    const source = `
        import { definePartnerExtension, Alert, Input, Stack } from './src/index.ts';
        definePartnerExtension(() => {
            let name = '';
            return () => (
                <Stack>
                    {name ? <Alert title="Hello" description={name} tone="info" /> : null}
                    <Input label="Name" hint="" modelValue={name} disabled={false} onInput={value => { name = value; }} />
                    <Input label="Other" hint="" />
                </Stack>
            );
        });
    `;
    const first = await worker(source);
    const second = await worker(source);
    const [stack] = first.ids();
    const [name, other] = stack.children;

    assert.deepEqual(first.ids(), second.ids());
    assert.ok(flatten(first.ids()).every(node => valid.test(node.id)));
    assert.notEqual(name.id, other.id);

    await first.send({ type: 'input', id: name.id, value: 'Sam' });

    assert.deepEqual(first.ids()[0].children.map(node => node.element), ['Alert', 'Input', 'Input']);
    assert.deepEqual(first.ids()[0].children.slice(1).map(node => node.id), [name.id, other.id]);
    assert.equal(first.receiver.get(name).properties.modelValue, 'Sam');
});

test('explicit IDs and keys keep identities when items move', async () => {
    const { receiver, send, ids } = await worker(`
        import { definePartnerExtension, Badge, PlainButton, Stack } from './src/index.ts';
        definePartnerExtension(() => {
            let items = ['a', 'b', 'c'];
            return () => [
                <PlainButton id="reverse" text="Reverse" onClick={() => { items = [...items].reverse(); }} />,
                <Stack id="list">{items.map(item => <Badge key={item} text={item} />)}</Stack>,
            ];
        });
    `);
    const before = Object.fromEntries(ids()[1].children.map(node => [receiver.get(node).properties.text, node.id]));

    assert.equal(ids()[0].id, 'reverse');
    assert.equal(ids()[1].id, 'list');
    assert.equal(new Set(Object.values(before)).size, 3);

    await send({ type: 'click', id: 'reverse', request: 1 });

    const after = ids()[1].children;
    assert.deepEqual(after.map(node => receiver.get(node).properties.text), ['c', 'b', 'a']);
    assert.deepEqual(Object.fromEntries(after.map(node => [receiver.get(node).properties.text, node.id])), before);
});

test('keys after spread props bundle and distinct keys never share a generated ID', async () => {
    const { receiver, ids } = await worker(`
        import { definePartnerExtension, Badge, Fragment, Stack } from './src/index.ts';
        const props = { text: 'Spread' };
        definePartnerExtension(() => () => (
            <Stack>
                <Badge {...props} key="spread" />
                <Badge key="group/badge:0" text="Keyed" />
                <Fragment key="group"><Badge text="Nested" /></Fragment>
                <Badge key="outer/#inner" text="Escaped" />
                <Fragment key="outer"><Badge key="inner" text="Pair" /></Fragment>
                <Badge key={'\\uD800'} text="Surrogate" />
                <Badge key="%2f" text="Percent" />
            </Stack>
        ));
    `);
    const children = ids()[0].children;

    assert.deepEqual(children.map(node => receiver.get(node).properties.text), ['Spread', 'Keyed', 'Nested', 'Escaped', 'Pair', 'Surrogate', 'Percent']);
    assert.equal(new Set(children.map(node => node.id)).size, 7);
    assert.ok(children.every(node => valid.test(node.id)));
});

test('fragments, partner components and legacy descriptions render together', async () => {
    const { receiver, ids } = await worker(`
        import { definePartnerExtension, Badge, Fragment, Table, TableCell, TableRow, Tabs } from './src/index.ts';
        function Row({ text }: { text: string }) {
            return <TableRow><TableCell text={text} /></TableRow>;
        }
        definePartnerExtension(() => () => [
            <>
                <Table caption="Rows" slots={{ header: <Row text="Head" /> }}>
                    {['one', 'two'].map(text => <Row key={text} text={text} />)}
                </Table>
                <Tabs label="Tabs" tabs={[{ id: 'first', label: 'First' }]} modelValue="first" onInput={() => {}}
                    slots={{ 'panel-first': <Badge text="Panel" /> }} />
            </>,
            false,
            <Fragment key="legacy">{{ id: 'legacy', element: 'Badge', properties: { text: 'Legacy' } }}</Fragment>,
        ]);
    `);
    const [table, tabs, legacy] = ids();

    assert.deepEqual(ids().map(node => node.element), ['Table', 'Tabs', 'Badge']);
    assert.deepEqual(table.children.map(node => node.slot), [undefined, undefined, 'header']);
    assert.equal(receiver.get(table.children[2].children[0]).properties.text, 'Head');
    assert.equal(tabs.children[0].slot, 'panel-first');
    assert.equal(legacy.id, 'legacy');
});

test('JSX renders enforce the host limits and reject text', async () => {
    const roots = count => `
        import { definePartnerExtension, Stack } from './src/index.ts';
        definePartnerExtension(() => () => Array.from({ length: ${count} }, () => <Stack />));
    `;
    const nest = depth => `
        import { definePartnerExtension, Stack } from './src/index.ts';
        const nest = (depth: number): any => depth > 1 ? <Stack>{nest(depth - 1)}</Stack> : <Stack />;
        definePartnerExtension(() => () => Array.from({ length: ${depth === 8 ? 32 : 1} }, () => nest(${depth})));
    `;

    assert.equal((await worker(roots(32))).ids().length, 32);
    assert.equal(flatten((await worker(nest(8))).ids()).length, 256);
    await assert.rejects(worker(roots(33)), /32 roots/);
    await assert.rejects(worker(nest(9)), /eight levels/);
    await assert.rejects(worker(`
        import { definePartnerExtension, Stack } from './src/index.ts';
        definePartnerExtension(() => () => Array.from({ length: 29 }, () => <Stack><Stack /><Stack /><Stack /><Stack /><Stack /><Stack /><Stack /><Stack /></Stack>));
    `), /256 components/);
    await assert.rejects(worker(`
        import { definePartnerExtension, Stack } from './src/index.ts';
        definePartnerExtension(() => () => <Stack>{'Text' as any}</Stack>);
    `), /render components only/);
    await assert.rejects(worker(`
        import { definePartnerExtension, Stack } from './src/index.ts';
        definePartnerExtension(() => () => [<Stack id="same" />, <Stack id="same" />]);
    `), /duplicate component ID/);
});

const targets = {
    'listing.details': 'listing',
    'order.details': 'order',
    'inventory.details': 'inventory',
    'inbound_shipment.details': 'inboundShipment',
    'outbound_shipment.details': 'outboundShipment',
    'dashboard': undefined,
    'orders.index': undefined,
    'inventory.index': undefined,
    'app.settings': undefined,
};

test('defineExtension passes each target only its own entity', async () => {
    for (const [target, key] of Object.entries(targets)) {
        const { receiver, ids } = await worker(`
            import { defineExtension, Badge } from './src/index.ts';
            defineExtension(${JSON.stringify(target)}, context => () => <Badge id="context" text={JSON.stringify(context)} />);
        `, entities);

        assert.deepEqual(JSON.parse(receiver.get(ids()[0]).properties.text), key ? { [key]: entities[key] } : {}, target);
    }

    await assert.rejects(worker(`
        import { defineExtension } from './src/index.ts';
        defineExtension('orders.details' as any, () => () => null);
    `), /Unknown extension target/);
});

test('definePartnerExtension receives every entity context the host sends', async () => {
    const { receiver } = await worker(`
        import { definePartnerExtension } from './src/index.ts';
        definePartnerExtension(context => () => [{ id: 'context', element: 'Badge', properties: { text: JSON.stringify(context) } }]);
    `, entities);

    assert.deepEqual(JSON.parse(receiver.get({ id: 'context' }).properties.text), entities);
});

test('the SDK exports a component for every schema element and a JSX runtime', async () => {
    const sdk = await import('../dist/sdk/index.js');
    const runtime = await import('../dist/sdk/jsx-runtime.js');
    const development = await import('../dist/sdk/jsx-dev-runtime.js');
    const names = Object.keys(schemaV1);

    assert.equal(names.length, 89);
    for (const name of names) assert.equal(typeof sdk[name], 'function', name);
    assert.equal(runtime.jsxs, runtime.jsx);
    assert.equal(runtime.Fragment, sdk.Fragment);
    assert.equal(development.Fragment, sdk.Fragment);
    assert.deepEqual(development.jsxDEV(sdk.Badge, { text: 'Badge' }, 'key'), runtime.jsx(sdk.Badge, { text: 'Badge' }, 'key'));
});
