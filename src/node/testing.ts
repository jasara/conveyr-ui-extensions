import { createContext, runInContext } from 'node:vm';
import { RemoteReceiver, type RemoteReceiverNode, type RemoteReceiverParent } from '@remote-dom/core/receivers';
import type { RemoteMutationRecord } from '@remote-dom/core';
import type { ExtensionContext, ExtensionTarget, PartnerRequest, SignedRequest, TargetContext } from '../index.js';
import type { InputValue } from '../schemaV1.js';
import { bundleWorker, type BundleOptions, type WorkerSource } from './bundle.js';

export type { WorkerSource } from './bundle.js';

export interface SignatureRequest extends PartnerRequest {
    request: number
}

// Return the signed request to approve it, or null, undefined or false to decline it.
export type SignResponder = (request: SignatureRequest) => SignedRequest | null | undefined | false | Promise<SignedRequest | null | undefined | false>;

export type WorkerMessage =
    | { type: 'sign', request: number, method: 'POST', url: string, payload: Record<string, unknown> }
    | { type: 'complete', request: number }
    | { type: 'error' }
    | { type: string, [key: string]: unknown };

export interface TestHostOptions<Target extends ExtensionTarget = ExtensionTarget> extends BundleOptions {
    // Narrows the context accepted by start(). Any context is accepted when omitted.
    target?: Target
    // Answers the worker's signature requests. Requests are declined when omitted.
    sign?: SignResponder
    // Globals for the worker, such as a fetch stub. Network requests fail unless fetch is supplied.
    globals?: Record<string, unknown>
}

export interface TestNode {
    id: string
    element: string
    properties: Record<string, unknown>
    // The named slot the node is placed in, or undefined for default children.
    slot?: string
    children: TestNode[]
}

export type StartContext<Target extends ExtensionTarget> = [ExtensionTarget] extends [Target] ? ExtensionContext : TargetContext<Target>;

export interface TestHost<Target extends ExtensionTarget = ExtensionTarget> {
    // Sends start with the entity context Conveyr would supply for the target.
    start(context?: StartContext<Target>): Promise<void>
    // Sends an input event. Values the component does not accept are ignored, as in Conveyr.
    input(id: string, value: InputValue): Promise<void>
    // Sends a click and resolves once the worker reports complete. Rejects if the handler throws.
    click(id: string): Promise<void>
    // Replaces the signature responder for subsequent requests.
    sign(responder: SignResponder): void
    // A snapshot of the rendered roots.
    tree(): TestNode[]
    get(id: string): TestNode | undefined
    props(id: string): Record<string, unknown>
    // Every node rendered as the given component, in tree order.
    findAll(element: string): TestNode[]
    // Worker messages other than mutate, in order.
    readonly messages: readonly WorkerMessage[]
    readonly signatureRequests: readonly SignatureRequest[]
    // Each mutate batch the worker posted.
    readonly mutations: readonly (readonly RemoteMutationRecord[])[]
}

type Listener = (event: { data: unknown }) => unknown;

// Error constructors are shared so a worker's instanceof checks recognise errors thrown by stubs.
const shared = [
    'AbortController', 'Error', 'RangeError', 'SyntaxError', 'TypeError', 'AbortSignal', 'atob', 'Blob', 'btoa', 'clearInterval', 'clearTimeout', 'console', 'crypto',
    'DOMException', 'FormData', 'Headers', 'performance', 'queueMicrotask', 'Request', 'Response', 'setInterval',
    'setTimeout', 'structuredClone', 'TextDecoder', 'TextEncoder', 'URL', 'URLSearchParams',
] as const;

function snapshot(nodes: readonly RemoteReceiverNode[]): TestNode[] {
    return nodes.flatMap(node => node.type === 1 ? [{
        id: node.id,
        element: node.element,
        properties: { ...node.properties },
        ...(node.attributes.slot ? { slot: node.attributes.slot } : {}),
        children: snapshot(node.children),
    }] : []);
}

function flatten(nodes: TestNode[]): TestNode[] {
    return nodes.flatMap(node => [node, ...flatten(node.children)]);
}

// Mounts a worker entry in an isolated context so it can be tested in Node without a browser or Conveyr.
export async function createTestHost<const Target extends ExtensionTarget = ExtensionTarget>(
    source: WorkerSource,
    { target: _target, sign: initial, globals = {}, ...bundle }: TestHostOptions<Target> = {},
): Promise<TestHost<Target>> {
    const code = new TextDecoder().decode(await bundleWorker(source, bundle));
    const receiver = new RemoteReceiver();
    const listeners = new Set<Listener>();
    const messages: WorkerMessage[] = [];
    const signatureRequests: SignatureRequest[] = [];
    const mutations: RemoteMutationRecord[][] = [];
    const pending: Promise<unknown>[] = [];
    let responder: SignResponder = initial ?? (() => undefined);
    let clicks = 0;
    let failure: { error: unknown } | undefined;

    function dispatch(data: unknown): Promise<unknown> {
        const copy = structuredClone(data);

        return Promise.all([...listeners].map(listener => listener({ data: copy })));
    }

    // A responder that throws declines the request, and the event that requested it rejects with its error.
    async function respond(request: SignatureRequest): Promise<void> {
        let signed: SignedRequest | null | undefined | false;
        try {
            signed = await responder(request);
        } catch (error) {
            failure ??= { error };
        }

        await dispatch({ type: 'signature', request: request.request, ...(signed ? { signed } : {}) });
    }

    const scope: Record<string, unknown> = Object.fromEntries(shared.map(name => [name, globalThis[name]]));
    Object.assign(scope, {
        fetch: () => Promise.reject(new TypeError('Network requests are disabled in the test host. Supply a fetch global.')),
        ...globals,
        addEventListener(type: string, listener: Listener) {
            if (type === 'message') listeners.add(listener);
        },
        removeEventListener(type: string, listener: Listener) {
            if (type === 'message') listeners.delete(listener);
        },
        postMessage(message: unknown) {
            // Match the structured clone a worker boundary applies.
            const data = structuredClone(message) as WorkerMessage;
            if (data.type === 'mutate') {
                const { records } = data as unknown as { records: RemoteMutationRecord[] };
                mutations.push(records);
                receiver.connection.mutate(records);

                return;
            }

            messages.push(data);
            if (data.type === 'sign') {
                const { request, method, url, payload } = data as SignatureRequest;
                const signature = { request, method, url, payload };
                signatureRequests.push(signature);
                pending.push(respond(signature));
            }
        },
    });
    scope.self = scope;
    runInContext(code, createContext(scope));

    // Wait for the event and any signatures requested while handling it.
    async function send(data: unknown): Promise<void> {
        let thrown: { error: unknown } | undefined;
        let result: unknown = dispatch(data);
        for (;;) {
            try {
                await result;
            } catch (error) {
                thrown ??= { error };
            }

            const next = pending.splice(0);
            if (!next.length) break;
            result = Promise.all(next);
        }

        const reported = failure ?? thrown;
        failure = undefined;
        if (reported) throw reported.error;
    }

    const tree = (): TestNode[] => snapshot((receiver.root as RemoteReceiverParent).children);
    const get = (id: string): TestNode | undefined => flatten(tree()).find(node => node.id === id);

    return {
        start: context => send({ type: 'start', ...context }),
        input: (id, value) => send({ type: 'input', id, value }),
        async click(id) {
            if (!get(id)) throw new Error(`No component with ID ${id} is rendered.`);

            const request = ++clicks;
            await send({ type: 'click', id, request });
            if (!messages.some(message => message.type === 'complete' && message.request === request)) {
                throw new Error(`The component ${id} did not handle the click.`);
            }
        },
        sign(next) {
            responder = next;
        },
        tree,
        get,
        props(id) {
            const node = get(id);
            if (!node) throw new Error(`No component with ID ${id} is rendered.`);

            return node.properties;
        },
        findAll: element => flatten(tree()).filter(node => node.element === element),
        messages,
        signatureRequests,
        mutations,
    };
}
