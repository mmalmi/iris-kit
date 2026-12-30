# Changelog

## runtime-v0.2.67

- Release `@iris/svelte-ui` 0.4.4. Add `"svelte"` subpath export condition and `Symbol.for`-backed singleton state for `@iris/svelte-ui/htreeImage` so Svelte/Vite bundlers share the exact same registered Hashtree loader and shrunk-thumbnail LRU cache with `ProxyImg.svelte` and `Avatar.svelte`.

## runtime-v0.2.66

- Release `@iris/svelte-ui` 0.4.3. Add `htree://` and `nhash://` raster image support (`@iris/svelte-ui/htreeImage`) with pluggable Hashtree byte loading, magic-byte MIME validation, canvas downscaling into Retina buckets (`128 / 256 / 512px`), and a byte-bounded RAM + IndexedDB shrunk-thumbnail LRU cache wired directly into `ProxyImg.svelte` and `Avatar.svelte`.

## runtime-v0.2.65

- Release `@iris/svelte-ui` 0.4.2. Tip invoice checks require the original description string. Receipt consumers must supply the recipient's verified provider key.

## runtime-v0.2.64

- Security hardening across shared packages:
  - `@iris/hashtree-app` 0.2.8: remove the unsafe `applyCrossOriginSwHeaders` (`ACAO: *`) re-export, upgrade `hardenHtreeResponseHeaders` / `addHtreeSecurityHeaders` (and `createSwFileBridge`'s default) to downgrade active HTML/XML/JS/XSL/cache-manifest types and navigated/non-image SVGs to `application/octet-stream` + `attachment`, strip semicolons and ASCII control chars from `Content-Disposition`, and export `guessSafeHtreeMimeType` and `isActiveHtreeMimeType`.
  - `@iris/nostr-content` 0.2.1: sanitize NIP-23 longform `image` tags via `safeExternalUrl` and reject ASCII control characters in `safeExternalUrl` and `imeta` fallback URLs.
  - `@iris/svelte-ui` 0.4.1: validate `hashtreeIndexExplorerUrl` base URLs with `new URL()` (rejecting control chars and credentials), harden `imgproxy` pass-through URLs against control chars, credentials, and `/\` paths, sanitize `TipModal` wallet links with `sanitizeSafeHref`, and compile `@iris/svelte-ui/safeHref` to `dist/safeHref.js` for Node ESM consumers.
  - `@iris/release-tools` 0.2.2: default `X-Content-Type-Options: nosniff` in `createHttpsStaticAssetsWorker` and reject ASCII control chars in `linkPreview` `sanitizeHttpsUrl`.
- Document the Iris webapp XSS prevention checklist in `README.md`.

## runtime-v0.2.63

- Release `@iris/hashtree-app` 0.2.7:
  - Leave the lists from before Ditto out of `EARLIER_PUBLIC_RELAY_LISTS`. Apps already treat a saved copy of those as the viewer's own relay scope.

## runtime-v0.2.62

- Release `@iris/hashtree-app` 0.2.6:
  - Add `wss://vault.iris.to` and `wss://relay.nostr.net` to the default relay lists. Both keep old replaceable events such as tree roots and support negentropy sync, so a tree that has not been republished for months can still be found. The existing relays and their order are unchanged.
  - Export `EARLIER_PUBLIC_RELAY_LISTS`, so apps can still recognise a saved copy of an older shipped list.

## runtime-v0.2.39

- Release `@iris/nostr-content` 0.2.0:
  - Add zero-dependency NIP-88 polls module (`@iris/nostr-content/polls`) for parsing `kind: 1068` poll events and `kind: 1018` vote responses, deduplicating/tallying votes with `endsAt` cutoffs and pluggable social-graph/non-overmuted voter admission predicates (`isAllowedVoter`), and building poll/response drafts.
  - Add shared NIP-56 report draft helpers (`@iris/nostr-content/reports`), NIP-23 longform metadata helpers (`@iris/nostr-content/longform`), and BOLT-11 invoice amount/payment-hash parsing (`@iris/nostr-content/bolt11`).
- Release `@iris/svelte-ui` 0.2.0:
  - Add shared Svelte 5 `PollCard.svelte` and `PollComposerFields.svelte` components for interactive NIP-88 voting, result bars, and poll creation.
  - Add shared BTC/fiat exchange rate client and zap amount formatter (`@iris/svelte-ui/exchangeRates`).

## runtime-v0.2.38

- Release `@iris/calls` 0.1.3:
  - Make `OriginCommitVerifier` resilient to dropped and reordered `origin_commit` datagrams over unreliable WebRTC/UDP by scoping uncommitted-frame forgery checks strictly to each signed commit's `[minSeq, maxSeq]` span (preventing false-positive helper evictions while preserving hash-tamper and in-span forgery detection with `forgedPeers` attribution).

## runtime-v0.2.37

- Release `@iris/calls` 0.1.2:
  - Load `file:` WASM URLs via `node:fs/promises` in `CallOpus` even when `window` is defined (fixes jsdom/happy-dom test environments while keeping streaming `fetch()` in browsers).

## runtime-v0.2.36

- Release `@iris/calls` 0.1.1:
  - Restore exact sub-quantum `capturedAt`/`playoutAt` timing, 20 ms playout threshold, 3-frame stall bound, and multi-quantum playout scheduling in `callAudioWorklet` (matching `iris-chat` and `iris-meet` audio worklet tests).

## runtime-v0.2.35

- Release `@iris/calls` 0.1.0:
  - Unify shared Iris Call Protocol primitives across `iris-chat` and `iris-meet`: IC03 1:1 framing/control/NACK (`protocolV3`), IC04 group framing with 256-frame sliding anti-replay and deferred AEAD verification (`protocolV4`), ChaCha20-Poly1305 SFrame E2EE + directional ECDH sender-key wrapping + BIP-340 origin commitments (`crypto`), embedded blind selective forwarder (`forwarder`), HRW helper topology (`topology`), receiver-driven viewport subscriptions and layer guard (`subscriptions`), adaptive video bitrate controller (`adaptation`), multi-layer quality ladders (`quality`), `AudioWorklet` capture/playback module (`audioWorklet`), and pinned streaming single-module libopus WASM codec (`opus`).

## runtime-v0.2.34

- Release `@iris/svelte-ui` 0.1.12:
  - Add optional `summaryStat` support on `HashtreeIndexEntry` in `HashtreeIndexSettings.svelte` (so collapsed rows show real index counts like `Available · 30.6M events · 1m ago`) and export `formatHashtreeIndexCompactNumber` and `formatHashtreeIndexCount`.

## runtime-v0.2.33

- Release `@iris/svelte-ui` 0.1.11:
  - Simplify `HashtreeIndexSettings.svelte` with top-level indexer `npub` configuration (`indexers`, `defaultIndexers`, `onChangeIndexers`, `onResetIndexers`) and zero-dependency helpers (`normalizeHashtreeIndexerNpub`, `normalizeHashtreeIndexerList`, `areHashtreeIndexersDefault`, `formatHashtreeIndexerShort`).
  - Replace raw `nhash` / `Copy` buttons with direct Iris Drive explorer links (`https://drive.iris.to/#/<nhash>`, `#/<npub>`, and `#/<npub>/<tree>` via `hashtreeIndexExplorerUrl`), and clarify root-resolution provenance labels (`Root via relay`, `Root via FIPS peer`, `Cached root`, `Bundled root`, `Pinned root`) while keeping collapsed summaries focused on status and freshness.

## runtime-v0.2.32

- Release `@iris/svelte-ui` 0.1.10:
  - Add reusable `HashtreeIndexSettings.svelte` component (built on `SettingsGroup`, `SettingsGroupItem`, and `CopyButton`) for viewing Hashtree index availability, root provenance, freshness, copyable active `nhash`, cheap per-index stats, and configuring/resetting mutable (`npub1.../tree`) or pinned immutable (`nhash1...` / `htree://nhash1...`) index URLs across all Svelte Iris apps.
  - Add zero-dependency `@iris/svelte-ui/hashtreeIndexSettings` pure TypeScript helpers (`parseHashtreeIndexRef`, `normalizeHashtreeIndexRef`, `normalizeHashtreeIndexRefList`, `formatHashtreeIndexRefShort`, `formatHashtreeIndexAge`, `hashtreeIndexStatusLabel`, `hashtreeIndexSourceLabel`, `areHashtreeIndexRefsDefault`).

## runtime-v0.2.31

- Release `@iris/identity` 0.6.0:
  - Support shared `nsec` import (bech32 & 64-char hex), NIP-46 remote signer sessions (`importRemoteSignerSession`, stripping single-use pairing secrets and signing/NIP-44 via `login.iris.to/bridge`), and NIP-07 browser extension accounts (`registerExtensionAccount`, hidden from legacy clients and delegated locally to `window.nostr` in `SharedLoginClient`).
  - Add shared active session & sign-out state (`getSession`, `setActiveAccount`, `signOut`) without deleting stored secret keys, plus `createSharedLoginAppHelper` so consumer apps share per-app identity selection, multi-account hydration, login forwarding, and sign-out in one place.
- Update `apps/login-bridge` (`login.iris.to`): persist session state atomically alongside identities, request persistent storage best-effort on write, allow `connect-src wss:` for NIP-46 relays (with allowlist parity tested against `DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS`), and add NIP-46 / NIP-07 connection and default/sign-out controls on the backup page.

## runtime-v0.2.29

- Optimize `@iris/nostr-content` 0.1.1: zero-allocation streaming Bech32/NIP-19 codec, separable 2D IDCT + cached cosine tables + two-zone sRGB LUT + reusable scratch canvas in BlurHash, precompiled regex scanners with plain-text fast paths and lazy URL-range scanning, single-pass URL punctuation trimmer, and single-parse embed detection (`createNoteEmbedFromParsedUrl`).
- Optimize `@iris/svelte-ui` 0.1.9: add synchronous `getCachedImgProxyUrl` and cache-first `ProxyImg` rendering (eliminating blank-frame flicker on cached/local/pass-through images), cache `loadImgProxySettings` and parsed proxy base URLs, add true LRU (2048 entries) and LUT-based base64url/hex helpers in `imgproxy`, and add a 256-entry SVG URI LRU cache in `Minidenticon`.
- Optimize `@iris/hashtree-app` 0.2.3: single-pass `Map`-ranked `findPlayableMediaEntry` and zero-allocation magic-byte container sniffing in `playableMedia`.
- Optimize `@iris/identity` 0.5.4: replace barrel `'nostr-tools'` imports with exact `nostr-tools/*` subpaths (shrinking `apps/login-bridge` `vaultStore` bundle by ~36%) and exclude unexported `dist/*.js` duplicates from the published tarball.
- Package hygiene across all runtime packages (`@iris/nostr-content` 0.1.1, `@iris/svelte-ui` 0.1.9, `@iris/hashtree-app` 0.2.3, `@iris/identity` 0.5.4, `@iris/profile-events` 0.2.1, `@iris/release-tools` 0.2.1): declare explicit `"sideEffects"` for bundler tree-shaking, exclude `*.test.*` files from packed tarballs, and enforce zero packed test files in `scripts/pack-runtime.mjs`.

## runtime-v0.2.28

- Release `@iris/hashtree-app` 0.2.2: re-export generic Hashtree browser/SW runtime modules (`swFileBridge`, `swFileRequest`, `swWorkerPort`, `swResponseHeaders`, `sequentialStreamWriter`, `htreeDebug`, `TransportUsageLedger`, `gitignore`, `directory`) from `@hashtree/worker@0.4.43` and `resolvePublishLabels` from `@hashtree/nostr@0.2.16` (`hashtree-ts-runtime-v0.5.74`).

## runtime-v0.2.26

- Release `@iris/hashtree-app` 0.2.0: consolidate shared Hashtree web app runtime modules (`playableMedia`, `htreeDebug`, `swFileRequest`, `sequentialStreamWriter` with reader cancellation propagation, `swWorkerPort` with event-driven wakeup, `swResponseHeaders`, `swFileBridge`, `transportUsage` with batched idle-free writes and custom storage keys, and `router`).
- Release `@iris/release-tools` 0.2.0: consolidate shared release and test harness helpers (`cloudflare`, `deployWorkerAssets`, `staticAssetsWorker`, `hashtreePaths`, `isolatedBrowser`, `graphPolicyRelay`, `verifyDependencyLock`).

## runtime-v0.2.24

- Release `@iris/nostr-content` 0.1.0: zero-dependency shared Nostr mention (`nostr:` and `@npub1...`/`@nprofile1...`), NIP-19/NIP-21/NIP-27 reference, URL/media/YouTube/Hashtree embed, NIP-92 `imeta`, NIP-30 custom emoji, BlurHash, and content tokenizer helpers.

## runtime-v0.2.21

- Release `@iris/identity` 0.5.0 with the URL-activated shared Nostr login adapter (`@iris/identity/sharedLogin`) and add the `login.iris.to` iframe signer bridge and backup UI (`apps/login-bridge`).

## runtime-v0.2.17

- Release `@iris/hashtree-app` 0.1.11 and `@iris/svelte-ui` 0.1.6 with profile wording in shared settings, the profile switcher, and profile editing errors.

## runtime-v0.2.16

- Release @iris/svelte-ui 0.1.5 and @iris/hashtree-app 0.1.10. The shared profile editor displays, compares and signs exact JSON numbers, including values nested in arrays and objects.

## runtime-v0.2.15

- Release @iris/profile-events 0.2.0 with exact JSON value editing, comparisons and conflict checks for public profile fields.

## Unreleased

## Runtime 0.2.14 - 2026-11-18

- Release `@iris/svelte-ui@0.1.4` with a public Nostr profile editor for
  standard and custom fields, tag inspection, and a preview before publication.
- Release `@iris/hashtree-app@0.1.9` with verified profile reads and edits that
  carry forward unrelated changes and recheck the current event while signing.

## Runtime 0.2.13 - 2026-11-18

- Release `@iris/profile-events@0.1.0`. Apps can change one profile field
  while preserving custom JSON and event tags, detect conflicting edits, and
  compare profile and follow-list versions with a large-removal indicator.

## Runtime 0.2.12 - 2026-11-18

- Release `@iris/release-tools@0.1.2` with an opt-in native Iris Drive
  release gate. A gated profile verifies and promotes its Hashtree build
  before deploying the same build to Cloudflare.

## Runtime 0.2.11 - 2026-11-13

- Release `@iris/svelte-ui@0.1.3`: private contact memory (`ContactMemoryPanel`,
  `FavoriteStar`, `createContactMemoryStore`) with Node and browser helpers,
  gold trusted social badges, and clipped names that stay level with
  surrounding text. Other runtime packages are unchanged.

## Runtime 0.2.10 - 2026-11-11

- Release `@iris/hashtree-app@0.1.8`: remove `wss://relay.nostr.band` from the default relay lists of
  `@iris/hashtree-app`: it no longer accepts connections, so every app start
  spent a connection attempt on it. `RETIRED_PUBLIC_RELAYS` names it for apps
  that compare a viewer's saved relay list with the shipped set.

## Runtime 0.2.6 - 2026-09-30

- Return a verified exact event ID as soon as it is available, without waiting
  for unrelated relay or peer history to finish. Prefix and replaceable-event
  queries still wait for history before choosing the newest event.
- Release `@iris/hashtree-app@0.1.5`; preserve account keys, offline caching,
  subscription cleanup, and incomplete-history errors.

## Runtime 0.2.5 - 2026-09-30

- Add `@iris/identity@0.3.1` remote signing through an injected transport,
  preserving NIP-46 recovery and client keys with bounded requests and cleanup.

- Released `@iris/hashtree-app@0.1.4` with a plain-event Nostr client that
  delegates networking, persistence and publication retries to the app's
  shared worker or native backend.
- Preserve existing signers and session keys, replay subscriptions when the
  backend changes, retain cached reads offline, and keep incomplete history
  distinct from a confirmed empty result.

## Runtime 0.2.4 - 2026-07-20

- Resolve the supported Vite toolchain on esbuild 0.28.1 so the frozen
  workspace lock contains no known OSV advisories.
- Build the local NDK package before its cache adapter tests so the root test
  command is reproducible from a clean worktree without leftover `dist` files.
- Released `@iris/svelte-ui@0.1.2` with the shared avatar group and settings
  primitives used by standalone Iris consumers.

## Runtime 0.2.3 - 2026-07-17

- Released `@iris/hashtree-app@0.1.3` with a peer range that accepts Hashtree
  core 0.3.0. The shared UI/helpers remain storage- and router-agnostic; apps
  consume the adaptive `BlobRouter` from Hashtree instead of copying it here.
- Restored the runtime packer's no-filter path so release builds still package
  the complete runtime while focused consumer tests may select a subset.

## Runtime 0.2.2 - 2026-07-16

- Corrected `ndk@0.2.1` declaration generation so its public NIP utility and
  debug types compile without declaration implementations or undeclared names.
- Published `ndk-cache@0.2.1` against the corrected immutable NDK artifact and
  added a cold ESM/NodeNext/strict TypeScript consumer to the normal test gate.
- Updated `@iris/release-tools@0.1.1` to recover from status-zero Hashtree
  file-server upload failures with one forced nhash push and fail closed if the
  retry still reports errors.

## Runtime 0.2.1 - 2026-07-16

- Corrected the `@iris/svelte-ui@0.1.1` root type barrel and added a TypeScript
  gate that checks every public barrel export.
- Updated `@iris/hashtree-app@0.1.2` development coverage to the immutable
  Hashtree core `0.2.1` / runtime `0.4.2` artifact.
- Removed the obsolete `@iris/nostr-pubsub` raw `EndpointData` adapter. Iris
  applications now use the shared authenticated `nostr.pubsub/1` carrier.

## Runtime 0.2.0 - 2026-07-16

- Published immutable Iris Kit packages for standalone consumers: `ndk@0.2.0`,
  `ndk-cache@0.2.0`, `@iris/identity@0.3.0`,
  `@iris/hashtree-app@0.1.1`, `@iris/svelte-ui@0.1.0`, and
  `@iris/release-tools@0.1.0`.
- Packaged NDK and its Dexie cache as built JavaScript and declarations so
  consumers no longer need to build sibling source directories.
- Allowed `@iris/hashtree-app` to consume compatible Hashtree core releases
  through `0.2.x`, and pinned its tests to the immutable core `0.2.0` asset.
- Replaced the identity package's local social-graph development link with the
  immutable `nostr-social-graph@2.0.0` artifact.
