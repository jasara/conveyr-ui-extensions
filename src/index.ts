import {
    MUTATION_TYPE_INSERT_CHILD,
    MUTATION_TYPE_REMOVE_CHILD,
    MUTATION_TYPE_UPDATE_PROPERTY,
    NODE_TYPE_ELEMENT,
    ROOT_ID,
    type RemoteElementSerialization,
    type RemoteMutationRecord,
} from '@remote-dom/core';
import { normalize, type Renderable } from './jsx.js';
import { acceptsChild, isInputFor, type Clickable, type ElementName, type InputFor, type InputValue, type Props, type Slots } from './schemaV1.js';

export * from './components.js';
export { createElement, Fragment, type ElementComponent, type ElementProps, type JsxElement, type Key, type Renderable } from './jsx.js';
export { fetchConveyrSignature, SignatureError, type PartnerRequest, type SignedRequest } from './signature.js';
export type { ElementName, InputFor, Props, Slots } from './schemaV1.js';

export type ListingContext = Readonly<{ title: string, sku: string, status: string }>;
export type OrderContext = Readonly<{ id: number, orderId: string, status: string }>;
export type InventoryContext = Readonly<{ id: number, title: string, merchantSku: string }>;
export type InboundShipmentContext = Readonly<{ id: string, name: string | null, status: string }>;
export type OutboundShipmentContext = Readonly<{ id: number, name: string | null, status: string }>;

// The entity each detail target may receive. Conveyr sends it only when the installation has the target's read permission.
export interface EntityContexts {
    'listing.details': { listing: ListingContext }
    'order.details': { order: OrderContext }
    'inventory.details': { inventory: InventoryContext }
    'inbound_shipment.details': { inboundShipment: InboundShipmentContext }
    'outbound_shipment.details': { outboundShipment: OutboundShipmentContext }
}

export interface ExtensionContext {
    listing?: ListingContext
    order?: OrderContext
    inventory?: InventoryContext
    inboundShipment?: InboundShipmentContext
    outboundShipment?: OutboundShipmentContext
}

const entities = {
    'dashboard': undefined,
    'listing.details': 'listing',
    'order.details': 'order',
    'inventory.details': 'inventory',
    'inbound_shipment.details': 'inboundShipment',
    'outbound_shipment.details': 'outboundShipment',
    'orders.index': undefined,
    'inventory.index': undefined,
    'app.settings': undefined,
} as const satisfies Record<string, keyof ExtensionContext | undefined>;

export type ExtensionTarget = keyof typeof entities;
export type TargetContext<Target extends ExtensionTarget> = Target extends keyof EntityContexts
    ? Partial<EntityContexts[Target]>
    : Record<never, never>;

type HostMessage =
    | ({ type: 'start' } & ExtensionContext)
    | { type: 'input', id: string, value: InputValue }
    | { type: 'click', id: string, request: number };

type InputHandler<Name extends ElementName> = {
    [Key in Name]: { element: Key, onInput: (value: InputFor<Key>) => void }
}[Name];

export type Component = {
    [Name in ElementName]: {
        id: string
        element: Name
        properties: Props<Name>
        children?: 'default' extends Slots<Name> ? readonly Component[] : never
        slots?: Exclude<Slots<Name>, 'default'> extends never ? never : Partial<Record<Exclude<Slots<Name>, 'default'>, readonly Component[]>>
    } & ([InputFor<Name>] extends [never] ? unknown : InputHandler<Name>)
      & (Clickable<Name> extends true ? { onClick: () => void | Promise<void> } : unknown)
}[ElementName];

// Return JSX, a fragment, or an array of JSX elements and component descriptions.
export type Render = () => Renderable;

interface Tree {
    roots: RemoteElementSerialization[]
    components: Map<string, Component>
}

const maxRoots = 32;
const maxComponents = 256;

function serialize(components: readonly Component[]): Tree {
    // Replacing all roots takes one removal and one insertion per root, up to 64 records.
    if (components.length > maxRoots) throw new Error(`Extensions support up to ${maxRoots} roots.`);

    const index = new Map<string, Component>();

    function node(component: Component, depth: number, parent?: ElementName, slot?: string): RemoteElementSerialization {
        const { id, element, properties, children = [], slots = {} } = component;
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || id === ROOT_ID || index.has(id)) throw new Error('Invalid or duplicate component ID.');
        if (index.size >= maxComponents) throw new Error(`Extensions support up to ${maxComponents} components in total.`);
        if (depth > 8) throw new Error('Extensions support up to eight levels of nesting.');
        if (!acceptsChild(parent, element, slot ?? 'default')) throw new Error(`Invalid placement for ${element} (${id}).`);

        index.set(id, component);

        const content = children.map(child => node(child, depth + 1, element));
        for (const [name, items] of Object.entries(slots)) {
            if (!items) continue;

            for (const child of items) content.push(node(child, depth + 1, element, name));
        }

        return {
            id, element, type: NODE_TYPE_ELEMENT, children: content,
            properties: Object.fromEntries(Object.entries(properties).filter(([, value]) => value !== undefined)),
            ...(slot ? { attributes: { slot } } : {}),
        };
    }

    return { roots: components.map(component => node(component, 1)), components: index };
}

// Preserve focus during edits. Rebuild only when a position, slot or property shape changes.
function mutations(previous: Tree, next: Tree): RemoteMutationRecord[] {
    const updates: RemoteMutationRecord[] = [];

    function compare(before: RemoteElementSerialization, after: RemoteElementSerialization): boolean {
        if (before.id !== after.id || before.element !== after.element || before.attributes?.slot !== after.attributes?.slot
            || before.children.length !== after.children.length) return false;

        const existing = before.properties ?? {};
        const properties = after.properties ?? {};
        if (Object.keys(existing).length !== Object.keys(properties).length) return false;

        for (const [name, value] of Object.entries(properties)) {
            if (!Object.hasOwn(existing, name)) return false;
            if (existing[name] !== value) updates.push([MUTATION_TYPE_UPDATE_PROPERTY, after.id, name, value]);
        }

        return after.children.every((child, index) => {
            const current = before.children[index];

            return current?.type === NODE_TYPE_ELEMENT && child.type === NODE_TYPE_ELEMENT && compare(current, child);
        });
    }

    const stable = previous.roots.length === next.roots.length && next.roots.every((root, index) => {
        const current = previous.roots[index];

        return current && compare(current, root);
    });

    if (stable && updates.length <= 64) return updates;

    const records: RemoteMutationRecord[] = [];
    for (let index = previous.roots.length - 1; index >= 0; index--) records.push([MUTATION_TYPE_REMOVE_CHILD, ROOT_ID, index]);
    for (const [index, root] of next.roots.entries()) records.push([MUTATION_TYPE_INSERT_CHILD, ROOT_ID, root, index]);

    return records;
}

function deliverInput<Name extends ElementName>(component: InputHandler<Name>, value: InputValue): void {
    if (isInputFor(component.element, value)) component.onInput(value);
}

export function definePartnerExtension(setup: (context: ExtensionContext) => Render): void {
    let render: Render | undefined;
    let tree = serialize([]);

    function refresh(): void {
        if (!render) return;

        const next = serialize(normalize(render()));
        const records = mutations(tree, next);
        tree = next;

        if (records.length) self.postMessage({ type: 'mutate', records });
    }

    async function click(handler: () => void | Promise<void>, request: number): Promise<void> {
        try {
            const pending = handler();
            if (pending) {
                refresh();
                await pending;
            }

            refresh();
            self.postMessage({ type: 'complete', request });
        } catch (error) {
            self.postMessage({ type: 'error' });
            throw error;
        }
    }

    self.addEventListener('message', ({ data }: MessageEvent<HostMessage>) => {
        if (data.type === 'start' && !render) {
            const { listing, order, inventory, inboundShipment, outboundShipment } = data;
            render = setup({ listing, order, inventory, inboundShipment, outboundShipment });
            refresh();

            return;
        }

        if (data.type !== 'click' && data.type !== 'input') return;

        const component = tree.components.get(data.id);
        if (!component) return;

        if (data.type === 'input' && 'onInput' in component) {
            deliverInput(component, data.value);
            refresh();
        }

        if (data.type === 'click' && 'onClick' in component) {
            return click(component.onClick, data.request);
        }
    });
}

// Narrow the context to the entity the target can receive. Other targets receive no entity.
export function defineExtension<const Target extends ExtensionTarget>(target: Target, setup: (context: TargetContext<Target>) => Render): void {
    if (!Object.hasOwn(entities, target)) throw new Error(`Unknown extension target: ${target}.`);

    const key = entities[target];
    definePartnerExtension(context => setup((key ? { [key]: context[key] } : {}) as TargetContext<Target>));
}
