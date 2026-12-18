import {
    MUTATION_TYPE_INSERT_CHILD,
    MUTATION_TYPE_UPDATE_PROPERTY,
    NODE_TYPE_ELEMENT,
    ROOT_ID,
    type RemoteMutationRecord,
} from '@remote-dom/core';

export { fetchConveyrSignature, SignatureError, type PartnerRequest, type SignedRequest } from './signature.js';

export interface ExtensionContext {
    listing?: Readonly<{ title: string, sku: string, status: string }>
}

type HostMessage =
    | ({ type: 'start' } & ExtensionContext)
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

export function definePartnerExtension(setup: (context: ExtensionContext) => Render): void {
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
        try {
            const pending = handler();
            if (pending) {
                // Publish disabled controls before waiting for a remote operation.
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
            render = setup({ listing: data.listing });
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
