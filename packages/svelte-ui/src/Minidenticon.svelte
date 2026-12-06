<script module lang="ts">
  import { minidenticon } from 'minidenticons';

  const MAX_IDENTICON_CACHE = 256;
  const identiconUriCache = new Map<string, string>();

  function getMinidenticonUri(seed: string, saturation: number, lightness: number): string {
    const normalizedSeed = seed || 'iris';
    const key = `${normalizedSeed}\0${saturation}\0${lightness}`;
    const cached = identiconUriCache.get(key);
    if (cached !== undefined) {
      identiconUriCache.delete(key);
      identiconUriCache.set(key, cached);
      return cached;
    }
    const uri = `data:image/svg+xml;utf8,${encodeURIComponent(minidenticon(normalizedSeed, saturation, lightness))}`;
    if (identiconUriCache.size >= MAX_IDENTICON_CACHE) {
      const oldest = identiconUriCache.keys().next().value;
      if (oldest !== undefined) identiconUriCache.delete(oldest);
    }
    identiconUriCache.set(key, uri);
    return uri;
  }
</script>

<script lang="ts">
  interface Props {
    seed?: string;
    size?: number;
    saturation?: number;
    lightness?: number;
    title?: string;
    alt?: string;
    ariaHidden?: boolean;
    class?: string;
  }

  let {
    seed = '',
    size = 40,
    saturation = 50,
    lightness = 50,
    title = '',
    alt = '',
    ariaHidden = true,
    class: className = '',
  }: Props = $props();

  let svgURI = $derived(getMinidenticonUri(seed, saturation, lightness));
</script>

<span
  class={`iris-minidenticon ${className}`.trim()}
  style={`--iris-minidenticon-size:${size}px;`}
  title={title || undefined}
  aria-hidden={ariaHidden ? 'true' : undefined}
>
  <img
    src={svgURI}
    alt={ariaHidden ? '' : alt}
    width={size}
    height={size}
  />
</span>

<style>
  .iris-minidenticon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: var(--iris-minidenticon-size, 40px);
    height: var(--iris-minidenticon-size, 40px);
    overflow: hidden;
    border-radius: 999px;
    background: color-mix(in srgb, currentColor 10%, transparent);
  }

  .iris-minidenticon img {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
