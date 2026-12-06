export interface RejectedProxyRequest {
  method: string;
  target: string;
}

export interface DenyProxy {
  url: string;
  rejected: readonly RejectedProxyRequest[];
  close(): Promise<void>;
}

export function createDenyProxy(): Promise<DenyProxy>;

export function proxyBypass(allowedArtifactOrigin?: string): string;

export interface IsolatedBrowserFixtures {
  networkBoundary: DenyProxy;
  allowedArtifactOrigin: string | undefined;
}

export interface PlaywrightTestLike {
  extend<Fixtures extends Record<string, unknown>>(fixtures: Record<string, unknown>): unknown;
}

export interface PlaywrightPageLike {
  context(): {
    newPage(): Promise<{
      route(url: string, handler: (route: { fulfill(options: { contentType: string; body: string }): unknown }) => unknown): Promise<unknown>;
      goto(url: string): Promise<unknown>;
      evaluate<T, Arg>(fn: (arg: Arg) => T | Promise<T>, arg: Arg): Promise<T>;
      close(): Promise<unknown>;
    }>;
  };
}

export function createIsolatedBrowserFixture<
  TBase extends PlaywrightTestLike,
  TExpect,
>(deps: {
  test: TBase;
  expect: TExpect;
}): {
  test: ReturnType<TBase['extend']>;
  expect: TExpect;
  assertWorkerNetworkBlocked: (
    page: PlaywrightPageLike,
    boundary: DenyProxy,
    externalWebSocketUrl?: string,
    externalFetchUrl?: string,
  ) => Promise<RejectedProxyRequest[]>;
};
