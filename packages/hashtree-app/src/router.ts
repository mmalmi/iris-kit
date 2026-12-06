import { writable, type Readable } from 'svelte/store';

export interface RouteParams {
  [key: string]: string;
}

export interface CreateHashRouterOptions {
  directPathIsRoutable?: (pathname: string) => boolean;
  hmrKey?: string;
}

export interface HashRouter {
  currentPath: Readable<string>;
  fullHash: Readable<string>;
  refreshKey: Readable<number>;
  refresh(): void;
  initRouter(): () => void;
  navigate(path: string): void;
  push(path: string): void;
  replace(path: string): void;
}

function defaultDirectPathIsRoutable(pathname: string): boolean {
  return pathname === '/share' || pathname.startsWith('/share-invite/');
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function matchRoute(pattern: string, path: string): RouteParams | null {
  const normalizedPattern = pattern.replace(/\/+$/, '') || '/';
  const normalizedPath = path.replace(/\/+$/, '') || '/';

  if (normalizedPattern === '/' && normalizedPath === '/') {
    return {};
  }

  const patternParts = normalizedPattern.split('/').filter(Boolean);
  const pathParts = normalizedPath.split('/').filter(Boolean);

  const params: RouteParams = {};

  for (let i = 0; i < patternParts.length; i++) {
    const patternPart = patternParts[i];

    if (patternPart.endsWith('*')) {
      const paramName = patternPart.slice(1, -1) || 'wild';
      params[paramName] = pathParts.slice(i).map(safeDecodeURIComponent).join('/');
      return params;
    }

    if (i >= pathParts.length) {
      if (patternPart.endsWith('?')) {
        continue;
      }
      return null;
    }

    if (patternPart.startsWith(':')) {
      const paramName = patternPart.replace(/^:/, '').replace(/\?$/, '');
      params[paramName] = safeDecodeURIComponent(pathParts[i]);
    } else if (patternPart !== pathParts[i]) {
      return null;
    }
  }

  if (pathParts.length > patternParts.length) {
    return null;
  }

  return params;
}

export function getQueryParamsFromHash(hashValue: string): URLSearchParams {
  const queryIndex = hashValue.indexOf('?');
  if (queryIndex === -1) return new URLSearchParams();
  return new URLSearchParams(hashValue.slice(queryIndex + 1));
}

export function getQueryParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  return getQueryParamsFromHash(window.location.hash);
}

export function createHashRouter(options: CreateHashRouterOptions = {}): HashRouter {
  const directPathIsRoutable = options.directPathIsRoutable ?? defaultDirectPathIsRoutable;
  const hmrKey = options.hmrKey ?? '__routerInitialized';

  function getHashPath(): string {
    if (typeof window === 'undefined') return '/';
    const hash = window.location.hash.slice(1) || '/';
    const queryIndex = hash.indexOf('?');
    return queryIndex === -1 ? hash : hash.slice(0, queryIndex) || '/';
  }

  function getFullHash(): string {
    if (typeof window === 'undefined') return '/';
    const rawHash = window.location.hash;
    if (!rawHash && directPathIsRoutable(window.location.pathname)) {
      return `${window.location.pathname}${window.location.search}`;
    }
    return rawHash.slice(1) || '/';
  }

  const pathStore = writable<string>(getHashPath());
  const fullHashStore = writable<string>(getFullHash());
  const refreshKeyStore = writable<number>(0);

  const currentPath: Readable<string> = {
    subscribe: pathStore.subscribe,
  };

  const fullHash: Readable<string> = {
    subscribe: fullHashStore.subscribe,
  };

  const refreshKey: Readable<number> = {
    subscribe: refreshKeyStore.subscribe,
  };

  function refresh(): void {
    refreshKeyStore.update((k) => k + 1);
  }

  function initRouter(): () => void {
    if (typeof window === 'undefined') return () => {};
    if ((window as unknown as Record<string, boolean>)[hmrKey]) {
      pathStore.set(getHashPath());
      fullHashStore.set(getFullHash());
      return () => {};
    }
    (window as unknown as Record<string, boolean>)[hmrKey] = true;

    const handleHashChange = () => {
      pathStore.set(getHashPath());
      fullHashStore.set(getFullHash());
    };

    window.addEventListener('hashchange', handleHashChange);
    pathStore.set(getHashPath());
    fullHashStore.set(getFullHash());

    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      (window as unknown as Record<string, boolean>)[hmrKey] = false;
    };
  }

  function navigate(path: string): void {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const newHash = `#${normalizedPath}`;
    if (window.location.hash !== newHash) {
      window.location.hash = normalizedPath;
    }
    const queryIndex = normalizedPath.indexOf('?');
    const pathOnly = queryIndex === -1 ? normalizedPath : normalizedPath.slice(0, queryIndex) || '/';
    pathStore.set(pathOnly);
    fullHashStore.set(normalizedPath);
  }

  function replace(path: string): void {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    window.location.replace(`#${normalizedPath}`);
    const queryIndex = normalizedPath.indexOf('?');
    const pathOnly = queryIndex === -1 ? normalizedPath : normalizedPath.slice(0, queryIndex) || '/';
    pathStore.set(pathOnly);
    fullHashStore.set(normalizedPath);
  }

  return {
    currentPath,
    fullHash,
    refreshKey,
    refresh,
    initRouter,
    navigate,
    push: navigate,
    replace,
  };
}
