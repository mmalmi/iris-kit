<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    getCachedHtreeImageUrl,
    isHtreeImageUrl,
    resolveHtreeImageUrl,
    subscribeHtreeImageLoader,
    type HtreeImageLoader,
  } from './htreeImage';
  import {
    getCachedImgProxyUrl,
    loadImgProxySettings,
    resolveImgProxyUrl,
    type ImgProxySettingsInput,
  } from './imgproxy';

  interface Props {
    src: string | null | undefined;
    width?: number;
    height?: number;
    square?: boolean;
    dpr?: number;
    alt?: string;
    title?: string | null;
    ariaHidden?: boolean;
    loading?: 'lazy' | 'eager';
    decoding?: 'async' | 'auto' | 'sync';
    referrerpolicy?: ReferrerPolicy;
    imgProxy?: ImgProxySettingsInput | false;
    loadOriginalIfProxyFails?: boolean;
    authorPubkey?: string;
    htreeLoader?: HtreeImageLoader | null;
    hideBroken?: boolean;
    loadTimeoutMs?: number;
    class?: string;
    style?: string;
    onLoad?: () => void;
    onError?: () => void;
    onProxyFailed?: () => void;
  }

  let {
    src,
    width = undefined,
    height = undefined,
    square = false,
    dpr = 2,
    alt = '',
    title = null,
    ariaHidden = false,
    loading = 'lazy',
    decoding = 'async',
    referrerpolicy = 'no-referrer',
    imgProxy = undefined,
    loadOriginalIfProxyFails = undefined,
    authorPubkey = undefined,
    htreeLoader = undefined,
    hideBroken = false,
    loadTimeoutMs = 2_000,
    class: className = '',
    style = '',
    onLoad,
    onError,
    onProxyFailed,
  }: Props = $props();

  let asyncResult = $state<{ key: string; url: string } | null>(null);
  let loadFailed = $state(false);
  let proxyFailed = $state(false);
  let loaderVersion = $state(0);
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let lastSourceKey = '';
  let imgEl = $state<HTMLImageElement | null>(null);

  const unsubscribeLoader = subscribeHtreeImageLoader(() => {
    loaderVersion += 1;
  });

  const originalSrc = $derived((src ?? '').trim());
  const isHtree = $derived(isHtreeImageUrl(originalSrc));
  const sourceKey = $derived(
    `${originalSrc}\n${width ?? ''}x${height ?? ''}\n${square ? '1' : '0'}\n${dpr}\n${imgProxyKey(imgProxy)}\n${authorPubkey ?? ''}\n${isHtree ? loaderVersion : 0}`,
  );
  const syncResolvedUrl = $derived.by(() => {
    if (!originalSrc || loadFailed) return '';
    if (isHtree) return getCachedHtreeImageUrl(originalSrc, { width, height, dpr });
    if (proxyFailed) return getCachedImgProxyUrl(originalSrc, {}, false);
    return getCachedImgProxyUrl(originalSrc, { width, height, square, dpr }, imgProxy);
  });
  const imageSrc = $derived(
    syncResolvedUrl !== null
      ? syncResolvedUrl
      : (asyncResult?.key === sourceKey ? asyncResult.url : ''),
  );
  const effectiveLoading = $derived(shouldLoadEagerly(imageSrc) ? 'eager' : loading);

  $effect(() => {
    if (sourceKey !== lastSourceKey) {
      lastSourceKey = sourceKey;
      loadFailed = false;
      proxyFailed = false;
      asyncResult = null;
    }
  });

  $effect(() => {
    let cancelled = false;
    clearLoadTimeout();
    if (!originalSrc || loadFailed) return;

    if (proxyFailed) {
      if (!syncResolvedUrl) {
        loadFailed = true;
        onError?.();
      }
      return;
    }

    if (syncResolvedUrl !== null) {
      if (!syncResolvedUrl) {
        handleImageError();
      }
      return;
    }

    const requestKey = sourceKey;
    if (isHtree) {
      const controller = new AbortController();
      void resolveHtreeImageUrl(originalSrc, {
        width,
        height,
        dpr,
        authorPubkey,
        loader: htreeLoader,
        signal: controller.signal,
      }).then((url) => {
        if (cancelled) return;
        if (url) {
          asyncResult = { key: requestKey, url };
        } else {
          handleImageError();
        }
      }).catch(() => {
        if (!cancelled) handleImageError();
      });
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    void resolveImgProxyUrl(originalSrc, {
      width,
      height,
      square,
      dpr,
    }, imgProxy).then((url) => {
      if (cancelled) return;
      if (url) {
        asyncResult = { key: requestKey, url };
      } else {
        handleImageError();
      }
    });

    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    clearLoadTimeout();
    if (!imageSrc || loadFailed || proxyFailed || loadTimeoutMs <= 0 || effectiveLoading === 'lazy') return;
    if (imgEl?.complete && imgEl.naturalWidth > 0) return;
    timeout = setTimeout(() => handleImageError(), loadTimeoutMs);
    return clearLoadTimeout;
  });

  function handleImageLoad(): void {
    clearLoadTimeout();
    onLoad?.();
  }

  function handleImageError(): void {
    clearLoadTimeout();
    if (!isHtree && !proxyFailed && imageSrc !== originalSrc) {
      onProxyFailed?.();
      if (loadOriginalIfProxyFails ?? shouldFallbackToOriginal(imgProxy)) {
        proxyFailed = true;
        return;
      }
    }

    loadFailed = true;
    if (hideBroken) asyncResult = null;
    onError?.();
  }

  function clearLoadTimeout(): void {
    if (timeout) {
      clearTimeout(timeout);
      timeout = null;
    }
  }

  onDestroy(() => {
    clearLoadTimeout();
    unsubscribeLoader();
  });

  function shouldLoadEagerly(value: string): boolean {
    if (value.length < 5) return false;
    const c0 = value.charCodeAt(0) | 32;
    if (c0 === 100 /* 'd' */) return value.slice(0, 5).toLowerCase() === 'data:';
    if (c0 === 98 /* 'b' */) return value.slice(0, 5).toLowerCase() === 'blob:';
    return false;
  }

  function imgProxyKey(settings: ImgProxySettingsInput | false | undefined): string {
    if (settings === false) return '0';
    if (!settings) return '1';
    return `${settings.enabled ?? ''}\0${settings.fallbackToOriginal ?? ''}\0${settings.url ?? ''}\0${settings.key ?? ''}\0${settings.salt ?? ''}`;
  }

  function shouldFallbackToOriginal(settings: ImgProxySettingsInput | false): boolean {
    if (settings === false) return false;
    return settings?.fallbackToOriginal ?? loadImgProxySettings().fallbackToOriginal;
  }
</script>

{#if imageSrc && !loadFailed}
  <img
    bind:this={imgEl}
    src={imageSrc}
    {alt}
    aria-hidden={ariaHidden ? 'true' : undefined}
    title={title ?? undefined}
    {width}
    {height}
    class={className || undefined}
    style={style || undefined}
    loading={effectiveLoading}
    {decoding}
    {referrerpolicy}
    onload={handleImageLoad}
    onerror={handleImageError}
  />
{/if}
