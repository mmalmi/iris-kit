import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const lockfile = await readFile(new URL("pnpm-lock.yaml", root), "utf8");

const dependencies = [
  {
    packageName: "@hashtree/core",
    consumer: "@iris/hashtree-app",
    consumerManifest: "packages/hashtree-app/package.json",
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.71/hashtree-core-0.4.6.tgz",
    integrity:
      "sha512-TEj6L70hZrOkymftVo08UQSd0HQHz+R7BFYel1XrL/RJTnq2hAmbRYMVSHhCzyh2HPK489hO4GlYwP7Jubqlvg==",
  },
  {
    packageName: "@hashtree/nostr",
    consumer: "@iris/hashtree-app",
    consumerManifest: "packages/hashtree-app/package.json",
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.74/hashtree-nostr-0.2.16.tgz",
    integrity:
      "sha512-onWv4/IiNne+B/juFP569PiCiS4lMnAjVhf2D+VU8g94mAp1TmS9PABQ+o/eDLvtfkcddjwWQy94YBuzTr4pTw==",
  },
  {
    packageName: "@hashtree/worker",
    consumer: "@iris/hashtree-app",
    consumerManifest: "packages/hashtree-app/package.json",
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.74/hashtree-worker-0.4.43.tgz",
    integrity:
      "sha512-dmCfY2mC+9njNwiCiOzw5g4QsXC6CIwe33N4dKk6c8ML6he3meTKCIUwvnwpI6D8FYPY5uG1ojlRfe0RhAw4Yw==",
  },
  {
    packageName: "@fips/core",
    consumer: "@iris/calls",
    consumerManifest: "packages/calls/package.json",
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.73/fips-core-0.0.68.tgz",
    integrity:
      "sha512-jJYhFLNAUEGuz6mgsgQ+NiRdw2hKRcHfsjLSTVDC8TB3y8t4tM/VNeCkurE+C51fVQ/ggGW3UxVgbmImJ9x1jw==",
  },
];
const runtimeDependencies = [
  {
    packageName: "@iris/profile-events",
    consumer: "@iris/hashtree-app",
    consumerManifest: "packages/hashtree-app/package.json",
    url: "https://github.com/mmalmi/iris-kit/releases/download/runtime-v0.2.15/iris-profile-events-0.2.0.tgz",
  },
  {
    packageName: "@iris/profile-events",
    consumer: "@iris/svelte-ui",
    consumerManifest: "packages/svelte-ui/package.json",
    url: "https://github.com/mmalmi/iris-kit/releases/download/runtime-v0.2.15/iris-profile-events-0.2.0.tgz",
  },
];

for (const dependency of dependencies) {
  const consumer = JSON.parse(
    await readFile(new URL(dependency.consumerManifest, root), "utf8"),
  );
  const declared =
    consumer.dependencies?.[dependency.packageName]
    ?? consumer.devDependencies?.[dependency.packageName];
  if (declared !== dependency.url) {
    throw new Error(
      `${dependency.consumer} must load ${dependency.packageName} from ${dependency.url}`,
    );
  }

  const packageKey = `${dependency.packageName}@${dependency.url}`;
  const packageStart = lockfile.indexOf(packageKey);
  const packageEnd = packageStart < 0 ? -1 : lockfile.indexOf("\n\n", packageStart);
  const resolution = packageStart < 0
    ? ""
    : lockfile.slice(packageStart, packageEnd < 0 ? undefined : packageEnd);
  if (!resolution.includes(`tarball: ${dependency.url}`)
    || !resolution.includes(`integrity: ${dependency.integrity}`)) {
    throw new Error(
      `${dependency.packageName} is missing its pinned GitHub URL or SHA-512 integrity in pnpm-lock.yaml`,
    );
  }
}

for (const dependency of runtimeDependencies) {
  const consumer = JSON.parse(
    await readFile(new URL(dependency.consumerManifest, root), "utf8"),
  );
  if (consumer.dependencies?.[dependency.packageName] !== dependency.url) {
    throw new Error(
      `${dependency.consumer} must load ${dependency.packageName} from ${dependency.url}`,
    );
  }
}

if (manifest.scripts?.test?.startsWith("pnpm verify:dependency-lock") !== true) {
  throw new Error("The normal test gate must verify GitHub dependency integrity");
}
if (!manifest.scripts?.test?.includes("pnpm test:packed-consumer")) {
  throw new Error("The normal test gate must compile the packed strict consumer");
}

console.log(
  `Verified ${dependencies.length} GitHub dependency lock and ${runtimeDependencies.length} runtime pin entries`,
);
