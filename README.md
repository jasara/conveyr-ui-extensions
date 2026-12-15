# Conveyr UI extensions

This repository contains a worker SDK and a packing-note example. The example uses synthetic orders and simulates a save. It needs no backend credentials or Conveyr UI checkout to build.

## Run the example

Use Node.js 22 or newer. Run these commands from the repository root.

```sh
npm ci
npm run dev
```

The development server binds to `127.0.0.1:4387` and serves the self-contained worker at `/packing.js`. It rebuilds on request. Keep it running, start the Conveyr UI dev server in its own checkout, then open **Admin → UI Extension Demo** at `/admin/ui-extension-demo` as a developer. Refresh the page after editing the example.

Try changing the order, editing a packing note during a save and clicking **Test blocked markup**. The five rejected changes come from `examples/packing/probe.ts`, which deliberately bypasses the SDK to exercise the host's validation.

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

## Deployment

Deploy the worker separately as plain text at `/ui-extensions/packing.txt` on the UI origin. For example, when assembling a UI image, copy the worker into the UI build output before packaging it. Set `UI_DIST` to the path of the frontend’s built `dist` directory first.

```sh
mkdir -p "${UI_DIST:?Set UI_DIST to the UI build directory}/ui-extensions"
cp dist/packing/packing.js "$UI_DIST/ui-extensions/packing.txt"
```

Serve the file with `Content-Type: text/plain` and `X-Content-Type-Options: nosniff`. Keep the bundle outside the application's module graph.

To change the address, set `VITE_UI_EXTENSION_URL` when starting or building Conveyr UI. An external origin must be allowed by the host's `connect-src` and must allow cross-origin reads. The host fetches without credentials or redirects, rejects HTML fallbacks, and passes the source to a sandboxed frame for worker creation.
