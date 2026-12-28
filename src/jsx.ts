import type { Component } from './index.js';
import type { Clickable, ElementName, InputFor, Props, Slots } from './schemaV1.js';

export type Key = string | number;

export interface JsxElement {
    readonly type: ElementType
    readonly props: object
    readonly key: Key | undefined
}

// Anything a render function, a component or a slot may return. Text belongs in component properties.
export type Renderable = JsxElement | Component | boolean | null | undefined | readonly Renderable[];

export type ElementType = (props: any) => Renderable;

type NamedSlots<Name extends ElementName> = Exclude<Slots<Name>, 'default'>;

export type ElementProps<Name extends ElementName> = Props<Name> & { id?: string }
    & ([InputFor<Name>] extends [never] ? unknown : { onInput: (value: InputFor<Name>) => void })
    & (Clickable<Name> extends true ? { onClick: () => void | Promise<void> } : unknown)
    & ('default' extends Slots<Name> ? { children?: Renderable } : unknown)
    & ([NamedSlots<Name>] extends [never] ? unknown : { slots?: Partial<Record<NamedSlots<Name>, Renderable>> });

export type ElementComponent<Name extends ElementName> = (props: ElementProps<Name>) => JsxElement;

const marker = Symbol.for('@prepbusiness/ui-extensions.element');
const hosts = new WeakMap<ElementType, ElementName>();

export function element<const Name extends ElementName>(name: Name): ElementComponent<Name> {
    const create: ElementComponent<Name> = props => jsx(create, props);
    hosts.set(create, name);

    return create;
}

export function jsx(type: ElementType, props: object, key?: Key): JsxElement {
    return { [marker]: true, type, props, key: key ?? (props as { key?: Key }).key } as JsxElement;
}

// The automatic transform falls back to createElement from the package root when a key follows spread props.
export function createElement(type: ElementType, config: object | null, ...children: Renderable[]): JsxElement {
    const { key, ...props } = (config ?? {}) as { key?: Key };
    if (children.length > 0) Object.assign(props, { children: children.length === 1 ? children[0] : children });

    return jsx(type, props, key);
}

export function Fragment({ children }: { children?: Renderable }): Renderable {
    return children;
}

interface Scope {
    path: string
    counts: Map<string, number>
}

function scope(path: string): Scope {
    return { path, counts: new Map() };
}

// cyrb53 keeps generated IDs short, valid and stable for the same position in the tree.
function hash(value: string): string {
    let first = 0xdeadbeef;
    let second = 0x41c6ce57;
    for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index);
        first = Math.imul(first ^ code, 2654435761);
        second = Math.imul(second ^ code, 1597334677);
    }

    first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
    second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);

    return (4294967296 * (2097151 & second) + (first >>> 0)).toString(36);
}

// Escaping keeps a key from containing path separators, so different keys never share a path.
// Only the separators and the escape character change, so any string, even with lone surrogates, is accepted.
function segment(key: Key): string {
    return `#${String(key).replace(/[%/#:]/g, character => `%${character.charCodeAt(0).toString(16)}`)}`;
}

function isJsx(value: object): value is JsxElement {
    return Object.hasOwn(value, marker);
}

function host(element: ElementName, node: JsxElement, parent: Scope): Component {
    const { id: explicit, key: _key, children, slots, onClick, onInput, ...properties } = node.props as Record<string, unknown>;
    if (explicit !== undefined && typeof explicit !== 'string') throw new Error('Invalid or duplicate component ID.');

    let id = explicit;
    if (id === undefined) {
        // Siblings are counted per element so inserting a different element keeps the others' IDs and focus.
        const count = parent.counts.get(element) ?? 0;
        if (node.key === undefined) parent.counts.set(element, count + 1);
        id = `${element}-${hash(`${parent.path}/${node.key === undefined ? `${element}:${count}` : segment(node.key)}`)}`;
    }

    const named: Record<string, Component[]> = {};
    for (const [name, content] of Object.entries(slots ?? {})) named[name] = collect(content, scope(`${id}:${name}`));

    return {
        id, element, properties,
        children: collect(children as Renderable, scope(`${id}:default`)),
        slots: named,
        ...(typeof onClick === 'function' ? { onClick } : {}),
        ...(typeof onInput === 'function' ? { onInput } : {}),
    } as unknown as Component;
}

function collect(content: Renderable, parent: Scope, output: Component[] = []): Component[] {
    if (content === null || content === undefined || typeof content === 'boolean') return output;
    if (Array.isArray(content)) {
        for (const item of content as readonly Renderable[]) collect(item, parent, output);

        return output;
    }

    if (typeof content !== 'object') throw new Error('Extensions render components only. Pass text through component properties.');
    if (!isJsx(content)) {
        output.push(content as Component);

        return output;
    }

    const element = hosts.get(content.type);
    if (element) {
        output.push(host(element, content, parent));

        return output;
    }

    // Fragments and partner components are transparent. A key gives their content its own stable scope.
    const inner = content.key === undefined ? parent : scope(`${parent.path}/${segment(content.key)}`);

    return collect(content.type(content.props), inner, output);
}

// Expand JSX into component descriptions. Existing descriptions pass through unchanged.
export function normalize(content: Renderable): Component[] {
    return collect(content, scope(''));
}
