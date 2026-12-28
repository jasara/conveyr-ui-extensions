import { jsx, type ElementType, type JsxElement, type Key } from './jsx.js';

export { Fragment, type JSX } from './jsx-runtime.js';

// Development builds call jsxDEV with source details that the worker does not need.
export function jsxDEV(type: ElementType, props: object, key?: Key): JsxElement {
    return jsx(type, props, key);
}
