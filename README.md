# Conveyr UI extensions

This repository contains a worker SDK, a packing-note example and a local signed listing editor. The examples use synthetic data. It needs no backend credentials or Conveyr UI checkout to build.

## Run the example

Use Node.js 22 or newer. Run these commands from the repository root.

```sh
npm ci
npm run dev
```

The development server binds to `127.0.0.1:4387` and serves the self-contained worker at `/packing.js`. It rebuilds on request. Keep it running, start the Conveyr UI dev server in its own checkout, then open **Admin → UI Extension Demo** at `/admin/ui-extension-demo` as a developer. Refresh the page after editing the example.

Try changing the order, editing a packing note during a save and clicking **Test blocked markup**. The five rejected changes come from `examples/packing/probe.ts`, which deliberately bypasses the SDK to exercise the host's validation.

## Signed listing demo

In the UI development server, select **Open signed listing demo**, then **Load listing**. Change the title, select **Update listing** and load it again. The example uses `defineListingExtension` in `examples/listing/index.ts`. The partner stores the title in memory until you restart the server.

`npm run dev` starts three loopback services. Port 4387 serves the worker bundles, 4388 simulates the Conveyr signing endpoint for a fixed demo user and grant, and 4389 simulates the partner. The two API fixtures share a disposable server-side key. Never expose these fixtures outside local development. They have no real authentication or account store.

The host grants the listing worker two exact partner URLs. On a button click the extension calls `fetchConveyrSignature({ method: 'POST', url, payload })`. The host checks the manifest, grants, destination and active click before invoking its signer. It sends back a serialized `body` and a `signature`. Forward the body unchanged with the `Conveyr-Signature` header using `credentials: 'omit'` and `redirect: 'error'`. The worker cannot reach the signer directly.

The provisional protocol uses `v1=` followed by the lowercase hex HMAC-SHA256 of the exact UTF-8 request body. The partner fixture verifies the signature, identity, grant, method, URL, payload, 60-second lifetime and single-use nonce. It treats the opaque browser origin as untrusted. Production integrations need real installation and user authorization, linked partner accounts, protected signing keys and shared replay protection. The local listing demo is excluded from the release asset.

## Write an extension

Start with `examples/packing/index.ts`. Import `defineOrderExtension` from `@jasara/conveyr-ui-extensions` and pass a setup function. Each order gets its own closure. Return a function that creates a fresh array of component descriptions from the current state.

- Keep the IDs, component types and order stable. The host currently supports a flat list of up to 32 components.
- Use `Alert` for plain text, `Input` for text edits and `PrimaryButton` for actions. The TypeScript definitions in `src/index.ts` describe each allowed property and handler.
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
