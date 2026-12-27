<script module lang="ts">
  const walletBalanceCache = new WeakMap<object, Map<string, number>>();

  function readCachedWalletBalance(
    wallet: { getSelectedWalletId: () => string } | null | undefined,
  ): number | null {
    if (!wallet) return null;
    try {
      const value = walletBalanceCache.get(wallet)?.get(wallet.getSelectedWalletId());
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    } catch {
      return null;
    }
  }

  function writeCachedWalletBalance(
    wallet: { getSelectedWalletId: () => string } | null | undefined,
    balance: number,
  ): void {
    if (!wallet || !Number.isFinite(balance)) return;
    try {
      let map = walletBalanceCache.get(wallet);
      if (!map) {
        map = new Map<string, number>();
        walletBalanceCache.set(wallet, map);
      }
      map.set(wallet.getSelectedWalletId(), balance);
    } catch {
      /* ignore */
    }
  }

  function isSharedWalletEnabledSafe(
    wallet: { isEnabled: () => boolean } | null | undefined,
  ): boolean {
    if (!wallet) return false;
    try {
      return Boolean(wallet.isEnabled());
    } catch {
      return false;
    }
  }
</script>

<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import Avatar from './Avatar.svelte';
  import { copyToClipboard } from './clipboard';
  import { sanitizeSafeHref } from './safeHref';
  import {
    convertFiatToSats,
    createExchangeRateClient,
    formatSatsAmount,
    isFiatCurrency,
    type ExchangeRateCurrency,
    type ExchangeRateSnapshot,
    type ExchangeRateTable,
  } from './exchangeRates';
  import type { ImgProxySettingsInput } from './imgproxy';
  import { getProfileDisplayName } from './profile';
  import { encodeQrSvgPath } from './qrSvg';
  import {
    DEFAULT_TIP_SATS,
    MAX_TIP_COMMENT_LENGTH,
    MAX_TIP_SATS,
    formatCompactSats,
    formatTipUnit,
    hasWebLnProvider,
    lightningPaymentUrl,
    payTipWithSharedWallet,
    requestTipInvoice,
    resolveLightningEndpoint,
    tipPresetsForCurrency,
    tryWebLnPayment,
    type TipInvoiceResult,
    type TipProfile,
    type TipSharedWalletLike,
    type TipSigner,
    type TipVisibility,
  } from './tips';

  export interface TipCustomPayInput {
    amountSats: number;
    comment: string;
    visibility: TipVisibility;
  }

  export type TipCustomPayOutcome =
    | { status: 'paid' | 'pending'; method?: string; amountSats?: number }
    | { status: 'invoice'; invoice: string; amountSats: number };

  export interface TipSuccessResult {
    amountSats: number;
    comment: string;
    visibility: TipVisibility;
    method: 'shared-wallet' | 'webln' | 'external' | 'custom';
    invoice?: string;
    paymentHash?: string | null;
  }

  interface Props {
    open: boolean;
    recipientPubkey: string;
    profile?: TipProfile | null;
    recipientName?: string | null;
    targetLabel?: string | null;
    eventId?: string | null;
    eventCoordinate?: string | null;
    eventKind?: number | null;
    relays?: readonly string[];
    currency?: ExchangeRateCurrency;
    rates?: ExchangeRateSnapshot | ExchangeRateTable | null;
    defaultAmountSats?: number | null;
    defaultComment?: string;
    verb?: string;
    signEvent?: TipSigner | null;
    signAnonymousEvent?: TipSigner | null;
    sharedWallet?: TipSharedWalletLike | null;
    onPay?: (input: TipCustomPayInput) => Promise<TipCustomPayOutcome>;
    onSaveDefault?: (input: { amountSats: number; comment: string }) => void;
    watchReceipt?: (invoice: TipInvoiceResult, onPaid: () => void) => (() => void) | void;
    onSuccess?: (result: TipSuccessResult) => void;
    onClose: () => void;
    initialInvoice?: { invoice: string; amountSats: number } | null;
    imgProxy?: ImgProxySettingsInput | false;
    loadOriginalIfProxyFails?: boolean;
    class?: string;
  }

  let {
    open = false,
    recipientPubkey,
    profile = null,
    recipientName = null,
    targetLabel = null,
    eventId = null,
    eventCoordinate = null,
    eventKind = null,
    relays = [],
    currency = 'USD',
    rates = null,
    defaultAmountSats = null,
    defaultComment = '',
    verb = 'Tip',
    signEvent = null,
    signAnonymousEvent = null,
    sharedWallet = null,
    onPay = undefined,
    onSaveDefault = undefined,
    watchReceipt = undefined,
    onSuccess = undefined,
    onClose,
    initialInvoice = null,
    imgProxy = undefined,
    loadOriginalIfProxyFails = undefined,
    class: className = '',
  }: Props = $props();

  const titleId = `iris-tip-title-${Math.random().toString(36).slice(2, 8)}`;
  const rateClient = createExchangeRateClient();

  function formatInitialInput(
    targetCurrency: ExchangeRateCurrency,
    defSats: number | null | undefined,
    currentRates: ExchangeRateSnapshot | ExchangeRateTable | null,
  ): string {
    if (!isFiatCurrency(targetCurrency)) {
      return String(defSats && defSats > 0 ? defSats : DEFAULT_TIP_SATS);
    }
    if (defSats && defSats > 0 && currentRates) {
      const table = 'rates' in currentRates ? currentRates.rates : currentRates;
      const rate = table[targetCurrency];
      if (rate && Number.isFinite(rate)) {
        const fiat = (defSats / 100_000_000) * rate;
        if (fiat >= 0.01) {
          return targetCurrency === 'JPY' ? String(Math.round(fiat)) : fiat.toFixed(2).replace(/\.00$/, '');
        }
      }
    }
    const list = tipPresetsForCurrency(targetCurrency);
    return String(list[2] ?? list[0] ?? 1);
  }

  function buildInitialInvoice(
    initInv: { invoice: string; amountSats: number } | null | undefined,
    endpoint: string | null,
    vis: TipVisibility,
  ): TipInvoiceResult | null {
    if (!initInv?.invoice) return null;
    return {
      invoice: initInv.invoice,
      amountSats: initInv.amountSats,
      amountMillisats: initInv.amountSats * 1000,
      endpointUrl: endpoint ?? '',
      callbackUrl: '',
      providerPubkey: null,
      paymentHash: null,
      visibility: vis,
      zapRequest: null,
    };
  }

  const initCachedRates = untrack(() => (!rates && isFiatCurrency(currency) ? rateClient.readCachedRates() : null));
  const initRates = untrack(() => rates ?? initCachedRates);
  const initPreferSats = untrack(() => Boolean(initialInvoice?.invoice) || !isFiatCurrency(currency));
  const initVisibility = untrack<TipVisibility>(() =>
    (signEvent || onPay) ? 'public' : ((signAnonymousEvent || onPay) ? 'anonymous' : 'direct'),
  );
  const initSharedEnabled = untrack(() => isSharedWalletEnabledSafe(sharedWallet));
  const initSharedBalance = untrack(() => (initSharedEnabled ? readCachedWalletBalance(sharedWallet) : null));

  let dialogEl = $state<HTMLDivElement | null>(null);
  let returnFocus: HTMLElement | null = null;
  let loadedRates = $state<ExchangeRateSnapshot | null>(initCachedRates);
  let ratesLoading = $state(
    untrack(() => Boolean(open && !rates && isFiatCurrency(currency) && (!initCachedRates || initCachedRates.stale))),
  );
  let preferSats = $state(initPreferSats);
  let inputAmount = $state<string | number | null>(
    untrack(() => (
      initialInvoice?.invoice
        ? String(initialInvoice.amountSats)
        : formatInitialInput(initPreferSats ? 'SAT' : currency, defaultAmountSats, initRates)
    )),
  );
  let comment = $state(untrack(() => defaultComment));
  let visibility = $state<TipVisibility>(initVisibility);
  let optionsOpen = $state(false);
  let saveDefault = $state(false);
  let busy = $state(false);
  let error = $state('');
  let activeInvoice = $state<TipInvoiceResult | null>(
    untrack(() => buildInitialInvoice(initialInvoice, resolveLightningEndpoint(profile), initVisibility)),
  );
  let paidResult = $state<TipSuccessResult | null>(null);
  let copied = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  let sharedWalletEnabled = $state(initSharedEnabled);
  let sharedWalletBalance = $state<number | null>(initSharedBalance);
  let sharedWalletLoading = $state(
    untrack(() => Boolean(open && initSharedEnabled && initSharedBalance === null)),
  );
  let sharedIntentId = $state('');
  let stopReceiptWatch: (() => void) | null = null;
  let wasOpen = false;

  let activeRates = $derived<ExchangeRateSnapshot | ExchangeRateTable | null>(rates ?? loadedRates);
  let activeCurrency = $derived<ExchangeRateCurrency>(
    preferSats || !isFiatCurrency(currency)
      ? 'SAT'
      : currency,
  );
  let usingFiat = $derived(isFiatCurrency(activeCurrency));
  let presets = $derived(tipPresetsForCurrency(activeCurrency));
  let recipientDisplay = $derived(
    getProfileDisplayName(profile, recipientPubkey, recipientName, null),
  );
  let endpointUrl = $derived(resolveLightningEndpoint(profile));
  let canPublicTip = $derived(Boolean(signEvent || onPay));
  let canAnonymousTip = $derived(Boolean(signAnonymousEvent || onPay));
  let canWebLn = $derived(hasWebLnProvider());

  let parsedInputNumber = $derived.by(() => {
    if (typeof inputAmount === 'number') {
      return Number.isFinite(inputAmount) && inputAmount > 0 ? inputAmount : null;
    }
    const raw = String(inputAmount ?? '').trim().replace(',', '.');
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  });

  let resolvedSats = $derived.by(() => {
    if (parsedInputNumber === null) return null;
    if (!usingFiat) {
      const s = Math.round(parsedInputNumber);
      return Number.isSafeInteger(s) && s > 0 && s <= MAX_TIP_SATS ? s : null;
    }
    if (!activeRates) return null;
    const s = convertFiatToSats(parsedInputNumber, activeCurrency, activeRates);
    return s && s <= MAX_TIP_SATS ? s : null;
  });

  let primaryAmountText = $derived.by(() => {
    if (parsedInputNumber === null) return '';
    if (usingFiat) {
      if (activeRates && resolvedSats === null) return '';
      return formatTipUnit(parsedInputNumber, activeCurrency);
    }
    if (resolvedSats === null) return '';
    return `${resolvedSats.toLocaleString()} sats`;
  });

  let secondaryHintText = $derived.by(() => {
    if (resolvedSats === null) return '';
    if (usingFiat) {
      return `≈ ${resolvedSats.toLocaleString()} sats`;
    }
    if (isFiatCurrency(currency) && activeRates) {
      const fiat = formatSatsAmount(resolvedSats, currency, activeRates);
      return fiat !== '—' ? `≈ ${fiat}` : '';
    }
    return '';
  });

  let sharedBalanceLabel = $derived.by(() => {
    if (sharedWalletBalance === null) return '';
    if (isFiatCurrency(currency) && activeRates) {
      const fiat = formatSatsAmount(sharedWalletBalance, currency, activeRates);
      if (fiat !== '—') return `${fiat} (${formatCompactSats(sharedWalletBalance)} sats)`;
    }
    return `${sharedWalletBalance.toLocaleString()} sats`;
  });

  let canPayWithSharedWallet = $derived(
    Boolean(
      sharedWallet
      && sharedWalletEnabled
      && resolvedSats !== null
      && sharedWalletBalance !== null
      && sharedWalletBalance >= resolvedSats,
    ),
  );

  let qrData = $derived.by(() => {
    if (!activeInvoice?.invoice) return null;
    return encodeQrSvgPath(`LIGHTNING:${activeInvoice.invoice.toUpperCase()}`, 3);
  });

  let visibilityLabel = $derived(
    visibility === 'public'
      ? 'Public'
      : visibility === 'anonymous'
        ? 'Anonymous'
        : 'Direct (no receipt)',
  );

  let submitLabel = $derived.by(() => {
    if (busy) {
      if (verb === 'Tip') return 'Tipping…';
      if (verb === 'Zap') return 'Zapping…';
      return 'Sending…';
    }
    if (!primaryAmountText) return 'Enter an amount';
    if (visibility === 'direct') return `Send ${primaryAmountText} directly`;
    if (visibility === 'anonymous') return `${verb} ${primaryAmountText} anonymously`;
    return `${verb} ${primaryAmountText}`;
  });

  function initialInputForCurrency(targetCurrency: ExchangeRateCurrency): string {
    return formatInitialInput(targetCurrency, defaultAmountSats, activeRates);
  }

  function clearWatch(): void {
    if (stopReceiptWatch) {
      try { stopReceiptWatch(); } catch { /* ignore */ }
      stopReceiptWatch = null;
    }
  }

  function attachReceiptWatch(invoice: TipInvoiceResult): void {
    clearWatch();
    if (!watchReceipt) return;
    const unsub = watchReceipt(invoice, () => {
      if (!open || paidResult) return;
      const result: TipSuccessResult = {
        amountSats: invoice.amountSats,
        comment: comment.trim(),
        visibility: invoice.visibility,
        method: 'external',
        invoice: invoice.invoice,
        paymentHash: invoice.paymentHash,
      };
      paidResult = result;
      onSuccess?.(result);
    });
    if (typeof unsub === 'function') {
      stopReceiptWatch = unsub;
    }
  }

  async function loadRates(): Promise<void> {
    if (rates || !isFiatCurrency(currency)) {
      ratesLoading = false;
      return;
    }
    const cached = rateClient.readCachedRates();
    if (cached) loadedRates = cached;
    if (!cached || cached.stale) {
      ratesLoading = true;
      try {
        const fresh = await rateClient.getRates();
        if (open && fresh) loadedRates = fresh;
      } finally {
        if (open) ratesLoading = false;
      }
    } else {
      ratesLoading = false;
    }
  }

  async function loadWallet(): Promise<void> {
    const enabled = isSharedWalletEnabledSafe(sharedWallet);
    sharedWalletEnabled = enabled;
    if (sharedWallet && enabled) {
      const cached = readCachedWalletBalance(sharedWallet);
      if (cached !== null) {
        sharedWalletBalance = cached;
      }
      sharedWalletLoading = cached === null;
      try {
        const snap = await sharedWallet.getClient().getSnapshot(sharedWallet.getSelectedWalletId());
        if (open) {
          sharedWalletBalance = snap.spendableBits;
          writeCachedWalletBalance(sharedWallet, snap.spendableBits);
        }
      } catch {
        if (open && cached === null) sharedWalletBalance = null;
      } finally {
        if (open) sharedWalletLoading = false;
      }
    } else {
      sharedWalletBalance = null;
      sharedWalletLoading = false;
    }
  }

  function loadRatesAndWallet(): void {
    void loadRates();
    void loadWallet();
  }

  function resetOnOpen(): void {
    clearWatch();
    error = '';
    busy = false;
    copied = false;
    paidResult = null;
    optionsOpen = false;
    saveDefault = false;
    comment = defaultComment;
    preferSats = !isFiatCurrency(currency);
    visibility = canPublicTip ? 'public' : (canAnonymousTip ? 'anonymous' : 'direct');
    sharedIntentId = '';

    const walletEnabled = isSharedWalletEnabledSafe(sharedWallet);
    sharedWalletEnabled = walletEnabled;
    const cachedBalance = walletEnabled ? readCachedWalletBalance(sharedWallet) : null;
    sharedWalletBalance = cachedBalance;
    sharedWalletLoading = Boolean(walletEnabled && cachedBalance === null);

    if (!rates && isFiatCurrency(currency)) {
      const cachedRates = rateClient.readCachedRates();
      if (cachedRates) loadedRates = cachedRates;
      ratesLoading = !cachedRates || cachedRates.stale;
    } else {
      ratesLoading = false;
    }

    if (initialInvoice?.invoice) {
      activeInvoice = buildInitialInvoice(initialInvoice, endpointUrl, visibility);
      inputAmount = String(initialInvoice.amountSats);
      preferSats = true;
      if (activeInvoice) attachReceiptWatch(activeInvoice);
    } else {
      activeInvoice = null;
      inputAmount = initialInputForCurrency(preferSats ? 'SAT' : currency);
    }

    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      returnFocus = document.activeElement;
    }
    loadRatesAndWallet();
    void tick().then(() => dialogEl?.focus({ preventScroll: true }));
  }

  function restoreFocus(): void {
    clearWatch();
    if (returnFocus?.isConnected && !returnFocus.closest('[inert]')) {
      returnFocus.focus({ preventScroll: true });
    }
    returnFocus = null;
  }

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      resetOnOpen();
    } else if (!open && wasOpen) {
      wasOpen = false;
      restoreFocus();
    }
  });

  onMount(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!open) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  onDestroy(() => {
    clearWatch();
    if (copiedTimer) clearTimeout(copiedTimer);
    if (wasOpen) restoreFocus();
  });

  function trapFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || !dialogEl) return;
    const focusable = [...dialogEl.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled])',
    )].filter((el) => el.getClientRects().length > 0);
    const first = focusable[0] ?? dialogEl;
    const last = focusable.at(-1) ?? dialogEl;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogEl)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function toggleUnit(): void {
    if (!isFiatCurrency(currency)) return;
    const currentSats = resolvedSats;
    preferSats = !preferSats;
    if (preferSats) {
      inputAmount = String(currentSats ?? DEFAULT_TIP_SATS);
    } else if (currentSats && activeRates) {
      const table = 'rates' in activeRates ? activeRates.rates : activeRates;
      const rate = table[currency];
      if (rate && Number.isFinite(rate)) {
        const fiat = (currentSats / 100_000_000) * rate;
        inputAmount = currency === 'JPY'
          ? String(Math.max(1, Math.round(fiat)))
          : Math.max(0.01, fiat).toFixed(2).replace(/\.00$/, '');
      } else {
        inputAmount = initialInputForCurrency(currency);
      }
    } else {
      inputAmount = initialInputForCurrency(currency);
    }
  }

  function selectPreset(preset: number): void {
    inputAmount = String(preset);
    error = '';
  }

  async function handleSubmit(): Promise<void> {
    if (busy || resolvedSats === null) return;
    const trimmedComment = comment.trim().slice(0, MAX_TIP_COMMENT_LENGTH);
    if (saveDefault && onSaveDefault) {
      onSaveDefault({ amountSats: resolvedSats, comment: trimmedComment });
    }
    busy = true;
    error = '';
    try {
      if (onPay) {
        const outcome = await onPay({
          amountSats: resolvedSats,
          comment: trimmedComment,
          visibility,
        });
        if (outcome.status === 'paid' || outcome.status === 'pending') {
          const result: TipSuccessResult = {
            amountSats: outcome.amountSats ?? resolvedSats,
            comment: trimmedComment,
            visibility,
            method: 'custom',
          };
          paidResult = result;
          onSuccess?.(result);
        } else {
          activeInvoice = {
            invoice: outcome.invoice,
            amountSats: outcome.amountSats,
            amountMillisats: outcome.amountSats * 1000,
            endpointUrl: endpointUrl ?? '',
            callbackUrl: '',
            providerPubkey: null,
            paymentHash: null,
            visibility,
            zapRequest: null,
          };
          sharedIntentId = `tip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
          attachReceiptWatch(activeInvoice);
        }
        return;
      }

      const inv = await requestTipInvoice({
        recipientPubkey,
        profile,
        amountSats: resolvedSats,
        relays,
        comment: trimmedComment,
        visibility,
        eventId,
        eventCoordinate,
        eventKind,
        signEvent: visibility === 'public' ? signEvent : null,
        signAnonymousEvent: visibility === 'anonymous' ? signAnonymousEvent : null,
      });
      sharedIntentId = inv.zapRequest?.id || `tip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

      // Instant one-click payment when shared Iris Wallet has enough balance.
      if (sharedWallet && sharedWalletEnabled && sharedWalletBalance !== null && sharedWalletBalance >= inv.amountSats) {
        try {
          const paid = await payTipWithSharedWallet(sharedWallet, inv.invoice, inv.amountSats, sharedIntentId);
          if (paid.status === 'paid' || paid.status === 'pending') {
            sharedWalletBalance = Math.max(0, sharedWalletBalance - paid.amountBits - paid.feeBits);
            writeCachedWalletBalance(sharedWallet, sharedWalletBalance);
            const result: TipSuccessResult = {
              amountSats: inv.amountSats,
              comment: trimmedComment,
              visibility: inv.visibility,
              method: 'shared-wallet',
              invoice: inv.invoice,
              paymentHash: inv.paymentHash,
            };
            paidResult = result;
            onSuccess?.(result);
            return;
          }
        } catch (walletErr) {
          // Fall back cleanly to showing the verified invoice QR + error hint.
          error = walletErr instanceof Error ? walletErr.message : 'Iris Wallet payment failed. You can pay the invoice below.';
        }
      }

      activeInvoice = inv;
      attachReceiptWatch(inv);
    } catch (err) {
      error = err instanceof Error ? err.message : `Could not complete ${verb.toLowerCase()}.`;
    } finally {
      busy = false;
    }
  }

  async function handlePayInvoiceWithSharedWallet(): Promise<void> {
    if (!activeInvoice || !sharedWallet || busy) return;
    busy = true;
    error = '';
    try {
      const paid = await payTipWithSharedWallet(
        sharedWallet,
        activeInvoice.invoice,
        activeInvoice.amountSats,
        sharedIntentId,
      );
      if (paid.status === 'paid' || paid.status === 'pending') {
        if (sharedWalletBalance !== null) {
          sharedWalletBalance = Math.max(0, sharedWalletBalance - paid.amountBits - paid.feeBits);
          writeCachedWalletBalance(sharedWallet, sharedWalletBalance);
        }
        const result: TipSuccessResult = {
          amountSats: activeInvoice.amountSats,
          comment: comment.trim(),
          visibility: activeInvoice.visibility,
          method: 'shared-wallet',
          invoice: activeInvoice.invoice,
          paymentHash: activeInvoice.paymentHash,
        };
        paidResult = result;
        onSuccess?.(result);
      }
    } catch (err) {
      error = err instanceof Error ? err.message : 'Iris Wallet payment failed.';
    } finally {
      busy = false;
    }
  }

  async function handlePayInvoiceWithWebLn(): Promise<void> {
    if (!activeInvoice || busy) return;
    busy = true;
    error = '';
    try {
      const ok = await tryWebLnPayment(activeInvoice.invoice);
      if (ok) {
        const result: TipSuccessResult = {
          amountSats: activeInvoice.amountSats,
          comment: comment.trim(),
          visibility: activeInvoice.visibility,
          method: 'webln',
          invoice: activeInvoice.invoice,
          paymentHash: activeInvoice.paymentHash,
        };
        paidResult = result;
        onSuccess?.(result);
      }
    } catch (err) {
      error = err instanceof Error ? err.message : 'Browser wallet payment failed.';
    } finally {
      busy = false;
    }
  }

  async function handleCopyInvoice(): Promise<void> {
    if (!activeInvoice) return;
    const res = await copyToClipboard(activeInvoice.invoice);
    if (res.copied) {
      copied = true;
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => { copied = false; }, 2000);
    } else {
      error = 'Copy failed — select the invoice below.';
    }
  }

  function handleBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  function formatSummaryAmount(sats: number): string {
    if (isFiatCurrency(currency) && activeRates) {
      const fiat = formatSatsAmount(sats, currency, activeRates);
      if (fiat !== '—') return `${fiat} (${sats.toLocaleString()} sats)`;
    }
    return `${sats.toLocaleString()} sats`;
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="iris-tip-backdrop" data-testid="tip-modal-backdrop" onclick={handleBackdropClick}>
    <div
      bind:this={dialogEl}
      class={`iris-tip-dialog ${className}`.trim()}
      data-testid="tip-modal"
      data-note-no-thread-nav
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabindex="-1"
      onkeydown={trapFocus}
    >
      <header class="iris-tip-header">
        <div class="iris-tip-avatar">
          <Avatar
            pubkey={recipientPubkey}
            profile={profile ?? undefined}
            name={recipientDisplay}
            size={40}
            {imgProxy}
            {loadOriginalIfProxyFails}
          />
        </div>
        <div class="iris-tip-heading">
          <h2 id={titleId} class="iris-tip-title">{verb} {recipientDisplay}</h2>
          {#if targetLabel}
            <p class="iris-tip-subtitle">{targetLabel}</p>
          {/if}
        </div>
        <button
          type="button"
          class="iris-tip-close"
          aria-label={`Close ${verb.toLowerCase()}`}
          data-testid="tip-modal-close"
          onclick={onClose}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </header>

      {#if paidResult}
        <div class="iris-tip-success" data-testid="tip-modal-success" role="status">
          <div class="iris-tip-success-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor">
              <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm4.7 8.2-5.2 5.3a1 1 0 0 1-1.4 0l-2.6-2.6a1 1 0 1 1 1.4-1.4l1.9 1.9 4.5-4.6a1 1 0 1 1 1.4 1.4Z" />
            </svg>
          </div>
          <h3>{verb} sent</h3>
          <p>{formatSummaryAmount(paidResult.amountSats)} to {recipientDisplay}</p>
          <button type="button" class="iris-tip-primary" data-testid="tip-modal-done" onclick={onClose}>
            Done
          </button>
        </div>
      {:else if !endpointUrl && !onPay && !activeInvoice}
        <div class="iris-tip-empty" data-testid="tip-modal-no-address">
          <p>{recipientDisplay} hasn’t added a Lightning address to their profile yet.</p>
          <button type="button" class="iris-tip-secondary" onclick={onClose}>Close</button>
        </div>
      {:else if activeInvoice}
        <div class="iris-tip-invoice" data-testid="tip-modal-invoice">
          <p class="iris-tip-invoice-amount">
            Pay <strong>{formatSummaryAmount(activeInvoice.amountSats)}</strong>
          </p>

          {#if qrData}
            <div class="iris-tip-qr-wrap" data-testid="tip-modal-qr">
              <svg
                viewBox={qrData.viewBox}
                class="iris-tip-qr-svg"
                role="img"
                aria-label="Lightning invoice QR code"
                shape-rendering="crispEdges"
              >
                <rect width="100%" height="100%" fill="#ffffff" />
                <path d={qrData.path} fill="#09090d" />
              </svg>
            </div>
          {/if}

          <div class="iris-tip-invoice-actions">
            {#if sharedWallet && sharedWalletEnabled}
              {#if sharedWalletBalance === null || sharedWalletBalance >= activeInvoice.amountSats}
                <button
                  type="button"
                  class="iris-tip-primary"
                  disabled={busy}
                  data-testid="tip-modal-pay-shared"
                  onclick={() => void handlePayInvoiceWithSharedWallet()}
                >
                  {busy ? 'Paying…' : `Pay with Iris Wallet${sharedBalanceLabel ? ` · ${sharedBalanceLabel}` : ''}`}
                </button>
              {:else}
                {@const safeManageHref = sanitizeSafeHref(sharedWallet.getManageUrl())}
                {#if safeManageHref}
                  <a
                    class="iris-tip-secondary"
                    href={safeManageHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="tip-modal-fund-wallet"
                  >
                    Fund Iris Wallet ({sharedBalanceLabel}) ↗
                  </a>
                {/if}
              {/if}
            {/if}

            {#if canWebLn}
              <button
                type="button"
                class={sharedWallet && sharedWalletEnabled ? 'iris-tip-secondary' : 'iris-tip-primary'}
                disabled={busy}
                data-testid="tip-modal-pay-webln"
                onclick={() => void handlePayInvoiceWithWebLn()}
              >
                Pay with browser wallet
              </button>
            {/if}

            <a
              class={(!sharedWallet || !sharedWalletEnabled) && !canWebLn ? 'iris-tip-primary' : 'iris-tip-secondary'}
              href={lightningPaymentUrl(activeInvoice.invoice)}
              data-testid="tip-modal-open-lightning"
            >
              Open in Lightning wallet
            </a>

            <button
              type="button"
              class="iris-tip-secondary"
              data-testid="tip-modal-copy-invoice"
              onclick={() => void handleCopyInvoice()}
            >
              {copied ? 'Copied invoice' : 'Copy invoice'}
            </button>
          </div>

          <details class="iris-tip-invoice-raw">
            <summary>Show invoice text</summary>
            <textarea readonly rows="3" value={activeInvoice.invoice} onclick={(e) => e.currentTarget.select()}></textarea>
          </details>

          {#if error}
            <p class="iris-tip-error" role="alert" data-testid="tip-modal-error">{error}</p>
          {/if}

          {#if !initialInvoice}
            <button
              type="button"
              class="iris-tip-link-btn"
              onclick={() => { clearWatch(); activeInvoice = null; error = ''; }}
            >
              ← Change amount
            </button>
          {/if}
        </div>
      {:else}
        <form class="iris-tip-form" onsubmit={(event) => { event.preventDefault(); void handleSubmit(); }}>
          <div class="iris-tip-presets" role="group" aria-label="Tip amount presets">
            {#each presets as preset (preset)}
              {@const selected = parsedInputNumber !== null && Math.abs(parsedInputNumber - preset) < 1e-9}
              <button
                type="button"
                class="iris-tip-chip"
                class:is-selected={selected}
                aria-pressed={selected}
                data-testid={`tip-preset-${preset}`}
                onclick={() => selectPreset(preset)}
              >
                {formatTipUnit(preset, activeCurrency)}
              </button>
            {/each}
          </div>

          <div class="iris-tip-amount-field">
            <label class="iris-tip-sr-only" for={`${titleId}-amount`}>
              Amount in {usingFiat ? activeCurrency : 'sats'}
            </label>
            <input
              id={`${titleId}-amount`}
              data-testid="tip-modal-amount"
              type="number"
              inputmode={usingFiat && activeCurrency !== 'JPY' ? 'decimal' : 'numeric'}
              min={usingFiat && activeCurrency !== 'JPY' ? '0.01' : '1'}
              step={usingFiat && activeCurrency !== 'JPY' ? '0.01' : '1'}
              placeholder={usingFiat ? '1.00' : '21'}
              bind:value={inputAmount}
              required
            />
            <span
              class="iris-tip-hint"
              data-testid={secondaryHintText ? 'tip-modal-conversion' : undefined}
            >
              {#if secondaryHintText}
                {secondaryHintText}
              {:else if usingFiat && !activeRates}
                {ratesLoading ? 'Loading rate…' : 'Rate unavailable'}
              {/if}
            </span>
            {#if isFiatCurrency(currency)}
              <button
                type="button"
                class="iris-tip-unit-toggle"
                data-testid="tip-modal-unit-toggle"
                onclick={toggleUnit}
                title={`Switch to ${usingFiat ? 'sats' : currency}`}
              >
                <span class="iris-tip-unit-label">{usingFiat ? activeCurrency : 'sats'} ⇄</span>
                <span class="iris-tip-unit-ghost" aria-hidden="true" data-label={`${currency} ⇄`}></span>
                <span class="iris-tip-unit-ghost" aria-hidden="true" data-label="sats ⇄"></span>
              </button>
            {:else}
              <span class="iris-tip-unit-static">sats</span>
            {/if}
          </div>

          <label class="iris-tip-note-wrap">
            <span class="iris-tip-sr-only">Note</span>
            <input
              data-testid="tip-modal-comment"
              type="text"
              maxlength={MAX_TIP_COMMENT_LENGTH}
              placeholder={visibility === 'direct' ? 'Optional note (if supported)' : 'Add a note (optional)'}
              bind:value={comment}
            />
          </label>

          <div class="iris-tip-options">
            <button
              type="button"
              class="iris-tip-options-toggle"
              aria-expanded={optionsOpen}
              data-testid="tip-modal-options-toggle"
              onclick={() => { optionsOpen = !optionsOpen; }}
            >
              <span>{visibilityLabel}</span>
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="currentColor"
                class:is-open={optionsOpen}
                aria-hidden="true"
              >
                <path d="M4.2 6.2a.75.75 0 0 1 1.06 0L8 8.94l2.74-2.74a.75.75 0 1 1 1.06 1.06l-3.27 3.27a.75.75 0 0 1-1.06 0L4.2 7.26a.75.75 0 0 1 0-1.06Z" />
              </svg>
            </button>

            {#if optionsOpen}
              <div class="iris-tip-options-body" data-testid="tip-modal-options">
                <div class="iris-tip-segments" role="radiogroup" aria-label="Tip visibility">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={visibility === 'public'}
                    class:is-active={visibility === 'public'}
                    disabled={!canPublicTip}
                    data-testid="tip-visibility-public"
                    onclick={() => { visibility = 'public'; }}
                  >
                    Public
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={visibility === 'anonymous'}
                    class:is-active={visibility === 'anonymous'}
                    disabled={!canAnonymousTip}
                    data-testid="tip-visibility-anonymous"
                    onclick={() => { visibility = 'anonymous'; }}
                  >
                    Anonymous
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={visibility === 'direct'}
                    class:is-active={visibility === 'direct'}
                    data-testid="tip-visibility-direct"
                    onclick={() => { visibility = 'direct'; }}
                  >
                    Direct
                  </button>
                </div>
                <p class="iris-tip-visibility-desc">
                  {#if visibility === 'public'}
                    Shows your profile on the public tip receipt.
                  {:else if visibility === 'anonymous'}
                    Counts toward tip totals without showing your profile.
                  {:else}
                    Sends directly to their Lightning address with no public tip receipt.
                  {/if}
                </p>
                {#if onSaveDefault}
                  <label class="iris-tip-checkbox">
                    <input type="checkbox" bind:checked={saveDefault} data-testid="tip-modal-save-default" />
                    <span>Save as default</span>
                  </label>
                {/if}
              </div>
            {/if}
          </div>

          {#if sharedWallet && sharedWalletEnabled && !onPay}
            {@const safeManageHref = sanitizeSafeHref(sharedWallet.getManageUrl())}
            <div class="iris-tip-wallet-bar" data-testid="tip-modal-wallet-bar">
              {#if sharedWalletBalance !== null}
                <span class="iris-tip-wallet-balance">Iris Wallet: {sharedBalanceLabel}</span>
                {#if !canPayWithSharedWallet && safeManageHref}
                  <a href={safeManageHref} target="_blank" rel="noopener noreferrer">
                    Fund wallet ↗
                  </a>
                {/if}
              {:else if sharedWalletLoading}
                <span class="iris-tip-wallet-balance is-muted">Checking Iris Wallet…</span>
              {:else}
                <span class="iris-tip-wallet-balance is-muted">Iris Wallet unavailable</span>
                {#if safeManageHref}
                  <a href={safeManageHref} target="_blank" rel="noopener noreferrer">
                    Open wallet ↗
                  </a>
                {/if}
              {/if}
            </div>
          {/if}

          {#if error}
            <p class="iris-tip-error" role="alert" data-testid="tip-modal-error">{error}</p>
          {/if}

          <button
            type="submit"
            class="iris-tip-primary"
            disabled={busy || resolvedSats === null}
            data-testid="tip-modal-submit"
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
              <path d="M13.5 2 4 13.5h6.5L9.5 22 20 10.5h-6.5L13.5 2Z" />
            </svg>
            <span>{submitLabel}</span>
          </button>
        </form>
      {/if}
    </div>
  </div>
{/if}

<style>
  .iris-tip-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1200;
    box-sizing: border-box;
    display: grid;
    align-items: start;
    justify-items: center;
    padding: clamp(1rem, 8dvh, 4.5rem) 1rem 1rem;
    overflow-y: auto;
    background: rgba(0, 0, 0, 0.68);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
  }

  .iris-tip-dialog {
    box-sizing: border-box;
    width: min(26rem, 100%);
    max-height: calc(100dvh - clamp(1rem, 8dvh, 4.5rem) - 1rem);
    overflow-y: auto;
    display: grid;
    gap: 1rem;
    padding: 1.25rem;
    border-radius: 1.35rem;
    background: var(--iris-tip-bg, var(--iris-surface-raised, light-dark(#ffffff, #16171f)));
    color: var(--iris-tip-fg, rgb(var(--iris-text-rgb, light-dark(17 24 39, 245 246 250))));
    border: 1px solid var(--iris-tip-border, var(--iris-divider, light-dark(rgba(15, 23, 42, 0.12), rgba(255, 255, 255, 0.12))));
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.42);
    outline: none;
    font-family: inherit;
  }

  .iris-tip-dialog *,
  .iris-tip-dialog *::before,
  .iris-tip-dialog *::after {
    box-sizing: border-box;
  }

  .iris-tip-header {
    position: static;
    inset: auto;
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 40px;
  }

  .iris-tip-avatar {
    width: 40px;
    height: 40px;
    flex: 0 0 40px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.08)));
  }

  .iris-tip-heading {
    flex: 1;
    min-width: 0;
  }

  .iris-tip-title {
    margin: 0;
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1.25;
    letter-spacing: normal;
    color: inherit;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .iris-tip-subtitle {
    margin: 0.15rem 0 0;
    font-size: 0.82rem;
    line-height: 1.3;
    color: inherit;
    opacity: 0.66;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .iris-tip-close {
    display: grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    opacity: 0.7;
    cursor: pointer;
    flex: none;
  }

  .iris-tip-close:hover {
    opacity: 1;
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.08)));
  }

  .iris-tip-form,
  .iris-tip-invoice,
  .iris-tip-success,
  .iris-tip-empty {
    display: grid;
    gap: 0.8rem;
    margin: 0;
  }

  .iris-tip-presets {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
  }

  .iris-tip-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: auto;
    min-height: 2.65rem;
    margin: 0;
    padding: 0.45rem 0.5rem;
    border: 1px solid transparent;
    border-radius: 0.85rem;
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.08)));
    color: inherit;
    font: inherit;
    font-size: 0.92rem;
    font-weight: 700;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .iris-tip-chip:hover {
    background: var(--iris-tip-soft-hover, light-dark(rgba(15, 23, 42, 0.1), rgba(255, 255, 255, 0.13)));
  }

  .iris-tip-chip.is-selected {
    background: var(--iris-tip-accent, #f59e0b);
    color: var(--iris-tip-on-accent, #1c1300);
  }

  .iris-tip-amount-field {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(5.75rem, 34%, 8.5rem) auto;
    align-items: center;
    gap: 0.45rem;
    padding-right: 0.6rem;
    border-radius: 0.9rem;
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.08)));
    border: 1px solid transparent;
  }

  .iris-tip-amount-field:focus-within {
    border-color: var(--iris-tip-accent, #f59e0b);
  }

  .iris-tip-amount-field input,
  .iris-tip-note-wrap input {
    width: 100%;
    min-width: 0;
    height: auto;
    margin: 0;
    border: 0;
    border-radius: 0.9rem;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.96rem;
    line-height: 1.3;
    padding: 0.72rem 0.9rem;
    outline: none;
  }

  .iris-tip-amount-field input {
    padding-right: 0.25rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    appearance: textfield;
    -moz-appearance: textfield;
  }

  .iris-tip-amount-field input::-webkit-outer-spin-button,
  .iris-tip-amount-field input::-webkit-inner-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  .iris-tip-note-wrap {
    display: block;
    margin: 0;
    border-radius: 0.9rem;
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.08)));
    border: 1px solid transparent;
  }

  .iris-tip-note-wrap:focus-within {
    border-color: var(--iris-tip-accent, #f59e0b);
  }

  .iris-tip-hint {
    display: block;
    min-width: 0;
    min-height: 1.25em;
    line-height: 1.25;
    text-align: right;
    font-size: 0.8rem;
    opacity: 0.6;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .iris-tip-unit-toggle {
    display: inline-grid;
    place-items: center;
    height: auto;
    margin: 0;
    padding: 0.3rem 0.55rem;
    border: 1px solid var(--iris-tip-border, light-dark(rgba(15, 23, 42, 0.14), rgba(255, 255, 255, 0.14)));
    border-radius: 999px;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.78rem;
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    white-space: nowrap;
  }

  .iris-tip-unit-toggle:hover {
    background: var(--iris-tip-soft-hover, light-dark(rgba(15, 23, 42, 0.08), rgba(255, 255, 255, 0.12)));
  }

  .iris-tip-unit-label,
  .iris-tip-unit-ghost {
    grid-area: 1 / 1;
    white-space: nowrap;
  }

  .iris-tip-unit-ghost {
    visibility: hidden;
    pointer-events: none;
  }

  .iris-tip-unit-ghost::before {
    content: attr(data-label);
  }

  .iris-tip-unit-static {
    padding-right: 0.35rem;
    font-size: 0.82rem;
    opacity: 0.62;
    white-space: nowrap;
  }

  .iris-tip-options {
    display: grid;
    gap: 0.5rem;
  }

  .iris-tip-options-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    width: fit-content;
    height: auto;
    margin: 0;
    padding: 0.25rem 0.55rem;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    opacity: 0.72;
    font: inherit;
    font-size: 0.82rem;
    font-weight: 600;
    line-height: 1.25;
    cursor: pointer;
  }

  .iris-tip-options-toggle:hover {
    opacity: 1;
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.08)));
  }

  .iris-tip-options-toggle svg {
    transition: transform 120ms ease;
  }

  .iris-tip-options-toggle svg.is-open {
    transform: rotate(180deg);
  }

  .iris-tip-options-body {
    display: grid;
    gap: 0.55rem;
    padding: 0.75rem;
    border-radius: 0.9rem;
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.05), rgba(255, 255, 255, 0.05)));
  }

  .iris-tip-segments {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.3rem;
    padding: 0.2rem;
    border-radius: 0.75rem;
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.06), rgba(0, 0, 0, 0.28)));
  }

  .iris-tip-segments button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: auto;
    margin: 0;
    padding: 0.42rem 0.35rem;
    border: 0;
    border-radius: 0.58rem;
    background: transparent;
    color: inherit;
    opacity: 0.75;
    font: inherit;
    font-size: 0.82rem;
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
  }

  .iris-tip-segments button.is-active {
    background: var(--iris-tip-bg, var(--iris-surface-raised, light-dark(#ffffff, #252736)));
    opacity: 1;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
  }

  .iris-tip-segments button:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .iris-tip-visibility-desc {
    margin: 0;
    min-height: 2.8em;
    font-size: 0.8rem;
    color: inherit;
    opacity: 0.68;
    line-height: 1.4;
  }

  .iris-tip-checkbox {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    width: fit-content;
    margin: 0;
    color: inherit;
    font-size: 0.84rem;
    cursor: pointer;
  }

  .iris-tip-checkbox input {
    width: 1rem;
    height: 1rem;
    margin: 0;
    accent-color: var(--iris-tip-accent, #f59e0b);
  }

  .iris-tip-wallet-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-height: 1.25rem;
    line-height: 1.25rem;
    font-size: 0.8rem;
    opacity: 0.78;
    padding: 0 0.2rem;
  }

  .iris-tip-wallet-balance {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }

  .iris-tip-wallet-balance.is-muted {
    opacity: 0.72;
  }

  .iris-tip-wallet-bar a {
    flex: none;
    white-space: nowrap;
    color: var(--iris-tip-accent, #f59e0b);
    font-weight: 600;
    text-decoration: none;
  }

  .iris-tip-wallet-bar a:hover {
    text-decoration: underline;
  }

  .iris-tip-primary,
  .iris-tip-secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    height: auto;
    min-height: 2.85rem;
    margin: 0;
    padding: 0.6rem 1rem;
    border-radius: 999px;
    font: inherit;
    font-size: 0.94rem;
    font-weight: 700;
    line-height: 1.2;
    text-decoration: none;
    cursor: pointer;
    transition: opacity 120ms ease, filter 120ms ease;
  }

  .iris-tip-primary {
    border: 1px solid transparent;
    background: var(--iris-tip-accent, #f59e0b);
    color: var(--iris-tip-on-accent, #1c1300);
  }

  .iris-tip-primary:hover:not(:disabled) {
    filter: brightness(1.06);
  }

  .iris-tip-primary:disabled {
    opacity: 0.48;
    cursor: not-allowed;
  }

  .iris-tip-secondary {
    border: 1px solid var(--iris-tip-border, light-dark(rgba(15, 23, 42, 0.16), rgba(255, 255, 255, 0.16)));
    background: transparent;
    color: inherit;
  }

  .iris-tip-secondary:hover:not(:disabled) {
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.08)));
  }

  .iris-tip-invoice-amount {
    margin: 0;
    text-align: center;
    font-size: 0.94rem;
    color: inherit;
  }

  .iris-tip-qr-wrap {
    display: grid;
    place-items: center;
  }

  .iris-tip-qr-svg {
    display: block;
    width: min(14.5rem, 100%);
    aspect-ratio: 1;
    height: auto;
    border-radius: 0.9rem;
    background: #ffffff;
  }

  .iris-tip-invoice-actions {
    display: grid;
    gap: 0.5rem;
  }

  .iris-tip-invoice-raw {
    font-size: 0.8rem;
    opacity: 0.8;
  }

  .iris-tip-invoice-raw summary {
    margin: 0;
    font-size: inherit;
    color: inherit;
    cursor: pointer;
    user-select: none;
  }

  .iris-tip-invoice-raw textarea {
    width: 100%;
    box-sizing: border-box;
    margin: 0.45rem 0 0;
    min-height: 0;
    padding: 0.55rem 0.65rem;
    border-radius: 0.65rem;
    border: 1px solid var(--iris-tip-border, light-dark(rgba(15, 23, 42, 0.14), rgba(255, 255, 255, 0.14)));
    background: var(--iris-tip-soft, light-dark(rgba(15, 23, 42, 0.05), rgba(0, 0, 0, 0.24)));
    color: inherit;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.72rem;
    line-height: 1.4;
    resize: none;
  }

  .iris-tip-link-btn {
    justify-self: center;
    height: auto;
    margin: 0;
    border: 0;
    background: transparent;
    color: inherit;
    opacity: 0.72;
    font: inherit;
    font-size: 0.84rem;
    font-weight: 600;
    line-height: 1.25;
    cursor: pointer;
    padding: 0.25rem 0.5rem;
  }

  .iris-tip-link-btn:hover {
    opacity: 1;
  }

  .iris-tip-success {
    text-align: center;
    justify-items: center;
    padding: 0.5rem 0;
  }

  .iris-tip-success-icon {
    display: grid;
    place-items: center;
    width: 3.2rem;
    height: 3.2rem;
    border-radius: 999px;
    background: rgba(34, 197, 94, 0.16);
    color: #22c55e;
  }

  .iris-tip-success h3 {
    margin: 0;
    font-size: 1.15rem;
    color: inherit;
  }

  .iris-tip-success p,
  .iris-tip-empty p {
    margin: 0;
    font-size: 0.9rem;
    color: inherit;
    opacity: 0.76;
    line-height: 1.45;
  }

  .iris-tip-success .iris-tip-primary {
    width: 100%;
    margin-top: 0.4rem;
  }

  .iris-tip-error {
    margin: 0;
    font-size: 0.84rem;
    color: #f87171;
    line-height: 1.4;
  }

  .iris-tip-sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
</style>
