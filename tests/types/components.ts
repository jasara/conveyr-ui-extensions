// Checked by npm run check-types after npm run sync:schema.
import type * as components from '../../src/components.js';
import type { ElementComponent } from '../../src/jsx.js';
import type { ElementName, Props } from '../../src/schemaV1.js';

type Reserved = 'id' | 'key' | 'children' | 'slots' | 'onClick' | 'onInput';

// Every schema element has a component of the same name.
null! as typeof components satisfies { [Name in ElementName]: ElementComponent<Name> };

// No schema property is shadowed by a JSX-only prop.
null! as { [Name in ElementName]: Extract<keyof Props<Name>, Reserved> }[ElementName] satisfies never;
