# Conveyr UI extensions

The example release contains two independent Web Workers.

- [Listing details](examples/listings/index.ts) displays the title, SKU and sync status supplied by Conveyr when a merchant opens the app in the listing dock. It makes no requests and has no editing controls. The host sends these fields only on `listing.details` with the `listings.read` permission. Without that permission the worker explains why the details are unavailable.
- [App settings](examples/settings/index.ts) opens a full page for a connected merchant owner to edit packing instructions. This worker receives no listing data. It requests a signature only when the user submits the form.

## Build the extension

Use Node.js 22 or newer. The seeded demo uses a reserved HTTPS origin.

```sh
npm ci
npm test
npm run build:listings -- https://api.partner.example
```

The output is `dist/listings/extension.zip`. It contains [manifest.json](examples/listings/manifest.json), `listing.js` and `settings.js` at the archive root. Each entry is a self-contained classic worker. The manifest declares the two placements, and Conveyr determines the installation’s permissions.

This example requires a backend that accepts `app.settings` in release manifests and grants `listings.read` to authorized installations alongside `partner.sign`. The previous single-worker seed must be replaced before the new demo appears.

## Try the demo

1. Submit the ZIP through Conveyr’s release flow with the requested origin `https://api.partner.example`. Configure signing, have a separate reviewer approve the release and connect the app to a test account. The local seed already connects the app to Demo Center.
2. Open a listing and select the app from **Apps**. Compare the title, SKU and sync status to the listing. Open a second listing to check the context changes.
3. As the Demo Center owner, use **Staff Login → Account Settings → Integrations → Manage → Open app settings**. Merchant installations use **Merchant Settings** instead. Enter packing instructions and select **Simulate save**.
4. Conveyr signs the request for the example endpoint. The worker discards the signed response without contacting the reserved domain or persisting the instructions. Reloading clears the field.

## Connect a partner API

To test delivery, build with your own approved HTTPS origin in place of `https://api.partner.example` and request that same origin on the release. Only the exact seeded origin enables simulation. Install the Conveyr app signing key on the partner server. Never include the key in a worker.

**Save settings** requests a signature for `POST /v1/settings/update` with a payload such as `{"packingInstructions":"Use recyclable packing paper"}`. The host supplies the active release ID. The worker forwards the serialized body unchanged with the `Conveyr-Signature` header, omits credentials and refuses redirects. Any 2xx response indicates acceptance. A failed request leaves the draft editable.

Verify the signature as `v1=` followed by the lowercase hex HMAC-SHA256 of the exact UTF-8 body using the 64-character key as ASCII text. Verify the signed identity, grant, method and URL, authorize the user for the merchant, and validate the instructions (1–200 characters). Enforce the 60-second lifetime and single-use nonce with shared replay protection. Allow CORS for the opaque worker origin with the `Content-Type` and `Conveyr-Signature` headers. Never trust the browser origin as proof of identity.

## Write an extension

Start with `examples/listings/index.ts`. Import `definePartnerExtension` from `@prepbusiness/ui-extensions` and pass a setup function. Each worker gets its own closure. Return a function that creates a fresh array of component descriptions from the current state.

### Targets and context

`defineExtension(target, setup)` narrows the setup context to the entity that target can receive. It accepts the nine targets Conveyr supports: `dashboard`, `listing.details`, `order.details`, `inventory.details`, `inbound_shipment.details`, `outbound_shipment.details`, `orders.index`, `inventory.index` and `app.settings`. `definePartnerExtension` still works and receives every context field.

| Target | Context | Read permission |
| --- | --- | --- |
| `listing.details` | `listing`: `title`, `sku`, `status` | `listings.read` |
| `order.details` | `order`: `id`, `orderId`, `status` | `orders.read` |
| `inventory.details` | `inventory`: `id`, `title`, `merchantSku` | `inventory.read` |
| `inbound_shipment.details` | `inboundShipment`: `id`, `name`, `status` | `inbound_shipments.read` |
| `outbound_shipment.details` | `outboundShipment`: `id`, `name`, `status` | `outbound_shipments.read` |

Other targets receive no entity. Conveyr sends a context only when the installation has the target's read permission, so handle a missing entity.

### JSX

Partners can write the same components in JSX. The runtime has no dependencies. Configure TypeScript and your bundler with the automatic runtime:

```json
{ "compilerOptions": { "jsx": "react-jsx", "jsxImportSource": "@prepbusiness/ui-extensions" } }
```

Import each UI Library component by name. Their props, `onClick` and `onInput` handlers, default children and named `slots` are inferred from the schema. See [the order example](examples/orders/index.tsx).

```tsx
import { Card, defineExtension, PrimaryButton } from '@prepbusiness/ui-extensions';

defineExtension('order.details', ({ order }) => () => (
    <Card title={order ? `Order ${order.orderId}` : 'Order'} slots={{ footer: <PrimaryButton text="Done" disabled={false} onClick={() => {}} /> }} />
));
```

- Render functions may return an element, a fragment, or an array that mixes JSX and component descriptions. Use `null`, `undefined` or booleans to render nothing. Text must be passed through component properties.
- An element without an `id` receives a generated ID from its parent and its position among siblings of the same component. Unrelated siblings do not change it. Set `key` on list items so each item keeps its ID when the list changes. Set `id` to fix an ID regardless of position.
- Partner function components and fragments are transparent. A `key` on them scopes the generated IDs of their content.

The SDK infers `Component`, `Props<Name>`, `Slots<Name>` and `InputFor<Name>` from the version 1 schema. Use the SDK types when writing workers. The Vue library has additional host-only options.

### Limits and behaviour

- Give each component description a unique ID (1–64 ASCII letters, digits, underscores or hyphens). Use up to 32 roots and eight levels of nesting. The 256-component limit counts all roots and their descendants, including named slots. Return fresh descriptions for every render. Keep IDs and positions stable to preserve focus.
- Use `children` for default content and `slots` for named arrays such as a card's `footer`, a table's `header` or a tab's `panel-first`. Place table cells inside rows and rows inside a table. Use `DescriptionListItem` in the `items` slot and `BadgeAction` in a badge's `actions` slot.
- See [the nested example](examples/components/index.ts) for a switch, table, badge and confirmation dialog. Dialogs use a visible trigger and open only when the user activates it. Links must use the app's approved HTTPS origins. Copy controls copy the value shown to the user.
- Keep plain text within 4096 characters, editable text within 500 characters, and choice lists within 20 entries. A worker message must fit the sandbox budget of 65,536 characters and 4,096 visited values. Avoid HTML, CSS, class names or native event objects.
- Update state synchronously in `onInput`. Return a promise from `onClick` to keep the host button busy while work is in progress. Save the submitted value before awaiting so newer edits survive.
- The SDK sends property updates through Remote DOM. Changing the tree structure or property names replaces the roots. Handlers stay inside the worker. The host independently validates every mutation.

The SDK runs in a worker with an opaque origin and restrictive CSP. Bundle all imports. Workers cannot access the host DOM or its storage. Network requests are limited to the approved HTTPS origins.

## SDK development

`npm run build` produces the SDK module, the `jsx-runtime` and `jsx-dev-runtime` entry points and their declarations in `dist/sdk/`. The package is private. Use `npm pack` after building to test the SDK in another project. `npm test` builds the SDK and tests a temporary release without replacing your submission ZIP.

The host owns the shared version 1 schema. From this repository, run `npm run sync:schema -- /path/to/conveyr-ui` to refresh `src/schemaV1.ts` from a reviewed host checkout. Commit the generated snapshot with the SDK so builds stay reproducible. The JSX component types are inferred from the snapshot. If the schema adds an element, `npm run check-types` fails until it is exported from `src/components.ts`. Use `npm run sync:schema -- /path/to/conveyr-ui --check` to verify parity. Deploy the host before releasing an extension that uses new capabilities.
