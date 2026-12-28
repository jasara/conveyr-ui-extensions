import type { ElementType as Type, JsxElement, Key } from './jsx.js';

export { Fragment, jsx, jsx as jsxs } from './jsx.js';

// Configure "jsx": "react-jsx" and "jsxImportSource": "@prepbusiness/ui-extensions" to use this runtime.
export declare namespace JSX {
    type ElementType = Type;
    interface Element extends JsxElement {}
    interface ElementChildrenAttribute { children: unknown }
    interface IntrinsicAttributes { key?: Key }
    // Only UI Library components are supported, so lowercase tags are rejected.
    interface IntrinsicElements {}
}
