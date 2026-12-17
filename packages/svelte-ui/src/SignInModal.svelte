<script module lang="ts">
  export type { SignInModalMode, SignInModalQuickAccount } from './authInput';
</script>

<script lang="ts">
  import { onDestroy, onMount, tick, type Snippet } from 'svelte';
  import Avatar from './Avatar.svelte';
  import {
    SECRET_KEY_NAME_ERROR,
    classifyImmediateKeyInput,
    containsSecretKey,
    sanitizeAuthErrorMessage,
    type ImmediateKeyKind,
  } from './authInput';
  import { coolName } from './profile';
  import { sanitizeSafeHref } from './safeHref';

  type AuthCallbackResult = void | boolean | Promise<void | boolean>;

  interface Props {
    open?: boolean;
    modal?: boolean;
    mode?: SignInModalMode;
    initialMode?: SignInModalMode;
    onModeChange?: (mode: SignInModalMode) => void;
    onClose?: () => void;
    showCloseButton?: boolean;
    closeOnHashChange?: boolean;
    autoFocus?: boolean;
    iconSrc?: string;
    iconAlt?: string;
    createTitle?: string;
    signInTitle?: string;
    nameLabel?: string;
    nameOptionalLabel?: string;
    showNameLabel?: boolean;
    namePlaceholder?: string;
    nameMaxLength?: number;
    nameRequired?: boolean;
    nameDisabled?: boolean;
    nameValue?: string;
    createSubmitLabel?: string;
    createBusyLabel?: string;
    createSubmitDisabled?: boolean;
    alreadyHaveAccountLabel?: string;
    signInSwitchLabel?: string;
    dontHaveAccountLabel?: string;
    createSwitchLabel?: string;
    signInHref?: string;
    createProfileHref?: string;
    showCreateProfile?: boolean;
    showSignIn?: boolean;
    busy?: boolean;
    disabled?: boolean;
    error?: string;
    quickAccounts?: readonly SignInModalQuickAccount[];
    showQuickAccountsInCreate?: boolean;
    onSelectQuickAccount?: (account: SignInModalQuickAccount, signal: AbortSignal) => AuthCallbackResult;
    onRemoveQuickAccount?: (account: SignInModalQuickAccount) => void | Promise<void>;
    extensionAvailable?: boolean;
    extensionLabel?: string;
    extensionBusyLabel?: string;
    onExtensionLogin?: (signal: AbortSignal) => AuthCallbackResult;
    sharedLoginLabel?: string;
    sharedLoginBusyLabel?: string;
    onSharedLogin?: (signal: AbortSignal) => AuthCallbackResult;
    remoteSignerLabel?: string;
    remoteSignerBusyLabel?: string;
    onRemoteSignerLogin?: (signal: AbortSignal) => AuthCallbackResult;
    onKeyLogin?: (key: string, kind: ImmediateKeyKind | null, signal: AbortSignal) => AuthCallbackResult;
    allowPublicKey?: boolean;
    allowHexKey?: boolean;
    hexMode?: 'secret' | 'public';
    keyLabel?: string;
    keyPlaceholder?: string;
    keyHelp?: string;
    keyInputTestId?: string;
    keyDividerLabel?: string;
    showKeySubmitButton?: boolean;
    keySubmitLabel?: string;
    keyBusyLabel?: string;
    onCreateProfile?: (name: string, signal: AbortSignal) => AuthCallbackResult;
    quickAccountAvatar?: Snippet<[SignInModalQuickAccount]>;
    quickAccountName?: Snippet<[SignInModalQuickAccount]>;
    createBeforeSubmit?: Snippet;
    createAfterForm?: Snippet;
    signInMethods?: Snippet;
    signInAfterForm?: Snippet;
    footerExtra?: Snippet;
    errorExtra?: Snippet;
    class?: string;
  }

  let {
    open = true,
    modal = true,
    mode = $bindable<SignInModalMode>('create-profile'),
    initialMode = undefined,
    onModeChange = undefined,
    onClose = undefined,
    showCloseButton = true,
    closeOnHashChange = false,
    autoFocus = true,
    iconSrc = undefined,
    iconAlt = '',
    createTitle = 'Create profile',
    signInTitle = 'Sign in',
    nameLabel = 'Public name',
    nameOptionalLabel = '(optional)',
    showNameLabel = false,
    namePlaceholder = 'What’s your name?',
    nameMaxLength = 80,
    nameRequired = false,
    nameDisabled = false,
    nameValue = $bindable(''),
    createSubmitLabel = 'Go',
    createBusyLabel = 'Starting…',
    createSubmitDisabled = false,
    alreadyHaveAccountLabel = 'Already have a profile?',
    signInSwitchLabel = 'Sign in',
    dontHaveAccountLabel = 'Don’t have a profile?',
    createSwitchLabel = 'Create a profile',
    signInHref = undefined,
    createProfileHref = undefined,
    showCreateProfile = true,
    showSignIn = true,
    busy = false,
    disabled = false,
    error = '',
    quickAccounts = [],
    showQuickAccountsInCreate = false,
    onSelectQuickAccount = undefined,
    onRemoveQuickAccount = undefined,
    extensionAvailable = false,
    extensionLabel = 'Sign in with Nostr extension',
    extensionBusyLabel = 'Connecting…',
    onExtensionLogin = undefined,
    sharedLoginLabel = 'Sign in with Iris Login',
    sharedLoginBusyLabel = 'Connecting…',
    onSharedLogin = undefined,
    remoteSignerLabel = 'Sign in with remote signer',
    remoteSignerBusyLabel = 'Connecting…',
    onRemoteSignerLogin = undefined,
    onKeyLogin = undefined,
    allowPublicKey = false,
    allowHexKey = true,
    hexMode = undefined,
    keyLabel = undefined,
    keyPlaceholder = undefined,
    keyHelp = '',
    keyInputTestId = 'account-key-input',
    keyDividerLabel = 'or use a key',
    showKeySubmitButton = false,
    keySubmitLabel = 'Sign in',
    keyBusyLabel = 'Signing in…',
    onCreateProfile = undefined,
    quickAccountAvatar = undefined,
    quickAccountName = undefined,
    createBeforeSubmit = undefined,
    createAfterForm = undefined,
    signInMethods = undefined,
    signInAfterForm = undefined,
    footerExtra = undefined,
    errorExtra = undefined,
    class: className = '',
  }: Props = $props();

  const uid = `iris-sign-in-${Math.random().toString(36).slice(2)}`;
  const titleId = `${uid}-title`;
  const nameInputId = `${uid}-name`;
  const keyInputId = `${uid}-key`;
  const keyHelpId = `${uid}-key-help`;
  const errorId = `${uid}-error`;

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let headingEl = $state<HTMLHeadingElement | null>(null);
  let nameInputEl = $state<HTMLInputElement | null>(null);
  let keyInputEl = $state<HTMLInputElement | null>(null);

  let keyInput = $state('');
  let attemptedAutoKey = '';
  let localError = $state('');
  let pendingAction = $state<null | 'create' | 'extension' | 'shared' | 'remote' | 'key' | 'quick'>(null);
  let activeController: AbortController | null = null;
  let wasOpen = false;
  let lastMode: SignInModalMode | null = null;

  const safeSignInHref = $derived(sanitizeSafeHref(signInHref));
  const safeCreateProfileHref = $derived(sanitizeSafeHref(createProfileHref));
  const resolvedKeyLabel = $derived(keyLabel ?? (allowPublicKey ? 'Secret or public key' : 'Secret key'));
  const resolvedKeyPlaceholder = $derived(
    keyPlaceholder ?? (allowPublicKey ? 'Paste secret or public key' : 'Paste secret key'),
  );
  const effectiveBusy = $derived(busy || pendingAction !== null);
  const effectiveDisabled = $derived(disabled || effectiveBusy);
  const displayedError = $derived(localError || error);

  const hasSignInMethods = $derived(Boolean(
    quickAccounts.length > 0
      || (extensionAvailable && onExtensionLogin)
      || onSharedLogin
      || onRemoteSignerLogin
      || onKeyLogin
      || signInMethods,
  ));
  const hasPrimarySignInAction = $derived(Boolean(
    quickAccounts.length > 0
      || (extensionAvailable && onExtensionLogin)
      || onSharedLogin
      || onRemoteSignerLogin
      || signInMethods,
  ));
  const showSignInFooter = $derived(showSignIn && Boolean(safeSignInHref || hasSignInMethods));
  const showCreateFooter = $derived(showCreateProfile && Boolean(safeCreateProfileHref || onCreateProfile));

  function isTouchDevice(): boolean {
    if (typeof window === 'undefined') return false;
    return 'ontouchstart' in window || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);
  }

  function abortPending(): void {
    activeController?.abort();
    activeController = null;
    pendingAction = null;
  }

  function clearSecrets(): void {
    keyInput = '';
    attemptedAutoKey = '';
    if (keyInputEl) keyInputEl.value = '';
  }

  function rejectSecretKeyInName(): void {
    nameValue = '';
    if (nameInputEl) nameInputEl.value = '';
    localError = SECRET_KEY_NAME_ERROR;
  }

  async function focusCurrentMode(): Promise<void> {
    if (!autoFocus || !open) return;
    await tick();
    if (isTouchDevice()) {
      if (modal) headingEl?.focus();
      return;
    }
    if (mode === 'create-profile' && !nameDisabled && nameInputEl) {
      nameInputEl.focus();
      return;
    }
    if (mode === 'sign-in' && keyInputEl && !hasPrimarySignInAction) {
      keyInputEl.focus();
      return;
    }
    if (modal) headingEl?.focus();
  }

  async function switchMode(next: SignInModalMode): Promise<void> {
    abortPending();
    clearSecrets();
    localError = '';
    mode = next;
    onModeChange?.(next);
    await tick();
    if (!autoFocus) return;
    if (next === 'create-profile' && !isTouchDevice() && !nameDisabled && nameInputEl) {
      nameInputEl.focus();
    } else if (next === 'sign-in' && !isTouchDevice() && keyInputEl && !hasPrimarySignInAction) {
      keyInputEl.focus();
    } else {
      headingEl?.focus();
    }
  }

  function closeModal(): void {
    abortPending();
    clearSecrets();
    localError = '';
    if (modal && dialogEl?.open) {
      dialogEl.close();
      return;
    }
    onClose?.();
  }

  function handleDialogClose(): void {
    abortPending();
    clearSecrets();
    localError = '';
    onClose?.();
  }

  function handleBackdropClick(event: MouseEvent): void {
    if (modal && dialogEl && event.target === dialogEl) {
      closeModal();
    }
  }

  function handleHashChange(): void {
    if (closeOnHashChange && open) {
      closeModal();
    }
  }

  async function runAction(
    kind: NonNullable<typeof pendingAction>,
    fallbackError: string,
    action: (signal: AbortSignal) => AuthCallbackResult,
  ): Promise<boolean> {
    if (effectiveDisabled) return false;
    const controller = new AbortController();
    activeController = controller;
    pendingAction = kind;
    localError = '';
    try {
      const result = await action(controller.signal);
      if (controller.signal.aborted) return false;
      return result !== false;
    } catch (err) {
      if (!controller.signal.aborted) {
        localError = sanitizeAuthErrorMessage(err, fallbackError);
      }
      return false;
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
      if (pendingAction === kind) {
        pendingAction = null;
      }
    }
  }

  function handleNamePaste(event: ClipboardEvent): void {
    const pasted = event.clipboardData?.getData('text') ?? '';
    if (containsSecretKey(pasted)) {
      event.preventDefault();
      rejectSecretKeyInName();
    }
  }

  function handleNameInput(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    if (containsSecretKey(input.value)) {
      rejectSecretKeyInName();
      return;
    }
    nameValue = input.value;
    if (localError) localError = '';
  }

  async function handleCreateSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (effectiveDisabled || createSubmitDisabled || !onCreateProfile) return;
    if (containsSecretKey(nameValue)) {
      rejectSecretKeyInName();
      return;
    }
    const trimmed = nameValue.trim();
    if (nameRequired && !trimmed) {
      localError = 'Enter a display name.';
      return;
    }
    const ok = await runAction('create', 'Could not create your profile. Please try again.', (signal) =>
      onCreateProfile(trimmed, signal),
    );
    if (ok) {
      nameValue = '';
    }
  }

  async function submitKey(raw: string, kind: ImmediateKeyKind | null): Promise<void> {
    if (!onKeyLogin || effectiveDisabled) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const ok = await runAction(
      'key',
      allowPublicKey ? 'Enter a valid secret or public key.' : 'Enter a valid secret key.',
      (signal) => onKeyLogin(trimmed, kind, signal),
    );
    if (ok) {
      clearSecrets();
    }
  }

  function maybeAutoSubmitKey(raw: string): void {
    if (!open || mode !== 'sign-in' || !onKeyLogin || effectiveDisabled) return;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === attemptedAutoKey) return;
    const kind = classifyImmediateKeyInput(trimmed, {
      allowPublicKey,
      allowHexKey,
      hexMode,
    });
    if (!kind) return;
    attemptedAutoKey = trimmed;
    void submitKey(trimmed, kind);
  }

  function handleKeyInput(event: Event): void {
    const val = (event.currentTarget as HTMLInputElement).value;
    keyInput = val;
    localError = '';
    if (val.trim() !== attemptedAutoKey) {
      attemptedAutoKey = '';
    }
    maybeAutoSubmitKey(val);
  }

  function handleKeyFormSubmit(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    const kind = classifyImmediateKeyInput(trimmed, {
      allowPublicKey,
      allowHexKey,
      hexMode,
    });
    attemptedAutoKey = trimmed;
    void submitKey(trimmed, kind);
  }

  function resolveQuickName(account: SignInModalQuickAccount): string {
    const explicit = account.name?.trim() ?? '';
    if (explicit && explicit.toLowerCase() !== 'account' && !containsSecretKey(explicit)) {
      return explicit;
    }
    return coolName(account.avatarKey ?? account.id);
  }

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      localError = '';
      clearSecrets();
      if (initialMode) {
        mode = initialMode;
      }
      if (modal && dialogEl && !dialogEl.open) {
        dialogEl.showModal();
      }
      void focusCurrentMode();
    } else if (!open && wasOpen) {
      wasOpen = false;
      abortPending();
      clearSecrets();
      localError = '';
      if (modal && dialogEl?.open) {
        dialogEl.close();
      }
    }
  });

  $effect(() => {
    if (lastMode !== null && mode !== lastMode) {
      abortPending();
      clearSecrets();
      localError = '';
    }
    lastMode = mode;
  });

  $effect(() => {
    if (open && mode === 'sign-in' && keyInput) {
      maybeAutoSubmitKey(keyInput);
    }
  });

  onMount(() => {
    if (open) {
      wasOpen = true;
      if (initialMode) mode = initialMode;
      if (modal && dialogEl && !dialogEl.open) {
        dialogEl.showModal();
      }
      void focusCurrentMode();
    }
  });

  onDestroy(() => {
    abortPending();
    clearSecrets();
  });
</script>

<svelte:window onhashchange={handleHashChange} />

{#snippet content()}
  <div class={`iris-sign-in-panel ${modal ? '' : className}`.trim()} data-testid="sign-in-modal-panel">
    {#if modal && showCloseButton}
      <button
        type="button"
        class="iris-auth-close"
        aria-label="Close dialog"
        onclick={closeModal}
      >
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
        </svg>
      </button>
    {/if}

    {#if iconSrc}
      <img src={iconSrc} alt={iconAlt} width="48" height="48" class="iris-auth-icon" />
    {/if}

    <h2 id={titleId} bind:this={headingEl} tabindex="-1" class="iris-auth-title">
      {mode === 'create-profile' ? createTitle : signInTitle}
    </h2>

    {#if mode === 'create-profile'}
      <form class="iris-auth-form" onsubmit={handleCreateSubmit}>
        <label class="iris-auth-field" for={nameInputId}>
          <span class={showNameLabel ? 'iris-auth-label' : 'iris-sr-only'}>
            {nameLabel}{#if !nameRequired && nameOptionalLabel} <span class="iris-auth-muted">{nameOptionalLabel}</span>{/if}
          </span>
          <input
            id={nameInputId}
            bind:this={nameInputEl}
            data-testid="create-profile-name"
            type="text"
            value={nameValue}
            placeholder={namePlaceholder}
            autocomplete="nickname"
            maxlength={nameMaxLength}
            required={nameRequired}
            disabled={effectiveDisabled || nameDisabled}
            aria-invalid={displayedError ? 'true' : undefined}
            aria-describedby={displayedError ? errorId : undefined}
            class="iris-auth-input"
            onpaste={handleNamePaste}
            oninput={handleNameInput}
          />
        </label>

        {@render createBeforeSubmit?.()}

        {#if displayedError}
          <div id={errorId} role="alert" class="iris-auth-error">
            <span>{displayedError}</span>
            {@render errorExtra?.()}
          </div>
        {/if}

        <button
          type="submit"
          data-testid="create-profile-submit"
          disabled={effectiveDisabled || createSubmitDisabled || (nameRequired && !nameValue.trim())}
          class="iris-auth-primary-btn"
        >
          {pendingAction === 'create' || busy ? createBusyLabel : createSubmitLabel}
        </button>
      </form>

      {#if showQuickAccountsInCreate && quickAccounts.length > 0 && onSelectQuickAccount}
        <div class="iris-auth-quick-list">
          {#each quickAccounts as account (account.id)}
            {@const resolvedName = resolveQuickName(account)}
            <div class="iris-auth-quick-row">
              <button
                type="button"
                data-testid="shared-login-account"
                disabled={effectiveDisabled}
                class="iris-auth-quick-btn"
                onclick={() => void runAction('quick', 'Could not sign in with that profile.', (signal) =>
                  onSelectQuickAccount(account, signal),
                )}
              >
                <span class="iris-auth-quick-main">
                  {#if quickAccountAvatar}
                    <span class="iris-auth-quick-avatar">{@render quickAccountAvatar(account)}</span>
                  {:else}
                    <Avatar
                      pubkey={account.avatarKey ?? account.id}
                      name={resolvedName}
                      picture={account.picture}
                      fallbackName={resolvedName}
                      size={28}
                      imgProxy={false}
                      loadOriginalIfProxyFails={true}
                      class="iris-auth-quick-avatar"
                    />
                  {/if}
                  <span class="iris-auth-quick-text">
                    <strong>
                      {#if quickAccountName}
                        {@render quickAccountName(account)}
                      {:else}
                        {resolvedName}
                      {/if}
                    </strong>
                    {#if account.subtitle}
                      <small>{account.subtitle}</small>
                    {/if}
                  </span>
                </span>
                {#if account.actionLabel}
                  <span class="iris-auth-quick-cta">{account.actionLabel}</span>
                {/if}
              </button>
              {#if account.removable && onRemoveQuickAccount}
                <button
                  type="button"
                  class="iris-auth-quick-remove"
                  disabled={effectiveDisabled}
                  aria-label={account.removeLabel ?? `Remove ${resolvedName}`}
                  onclick={() => void onRemoveQuickAccount(account)}
                >
                  ×
                </button>
              {/if}
            </div>
          {/each}
        </div>
      {/if}

      {@render createAfterForm?.()}

      {#if showSignInFooter || footerExtra}
        <div class="iris-auth-footer">
          {#if showSignInFooter}
            {#if safeSignInHref}
              <a class="iris-auth-footer-link" href={safeSignInHref}>{alreadyHaveAccountLabel}</a>
              <a class="iris-auth-secondary-btn" data-testid="open-sign-in" href={safeSignInHref}>{signInSwitchLabel}</a>
            {:else}
              <button
                type="button"
                class="iris-auth-footer-link"
                disabled={effectiveDisabled}
                onclick={() => void switchMode('sign-in')}
              >{alreadyHaveAccountLabel}</button>
              <button
                type="button"
                class="iris-auth-secondary-btn"
                data-testid="open-sign-in"
                disabled={effectiveDisabled}
                onclick={() => void switchMode('sign-in')}
              >{signInSwitchLabel}</button>
            {/if}
          {/if}
          {@render footerExtra?.()}
        </div>
      {/if}
    {:else}
      <div class="iris-auth-methods">
        {#if quickAccounts.length > 0 && onSelectQuickAccount}
          <div class="iris-auth-quick-list">
            {#each quickAccounts as account (account.id)}
              {@const resolvedName = resolveQuickName(account)}
              <div class="iris-auth-quick-row">
                <button
                  type="button"
                  data-testid="shared-login-account"
                  disabled={effectiveDisabled}
                  class="iris-auth-quick-btn primary"
                  onclick={() => void runAction('quick', 'Could not sign in with that profile.', (signal) =>
                    onSelectQuickAccount(account, signal),
                  )}
                >
                  <span class="iris-auth-quick-main">
                    {#if quickAccountAvatar}
                      <span class="iris-auth-quick-avatar">{@render quickAccountAvatar(account)}</span>
                    {:else}
                      <Avatar
                        pubkey={account.avatarKey ?? account.id}
                        name={resolvedName}
                        picture={account.picture}
                        fallbackName={resolvedName}
                        size={28}
                        imgProxy={false}
                        loadOriginalIfProxyFails={true}
                        class="iris-auth-quick-avatar"
                      />
                    {/if}
                    <span class="iris-auth-quick-text">
                      <strong>
                        {#if quickAccountName}
                          {@render quickAccountName(account)}
                        {:else}
                          {resolvedName}
                        {/if}
                      </strong>
                      {#if account.subtitle}
                        <small>{account.subtitle}</small>
                      {/if}
                    </span>
                  </span>
                  <span class="iris-auth-quick-cta">{account.actionLabel ?? 'Continue'}</span>
                </button>
                {#if account.removable && onRemoveQuickAccount}
                  <button
                    type="button"
                    class="iris-auth-quick-remove"
                    disabled={effectiveDisabled}
                    aria-label={account.removeLabel ?? `Remove ${resolvedName}`}
                    onclick={() => void onRemoveQuickAccount(account)}
                  >
                    ×
                  </button>
                {/if}
              </div>
            {/each}
          </div>
        {/if}

        {#if extensionAvailable && onExtensionLogin}
          <button
            type="button"
            data-testid="extension-login"
            disabled={effectiveDisabled}
            class={quickAccounts.length > 0 ? 'iris-auth-neutral-btn' : 'iris-auth-primary-btn'}
            onclick={() => void runAction('extension', 'Could not sign in with your Nostr extension.', onExtensionLogin)}
          >
            {pendingAction === 'extension' ? extensionBusyLabel : extensionLabel}
          </button>
        {/if}

        {#if onSharedLogin && quickAccounts.length === 0}
          <button
            type="button"
            data-testid="shared-login-btn"
            disabled={effectiveDisabled}
            class={extensionAvailable && onExtensionLogin ? 'iris-auth-neutral-btn' : 'iris-auth-primary-btn'}
            onclick={() => void runAction('shared', 'Could not sign in with Iris Login.', onSharedLogin)}
          >
            {pendingAction === 'shared' ? sharedLoginBusyLabel : sharedLoginLabel}
          </button>
        {/if}

        {#if onRemoteSignerLogin}
          <button
            type="button"
            data-testid="remote-signer-login"
            disabled={effectiveDisabled}
            class={
              quickAccounts.length > 0 || (extensionAvailable && onExtensionLogin) || onSharedLogin
                ? 'iris-auth-neutral-btn'
                : 'iris-auth-primary-btn'
            }
            onclick={() => void runAction('remote', 'Could not connect to remote signer.', onRemoteSignerLogin)}
          >
            {pendingAction === 'remote' ? remoteSignerBusyLabel : remoteSignerLabel}
          </button>
        {/if}

        {@render signInMethods?.()}
      </div>

      {#if onKeyLogin}
        {#if hasPrimarySignInAction}
          <div class="iris-auth-divider">
            <span></span>
            <span>{keyDividerLabel}</span>
            <span></span>
          </div>
        {/if}

        <form class="iris-auth-form" onsubmit={handleKeyFormSubmit}>
          <label class="iris-auth-field" for={keyInputId}>
            <span class="iris-sr-only">{resolvedKeyLabel}</span>
            <input
              id={keyInputId}
              bind:this={keyInputEl}
              data-testid={keyInputTestId}
              type="password"
              value={keyInput}
              placeholder={resolvedKeyPlaceholder}
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              disabled={effectiveDisabled}
              aria-invalid={displayedError ? 'true' : undefined}
              aria-describedby={[keyHelp ? keyHelpId : '', displayedError ? errorId : ''].filter(Boolean).join(' ') || undefined}
              class="iris-auth-input"
              oninput={handleKeyInput}
            />
          </label>
          {#if keyHelp}
            <p id={keyHelpId} class="iris-auth-help">{keyHelp}</p>
          {/if}
          {#if showKeySubmitButton && keyInput.trim().length > 0}
            <button
              type="submit"
              data-testid="account-key-submit"
              disabled={effectiveDisabled}
              class="iris-auth-primary-btn"
            >
              {pendingAction === 'key' ? keyBusyLabel : keySubmitLabel}
            </button>
          {/if}
        </form>
      {/if}

      {#if displayedError}
        <div id={errorId} role="alert" class="iris-auth-error">
          <span>{displayedError}</span>
          {@render errorExtra?.()}
        </div>
      {/if}

      {@render signInAfterForm?.()}

      {#if showCreateFooter || footerExtra}
        <div class="iris-auth-footer">
          {#if showCreateFooter}
            {#if safeCreateProfileHref}
              <a class="iris-auth-footer-link" href={safeCreateProfileHref}>{dontHaveAccountLabel}</a>
              <a class="iris-auth-secondary-btn" data-testid="open-create-profile" href={safeCreateProfileHref}>{createSwitchLabel}</a>
            {:else}
              <button
                type="button"
                class="iris-auth-footer-link"
                disabled={effectiveDisabled}
                onclick={() => void switchMode('create-profile')}
              >{dontHaveAccountLabel}</button>
              <button
                type="button"
                class="iris-auth-secondary-btn"
                data-testid="open-create-profile"
                disabled={effectiveDisabled}
                onclick={() => void switchMode('create-profile')}
              >{createSwitchLabel}</button>
            {/if}
          {/if}
          {@render footerExtra?.()}
        </div>
      {/if}
    {/if}
  </div>
{/snippet}

{#if modal}
  <dialog
    bind:this={dialogEl}
    class={`iris-sign-in-dialog ${className}`.trim()}
    aria-labelledby={titleId}
    data-testid="sign-in-dialog"
    onclick={handleBackdropClick}
    onclose={handleDialogClose}
  >
    {@render content()}
  </dialog>
{:else if open}
  {@render content()}
{/if}

<style>
  .iris-sign-in-dialog {
    width: min(25rem, calc(100% - 2rem));
    max-height: calc(100dvh - 2rem);
    margin: auto;
    padding: 0;
    overflow: auto;
    overscroll-behavior: contain;
    border: 1px solid var(--control-border, var(--line, #d2d2d7));
    border-radius: 1.25rem;
    background: var(--surface, #fff);
    color: var(--text, #1d1d1f);
    box-shadow: 0 1.25rem 5rem rgb(0 0 0 / 0.34);
  }

  .iris-sign-in-dialog::backdrop {
    background: rgb(0 0 0 / 0.58);
    backdrop-filter: blur(4px);
  }

  :global(html:has(.iris-sign-in-dialog[open])) {
    overflow: hidden;
  }

  .iris-sign-in-panel {
    position: relative;
    display: grid;
    justify-items: center;
    gap: 1rem;
    width: 100%;
    max-width: 24rem;
    margin-inline: auto;
    box-sizing: border-box;
  }

  .iris-sign-in-dialog .iris-sign-in-panel {
    max-width: none;
    padding: 2rem clamp(1.25rem, 5vw, 2rem) 1.5rem;
  }

  .iris-auth-close {
    position: absolute;
    top: 0.75rem;
    right: 0.75rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.25rem;
    height: 2.25rem;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--text-muted, #6e6e73);
    cursor: pointer;
    transition: background-color 140ms ease, color 140ms ease;
  }

  .iris-auth-close:hover {
    background: var(--control-hover, #e8e8ed);
    color: var(--text, #1d1d1f);
  }

  .iris-auth-close svg {
    width: 1.125rem;
    height: 1.125rem;
  }

  .iris-auth-icon {
    width: 3rem;
    height: 3rem;
    object-fit: contain;
    border-radius: 0.75rem;
  }

  .iris-auth-title {
    margin: 0;
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.2;
    text-align: center;
    outline: none;
  }

  .iris-auth-form,
  .iris-auth-methods,
  .iris-auth-quick-list {
    display: grid;
    gap: 0.75rem;
    width: 100%;
    min-width: 0;
  }

  .iris-auth-field {
    display: grid;
    gap: 0.45rem;
    width: 100%;
    min-width: 0;
  }

  .iris-auth-label {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--text, #1d1d1f);
  }

  .iris-auth-muted {
    font-weight: 500;
    color: var(--text-muted, #6e6e73);
  }

  .iris-sr-only {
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

  .iris-auth-input {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: 2.85rem;
    padding: 0.65rem 1.15rem;
    border: 1px solid var(--control-border, var(--line, #d2d2d7));
    border-radius: 999px;
    background: var(--surface-raised, #fff);
    color: var(--text, #1d1d1f);
    font: inherit;
    font-size: 1rem;
    text-align: center;
    outline: none;
    transition: border-color 140ms ease, box-shadow 140ms ease;
  }

  .iris-auth-input::placeholder {
    color: var(--text-muted, #6e6e73);
    opacity: 0.75;
  }

  .iris-auth-input:focus {
    border-color: var(--accent, #7c3aed);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #7c3aed) 20%, transparent);
  }

  .iris-auth-primary-btn,
  .iris-auth-neutral-btn,
  .iris-auth-secondary-btn,
  .iris-auth-quick-btn,
  .iris-auth-quick-remove {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    border: 1px solid transparent;
    border-radius: 999px;
    font: inherit;
    font-weight: 700;
    text-decoration: none;
    cursor: pointer;
    transition: background-color 140ms ease, filter 140ms ease, opacity 140ms ease;
  }

  .iris-auth-primary-btn,
  .iris-auth-neutral-btn {
    width: 100%;
    min-height: 2.9rem;
    padding: 0.6rem 1.25rem;
    font-size: 0.95rem;
  }

  .iris-auth-primary-btn {
    background: var(--accent, #7c3aed);
    color: var(--accent-contrast, #fff);
  }

  .iris-auth-primary-btn:hover:not(:disabled) {
    filter: brightness(1.08);
  }

  .iris-auth-neutral-btn,
  .iris-auth-secondary-btn {
    border-color: var(--control-border, transparent);
    background: var(--control-bg, #f5f5f7);
    color: var(--text, #1d1d1f);
  }

  .iris-auth-neutral-btn:hover:not(:disabled),
  .iris-auth-secondary-btn:hover:not(:disabled) {
    background: var(--control-hover, #e8e8ed);
  }

  .iris-auth-secondary-btn {
    min-height: 2.35rem;
    padding: 0.45rem 1.1rem;
    font-size: 0.875rem;
  }

  .iris-auth-primary-btn:disabled,
  .iris-auth-neutral-btn:disabled,
  .iris-auth-secondary-btn:disabled,
  .iris-auth-footer-link:disabled,
  .iris-auth-quick-btn:disabled,
  .iris-auth-quick-remove:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .iris-auth-quick-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .iris-auth-quick-btn {
    flex: 1;
    min-width: 0;
    min-height: 2.9rem;
    padding: 0.45rem 0.95rem;
    justify-content: space-between;
    border-color: var(--control-border, transparent);
    background: var(--control-bg, #f5f5f7);
    color: var(--text, #1d1d1f);
    text-align: left;
  }

  .iris-auth-quick-btn.primary {
    border-color: transparent;
    background: var(--accent, #7c3aed);
    color: var(--accent-contrast, #fff);
  }

  .iris-auth-quick-btn:hover:not(:disabled) {
    filter: brightness(1.06);
  }

  .iris-auth-quick-main {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }

  .iris-auth-quick-avatar {
    flex-shrink: 0;
  }

  .iris-auth-quick-text {
    display: grid;
    min-width: 0;
    line-height: 1.2;
  }

  .iris-auth-quick-text strong,
  .iris-auth-quick-text small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .iris-auth-quick-text strong {
    font-size: 0.9rem;
  }

  .iris-auth-quick-text small {
    font-size: 0.75rem;
    font-weight: 500;
    opacity: 0.82;
  }

  .iris-auth-quick-cta {
    flex-shrink: 0;
    font-size: 0.8rem;
    opacity: 0.9;
  }

  .iris-auth-quick-remove {
    flex-shrink: 0;
    width: 2.35rem;
    height: 2.35rem;
    padding: 0;
    background: transparent;
    color: var(--text-muted, #6e6e73);
    font-size: 1.1rem;
  }

  .iris-auth-quick-remove:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger-text, #d93025) 14%, transparent);
    color: var(--danger-text, #d93025);
  }

  .iris-auth-divider {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    color: var(--text-muted, #6e6e73);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .iris-auth-divider span:first-child,
  .iris-auth-divider span:last-child {
    flex: 1;
    height: 1px;
    background: var(--control-border, var(--line, #d2d2d7));
  }

  .iris-auth-help {
    margin: 0;
    color: var(--text-muted, #6e6e73);
    font-size: 0.82rem;
    text-align: center;
  }

  .iris-auth-error {
    display: grid;
    justify-items: center;
    gap: 0.35rem;
    width: 100%;
    color: var(--danger-text, #d93025);
    font-size: 0.85rem;
    font-weight: 600;
    text-align: center;
  }

  .iris-auth-footer {
    display: grid;
    justify-items: center;
    gap: 0.65rem;
    width: 100%;
    margin-top: 0.25rem;
    padding-top: 1rem;
    border-top: 1px solid var(--control-border, var(--line, #d2d2d7));
  }

  .iris-auth-footer-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.15rem 0.35rem;
    border: 0;
    background: transparent;
    color: var(--text-muted, #6e6e73);
    font: inherit;
    font-size: 0.875rem;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
    transition: color 140ms ease;
  }

  .iris-auth-footer-link:hover:not(:disabled) {
    color: var(--text, #1d1d1f);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  @media (prefers-color-scheme: dark) {
    .iris-sign-in-dialog {
      border-color: var(--control-border, rgb(255 255 255 / 0.14));
      background: var(--surface, #171719);
      color: var(--text, #f5f5f7);
    }

    .iris-auth-input {
      border-color: var(--control-border, rgb(255 255 255 / 0.16));
      background: var(--surface-raised, #1c1c1e);
      color: var(--text, #f5f5f7);
    }

    .iris-auth-neutral-btn,
    .iris-auth-secondary-btn,
    .iris-auth-quick-btn {
      background: var(--control-bg, rgb(255 255 255 / 0.08));
      color: var(--text, #f5f5f7);
    }

    .iris-auth-neutral-btn:hover:not(:disabled),
    .iris-auth-secondary-btn:hover:not(:disabled) {
      background: var(--control-hover, rgb(255 255 255 / 0.14));
    }

    .iris-auth-error {
      color: var(--danger-text, #f87171);
    }
  }
</style>
