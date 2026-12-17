import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packDir = resolve(process.argv[2] ?? join(root, "dist-runtime"));
const fixtureDir = mkdtempSync(join(tmpdir(), "iris-kit-packed-consumer-"));

function packedPackage(pattern) {
    const matches = readdirSync(packDir).filter((name) => pattern.test(name));
    if (matches.length !== 1) {
        throw new Error(`Expected exactly one ${pattern} package in ${packDir}, found ${matches.length}`);
    }
    return join(packDir, matches[0]);
}

const identity = packedPackage(/^iris-identity-\d.*\.tgz$/);
const wallet = packedPackage(/^iris-wallet-\d.*\.tgz$/);
const profileEvents = packedPackage(/^iris-profile-events-\d.*\.tgz$/);
const nostrContent = packedPackage(/^iris-nostr-content-\d.*\.tgz$/);
const svelteUi = packedPackage(/^iris-svelte-ui-\d.*\.tgz$/);
const live = packedPackage(/^iris-live-\d.*\.tgz$/);
const releaseTools = packedPackage(/^iris-release-tools-\d.*\.tgz$/);

writeFileSync(
    join(fixtureDir, "package.json"),
    JSON.stringify(
        {
            name: "iris-kit-packed-consumer",
            private: true,
            type: "module",
            dependencies: {
                "@hashtree/core": "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.71/hashtree-core-0.4.6.tgz",
                "@iris/identity": `file:${identity}`,
                "@iris/wallet": `file:${wallet}`,
                "@iris/profile-events": `file:${profileEvents}`,
                "@iris/nostr-content": `file:${nostrContent}`,
                "@iris/svelte-ui": `file:${svelteUi}`,
                "@iris/live": `file:${live}`,
                "@iris/release-tools": `file:${releaseTools}`,
                typescript: "5.9.3",
            },
            overrides: {
                "@iris/svelte-ui": {
                    "@iris/profile-events": `file:${profileEvents}`,
                },
            },
        },
        null,
        2,
    ),
);
writeFileSync(
    join(fixtureDir, "tsconfig.json"),
    JSON.stringify(
        {
            compilerOptions: {
                lib: ["DOM", "ES2022"],
                module: "NodeNext",
                moduleResolution: "NodeNext",
                outDir: "dist",
                skipLibCheck: false,
                strict: true,
                target: "ES2022",
                types: [],
            },
            include: ["index.ts"],
        },
        null,
        2,
    ),
);
writeFileSync(
    join(fixtureDir, "index.ts"),
    `import {
    buildRawProfileDraft,
    compareRawProfileEvents,
    equalJsonValues,
    readRawProfileFields,
} from "@iris/profile-events";
import {
    buildPollEventDraft,
    createReportDraft,
    encodeNpub,
    findNostrReferenceMatches,
    getLongformMetadata,
    parseBolt11Millisats,
    parseNostrProfileInput,
    parsePollEvent,
    tallyPollResponses,
    tokenizeNostrContent,
} from "@iris/nostr-content";
import {
    coolName,
    getProfileDisplayName,
} from "@iris/svelte-ui/profile";
import {
    convertSats,
    createExchangeRateClient,
    formatZapAmount,
} from "@iris/svelte-ui/exchangeRates";
import {
    buildTipRequestTemplate,
    formatTipBadge,
    resolveLightningEndpoint,
    summarizeTipReceipts,
} from "@iris/svelte-ui/tips";
import { encodeQrSvgPath } from "@iris/svelte-ui/qrSvg";
import {
    buildSharedLoginFramePolicy,
    createSharedLoginAppHelper,
    DEFAULT_SHARED_LOGIN_BRIDGE_PATH,
    normalizeSharedLoginRemoteSignerSession,
    parseSharedLoginParam,
    resolveSharedLoginOrigin,
    SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS,
    stripSharedLoginParamFromUrl,
} from "@iris/identity/sharedLogin";
import {
    buildSharedWalletFramePolicy,
    createEngineBackedWalletClient,
    createFallbackWalletClient,
    createSharedWalletAppHelper,
    DEFAULT_SHARED_WALLET_BRIDGE_PATH,
    DEFAULT_SHARED_WALLET_EMBED_PATH,
    DEFAULT_SHARED_WALLET_ID,
    getSharedWalletBackupUrl,
    parseSharedWalletParam,
    resolveSharedWalletOrigin,
    sendTokenForAcceptedMints,
    stripSharedWalletParamFromUrl,
} from "@iris/wallet";
import {
    extractEntryModuleSrc,
    installChunkRecovery,
    loadWithChunkRecovery,
    reloadIfAppUpdated,
    reloadOnControllerChange,
} from "@iris/svelte-ui/chunkRecovery";
import {
    areHashtreeIndexersDefault,
    areHashtreeIndexRefsDefault,
    formatHashtreeIndexCompactNumber,
    formatHashtreeIndexCount,
    formatHashtreeIndexerShort,
    formatHashtreeIndexRefShort,
    hashtreeIndexExplorerUrl,
    hashtreeIndexStatusLabel,
    normalizeHashtreeIndexerList,
    normalizeHashtreeIndexerNpub,
    normalizeHashtreeIndexRef,
    type HashtreeIndexEntry,
} from "@iris/svelte-ui/hashtreeIndexSettings";
import {
    createDenyProxy,
    createIsolatedBrowserFixture,
    proxyBypass,
    type DenyProxy,
    type RejectedProxyRequest,
} from "@iris/release-tools/isolatedBrowser";
import {
    buildLiveActivityTemplate,
    canPublishLiveGateway,
    HashtreeLiveBroadcast,
    isLiveUuid,
    LIVE_ACTIVITY_KIND,
    liveGatewayUrls,
    LiveRecordingFile,
    LiveStorage,
    liveTreeName,
    LiveVideoIndex,
    LiveVideoPlayback,
    liveVideoSnapshot,
    mediaSourceFor,
    playbackRangeReader,
    readEbmlHeader,
    reserveWebmDuration,
    resolveLiveGatewayOrigin,
    startLiveRecorder,
} from "@iris/live";

const draft = buildRawProfileDraft(null, { name: '"Alice"', count: "9007199254740995" }, 100);
const fields = readRawProfileFields(draft.content);
if (fields.count !== "9007199254740995") throw new Error("profile-events runtime mismatch");
if (!equalJsonValues("1.000", "1")) throw new Error("profile-events equality mismatch");
const diff = compareRawProfileEvents({ content: "{}", tags: [] }, draft);
if (diff.fields.length !== 2) throw new Error("profile-events diff mismatch");
if (extractEntryModuleSrc('<script type="module" src="/assets/index-12345678.js"></script>') !== "/assets/index-12345678.js") {
    throw new Error("svelte-ui chunkRecovery mismatch");
}
if (typeof installChunkRecovery !== "function" || typeof loadWithChunkRecovery !== "function"
    || typeof reloadIfAppUpdated !== "function" || typeof reloadOnControllerChange !== "function") {
    throw new Error("svelte-ui chunkRecovery exports missing");
}
const sampleIndexNpub = "npub1yscmnnadrmvape0mvgzfx9uyl267klnhzy8znsr6ysl8wtxngpqsnx6dm0";
const sampleIndexRef = sampleIndexNpub + "/nostr-event-index";
if (normalizeHashtreeIndexRef("htree://" + sampleIndexRef) !== sampleIndexRef
    || normalizeHashtreeIndexerNpub("htree://" + sampleIndexRef) !== sampleIndexNpub
    || normalizeHashtreeIndexerList([sampleIndexNpub]).length !== 1
    || !areHashtreeIndexersDefault([sampleIndexNpub], [sampleIndexNpub])
    || !areHashtreeIndexRefsDefault([sampleIndexRef], [sampleIndexRef])
    || hashtreeIndexStatusLabel("cached") !== "Cached"
    || hashtreeIndexExplorerUrl(sampleIndexNpub) !== "https://drive.iris.to/#/" + sampleIndexNpub
    || hashtreeIndexExplorerUrl(sampleIndexRef) !== "https://drive.iris.to/#/" + sampleIndexRef
    || formatHashtreeIndexerShort(sampleIndexNpub) !== "npub1yscmnna…nx6dm0"
    || formatHashtreeIndexCompactNumber(30_578_053) !== "30.6M"
    || formatHashtreeIndexCount(9_792, "profile") !== "9.8K profiles"
    || !formatHashtreeIndexRefShort(sampleIndexRef).endsWith("/nostr-event-index")) {
    throw new Error("svelte-ui hashtreeIndexSettings TS mismatch");
}
const _indexEntryCheck: HashtreeIndexEntry = {
    id: "events",
    label: "Events",
    refs: [sampleIndexRef],
    status: "available",
    source: "relay",
};
if (!_indexEntryCheck.id) {
    throw new Error("svelte-ui HashtreeIndexEntry type mismatch");
}
if (parseSharedLoginParam("https://social.iris.to/?irisLogin=1") !== true) {
    throw new Error("identity sharedLogin param mismatch");
}
if (stripSharedLoginParamFromUrl("https://video.iris.to/?a=1&irisLogin=1#/users") !== "/?a=1#/users") {
    throw new Error("identity sharedLogin strip mismatch");
}
if (typeof createSharedLoginAppHelper !== "function" || !SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS.includes("nip44_decrypt")) {
    throw new Error("identity sharedLogin helper exports missing");
}
const sanitizedRemote = normalizeSharedLoginRemoteSignerSession({
    pubkey: "a".repeat(64),
    connection: "bunker://" + "b".repeat(64) + "?relay=wss%3A%2F%2Frelay.example&secret=dropme",
    clientKey: "c".repeat(64),
});
if (!sanitizedRemote || sanitizedRemote.connection.includes("secret=")) {
    throw new Error("identity sharedLogin remote signer normalization mismatch");
}
const sharedHelper = createSharedLoginAppHelper({ defaultEnabled: false });
if (typeof sharedHelper.removeAccount !== "function") {
    throw new Error("identity sharedLogin removeAccount missing");
}
if (parseSharedWalletParam("https://social.iris.to/?irisWallet=1") !== true
    || stripSharedWalletParamFromUrl("https://social.iris.to/?a=1&irisWallet=0#wallet") !== "/?a=1#wallet"
    || getSharedWalletBackupUrl(DEFAULT_SHARED_WALLET_ID) !== "https://wallet.iris.to/#backup"
    || DEFAULT_SHARED_LOGIN_BRIDGE_PATH !== "/bridge.html"
    || DEFAULT_SHARED_WALLET_BRIDGE_PATH !== "/bridge.html"
    || DEFAULT_SHARED_WALLET_EMBED_PATH !== "/embed.html"
    || resolveSharedLoginOrigin("http://torrents.npub1xdhnr9mrv47kkrn95k6cwecearydeh8e895990n3acntwvmgk2dsdeeycm.iris.localhost:17321")
        !== "http://login.npub1xdhnr9mrv47kkrn95k6cwecearydeh8e895990n3acntwvmgk2dsdeeycm.iris.localhost:17321"
    || resolveSharedWalletOrigin("http://torrents.npub1xdhnr9mrv47kkrn95k6cwecearydeh8e895990n3acntwvmgk2dsdeeycm.iris.localhost:17321")
        !== "http://wallet.npub1xdhnr9mrv47kkrn95k6cwecearydeh8e895990n3acntwvmgk2dsdeeycm.iris.localhost:17321"
    || buildSharedLoginFramePolicy().default !== "none"
    || buildSharedWalletFramePolicy().default !== "none"
    || typeof createSharedWalletAppHelper !== "function"
    || typeof createEngineBackedWalletClient !== "function"
    || typeof createFallbackWalletClient !== "function"
    || typeof sendTokenForAcceptedMints !== "function") {
    throw new Error("wallet sharedWallet TS mismatch");
}
const sampleHex = "a".repeat(64);
const sampleNpub = encodeNpub(sampleHex);
if (parseNostrProfileInput("@" + sampleNpub)?.pubkey !== sampleHex) {
    throw new Error("nostr-content @npub profile parse mismatch");
}
const refMatches = findNostrReferenceMatches("gm @" + sampleNpub + "!");
if (refMatches.length !== 1 || refMatches[0]?.kind !== "mention") {
    throw new Error("nostr-content reference match mismatch");
}
const tokens = tokenizeNostrContent("hi @" + sampleNpub);
if (tokens.length !== 2 || tokens[1]?.type !== "mention") {
    throw new Error("nostr-content tokenize mismatch");
}
const pollDraft = buildPollEventDraft({ question: "Tea or coffee?", options: ["Tea", "Coffee"], createdAt: 1_700_000_000 });
const parsedPoll = parsePollEvent({ ...pollDraft, id: "1".repeat(64), pubkey: sampleHex });
if (!parsedPoll || tallyPollResponses(parsedPoll, []).options.length !== 2) {
    throw new Error("nostr-content polls TS mismatch");
}
if (createReportDraft({ id: "1".repeat(64), pubkey: sampleHex }, "spam", "", 1_700_000_000).kind !== 1984
    || getLongformMetadata({ kind: 30023, tags: [["title", "Hello"]] })?.title !== "Hello"
    || parseBolt11Millisats("invalid") !== null) {
    throw new Error("nostr-content reports/longform/bolt11 TS mismatch");
}
if (!coolName("abc") || getProfileDisplayName(null, "abc") !== coolName("abc")) {
    throw new Error("Expected packed @iris/svelte-ui/profile coolName export");
}
if (typeof createExchangeRateClient !== "function" || convertSats(100, "SAT", null) !== 100 || formatZapAmount(21, "SAT", null) !== "21 SAT") {
    throw new Error("svelte-ui exchangeRates TS mismatch");
}
if (resolveLightningEndpoint({ lud16: "alice@example.com" }) !== "https://example.com/.well-known/lnurlp/alice"
    || buildTipRequestTemplate({ recipientPubkey: "a".repeat(64), amountSats: 21, relays: ["wss://relay.damus.io"] }).kind !== 9734
    || summarizeTipReceipts([]).tipCount !== 0
    || formatTipBadge(21, "SAT", null) !== "21 sats"
    || !encodeQrSvgPath("LIGHTNING:LNBC210N1EXAMPLE")?.path.startsWith("M")) {
    throw new Error("svelte-ui tips/qrSvg TS mismatch");
}
if (typeof createDenyProxy !== "function" || typeof createIsolatedBrowserFixture !== "function"
    || proxyBypass("https://social.iris.to") !== "127.0.0.1,localhost,[::1],https://social.iris.to:443") {
    throw new Error("release-tools isolatedBrowser TS mismatch");
}
const _proxyCheck: (p: DenyProxy, r: RejectedProxyRequest) => boolean = (p, r) => Boolean(p.url && r.method);
if (!_proxyCheck({ url: "http://127.0.0.1:1", rejected: [], close: async () => {} }, { method: "CONNECT", target: "x" })) {
    throw new Error("release-tools isolatedBrowser type helper mismatch");
}
const sampleLiveId = "12345678-1234-4234-8234-123456789abc";
if (!isLiveUuid(sampleLiveId)
    || liveTreeName(sampleLiveId) !== "videos/live-" + sampleLiveId
    || !canPublishLiveGateway(["wss://temp.iris.to"], [{ url: "https://upload.iris.to", write: true }])
    || resolveLiveGatewayOrigin(["wss://temp.iris.to"], [{ url: "https://upload.iris.to", write: true }], "https://games.iris.to") !== "https://games.iris.to"
    || liveGatewayUrls("https://games.iris.to", "a".repeat(64), sampleLiveId).streaming !== "https://games.iris.to/live/" + "a".repeat(64) + "/" + sampleLiveId + "/index.m3u8"
    || buildLiveActivityTemplate({
        id: sampleLiveId,
        pubkey: "a".repeat(64),
        title: "Test",
        watchUrl: "https://games.iris.to/#watch=" + "a".repeat(64) + "." + sampleLiveId,
        startedAtMs: 1_700_000_000_000,
        createdAtSec: 1_700_000_001,
    }).kind !== LIVE_ACTIVITY_KIND
    || typeof HashtreeLiveBroadcast !== "function"
    || typeof LiveRecordingFile !== "function"
    || typeof LiveStorage !== "function"
    || typeof LiveVideoIndex !== "function"
    || typeof LiveVideoPlayback !== "function"
    || typeof liveVideoSnapshot !== "function"
    || typeof mediaSourceFor !== "function"
    || typeof playbackRangeReader !== "function"
    || typeof readEbmlHeader !== "function"
    || typeof reserveWebmDuration !== "function"
    || typeof startLiveRecorder !== "function") {
    throw new Error("live TS mismatch");
}
`,
);
writeFileSync(
    join(fixtureDir, "verify-runtime.mjs"),
    `import { createContactMemoryStore } from "@iris/svelte-ui/contactMemoryStore";
import { extractEntryModuleSrc } from "@iris/svelte-ui/chunkRecovery";
import { normalizeHashtreeIndexRef } from "@iris/svelte-ui/hashtreeIndexSettings";
import { createSharedLoginAppHelper, parseSharedLoginParam } from "@iris/identity/sharedLogin";
import { createSharedWalletAppHelper, parseSharedWalletParam } from "@iris/wallet";
import { createReleasePlan, isHashedAssetPath, stageDeployAssets } from "@iris/release-tools";
import { ensureMissingHashedAsset404 } from "@iris/release-tools/assetRetention";
import { resolveCloudflareEnvironment } from "@iris/release-tools/cloudflare";
import { buildWorkerAssetsConfig, parseDeployWorkerAssetsArgs } from "@iris/release-tools/deployWorkerAssets";
import { matches } from "@iris/release-tools/graphPolicyRelay";
import { createHashtreePaths } from "@iris/release-tools/hashtreePaths";
import { createDenyProxy, proxyBypass } from "@iris/release-tools/isolatedBrowser";
import { createHttpsStaticAssetsWorker } from "@iris/release-tools/staticAssetsWorker";
import { verifyDependencyLock } from "@iris/release-tools/verifyDependencyLock";
import { encodeNpub, tokenizeNostrContent } from "@iris/nostr-content";
import { isValidBlurhash } from "@iris/nostr-content/blurhash";
import { buildPollEventDraft, parsePollEvent, tallyPollResponses } from "@iris/nostr-content/polls";
import { createReportDraft } from "@iris/nostr-content/reports";
import { getLongformMetadata } from "@iris/nostr-content/longform";
import { parseBolt11Millisats } from "@iris/nostr-content/bolt11";
import { coolName } from "@iris/svelte-ui/profile";
import { convertSats, createExchangeRateClient, formatZapAmount } from "@iris/svelte-ui/exchangeRates";
import { buildTipRequestTemplate, formatTipBadge, resolveLightningEndpoint } from "@iris/svelte-ui/tips";
import { encodeQrSvgPath } from "@iris/svelte-ui/qrSvg";
import { buildLiveActivityTemplate, isLiveUuid } from "@iris/live/activity";
import { canPublishLiveGateway, liveGatewayUrls } from "@iris/live/gatewayConfig";
import { LiveVideoIndex } from "@iris/live/videoIndex";
import { LiveRecordingFile } from "@iris/live/recordingFile";
import { LiveVideoPlayback, liveVideoSnapshot } from "@iris/live/playback";
import { HashtreeLiveBroadcast } from "@iris/live/broadcast";

const values = new Map();
const store = createContactMemoryStore({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
});
store.remember("a".repeat(64), "b".repeat(64), "Bob");
if (store.get("a".repeat(64), "b".repeat(64))?.accepted_name !== "Bob") {
    throw new Error("svelte-ui contactMemoryStore runtime mismatch");
}
if (extractEntryModuleSrc('<script type="module" src="/assets/index-abcdef12.js"></script>') !== "/assets/index-abcdef12.js") {
    throw new Error("svelte-ui chunkRecovery runtime mismatch");
}
if (normalizeHashtreeIndexRef("htree://npub1yscmnnadrmvape0mvgzfx9uyl267klnhzy8znsr6ysl8wtxngpqsnx6dm0/profile-search")
    !== "npub1yscmnnadrmvape0mvgzfx9uyl267klnhzy8znsr6ysl8wtxngpqsnx6dm0/profile-search") {
    throw new Error("svelte-ui hashtreeIndexSettings runtime mismatch");
}
if (typeof createReleasePlan !== "function" || typeof stageDeployAssets !== "function"
    || typeof ensureMissingHashedAsset404 !== "function" || !isHashedAssetPath("/assets/app-12345678.js")
    || typeof resolveCloudflareEnvironment !== "function" || typeof parseDeployWorkerAssetsArgs !== "function"
    || typeof buildWorkerAssetsConfig !== "function" || typeof matches !== "function"
    || typeof createHashtreePaths !== "function" || typeof createDenyProxy !== "function"
    || typeof proxyBypass !== "function" || typeof createHttpsStaticAssetsWorker !== "function"
    || typeof verifyDependencyLock !== "function") {
    throw new Error("release-tools runtime mismatch");
}
if (parseSharedLoginParam("https://video.iris.to/?irisLogin=0") !== false || typeof createSharedLoginAppHelper !== "function") {
    throw new Error("identity sharedLogin runtime mismatch");
}
if (parseSharedWalletParam("https://social.iris.to/?irisWallet=0") !== false || typeof createSharedWalletAppHelper !== "function") {
    throw new Error("wallet sharedWallet runtime mismatch");
}
const runtimeNpub = encodeNpub("b".repeat(64));
if (tokenizeNostrContent("@" + runtimeNpub)[0]?.type !== "mention" || !isValidBlurhash("LEHV6nWB2yk8pyo0adR*.7kCMdnj")) {
    throw new Error("nostr-content runtime mismatch");
}
const runtimePoll = parsePollEvent({
    ...buildPollEventDraft({ question: "Q?", options: ["A", "B"], createdAt: 1_700_000_000 }),
    id: "2".repeat(64),
    pubkey: "b".repeat(64),
});
if (!runtimePoll || tallyPollResponses(runtimePoll, []).options.length !== 2
    || createReportDraft({ id: "2".repeat(64), pubkey: "b".repeat(64) }, "spam", "", 1_700_000_000).kind !== 1984
    || getLongformMetadata({ kind: 30023, tags: [["title", "Doc"]] })?.title !== "Doc"
    || parseBolt11Millisats("invalid") !== null
    || typeof createExchangeRateClient !== "function"
    || convertSats(21, "SAT", null) !== 21
    || !coolName("abc")
    || formatZapAmount(21, "SAT", null) !== "21 SAT"
    || resolveLightningEndpoint({ lud16: "bob@example.com" }) !== "https://example.com/.well-known/lnurlp/bob"
    || buildTipRequestTemplate({ recipientPubkey: "b".repeat(64), amountSats: 21, relays: [] }).kind !== 9734
    || formatTipBadge(21, "SAT", null) !== "21 sats"
    || !encodeQrSvgPath("LIGHTNING:LNBC210N1EXAMPLE")?.path.startsWith("M")) {
    throw new Error("nostr-content/svelte-ui new modules runtime mismatch");
}
if (!isLiveUuid("12345678-1234-4234-8234-123456789abc")
    || !canPublishLiveGateway(["wss://relay.damus.io"], [{ url: "https://upload.iris.to", write: true }])
    || !liveGatewayUrls("https://games.iris.to", "a".repeat(64), "12345678-1234-4234-8234-123456789abc").streaming.endsWith("/index.m3u8")
    || buildLiveActivityTemplate({
        id: "12345678-1234-4234-8234-123456789abc",
        pubkey: "a".repeat(64),
        title: "Live",
        watchUrl: "https://games.iris.to/#watch=" + "a".repeat(64) + ".12345678-1234-4234-8234-123456789abc",
        startedAtMs: 1_700_000_000_000,
        createdAtSec: 1_700_000_001,
    }).kind !== 30311
    || typeof LiveVideoIndex !== "function"
    || typeof LiveRecordingFile !== "function"
    || typeof LiveVideoPlayback !== "function"
    || typeof liveVideoSnapshot !== "function"
    || typeof HashtreeLiveBroadcast !== "function") {
    throw new Error("live runtime mismatch");
}
`,
);

try {
    execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--package-lock=false"], {
        cwd: fixtureDir,
        stdio: "inherit",
    });
    execFileSync(join(fixtureDir, "node_modules", ".bin", "tsc"), ["--project", "tsconfig.json"], {
        cwd: fixtureDir,
        stdio: "inherit",
    });
    execFileSync(process.execPath, [join(fixtureDir, "dist", "index.js")], {
        cwd: fixtureDir,
        stdio: "inherit",
    });
    execFileSync(process.execPath, [join(fixtureDir, "verify-runtime.mjs")], {
        cwd: fixtureDir,
        stdio: "inherit",
    });
    process.stdout.write(
        `Packed NodeNext consumer passed: ${basename(identity)}, ${basename(wallet)}, ${basename(profileEvents)}, ${basename(nostrContent)}, ${basename(svelteUi)}, ${basename(live)}, ${basename(releaseTools)}\n`,
    );
    if (process.env.IRIS_KIT_KEEP_CONSUMER !== "1") rmSync(fixtureDir, { recursive: true, force: true });
} catch (error) {
    process.stderr.write(`Packed consumer preserved at ${fixtureDir}\n`);
    throw error;
}
