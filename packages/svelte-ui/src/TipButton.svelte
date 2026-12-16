<script lang="ts">
  import type { ExchangeRateCurrency, ExchangeRateSnapshot, ExchangeRateTable } from './exchangeRates';
  import { formatTipBadge } from './tips';

  interface Props {
    totalSats?: number;
    tipCount?: number;
    currency?: ExchangeRateCurrency;
    rates?: ExchangeRateSnapshot | ExchangeRateTable | null;
    label?: string;
    tipped?: boolean;
    disabled?: boolean;
    variant?: 'subtle' | 'pill' | 'inline';
    size?: 'sm' | 'md';
    onclick?: (event: MouseEvent) => void;
    class?: string;
    testId?: string;
  }

  let {
    totalSats = 0,
    tipCount = 0,
    currency = 'USD',
    rates = null,
    label = 'Tip',
    tipped = false,
    disabled = false,
    variant = 'subtle',
    size = 'md',
    onclick = undefined,
    class: className = '',
    testId = 'tip-button',
  }: Props = $props();

  let badgeText = $derived(
    totalSats > 0
      ? formatTipBadge(totalSats, currency, rates, { includeSatUnit: variant !== 'inline' })
      : '',
  );

  let tooltip = $derived.by(() => {
    if (totalSats <= 0) return label;
    const countPart = tipCount > 0 ? ` · ${tipCount} ${tipCount === 1 ? 'tip' : 'tips'}` : '';
    return `${label} (${totalSats.toLocaleString()} sats${countPart})`;
  });
</script>

<button
  type="button"
  class={`iris-tip-btn is-${variant} is-${size} ${tipped ? 'is-tipped' : ''} ${className}`.trim()}
  data-testid={testId}
  aria-label={tooltip}
  title={tooltip}
  {disabled}
  {onclick}
>
  <svg viewBox="0 0 24 24" width={size === 'sm' ? 14 : 16} height={size === 'sm' ? 14 : 16} fill="currentColor" aria-hidden="true">
    <path d="M13.5 2 4 13.5h6.5L9.5 22 20 10.5h-6.5L13.5 2Z" />
  </svg>
  {#if badgeText}
    <span class="iris-tip-btn-count">{badgeText}</span>
  {:else if label}
    <span class="iris-tip-btn-label">{label}</span>
  {/if}
</button>

<style>
  .iris-tip-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    border-radius: 999px;
    font: inherit;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    transition: background 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
  }

  .iris-tip-btn.is-sm {
    min-height: 1.85rem;
    padding: 0.25rem 0.6rem;
    font-size: 0.78rem;
  }

  .iris-tip-btn.is-md {
    min-height: 2.25rem;
    padding: 0.4rem 0.8rem;
    font-size: 0.86rem;
  }

  .iris-tip-btn.is-subtle {
    border: 1px solid var(--iris-tip-border, var(--iris-divider, light-dark(rgba(15, 23, 42, 0.14), rgba(255, 255, 255, 0.14))));
    background: transparent;
    color: inherit;
  }

  .iris-tip-btn.is-subtle:hover:not(:disabled) {
    border-color: rgba(245, 158, 11, 0.55);
    color: var(--iris-tip-accent, #f59e0b);
    background: rgba(245, 158, 11, 0.08);
  }

  .iris-tip-btn.is-pill {
    border: 1px solid rgba(245, 158, 11, 0.28);
    background: rgba(245, 158, 11, 0.1);
    color: var(--iris-tip-accent, #f59e0b);
  }

  .iris-tip-btn.is-pill:hover:not(:disabled) {
    background: rgba(245, 158, 11, 0.18);
  }

  .iris-tip-btn.is-inline {
    min-height: 1.75rem;
    padding: 0.2rem 0.45rem;
    border: 0;
    background: transparent;
    color: inherit;
    opacity: 0.72;
  }

  .iris-tip-btn.is-inline:hover:not(:disabled) {
    opacity: 1;
    color: var(--iris-tip-accent, #f59e0b);
  }

  .iris-tip-btn.is-tipped {
    color: var(--iris-tip-accent, #f59e0b);
  }

  .iris-tip-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
