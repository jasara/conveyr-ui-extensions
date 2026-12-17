# Conveyr UI extensions

This repository contains a worker SDK, a packing-note example and a signed partner listing editor. The examples use synthetic data. It needs no backend credentials or Conveyr UI checkout to build.

## Run the example

Use Node.js 22 or newer. Run these commands from the repository root.

```sh
npm ci
npm run dev
```

The development server binds to `127.0.0.1:4387` and serves the self-contained worker at `/packing.js`. It rebuilds on request. Keep it running, start the Conveyr UI dev server in its own checkout, then open **Admin → UI Extension Demo** at `/admin/ui-extension-demo` as a developer. Refresh the page after editing the example.

Try changing the order, editing a packing note during a save and clicking **Test blocked markup**. The five rejected changes come from `examples/packing/probe.ts`, which deliberately bypasses the SDK to exercise the host's validation.

## Signed partner listings

In the Conveyr UI development server, select **Open partner listings demo**, then **Load listings**. Pick a partner listing, edit its title and select **Save title**. Reload the page and load the catalogue again to see the change. The partner service stores its own sample catalogue in memory until restarted.

The worker at `/listings.js` uses `definePartnerExtension` in `examples/listings/index.ts`. Conveyr sends only `{ type: 'start' }` at startup. The installation needs `partner.sign`. The partner identifies the account from the signed envelope and supplies the listing IDs, SKUs and titles. Conveyr shares no listing or order details.

`npm run dev` starts three loopback services. Port 4387 serves the worker bundles, 4388 simulates the Conveyr signing endpoint for a fixed demo user and grant, and 4389 simulates the partner. The two API fixtures share a disposable server-side key. Never expose these fixtures outside local development. They have no real authentication or account store.

The host allows the listings worker to contact the local partner origin. On a button click the extension calls `fetchConveyrSignature({ method: 'POST', url, payload })`. The host checks the manifest, grants, destination and active click before invoking its signer. The host adds the active release ID to the signing request. It sends back a serialized `body` and a `signature`. Forward the body unchanged with the `Conveyr-Signature` header using `credentials: 'omit'` and `redirect: 'error'`. The worker cannot reach the signer directly.

The signature uses `v1=` followed by the lowercase hex HMAC-SHA256 of the exact UTF-8 request body. The partner fixture verifies the signature, identity, grant, method, URL, payload, 60-second lifetime and single-use nonce. It treats the opaque browser origin as untrusted. Production integrations need real installation and user authorization, linked partner accounts, protected signing keys and shared replay protection. The listings demo is separate from the packing-note release asset.

### Build for an approved partner origin

With an HTTPS partner service in place, supply the exact approved origin to the build. For example, run `npm run build:listings -- https://api.partner.example` and submit `dist/listings/extension.zip` together with `https://api.partner.example` in **Requested origins**. The build embeds only the public origin. The signing key belongs on the partner server.

The ZIP contains [manifest.json](examples/listings/manifest.json) and one self-contained classic worker. The dashboard and listing details page share `listings.js`. Each page starts its own worker when it opens. To use a different worker on another page, add a target and entry to the manifest and include the referenced file at the root of the ZIP. The available targets are `listing.details`, `order.details` and `dashboard`. Each target can appear once.

Use a numeric version such as `1.0.0` and protocol version 1. Keep the archive and each worker within 1 MiB. Conveyr computes the archive and worker hashes and approves all placements as one release. Include every placement and HTTPS origin you want to keep. To change only the origins, resubmit the same ZIP with the new list. Generate a signing key in Conveyr and install it on the partner server. Use the 64-character key as ASCII text when verifying signatures.

The partner service must authorize each signed POST for the verified user and account, enforce record ownership on updates, and allow the worker's cross-origin requests with the `Content-Type` and `Conveyr-Signature` headers.

- `/v1/listings/list` receives `{"limit":20}` in the signed payload and returns up to 20 records such as `{"listings":[{"id":"partner-205","sku":"MUG-02","title":"Stoneware mug"}]}`.
- `/v1/listings/update` receives `{"id":"partner-205","title":"Blue mug"}` and returns the saved record as `{"listing":{"id":"partner-205","sku":"MUG-02","title":"Blue mug"}}`.

Use unique nonempty string IDs up to 128 characters, SKUs up to 100 characters and titles of 1–100 characters.

## Write an extension

Start with `examples/packing/index.ts`. Import `defineOrderExtension` from `@jasara/conveyr-ui-extensions` and pass a setup function. Each order gets its own closure. Return a function that creates a fresh array of component descriptions from the current state.

- Keep the IDs, component types and order stable. The host currently supports a flat list of up to 32 components.
- Use `Alert` for plain text, `Input` for text edits, `NativeSelect` for up to 20 plain-text options and `PrimaryButton` for actions. The TypeScript definitions in `src/index.ts` describe each allowed property and handler.
- Update state synchronously in `onInput`. Return a promise from `onClick` to keep the host button busy while work is in progress. Save the submitted value before awaiting so newer edits survive.
- The SDK sends only changed properties through Remote DOM after the first render. Handlers stay inside the worker. The host independently validates every mutation.

The SDK runs in a worker with an opaque origin and restrictive CSP. Bundle all imports. Do not rely on access to the host DOM, origin storage or network.

## Build and verify

`npm test` type-checks the worker code, builds the SDK and example, and exercises the production bundle. To run the browser integration tests, keep this repository's dev server running and run `npm run test:extensions:browser` in the UI checkout with Playwright Chromium installed.

`npm run build` produces the SDK module and declarations in `dist/sdk/` and a standalone classic worker in `dist/packing/packing.js`. The package is private. Use `npm pack` after building to test the SDK in another project.

## Release and deployment

Push a version tag such as `v0.1.0` to run the release workflow. It builds and tests the worker, then publishes that exact `packing.js` as a GitHub release asset. Use a new tag for each release.

The Conveyr UI build fetches a pinned release with its GitHub App token and checks the SHA-256 digest before packaging the worker as `dist/ui-extensions/packing.txt`. Update the version and digest in the frontend's `bin/fetch-packing-extension.sh` to adopt a release. The browser fetches plain text from the UI origin without GitHub credentials. The host passes that text to the sandbox for worker creation.

To test a different bundle, set `VITE_UI_EXTENSION_URL` when starting or building the UI. An external origin must be allowed by the host's `connect-src` and must allow cross-origin reads. The host rejects redirects and HTML fallbacks.
