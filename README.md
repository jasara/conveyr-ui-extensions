# Conveyr UI extensions

This repository contains the worker SDK and an uploadable extension for editing listings owned by a partner. The worker runs on the dashboard and listing details page. It receives a start message without any Conveyr records and uses `partner.sign` to access the partner’s catalogue.

## Build the extension

Install Node.js 22 or newer, then run the following from the repository root. Replace `https://api.partner.example` with the HTTPS origin of your partner service.

```sh
npm ci
npm test
npm run build:listings -- https://api.partner.example
```

Submit `dist/listings/extension.zip` through Conveyr’s partner app release flow. Enter the same HTTPS origin in **Requested origins**. The build embeds only the public origin. The signing key belongs on the partner server.

The ZIP contains [manifest.json](examples/listings/manifest.json) and one self-contained classic worker. The dashboard and listing details page share `listings.js`. Each page starts its own worker when it opens. To use a different worker on another page, add a target and entry to the manifest and include the referenced file at the root of the ZIP. The available targets are `listing.details`, `order.details` and `dashboard`. Each target can appear once.

Use a numeric version such as `1.0.0` and protocol version 1. Keep the archive and each worker within 1 MiB. Conveyr computes the archive and worker hashes and approves all placements as one release. Include every placement and HTTPS origin you want to keep. To change only the origins, resubmit the same ZIP with the new list. Generate a signing key in Conveyr and install it on the partner server. Use the 64-character key as ASCII text when verifying signatures.

## Partner API

On each click, `fetchConveyrSignature({ method: 'POST', url, payload })` requests a signature through the host. The host supplies the active release ID. The worker forwards the serialized body unchanged with the `Conveyr-Signature` header, omits credentials and refuses redirects.

Verify the signature as `v1=` followed by the lowercase hex HMAC-SHA256 of the exact UTF-8 body. Check the signed identity, grant, method, URL and payload. Enforce the 60-second lifetime and single-use nonce with shared replay protection. Treat the opaque browser origin as untrusted.

The partner service must authorize each signed POST for the verified user and account, enforce record ownership on updates, and allow the worker's cross-origin requests with the `Content-Type` and `Conveyr-Signature` headers.

- `/v1/listings/list` receives `{"limit":20}` in the signed payload and returns up to 20 records such as `{"listings":[{"id":"partner-205","sku":"MUG-02","title":"Stoneware mug"}]}`.
- `/v1/listings/update` receives `{"id":"partner-205","title":"Blue mug"}` and returns the saved record as `{"listing":{"id":"partner-205","sku":"MUG-02","title":"Blue mug"}}`.

Use unique nonempty string IDs up to 128 characters, SKUs up to 100 characters and titles of 1–100 characters.

## Write an extension

Start with `examples/listings/index.ts`. Import `definePartnerExtension` from `@jasara/conveyr-ui-extensions` and pass a setup function. Each worker gets its own closure. Return a function that creates a fresh array of component descriptions from the current state.

- Keep the IDs, component types and order stable. The host currently supports a flat list of up to 32 components.
- Use `Alert` for plain text, `Input` for text edits, `NativeSelect` for up to 20 plain-text options and `PrimaryButton` for actions. The TypeScript definitions in `src/index.ts` describe each allowed property and handler.
- Update state synchronously in `onInput`. Return a promise from `onClick` to keep the host button busy while work is in progress. Save the submitted value before awaiting so newer edits survive.
- The SDK sends only changed properties through Remote DOM after the first render. Handlers stay inside the worker. The host independently validates every mutation.

The SDK runs in a worker with an opaque origin and restrictive CSP. Bundle all imports. Workers cannot access the host DOM or its storage. Network requests are limited to the approved HTTPS origins.

## Verify the installation

1. Generate a signing key in the partner app and configure the partner service.
2. Have a separate reviewer check the ZIP, placements and origin, then approve the release.
3. Connect the app to a test merchant and open the dashboard or listing details page.
4. Select **Load listings**, choose a partner listing, edit its title and select **Save title**. Reload and load the catalogue again to confirm the change persisted at the partner.

## SDK development

`npm run build` produces the SDK module and declarations in `dist/sdk/`. The package is private. Use `npm pack` after building to test the SDK in another project. `npm test` builds the SDK and tests a temporary release without replacing your submission ZIP.
