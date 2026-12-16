import {
    MUTATION_TYPE_INSERT_CHILD,
    MUTATION_TYPE_UPDATE_PROPERTY,
    NODE_TYPE_ELEMENT,
    ROOT_ID,
    type RemoteMutationRecord,
} from '@remote-dom/core';

export { fetchConveyrSignature, SignatureError, type PartnerRequest, type SignedRequest } from './signature.js';

export interface Listing {
    id: string
    sku: string
}

export interface Order {
    number: string
    destination: string
    items: number
}

type HostMessage =
    | { type: 'start' }
    | { type: 'context', order: Order }
    | { type: 'listing', listing: Listing }
    | { type: 'input', id: string, value: string }
    | { type: 'click', id: string, request: number };

export type Component =
    | { id: string, element: 'Alert', properties: { title: string, description: string, tone: 'info' | 'success' } }
    | {
        id: string
        element: 'Input'
        properties: { label: string, hint: string } & (
            { modelValue?: never, disabled?: never } | { modelValue: string, disabled: boolean }
        )
        onInput: (value: string) => void
    }
    | {
        id: string
        element: 'NativeSelect'
        properties: { label: string, modelValue: string, options: { value: string, label: string }[], disabled: boolean }
        onInput: (value: string) => void
    }
    | { id: string, element: 'PrimaryButton', properties: { text: string, disabled: boolean }, onClick: () => void | Promise<void> };

type Render = () => readonly Component[];

function mutations(previous: readonly Component[], next: readonly Component[]): RemoteMutationRecord[] {
    if (previous.length && previous.length !== next.length) throw new Error('The host requires a fixed component list.');

    const records: RemoteMutationRecord[] = [];
    for (const [index, { id, element, properties }] of next.entries()) {
        const current = previous[index];
        if (!current) {
            records.push([MUTATION_TYPE_INSERT_CHILD, ROOT_ID, { id, type: NODE_TYPE_ELEMENT, element, properties, children: [] }, index]);
            continue;
        }

        if (current.id !== id || current.element !== element) throw new Error('Component IDs and types must stay in order.');

        const existing: Record<string, unknown> = current.properties;
        for (const [name, value] of Object.entries(properties)) {
            if (existing[name] !== value) records.push([MUTATION_TYPE_UPDATE_PROPERTY, id, name, value]);
        }
    }

    return records;
}

// A signed-in partner app can work with its own data without receiving any host record.
export function definePartnerExtension(setup: () => Render): void {
    defineExtension(message => message.type === 'start' ? setup() : undefined);
}

export function defineOrderExtension(setup: (order: Readonly<Order>) => Render): void {
    defineExtension(message => message.type === 'context' ? setup(message.order) : undefined);
}

export function defineListingExtension(setup: (listing: Readonly<Listing>) => Render): void {
    defineExtension(message => message.type === 'listing' ? setup(message.listing) : undefined);
}

function defineExtension(setup: (message: HostMessage) => Render | undefined): void {
    let render: Render | undefined;
    let components: readonly Component[] = [];

    function refresh(): void {
        if (!render) return;

        const next = render();
        const records = mutations(components, next);
        components = next;

        if (records.length) self.postMessage({ type: 'mutate', records });
    }

    async function click(handler: () => void | Promise<void>, request: number): Promise<void> {
        const activeRender = render;

        try {
            const pending = handler();
            if (pending) {
                // Publish disabled controls before waiting for a remote operation.
                refresh();
                await pending;
            }

            // A new order gets its own state even if the old handler is still pending.
            if (render === activeRender) refresh();
            self.postMessage({ type: 'complete', request });
        } catch (error) {
            self.postMessage({ type: 'error' });
            throw error;
        }
    }

    self.addEventListener('message', ({ data }: MessageEvent<HostMessage>) => {
        if (data.type === 'start' || data.type === 'context' || data.type === 'listing') {
            render = setup(data);
            refresh();

            return;
        }

        if (data.type !== 'click' && data.type !== 'input') return;

        const component = components.find(item => item.id === data.id);

        if (data.type === 'input' && (component?.element === 'Input' || component?.element === 'NativeSelect')) {
            component.onInput(data.value);
            refresh();
        }

        if (data.type === 'click' && component?.element === 'PrimaryButton') {
            return click(component.onClick, data.request);
        }
    });
}
