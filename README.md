# Iris Kit

Shared Iris packages for standalone apps.

Source: <https://git.iris.to/#/npub1xdhnr9mrv47kkrn95k6cwecearydeh8e895990n3acntwvmgk2dsdeeycm/iris-kit>

## Packages

- `@iris/profile-events`: dependency-free helpers for editing a Nostr profile and comparing signed profile and follow-list payloads.
- `@iris/nostr-content`: dependency-free Nostr mention (`nostr:` and `@npub1...`/`@nprofile1...`), NIP-19/NIP-21/NIP-27 reference, URL/media/YouTube/Hashtree embed, NIP-92 `imeta`, NIP-30 custom emoji, BlurHash, and content tokenizer helpers.
- `@iris/identity`: shared NostrIdentity key, session, device-approval, and NIP-46 remote-signer helpers.
- `@iris/svelte-ui`: shared Svelte identity UI.
- `@iris/release-tools`: release, Cloudflare static-asset worker/deploy, lockfile verification, Hashtree path, deny-proxy isolated browser, and Negentropy graph-policy relay helpers used by standalone web apps.
- `@iris/hashtree-app`: shared Hashtree app runtime helpers (service worker file bridge, response header hardening, stream writer, playable media classification/sniffing, transport usage ledger, hash router, debug logging, relays, profile edits) and small Svelte 5 UI components.

Note: `@iris/live` now lives in the dedicated Rust + TypeScript `iris-live` repository (`https://git.iris.to/#/npub1xdhnr9mrv47kkrn95k6cwecearydeh8e895990n3acntwvmgk2dsdeeycm/iris-live`).

App-specific routing, profile fetching, badges, media behavior, and release scripts stay in the app repos unless they become broadly reusable.

`@iris/svelte-ui` provides `ContactMemoryPanel`, `FavoriteStar`, and an
account-scoped `createContactMemoryStore` adapter for private saved names and
favorites. Its pure `contactMemory.ts` is copied from nostr-social-graph commit
`fc3d39b` until that API is published. Public profile names remain separate;
applications record an interaction, show the accepted name, and approve changes
against the latest metadata. Favorites never confer social checkmarks.
The adapter uses app-provided storage and does not synchronize between origins.
An app may temporarily consume a committed, checksum-locked package archive
from a verified Iris Kit commit while the next public package release is pending.

Use `@iris/svelte-ui/PublicProfileEditor.svelte` with the signed profile
event. An undefined event means loading; null represents a confirmed empty
history. Render the editor keyed by the active account. Its `onsaveraw(edits, base)`
callback receives the original event and only changed fields as exact JSON text.
Pass an optional `onuploadimage(file, field, { signal, onProgress })` callback
returning the uploaded image URL to show Upload buttons next to the full-width
Picture URL and Banner URL rows.
Apps using `AppNostrClient` can call `readOwnProfileHead(client, pubkey)` and
return `saveOwnRawProfileEdits(client, pubkey, base, edits)` from that callback.
Both functions are exported from `@iris/hashtree-app/profileEdits`.

For numeric JSON fields, use the raw profile helpers from `@iris/profile-events`.
`readRawProfileFields(content)` returns each field's original JSON text, including
quotes around strings. Edit those values and use `diffRawProfileFields`,
`conflictingRawProfileFields`, and `buildRawProfileDraft` to compare, rebase
and sign them without numeric conversion. An undefined edit removes the field.
`formatRawProfileFields` formats the full object for a text editor.
`compareRawProfileEvents` returns the exact previous and next text in its field changes.

## Shared login profiles

Iris Login remembers the name and picture from signed Nostr kind-0 events for saved accounts.
It observes edits signed through the bridge automatically. Guests using browser extension signing
forward those edits through the shared login client. When a guest already has a signed profile
for the shared account, it can also supply it on discovery or change.

```ts
await client.updateAccountMetadata(pubkey, { profileEvent: event });
```

Send the signed event for the account itself. The bridge checks its author and signature.
The display cache is local to Login and independent of the app’s login session. There is no
need to query relays on behalf of Login. Failed cache updates should leave the guest usable.

## Stale-chunk and deploy asset recovery

- `@iris/svelte-ui/chunkRecovery` is a zero-dependency module (`installChunkRecovery`, `loadWithChunkRecovery`, `reloadIfAppUpdated`, `reloadOnControllerChange`) that listens to Vite's `vite:preloadError`, confirms the server actually serves a newer entry script before reloading once per release pair, and replaces sticky service-worker reload flags with a cooldown guard.
- `@iris/release-tools/assetRetention` (`stageDeployAssets`, `isHashedAssetPath`, `ensureMissingHashedAsset404`) stages recent previous-release hashed JS/CSS chunks alongside `dist/` for Cloudflare deploys without modifying `dist/`, and prevents SPA fallbacks from returning HTML for missing hashed assets.

## Native web releases

Launcher-facing release profiles set `nativeReleaseGate: true`. Set
`IRIS_NATIVE_RELEASE_GATE` to the absolute path of the approved Iris Sites
release runner. Set `HTREE_BIN` to an installed Hashtree CLI executable when
a repository normally publishes through Cargo. A gated release finishes its
standard build and test steps, verifies and promotes through the native runner,
then deploys the same output to its Cloudflare target when configured.

## XSS prevention

Standalone Iris webapps render untrusted Nostr events, URLs, and Hashtree files on origins that hold user sessions and keys. Follow these rules:

- **Service Worker `/htree/` responses:** Always harden `/htree/` responses with `hardenHtreeResponseHeaders` / `addHtreeSecurityHeaders` from `@iris/hashtree-app/swResponseHeaders` (the default in `createSwFileBridge`). Never add `Access-Control-Allow-Origin: *` or omit `X-Content-Type-Options: nosniff` / `Content-Security-Policy` on `/htree/`. Pass `{ requestDestination: event.request.destination, requestMode: event.request.mode }` so HTML/XML/JS and navigated SVGs downgrade to `application/octet-stream` + `Content-Disposition: attachment` while `<img src="/htree/.../icon.svg">` remains sandboxed. Use `guessSafeHtreeMimeType` (never map `.html`, `.svg`, `.xml`, or `.js` to active MIME types).
- **Untrusted URLs (`href`, `src`, `window.open`):** Validate all event, profile, manifest, and route URLs with `sanitizeSafeHref` (`@iris/svelte-ui/safeHref`) or `safeExternalUrl` (`@iris/nostr-content`). Reject control characters, credentials, protocol-relative (`//`, `/\`), and scriptable schemes (`javascript:`, `data:`, `vbscript:`).
- **No raw HTML or SVG injection:** Avoid `{@html ...}`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, and unescaped inline SVG strings. Render QR codes as SVG paths (`@iris/svelte-ui/qrSvg`) or `<img src="data:image/svg+xml;base64,...">`, and sanitize any unavoidable Markdown HTML with DOMPurify plus strict URI hooks.
- **Same-origin `blob:` URLs:** Always wrap untrusted blob MIME types through `toSafeBlobMimeType` (`@iris/nostr-content`) so `text/html` or `image/svg+xml` cannot execute in the app origin.
- **Static-asset Cloudflare Workers:** Use `createHttpsStaticAssetsWorker` (`@iris/release-tools/staticAssetsWorker`), which defaults `X-Content-Type-Options: nosniff`, and add strict CSP headers where feasible (see `apps/login-bridge`).

## Verification

```bash
pnpm test
```

The test gate also checks that GitHub-hosted package archives retain their
pinned URLs and SHA-512 integrity hashes in `pnpm-lock.yaml`. The runtime
packages are packed, installed into an isolated ESM project, compiled with
NodeNext, `strict`, and `skipLibCheck: false`, then loaded by Node.js.
